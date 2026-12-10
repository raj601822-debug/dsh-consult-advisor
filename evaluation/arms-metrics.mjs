/**
 * 三臂/四臂对照实验的指标提取与汇总纯函数。
 *
 * 将顾问调用统一拆解为四个正交口径（跨 tool / proactive / finalReview 三通道）：
 *   1. initiated（发起）
 *   2. contractDropped（契约丢弃：route_redispatched / route_unobserved / advisor_used_native_tool / ...）
 *   3. gateBlocked（闸门拦截：blocked_content / not_confirmed / turn_limit / busy / stale / not_applicable）
 *   4. delivered（成功送达给主模型的建议次数；另单独统计 noConcerns 静默通过数）
 */

export const ARM_ORDER = Object.freeze(['flash', 'flash-advisor', 'flash-proactive', 'strong'])

const CONTRACT_DROP_REASONS = new Set([
  'route_redispatched',
  'route_unobserved',
  'advisor_used_native_tool',
  'advisor_emitted_tool_call',
  'antigravity_requires_cli_transport',
])

const GATE_BLOCK_STATUSES = new Set([
  'not_applicable',
  'blocked_content',
  'not_confirmed',
  'busy',
  'turn_limit',
  'stale',
])

/**
 * 把一次非 ok 结果归类到「契约丢弃 / 闸门拦截 / 其他失败」。
 * @param {string|undefined} status 结果状态码。
 * @param {string|undefined} reason 结果原因码。
 * @returns {'contractDropped'|'gateBlocked'|'failed'} 桶名。
 */
export function classifyFailure(status, reason) {
  if (typeof reason === 'string' && CONTRACT_DROP_REASONS.has(reason)) return 'contractDropped'
  if (typeof status === 'string' && GATE_BLOCK_STATUSES.has(status)) return 'gateBlocked'
  return 'failed'
}

/**
 * 解析诊断日志文本。
 * @param {string} diagText 诊断日志内容。
 * @returns {{tag: string, data: object}[]} 解析出的条目。
 */
export function parseDiagLines(diagText) {
  if (typeof diagText !== 'string' || diagText.trim() === '') return []
  const entries = []
  for (const rawLine of diagText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '') continue
    const match = /^\S+\s+(\S+)\s+(\{.*\})$/.exec(line)
    if (!match) continue
    try {
      const data = JSON.parse(match[2])
      if (data !== null && typeof data === 'object') {
        entries.push({ tag: match[1], data })
      }
    } catch { /* 忽略半行/坏行 */ }
  }
  return entries
}

function emptyChannel(withNoConcerns = false) {
  return withNoConcerns
    ? { initiated: 0, contractDropped: 0, gateBlocked: 0, failed: 0, delivered: 0, noConcerns: 0 }
    : { initiated: 0, contractDropped: 0, gateBlocked: 0, failed: 0, delivered: 0 }
}

function mergeUsage(acc, usage) {
  if (usage === null || typeof usage !== 'object') return acc
  return {
    inputTokens: (acc?.inputTokens ?? 0) + (usage.inputTokens ?? 0),
    outputTokens: (acc?.outputTokens ?? 0) + (usage.outputTokens ?? 0),
    totalTokens: (acc?.totalTokens ?? 0) + (usage.totalTokens ?? 0),
    reasoningTokens: (acc?.reasoningTokens ?? 0) + (usage.reasoningTokens ?? 0),
    cacheReadTokens: (acc?.cacheReadTokens ?? 0) + (usage.cacheReadTokens ?? 0),
  }
}

/**
 * 从会话事件流与本次诊断日志提取四分类顾问计数与用量。
 * @param {object[]} notifications 通知帧。
 * @param {string} sessionId 会话 id。
 * @param {string} [diagText] 本次运行的诊断日志文本。
 * @returns {object} 顾问统计。
 */
export function advisorOutcome(notifications, sessionId, diagText = '') {
  const callIds = new Set()
  const tool = emptyChannel(false)
  const proactive = emptyChannel(true)
  const finalReview = emptyChannel(true)

  let toolResults = 0
  let status
  let verdict
  let usage
  let proactiveNoticeCount = 0
  let finalReviewNoticeCount = 0

  for (const frame of notifications ?? []) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params.event
    if (event.type === 'tool/call' && event.data?.name === 'consult_advisor') {
      if (typeof event.data.callId === 'string' && !callIds.has(event.data.callId)) {
        callIds.add(event.data.callId)
        tool.initiated += 1
      }
      continue
    }
    if (event.type === 'tool/result') {
      const callId = event.data?.message?.source?.callId
      if (typeof callId !== 'string' || !callIds.has(callId)) continue
      toolResults += 1
      const text = (event.data?.message?.content ?? []).map(b => b.text ?? '').join('')
      if (text.startsWith('[advisor')) {
        tool.delivered += 1
        status ??= 'ok'
        continue
      }
      try {
        const parsed = JSON.parse(text)
        if (typeof parsed?.status === 'string') {
          status ??= parsed.status
          if (parsed.status === 'ok') {
            tool.delivered += 1
            verdict ??= parsed.verdict
            usage = mergeUsage(usage, parsed.usage)
          } else {
            tool[classifyFailure(parsed.status, parsed.reason)] += 1
          }
        }
      } catch { /* 散文以外的不可解析输出按失败兜底 */ }
      continue
    }
    if (event.type === 'user/message' && event.data?.source?.kind === 'plugin:consult-advisor') {
      const text = (event.data?.content ?? []).map(b => b.text ?? '').join('').trimStart()
      if (text.startsWith('<advisor-review>')) finalReviewNoticeCount += 1
      else if (text.startsWith('[Advisor reviewed · proactive check')) proactiveNoticeCount += 1
    }
  }

  let proactiveDiagDelivered = 0
  let finalReviewDiagDelivered = 0
  for (const { tag, data } of parseDiagLines(diagText)) {
    if (typeof data.sessionId === 'string' && data.sessionId !== '' && data.sessionId !== sessionId) continue
    if (tag === 'usage' && data.usage !== undefined) {
      usage = mergeUsage(usage, data.usage)
      verdict ??= data.verdict
    } else if (tag === 'proactive:start') {
      proactive.initiated += 1
    } else if (tag === 'proactive:blocked' || tag === 'proactive:failed') {
      proactive[classifyFailure(data.status, data.reason)] += 1
    } else if (tag === 'proactive:invalid') {
      proactive.failed += 1
    } else if (tag === 'proactive:outcome') {
      if (data.outcome === 'advice') proactiveDiagDelivered += 1
      else if (data.outcome === 'no_concerns') proactive.noConcerns += 1
      usage = mergeUsage(usage, data.usage)
    } else if (tag === 'final-review:start') {
      finalReview.initiated += 1
    } else if (tag === 'final-review:blocked' || tag === 'final-review:failed') {
      finalReview[classifyFailure(data.status, data.reason)] += 1
    } else if (tag === 'final-review:invalid') {
      finalReview.failed += 1
    } else if (tag === 'final-review:outcome') {
      if (data.outcome === 'advice') finalReviewDiagDelivered += 1
      else if (data.outcome === 'no_concerns') finalReview.noConcerns += 1
      usage = mergeUsage(usage, data.usage)
    }
  }

  proactive.delivered = Math.max(proactiveNoticeCount, proactiveDiagDelivered)
  proactive.initiated = Math.max(
    proactive.initiated,
    proactive.delivered + proactive.noConcerns + proactive.contractDropped + proactive.gateBlocked + proactive.failed,
  )
  finalReview.delivered = Math.max(finalReviewNoticeCount, finalReviewDiagDelivered)
  finalReview.initiated = Math.max(
    finalReview.initiated,
    finalReview.delivered + finalReview.noConcerns + finalReview.contractDropped + finalReview.gateBlocked + finalReview.failed,
  )

  const initiated = tool.initiated + proactive.initiated + finalReview.initiated
  const contractDropped = tool.contractDropped + proactive.contractDropped + finalReview.contractDropped
  const gateBlocked = tool.gateBlocked + proactive.gateBlocked + finalReview.gateBlocked
  const failed = tool.failed + proactive.failed + finalReview.failed
  const delivered = tool.delivered + proactive.delivered + finalReview.delivered
  const noConcerns = proactive.noConcerns + finalReview.noConcerns

  if (status === undefined) {
    if (delivered > 0 || noConcerns > 0) status = 'ok'
    else if (initiated > 0 && contractDropped > 0) status = 'unavailable'
    else if (initiated > 0 && gateBlocked > 0) status = 'blocked'
  }

  return {
    calls: initiated,
    results: toolResults,
    initiated,
    contractDropped,
    gateBlocked,
    failed,
    delivered,
    noConcerns,
    byChannel: { tool, proactive, finalReview },
    status,
    verdict,
    durationMs: undefined,
    usage,
  }
}

function sumBreakdown(list) {
  const out = { initiated: 0, contractDropped: 0, gateBlocked: 0, failed: 0, delivered: 0, noConcerns: 0 }
  for (const r of list) {
    const a = r.advisor ?? {}
    out.initiated += a.initiated ?? a.calls ?? 0
    out.contractDropped += a.contractDropped ?? 0
    out.gateBlocked += a.gateBlocked ?? 0
    out.failed += a.failed ?? 0
    out.delivered += a.delivered ?? 0
    out.noConcerns += a.noConcerns ?? 0
  }
  return out
}

/**
 * 汇总四臂成本、通过率与四分类顾问口径。
 * @param {object[]} records 记录列表。
 * @returns {object} 汇总结果。
 */
export function summarize(records) {
  const rows = []
  for (const record of records) {
    const adv = record.advisor ?? {}
    rows.push({
      task: record.task,
      arm: record.arm,
      rep: record.rep ?? 1,
      model: record.model,
      pass: record.grade.passed,
      advisorCalls: adv.initiated ?? adv.calls ?? 0,
      advisorDelivered: adv.delivered ?? 0,
      contractDropped: adv.contractDropped ?? 0,
      gateBlocked: adv.gateBlocked ?? 0,
      noConcerns: adv.noConcerns ?? 0,
      calls: record.usage?.calls ?? 0,
      uncachedIn: record.usage?.uncachedInputTokens ?? 0,
      cacheRead: record.usage?.cacheReadTokens ?? 0,
      output: record.usage?.outputTokens ?? 0,
      total: record.usage?.totalTokens ?? 0,
      costCny: record.costCny ?? null,
      seconds: Math.round((record.durationMs ?? 0) / 1000),
    })
  }
  const costOf = (arm) => {
    const list = records.filter(r => r.arm === arm)
    if (list.length === 0) return undefined
    const total = list.reduce((s, r) => s + (r.costCny ?? 0), 0)
    return list.every(r => r.costCny === undefined) ? undefined : total
  }
  const tokensOf = (arm) => {
    const list = records.filter(r => r.arm === arm)
    if (list.length === 0) return undefined
    return list.reduce((s, r) => s + (r.usage?.totalTokens ?? 0), 0)
  }
  const passRate = (arm) => {
    const list = records.filter(r => r.arm === arm)
    return list.length === 0 ? undefined : list.filter(r => r.grade.passed).length / list.length
  }
  const advisorCallsOf = (arm) => records.filter(r => r.arm === arm)
    .reduce((s, r) => s + (r.advisor?.initiated ?? r.advisor?.calls ?? 0), 0)
  const truncatedOf = (arm) => records.filter(r => r.arm === arm && r.grade?.truncated === true).length

  const byTask = {}
  for (const task of [...new Set(records.map(r => r.task))]) {
    const entry = {}
    for (const arm of ARM_ORDER) {
      const list = records.filter(r => r.task === task && r.arm === arm)
      if (list.length === 0) continue
      const breakdown = sumBreakdown(list)
      entry[arm] = {
        n: list.length,
        passRate: list.filter(r => r.grade.passed).length / list.length,
        costCny: list.reduce((s, r) => s + (r.costCny ?? 0), 0),
        tokens: list.reduce((s, r) => s + (r.usage?.totalTokens ?? 0), 0),
        advisorCalls: breakdown.initiated,
        advisor: breakdown,
        meanSeconds: Math.round(list.reduce((s, r) => s + (r.durationMs ?? 0), 0) / list.length / 1000),
      }
    }
    byTask[task] = entry
  }

  const flashCost = costOf('flash')
  const advisorCost = costOf('flash-advisor')
  const proactiveCost = costOf('flash-proactive')
  const strongCost = costOf('strong')
  const flashTokens = tokensOf('flash')
  const advisorTokens = tokensOf('flash-advisor')
  const proactiveTokens = tokensOf('flash-proactive')
  const strongTokens = tokensOf('strong')

  const breakeven = advisorTokens !== undefined && strongTokens !== undefined && strongTokens > 0
    ? advisorTokens / strongTokens
    : undefined

  return {
    rows,
    byTask,
    verdict: {
      passRate: {
        flash: passRate('flash'),
        flashAdvisor: passRate('flash-advisor'),
        flashProactive: passRate('flash-proactive'),
        strong: passRate('strong'),
      },
      costCny: {
        flash: flashCost,
        flashAdvisor: advisorCost,
        flashProactive: proactiveCost,
        strong: strongCost,
      },
      tokens: {
        flash: flashTokens,
        flashAdvisor: advisorTokens,
        flashProactive: proactiveTokens,
        strong: strongTokens,
      },
      savingRateVsStrong: strongCost !== undefined && advisorCost !== undefined && strongCost > 0
        ? 1 - advisorCost / strongCost : undefined,
      savingRateProactiveVsStrong: strongCost !== undefined && proactiveCost !== undefined && strongCost > 0
        ? 1 - proactiveCost / strongCost : undefined,
      breakevenMultiplierVsFlash: breakeven,
      advisorCalls: {
        flash: advisorCallsOf('flash'),
        flashAdvisor: advisorCallsOf('flash-advisor'),
        flashProactive: advisorCallsOf('flash-proactive'),
        strong: advisorCallsOf('strong'),
      },
      advisorBreakdown: {
        flash: sumBreakdown(records.filter(r => r.arm === 'flash')),
        flashAdvisor: sumBreakdown(records.filter(r => r.arm === 'flash-advisor')),
        flashProactive: sumBreakdown(records.filter(r => r.arm === 'flash-proactive')),
        strong: sumBreakdown(records.filter(r => r.arm === 'strong')),
      },
      truncatedRuns: {
        flash: truncatedOf('flash'),
        flashAdvisor: truncatedOf('flash-advisor'),
        flashProactive: truncatedOf('flash-proactive'),
        strong: truncatedOf('strong'),
      },
      notes: [
        '顾问开销走 antigravity 订阅配额，不计入 CNY；它消耗的是配额桶而不是钱。',
        '成本用宿主内置价目表（DSH 内置计费目录）按 run 时刻的高峰/谷档计价，与宿主自己的用量账本同口径。',
        'F1 臂的 prompt 里有一句「可以用 consult_advisor 工具」；F2（proactive）不暴露工具、不加提示，每 5 步自动巡检；F0/S0 臂不开启顾问。',
      ],
    },
  }
}
