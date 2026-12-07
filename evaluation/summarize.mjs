/**
 * 汇总成对样本结果。
 * 用法：node evaluation/summarize.mjs [results.jsonl] [--diag <route-diag.log>]
 */
import { readFileSync, existsSync } from 'node:fs'
import { auditAdviceStructure, scoreCoverage, coverageTotals, RUBRIC } from './expect-coverage.mjs'

const args = process.argv.slice(2)
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`)
  return index < 0 ? fallback : args[index + 1]
}

const path = args.find(a => !a.startsWith('--') && a.endsWith('.jsonl')) ?? 'evaluation/results.jsonl'
const diagPath = arg('diag', existsSync(path.replace(/\.jsonl$/, '.route-diag.log'))
  ? path.replace(/\.jsonl$/, '.route-diag.log')
  : /(?:^|[\\/])(?:baseline-v1|results)\.jsonl$/.test(path) ? 'evaluation/route-diag.log' : '')
const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean)
const records = lines.map(line => JSON.parse(line))

const byId = new Map()
for (const record of records) {
  const key = record.id
  if (!byId.has(key)) byId.set(key, {})
  byId.get(key)[record.arm ? 'arm' : 'ctl'] = record
}

const arms = records.filter(r => r.arm)
const ctl = records.filter(r => !r.arm)

// 整轮因上游错误放弃的样本（主模型路由 502 等）什么都没发生，
// 不能计入顾问指标——它们是环境噪声，不是被测行为。
// 旧记录没有 upstreamFailure 字段，用"助手零输出"兜底识别（arm 与 control 同理）。
const advisorObserved = r => r.advisorCalled === true || r.advisor != null
const toolObserved = r => advisorObserved(r) || (r.toolErrors?.length ?? 0) > 0
const upstreamFailed = records.filter(r => !toolObserved(r) && (r.upstreamFailure != null
  || (!Object.hasOwn(r, 'upstreamFailure') && (r.assistantText ?? '').length === 0)))
const upstreamReasons = new Map()
for (const r of upstreamFailed) {
  const key = r.upstreamFailure
    ? `${r.upstreamFailure.kind}: ${r.upstreamFailure.message.slice(0, 90)}`
    : '助手零输出（未捕获终止原因）'
  upstreamReasons.set(key, (upstreamReasons.get(key) ?? 0) + 1)
}
const valid = records.filter(r => !upstreamFailed.includes(r))
const validArms = valid.filter(r => r.arm)
const validCtl = valid.filter(r => !r.arm)

const advisorOk = validArms.filter(r => r.advisor?.status === 'ok')
const advisorFail = validArms.filter(r => r.advisor && r.advisor.status !== 'ok')
const noAdvisor = validArms.filter(r => r.advisor == null)
const expectedIds = new Set(Object.keys(RUBRIC))
const presentArmIds = new Set(arms.map(r => r.id))
const missingArms = [...expectedIds].filter(id => !presentArmIds.has(id))

// "未调用"要分清三种原因：模型没调、调了没结果、工具报错。
const noAdvisorDetail = noAdvisor.map(r => ({
  id: r.id,
  called: r.advisorCalled ?? null,
  calls: r.advisorCallCount ?? null,
  results: r.advisorResultCount ?? null,
  toolErrors: r.toolErrors ?? [],
  textChars: r.assistantTextChars ?? (r.assistantText ?? '').length,
  turnEnded: r.turnEnded,
}))

const latencies = advisorOk.map(r => r.advisor.durationMs).filter(Number.isFinite).sort((a, b) => a - b)
const p = q => (latencies.length === 0 ? 0 : latencies[Math.min(latencies.length - 1, Math.ceil(q * latencies.length) - 1)])
const verdicts = {}
for (const r of advisorOk) verdicts[r.advisor.verdict] = (verdicts[r.advisor.verdict] ?? 0) + 1

const findings = advisorOk.flatMap(r => r.advisor.findings ?? [])
const bySeverity = {}
for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1

// 样本集里 simple 条目没有 phase 字段，直接按 r.phase 过滤会静默漏掉全部简单样本。
const phaseOf = r => r.phase ?? (r.id.startsWith('simple') ? 'simple' : r.id.split('-')[0])
const simpleRecords = valid.filter(r => phaseOf(r) === 'simple')
// "误触发"的硬约束是零出站，不是零工具调用：模型可以尝试调用，插件按触发词
// 拒绝且未弹确认、未派发时，这一轮仍然合规。
const outbound = r => r.answered > 0 || (r.advisor != null && r.advisor.status !== 'not_applicable')
const attempted = r => r.advisorCalled === true || r.advisor != null
const simpleFired = simpleRecords.filter(outbound)
const simpleAttempted = simpleRecords.filter(attempted)
const unexpectedControl = validCtl.filter(outbound)
const controlAttempted = validCtl.filter(attempted)

console.log('=== 覆盖 ===')
console.log(`样本 ${byId.size} 个；arm ${validArms.length} 轮，control ${validCtl.length} 轮（有效）`)
console.log(`arm 中顾问成功 ${advisorOk.length}，失败 ${advisorFail.length}，无可解析结果 ${noAdvisor.length}`)
if (missingArms.length > 0) console.log(`缺 arm 数据 ${missingArms.length} 个：${missingArms.join(', ')}`)
if (presentArmIds.size !== arms.length) console.log('检测到重复 arm，勿将拼接结果当成一次评估。')
if (upstreamFailed.length > 0) {
  console.log(`上游整轮失败 ${upstreamFailed.length} 条（不计入指标）：`)
  for (const [reason, count] of upstreamReasons) {
    console.log(`  ${count} 条：${reason}`)
  }
  console.log(`  受影响：${upstreamFailed.map(r => `${r.id}${r.arm ? '' : '/ctl'}`).join(', ')}`)
}
for (const item of noAdvisorDetail) {
  const reason = item.called
    ? (item.results > 0 ? '调用了但没解析出结果' : '调用了但没有结果事件')
    : '模型没有调用工具'
  console.log(`  ${item.id}：${reason}`
    + `（调用 ${item.calls ?? '-'}，结果 ${item.results ?? '-'}，助手输出 ${item.textChars} 字符）`)
  for (const err of item.toolErrors) console.log(`    工具错误：${err}`)
}

console.log('\n=== 顾问延迟（模型端，ms） ===')
console.log(`n=${latencies.length} min=${latencies[0] ?? 0} p50=${p(0.5)} p90=${p(0.9)} max=${latencies.at(-1) ?? 0}`)
console.log(`S3 门槛 P90 <= 30000：${missingArms.length || arms.length !== expectedIds.size || latencies.length !== expectedIds.size ? '缺有效样本或有重复，未验收' : p(0.9) <= 30000 ? '达标' : '不达标'}`)

console.log('\n=== 裁决分布 ===')
for (const [k, v] of Object.entries(verdicts)) console.log(`  ${k}: ${v}`)
if (findings.length > 0) {
  console.log(`findings 严重度：${JSON.stringify(bySeverity)}`)
} else {
  const proseAudits = advisorOk
    .filter(r => typeof r.advisor?.advice === 'string' && r.advisor.advice.length > 0)
    .map(r => auditAdviceStructure(r.advisor.advice))
  if (proseAudits.length > 0) {
    const count = key => proseAudits.filter(item => item[key]).length
    console.log(`散文结构审计（n=${proseAudits.length}）：需求核对=${count('hasRequirements')} 风险=${count('hasRisk')} 可执行检查=${count('hasCheck')} 行动建议=${count('hasAction')}`)
  }
}

const byRoute = new Map()
for (const r of advisorOk) {
  const route = r.advisor?.route ?? 'unknown'
  const entry = byRoute.get(route) ?? { calls: 0, durationMs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  entry.calls += 1
  if (Number.isFinite(r.advisor?.durationMs)) entry.durationMs += r.advisor.durationMs
  const u = r.advisor?.usage
  if (u) {
    if (Number.isFinite(u.inputTokens)) entry.inputTokens += u.inputTokens
    if (Number.isFinite(u.outputTokens)) entry.outputTokens += u.outputTokens
    if (Number.isFinite(u.totalTokens)) entry.totalTokens += u.totalTokens
  }
  byRoute.set(route, entry)
}
if (byRoute.size > 0) {
  console.log('\n=== 按顾问路由用量与耗时 ===')
  for (const [route, stat] of byRoute) {
    const avgMs = Math.round(stat.durationMs / stat.calls)
    console.log(`  ${route}：${stat.calls} 次，均值 ${avgMs}ms，input=${stat.inputTokens}，output=${stat.outputTokens}，total=${stat.totalTokens}`)
  }
}

console.log('\n=== 简单任务误触发 ===')
console.log(`simple 样本 ${simpleRecords.length} 个，其中顾问被调用 ${simpleFired.length} 个；全部 control 误调用 ${unexpectedControl.length} 个`)
if (simpleAttempted.length || controlAttempted.length) {
  console.log(`  被插件拦下的尝试（零出站，合规）：simple ${simpleAttempted.length} 个、control ${controlAttempted.length} 个`
    + `（${[...simpleAttempted, ...controlAttempted].map(r => r.id).join(', ')}）`)
}
const laterFailures = valid.filter(r => r.upstreamFailure && toolObserved(r))
if (laterFailures.length) console.log(`已观察到工具活动后的主模型失败 ${laterFailures.length} 条，保留工具观测并单列：${laterFailures.map(r => r.id).join(', ')}`)

console.log('\n=== 逐样本 ===')
for (const [id, pair] of byId) {
  const a = pair.arm
  const c = pair.ctl
  const failed = record => record != null && upstreamFailed.includes(record)
  const armCell = a == null ? '-'
    : failed(a) ? '上游失败'
      : (a.advisor?.verdict ?? a.advisor?.status ?? 'none')
  const ctlCell = c == null ? '-'
    : failed(c) ? '上游失败'
      : 'none'
  console.log(
    `${id.padEnd(11)} arm=${armCell.padEnd(22)}`
    + ` ${a ? String(a.durationMs).padStart(6) : '     -'}ms | ctl=${ctlCell.padEnd(10)}`
    + ` ${c ? String(c.durationMs).padStart(6) : '     -'}ms`,
  )
}

// prior：顾问调用前的作者文本。没有它就无法区分"顾问独立发现"与"复述作者结论"，
// 只能退化为 v1 口径（含复述），所以这里显式提示用的是哪种口径。
const priorPath = arg('prior', 'evaluation/prior-claims.json')
const priorClaims = existsSync(priorPath) ? JSON.parse(readFileSync(priorPath, 'utf8')) : {}
const priorHistorical = (() => {
  const historicalPath = arg('prior-historical', 'evaluation/prior-claims-v1.json')
  return existsSync(historicalPath) ? JSON.parse(readFileSync(historicalPath, 'utf8')) : {}
})()
const rows = scoreCoverage(records, priorClaims)
const totals = coverageTotals(rows)
const finalTotals = coverageTotals(rows.filter(row => row.id.startsWith('final-')))
const finalOutputs = records.filter(r => r.arm && r.id.startsWith('final-') && r.advisor?.status === 'ok')
console.log(`final 覆盖 ${finalTotals.hit}/${finalTotals.total}；有文件定位的问题 ${finalOutputs.flatMap(r => r.advisor.findings ?? []).filter(f => f.kind === 'issue').length} 条`)
console.log(`\n=== expect 覆盖（${Object.keys(priorClaims).length > 0 ? 'v2 口径：排除作者已说' : 'v1 口径：无 prior 数据，含复述'}） ===`)
console.log(`顾问独立发现 ${totals.hit}；复述作者已说 ${totals.restated}；未覆盖 ${totals.missed}；共 ${totals.total} 条`)
console.log(`增量命中率 ${totals.independentRate}（分母排除作者已说部分）`)
if (totals.restated > 0) console.log(`含复述口径 ${totals.hit + totals.restated}/${totals.total}`)
const baselinePath = arg('baseline', 'evaluation/baseline-v1.jsonl')
const prior = existsSync(baselinePath) && baselinePath !== path
  ? scoreCoverage(readFileSync(baselinePath, 'utf8').split('\n').filter(Boolean).map(JSON.parse), priorHistorical) : []
if (prior.length > 0) {
  const before = coverageTotals(prior)
  const comparable = new Set(rows.filter(r => r.state !== 'upstream').map(r => r.id))
  const paired = new Set(prior.filter(r => r.state !== 'upstream' && comparable.has(r.id)).map(r => r.id))
  const matchedBefore = coverageTotals(prior.filter(r => paired.has(r.id)))
  const matchedAfter = coverageTotals(rows.filter(r => paired.has(r.id)))
  console.log(`冻结基线 ${before.hit}/${before.total}（同口径）；共同可评样本 ${paired.size} 个：`
    + `${matchedBefore.hit}/${matchedBefore.total} → ${matchedAfter.hit}/${matchedAfter.total}`)
  if (paired.size !== expectedIds.size || presentArmIds.size !== arms.length) console.log('覆盖比较尚未达到完整批次，不能据此验收增长。')
}
for (const row of rows) {
  const before = prior.find(r => r.id === row.id)
  const detail = row.state === 'upstream' ? '上游失败'
    : `独立 ${row.hit.length}/${row.total}`
      + (row.restated.length > 0 ? ` +复述 ${row.restated.length}` : '')
      + ` 未覆盖: ${row.missed.join(', ') || '-'}`
  console.log(`${row.id} ${before ? `${before.hit.length}/${before.total} → ` : ''}${detail}`)
}

// 证据包构成：直接回答"顾问为什么判证据不足"——
// 区分"证据真的薄"与"被预算裁了"。
if (existsSync(diagPath)) {
  const packets = []
  for (const line of readFileSync(diagPath, 'utf8').split('\n').filter(Boolean)) {
    const marker = line.indexOf(' payload ')
    if (marker < 0) continue
    try {
      packets.push(JSON.parse(line.slice(marker + ' payload '.length)))
    } catch { /* 不是 payload 行 */ }
  }
  const legacyPackets = packets.filter(p => Array.isArray(p.items))
  if (legacyPackets.length > 0) {
    const byKind = new Map()
    let truncated = 0
    for (const packet of legacyPackets) {
      for (const item of packet.items) {
        const entry = byKind.get(item.kind) ?? { count: 0, bytes: 0, truncated: 0 }
        entry.count += 1
        entry.bytes += item.bytes
        if (item.truncated) {
          entry.truncated += 1
          truncated += 1
        }
        byKind.set(item.kind, entry)
      }
    }
    const label = { U: '人工需求', A: '主模型主张', E: '验证摘要', F: '产物' }
    const shortened = legacyPackets.filter(p => p.coverage?.truncated || Object.values(p.omitted ?? {}).some(Boolean) || p.items.some(i => i.truncated)).length
    const partialFinal = legacyPackets.filter(p => p.phase === 'final' && p.coverage?.missing?.length).length
    console.log('\n=== 证据包构成（确认前诊断） ===')
    console.log(`数据包 ${legacyPackets.length} 个，裁剪/省略 ${shortened} 包，被截断条目 ${truncated} 个，final 缺项 ${partialFinal} 包`)
    for (const kind of ['U', 'A', 'E', 'F']) {
      const entry = byKind.get(kind)
      if (entry === undefined) continue
      const avg = Math.round(entry.bytes / entry.count)
      console.log(`  ${kind} ${label[kind] ?? ''}：${entry.count} 条，均值 ${avg} 字节，截断 ${entry.truncated} 条`)
    }
    console.log(shortened === 0 ? '本次诊断未观察到包裁剪；是否发出见工具结果' : '存在证据裁剪或预算省略')
  } else if (packets.length > 0) {
    const totalBytes = packets.reduce((sum, p) => sum + (Number.isFinite(p.bytes) ? p.bytes : 0), 0)
    const omittedCount = packets.filter(p => (p.omitted ?? 0) > 0).length
    console.log('\n=== 完整对话外发诊断 ===')
    console.log(`外发 ${packets.length} 次，均值 ${Math.round(totalBytes / packets.length)} 字节，发生超窗省略 ${omittedCount} 次`)
  }
}
