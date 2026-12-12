#!/usr/bin/env node
/**
 * #10 可判定错误 fallback 链的**冒烟验证**（不是评测）。
 *
 * 它不调真实模型、不需要真人确认、不产生任何评测数据；它只把这条链路的每一环
 * 用假上游跑一遍，让人能当场看到「失败被分成了哪一类、有没有看得见的提示、
 * 换路由有没有按规矩发生」。
 *
 * 验证的六件事：
 *   1. 六个可判定失败类别各自落到正确的 kind；
 *   2. 每一类的用户可见文案都点明「本轮没有给出意见」（不误读成「顾问认为没问题」）；
 *   3. 工具通道的失败结果带 failureKind / failureText，且渲染成人话而不是裸 JSON；
 *   4. 收尾审阅失败时**不**把内容交回主模型（fail-open），但**往会话里挂一条可见提示**；
 *   5. 限流时换备用路由重试一次并成功；超时 / 被取消 / 没配置时**不**换路；
 *   6. 降级路由切换写进决策日志（只有路由名与类别，没有正文）。
 *
 * 用法：node scripts/verify-failure-fallback.mjs
 * 退出码 0 = 全部通过；非 0 = 有环节不符。
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  FAILURE_KIND,
  FAILURE_KINDS,
  classifyFailure,
  failureText,
  isFallbackEligible,
  normalizeFallbackRoute,
} from '../src/failure.js'
import { requestAdvisor } from '../src/advisor-client.js'
import { buildResult, renderResult } from '../src/result.js'
import { createInsights } from '../src/insights.js'
import { CHANNEL } from '../src/adoption.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createRuntime } from '../src/runtime.js'

const results = []

/**
 * 记一条验证结论。
 * @param {string} name 检查项名称。
 * @param {boolean} ok 是否通过。
 * @param {string} detail 细节。
 */
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`)
}

/**
 * 造一个假上游：按调用次序返回预设的流。
 * @param {object[][]} streams 每次调用的流事件。
 * @returns {{ctx: object, calls: string[]}} 假宿主与调用记录。
 */
function fakeUpstream(streams) {
  const calls = []
  let index = 0
  const ctx = {
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    llm: {
      async prepareCall(config) {
        calls.push(`${config.provider}/${config.model}`)
        const current = index
        index += 1
        return {
          config: { ...config },
          async *stream() {
            for (const event of streams[current] ?? streams[streams.length - 1]) yield event
          },
        }
      },
    },
  }
  return { ctx, calls }
}

const BASE = {
  provider: 'custom-gpt',
  model: 'gpt-6.2-sol',
  maxTokens: 256,
  payloadText: '请复核这次改动',
  signal: new AbortController().signal,
}

// --- 1 & 2：分类与文案 ---

const CLASSIFICATION = [
  ['429 → 限流', { status: 'unavailable', reason: 'provider_error', httpStatus: 429 }, FAILURE_KIND.RATE_LIMITED],
  ['5xx → 服务错误', { status: 'unavailable', reason: 'provider_error', httpStatus: 503 }, FAILURE_KIND.SERVER_ERROR],
  ['超时', { status: 'timeout' }, FAILURE_KIND.TIMEOUT],
  ['路由不可用', { status: 'unavailable', reason: 'route_unavailable' }, FAILURE_KIND.ROUTE_UNAVAILABLE],
  ['输出无法解析', { status: 'invalid_output' }, FAILURE_KIND.UNPARSABLE_OUTPUT],
  ['被取消', { status: 'cancelled' }, FAILURE_KIND.CANCELLED],
]
for (const [label, input, expected] of CLASSIFICATION) {
  const actual = classifyFailure(input)
  check(`失败分类：${label}`, actual === expected, `kind=${actual}`)
}
check(
  '失败分类：认不出来的失败落到 unknown（不静默）',
  classifyFailure({ status: 'weird', reason: 'x' }) === FAILURE_KIND.UNKNOWN,
)
check(
  '失败分类：超时优先于取消',
  classifyFailure({ status: 'cancelled', phaseTimeout: true }) === FAILURE_KIND.TIMEOUT,
)

let allTexts = true
for (const kind of FAILURE_KINDS) {
  const text = failureText(kind)
  if (!text.includes('本轮没有给出意见')) {
    allTexts = false
    console.log(`       ↳ ${kind} 文案缺「本轮没有给出意见」：${text}`)
  }
}
check('失败文案：每一类都点明「本轮没有给出意见」', allTexts)

// --- 3：工具通道的失败可见 ---

const failed = buildResult('unavailable', {
  reason: 'provider_error',
  code: 'UNAVAILABLE',
  failureKind: FAILURE_KIND.SERVER_ERROR,
  route: 'custom-gpt/gpt-6.2-sol',
  durationMs: 120,
})
const rendered = renderResult({}, failed)[0].text
check(
  '工具结果：失败带 failureKind 与 failureText',
  failed.failureKind === FAILURE_KIND.SERVER_ERROR && typeof failed.failureText === 'string',
)
check(
  '工具结果渲染：给人话 + 机器码，不是裸 JSON',
  rendered.includes('本轮没有给出意见') && rendered.includes('kind=server_error') && !rendered.startsWith('{'),
)

// --- 4：收尾审阅失败 → fail-open + 可见提示 ---

const appended = []
const reviewSession = {
  id: 'verify-session',
  header: { delegationDepth: 0, isSeeded: false },
  append(type, data, opts) {
    appended.push({ type, data, opts })
    return { seq: appended.length }
  },
}
const reviewRuntime = createRuntime()
// 造出「这一轮真干了活」：一条人工消息 + 一次工具调用（否则收尾审阅会判定
// 「不值得审」而直接跳过，测不到失败提示）。
reviewRuntime.recordSessionEvent(reviewSession, {
  type: 'user/message',
  data: { source: { kind: 'user' }, content: [{ type: 'text', text: '修一下解析器' }] },
}, 100)
reviewRuntime.recordSessionEvent(reviewSession, {
  type: 'tool/call',
  data: { name: 'read', callId: 'c1' },
}, 100)
const reviewAgent = {
  session: reviewSession,
  model: { current: () => ({ provider: 'workbuddy', model: 'deepseek-v4.1-flash' }) },
  injected: [],
  steered: [],
  steer(message) { this.steered.push(message) },
  inject(message) { this.injected.push(message) },
}
const failingUpstream = fakeUpstream([[
  { type: 'finish', reason: { kind: 'error', failure: { status: 503, code: 'UNAVAILABLE' } } },
]])
const reviewHook = createFinalReviewHook({
  ctx: failingUpstream.ctx,
  readConfig: () => ({
    enabled: true,
    finalReview: true,
    finalReviewMaxPerTurn: 2,
    finalReviewInterimMode: 'skip',
    finalReviewProactiveFallback: true,
    contextMode: 'full',
    contextModeExplicit: true,
    requireOwnerSource: true,
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    maxConcurrentPerProfile: 2,
    decisionLogEnabled: false,
    budgetMaxCallsPerSession: 0,
    budgetMaxTokensPerSession: 0,
    budgetMaxCallsPerDay: 0,
    budgetMaxTokensPerDay: 0,
    strategy: 'minimax',
    scope: 'all',
    mainModels: [],
    pilotPreset: '',
    reasoningEffort: '',
    routeContract: 'single-dispatch',
    routeTransport: '',
    routeSandbox: false,
    fallbackRoute: '',
  }),
  routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
  runtime: reviewRuntime,
})
await reviewHook({ agent: reviewAgent, turn: 1, signal: new AbortController().signal })

check(
  '收尾审阅失败：fail-open（不把内容交回主模型）',
  reviewAgent.injected.length === 0 && reviewAgent.steered.length === 0,
  `injected=${reviewAgent.injected.length} steered=${reviewAgent.steered.length}`,
)
check('收尾审阅失败：往会话挂了一条可见提示', appended.length === 1, `appended=${appended.length}`)
if (appended.length === 1) {
  const notice = appended[0].data
  check(
    '收尾审阅失败提示：来源与折叠形态正确',
    notice.source.kind === 'plugin:consult-advisor' && notice.source.form === 'notice',
  )
  check(
    '收尾审阅失败提示：摘要标出 outcome=failed',
    typeof notice.source.summary === 'string' && notice.source.summary.includes('outcome=failed'),
    notice.source.summary,
  )
  const text = notice.content[0].text
  check(
    '收尾审阅失败提示：写明类别且点明「本轮没有给出意见」',
    text.includes('server_error') && text.includes('本轮没有给出意见'),
  )
  check(
    '收尾审阅失败提示：声明「不是用户的话」',
    text.startsWith('<advisor-review>'),
  )
}

// --- 5：降级路由 ---

const rateLimited = fakeUpstream([
  [{ type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'RATE_LIMIT' } } }],
  [{ type: 'text-delta', index: 0, text: '备用路由给出的建议' }, { type: 'finish', reason: { kind: 'stop' } }],
])
const fallbackResult = await requestAdvisor(rateLimited.ctx, {
  ...BASE,
  fallbackRoute: 'other-provider/other-model',
})
check(
  '降级路由：限流时换备用路由重试一次并成功',
  fallbackResult.status === 'ok'
    && fallbackResult.text === '备用路由给出的建议'
    && rateLimited.calls.length === 2
    && rateLimited.calls[1] === 'other-provider/other-model',
  `calls=${rateLimited.calls.join(', ')}`,
)
check(
  '降级路由：成功时标出实际服务的那条路由',
  fallbackResult.fallbackUsed?.provider === 'other-provider'
    && fallbackResult.fallbackUsed?.model === 'other-model',
)

const noFallback = fakeUpstream([[
  { type: 'finish', reason: { kind: 'error', failure: { status: 503 } } },
]])
const noFallbackResult = await requestAdvisor(noFallback.ctx, { ...BASE })
check(
  '降级路由：没配置就不换路（绝不临时挑一条路由兜底）',
  noFallback.calls.length === 1 && noFallbackResult.fallbackUsed === undefined,
  `calls=${noFallback.calls.join(', ')}`,
)

const abortedSignal = new AbortController()
abortedSignal.abort()
const cancelled = fakeUpstream([[{ type: 'finish', reason: { kind: 'aborted' } }]])
await requestAdvisor(cancelled.ctx, { ...BASE, signal: abortedSignal, fallbackRoute: 'other-provider/other-model' })
check(
  '降级路由：被取消不换路（不把用户等待时间翻倍）',
  cancelled.calls.length === 1,
  `calls=${cancelled.calls.join(', ')}`,
)

check(
  '降级资格：只有限流 / 5xx / 路由不可用可换路',
  isFallbackEligible(FAILURE_KIND.RATE_LIMITED)
    && isFallbackEligible(FAILURE_KIND.SERVER_ERROR)
    && isFallbackEligible(FAILURE_KIND.ROUTE_UNAVAILABLE)
    && !isFallbackEligible(FAILURE_KIND.TIMEOUT)
    && !isFallbackEligible(FAILURE_KIND.UNPARSABLE_OUTPUT)
    && !isFallbackEligible(FAILURE_KIND.CANCELLED),
)
check(
  '降级路由归一化：只认 provider/model，写坏了就当没配',
  normalizeFallbackRoute('a/b')?.provider === 'a'
    && normalizeFallbackRoute('noslash') === undefined
    && normalizeFallbackRoute('') === undefined,
)

// --- 6：决策日志留痕 ---

const dir = mkdtempSync(join(tmpdir(), 'advisor-verify-failure-'))
try {
  const file = join(dir, 'decisions.jsonl')
  const insights = createInsights({
    readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
    now: () => 1_700_000_000_000,
  })
  insights.recordFallback({
    sessionId: 'verify-session',
    channel: CHANNEL.TOOL,
    from: 'custom-gpt/gpt-6.2-sol',
    to: 'other-provider/other-model',
    reason: FAILURE_KIND.RATE_LIMITED,
  })
  const raw = readFileSync(file, 'utf8')
  const records = raw.split(/\r?\n/).filter(line => line.trim() !== '').map(line => JSON.parse(line))
  check(
    '决策日志：降级路由切换写了一条 fallback 记录',
    records.length === 1
      && records[0].kind === 'fallback'
      && records[0].from === 'custom-gpt/gpt-6.2-sol'
      && records[0].to === 'other-provider/other-model'
      && records[0].reason === FAILURE_KIND.RATE_LIMITED,
  )
  check('决策日志：记录里没有建议正文', !raw.includes('advice"'))
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// --- 汇总 ---

const failedCount = results.filter(item => !item.ok).length
console.log('')
console.log(`#10 冒烟验证：${results.length - failedCount}/${results.length} 项通过`)
if (failedCount > 0) {
  console.log(`未通过 ${failedCount} 项：`)
  for (const item of results.filter(entry => !entry.ok)) console.log(`  - ${item.name}${item.detail ? `（${item.detail}）` : ''}`)
  process.exit(1)
}
