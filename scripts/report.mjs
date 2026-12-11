#!/usr/bin/env node
/**
 * 效果报告：把决策日志里的原始记录汇总成可读的效果指标。
 *
 * 报告口径（每个都写清分子分母，避免读者自己猜）：
 *
 *   - **NO_CONCERNS 率**：顾问说「没问题」的次数 / 成功次数。
 *     这是「打扰率」的另一半——比率越高，说明顾问越倾向于沉默。
 *   - **送达率**：真正交到主模型手里的次数 / 成功次数。
 *     被丢弃（cancelled / superseded）与失败都不算送达。
 *   - **p50 / p90 时延**：从发起请求到拿到结局的毫秒分布。
 *   - **单建议成本**：平均每次成功咨询消耗的 token（顾问侧）。
 *   - **终审增量**：交付前审阅这条通道贡献了多少次成功咨询与多少 token。
 *
 * 用法：
 *   node scripts/report.mjs                       # 读默认路径的决策日志
 *   node scripts/report.mjs --log <path>         # 读指定日志
 *   node scripts/report.mjs --json               # 输出 JSON（便于二次处理）
 *   node scripts/report.mjs --out report.md      # 同时写一份 Markdown
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createDecisionLog } from '../src/decision-log.js'

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? fallback : args[i + 1]
}
const has = name => args.includes(`--${name}`)

const logPath = resolve(arg('log', ''))
const asJson = has('--json')
const outPath = arg('out', '')

/**
 * 读日志里的全部记录。
 * @param {string} file 日志路径。
 * @returns {object[]} 记录。
 */
function readRecords(file) {
  if (!existsSync(file)) return []
  const log = createDecisionLog({ path: file })
  return log.readAll()
}

/**
 * 取分位数（线性插值）。
 * @param {number[]} values 已排序的数值。
 * @param {number} q 分位（0–1）。
 * @returns {number} 分位值；空数组返回 0。
 */
function quantile(values, q) {
  if (values.length === 0) return 0
  if (values.length === 1) return values[0]
  const position = (values.length - 1) * q
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return values[lower]
  return values[lower] + (values[upper] - values[lower]) * (position - lower)
}

/**
 * 把记录汇总成报告数据。
 * @param {object[]} records 原始记录。
 * @returns {object} 报告数据。
 */
function summarize(records) {
  const decisions = records.filter(r => r?.kind === 'decision')
  const responses = records.filter(r => r?.kind === 'response')
  // response 按 id 归并：一个 decision 最多一条结论。
  const responseById = new Map()
  for (const record of responses) {
    if (typeof record?.id !== 'string') continue
    responseById.set(record.id, record.response)
  }

  const byChannel = new Map()
  const durations = []
  let succeeded = 0
  let noConcerns = 0
  let delivered = 0
  let totalTokens = 0

  for (const decision of decisions) {
    const channel = decision.channel ?? 'tool'
    if (!byChannel.has(channel)) {
      byChannel.set(channel, { calls: 0, succeeded: 0, noConcerns: 0, advice: 0, failed: 0, tokens: 0, durations: [] })
    }
    const bucket = byChannel.get(channel)
    bucket.calls += 1
    if (decision.status === 'ok') {
      succeeded += 1
      bucket.succeeded += 1
      if (decision.outcome === 'no_concerns') {
        noConcerns += 1
        bucket.noConcerns += 1
      } else {
        bucket.advice += 1
        delivered += 1
      }
      if (Number.isFinite(decision.tokens)) {
        totalTokens += decision.tokens
        bucket.tokens += decision.tokens
      }
      if (Number.isFinite(decision.durationMs)) {
        durations.push(decision.durationMs)
        bucket.durations.push(decision.durationMs)
      }
    } else {
      bucket.failed += 1
    }
  }

  durations.sort((a, b) => a - b)

  // 采纳统计：只统计「有建议」的 decision。
  let adviceTotal = 0
  let adopted = 0
  const responseBreakdown = { write: 0, rewrite: 0, none: 0 }
  for (const decision of decisions) {
    if (decision.outcome !== 'advice') continue
    adviceTotal += 1
    const response = responseById.get(decision.id)
    if (response === 'write' || response === 'rewrite') {
      adopted += 1
      responseBreakdown[response] += 1
    } else {
      responseBreakdown.none += 1
    }
  }

  const channels = {}
  for (const [channel, bucket] of byChannel) {
    const sorted = bucket.durations.slice().sort((a, b) => a - b)
    channels[channel] = {
      calls: bucket.calls,
      succeeded: bucket.succeeded,
      failed: bucket.failed,
      advice: bucket.advice,
      noConcerns: bucket.noConcerns,
      tokens: bucket.tokens,
      p50Ms: Math.round(quantile(sorted, 0.5)),
      p90Ms: Math.round(quantile(sorted, 0.9)),
    }
  }

  const finalReview = channels.finalReview ?? null
  return {
    records: records.length,
    decisions: decisions.length,
    succeeded,
    failed: decisions.length - succeeded,
    noConcerns,
    delivered,
    noConcernsRate: succeeded === 0 ? null : noConcerns / succeeded,
    deliveryRate: succeeded === 0 ? null : delivered / succeeded,
    p50Ms: Math.round(quantile(durations, 0.5)),
    p90Ms: Math.round(quantile(durations, 0.9)),
    tokensPerAdvice: delivered === 0 ? null : Math.round(totalTokens / delivered),
    adoption: {
      total: adviceTotal,
      adopted,
      rate: adviceTotal === 0 ? null : adopted / adviceTotal,
      breakdown: responseBreakdown,
    },
    finalReviewIncrement: finalReview === null
      ? null
      : { calls: finalReview.calls, tokens: finalReview.tokens, advice: finalReview.advice },
    channels,
  }
}

/**
 * 把报告渲染成 Markdown。
 * @param {object} data 报告数据。
 * @param {string} file 日志路径。
 * @returns {string} Markdown 文本。
 */
function renderMarkdown(data, file) {
  const pct = value => (value === null ? '—' : `${(value * 100).toFixed(1)}%`)
  const lines = [
    '# 顾问效果报告',
    '',
    `数据源：\`${file}\``,
    `记录数：${data.records}（decision ${data.decisions}）`,
    '',
    '## 总览',
    '',
    '| 指标 | 值 | 口径 |',
    '|---|---|---|',
    `| 成功咨询 | ${data.succeeded} | status=ok |`,
    `| 失败咨询 | ${data.failed} | 其余全部 |`,
    `| NO_CONCERNS 率 | ${pct(data.noConcernsRate)} | 静默次数 / 成功次数 |`,
    `| 送达率 | ${pct(data.deliveryRate)} | 有建议次数 / 成功次数 |`,
    `| 时延 p50 | ${data.p50Ms} ms | 成功咨询的发起到结局 |`,
    `| 时延 p90 | ${data.p90Ms} ms | 同上 |`,
    `| 单建议 token | ${data.tokensPerAdvice ?? '—'} | 顾问侧 token / 送达次数 |`,
    `| 采纳率 | ${pct(data.adoption.rate)} | 有建议且观察到采纳 / 有建议总数 |`,
    '',
    '## 采纳构成',
    '',
    '| 结论 | 次数 | 含义 |',
    '|---|---|---|',
    `| write | ${data.adoption.breakdown.write} | 送达后主模型做了写类操作 |`,
    `| rewrite | ${data.adoption.breakdown.rewrite} | 收尾审阅后主模型改写了回复 |`,
    `| none | ${data.adoption.breakdown.none} | 未观察到采纳信号 |`,
    '',
    '## 分通道',
    '',
    '| 通道 | 调用 | 成功 | 失败 | 有建议 | 静默 | token | p50 | p90 |',
    '|---|---|---|---|---|---|---|---|---|',
  ]
  for (const [channel, stat] of Object.entries(data.channels)) {
    lines.push(`| ${channel} | ${stat.calls} | ${stat.succeeded} | ${stat.failed} | ${stat.advice} | ${stat.noConcerns} | ${stat.tokens} | ${stat.p50Ms} ms | ${stat.p90Ms} ms |`)
  }
  if (data.finalReviewIncrement !== null) {
    lines.push('', '## 终审增量', '',
      `- 交付前审阅：${data.finalReviewIncrement.calls} 次调用，${data.finalReviewIncrement.advice} 次给出建议，消耗 ${data.finalReviewIncrement.tokens} token。`)
  }
  return `${lines.join('\n')}\n`
}

const records = readRecords(logPath)
if (records.length === 0) {
  console.error(`consult-advisor: 决策日志为空或不存在（${logPath}）。`)
  console.error('consult-advisor: 先在装了插件的 profile 里用过一次顾问，日志才会出现。')
  process.exit(1)
}

const data = summarize(records)
const markdown = renderMarkdown(data, logPath)

if (asJson) {
  console.log(JSON.stringify(data, null, 2))
} else {
  console.log(markdown)
}

if (outPath !== '') {
  const target = resolve(outPath)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, markdown, 'utf8')
  console.error(`consult-advisor: wrote ${target}`)
}
