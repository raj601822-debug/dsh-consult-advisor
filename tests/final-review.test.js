import test from 'node:test'
import assert from 'node:assert/strict'

import { createFinalReviewHook, buildFinalReviewMessage } from '../src/final-review.js'
import { createRuntime } from '../src/runtime.js'
import { buildAdvisorPolicy } from '../src/policy.js'
import {
  ADVISOR_REVIEW_OPENING_TAG,
  REVIEW_NOTE_FINAL,
  REVIEW_NOTE_PROACTIVE,
  isNoConcerns,
  parseReviewOutcome,
} from '../src/review.js'
import { buildConversation } from '../src/conversation.js'

/** 造一个假的宿主 ctx：顾问请求走 llm.prepareCall/stream，可记录请求。 */
function makeCtx(reply) {
  const calls = []
  const ctx = {
    calls,
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        calls.push({ config })
        return {
          config: {},
          stream(request) {
            calls.push({ request })
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: reply }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  return ctx
}

const CONFIG = {
  enabled: true,
  provider: 'custom-gpt',
  model: 'gpt-6.2-sol',
  pilotPreset: '',
  strategy: 'breakthrough',
  finalReview: true,
  finalReviewTimeoutMs: 60000,
  finalReviewMaxPerTurn: 2,
  routeContract: 'allow-unverified',
  routeTransport: '',
  routeSandbox: false,
  reasoningEffort: '',
  maxOutputTokens: 2048,
  maxConversationBytes: 120000,
  reviewProfile: 'general',
  confirmBeforeSend: false,
  requireOwnerSource: true,
  maxConcurrentPerProfile: 2,
  contextMode: 'full',
  contextModeExplicit: false,
}

/** 造一个假的 agent：记录 steer/inject 调用，带 session 与 model 路由。 */
function makeAgent(session, model = { provider: 'antigravity', model: 'gemini-4-neon' }) {
  const steered = []
  const injected = []
  return {
    steered,
    injected,
    session,
    model: { current: () => model },
    steer(message) { steered.push(message) },
    inject(message) { injected.push(message) },
  }
}

/** 造一条人工消息事件。 */
const userMessage = text => ({
  type: 'user/message',
  data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
})

/** 造一次普通工具调用事件（= 主模型干了活）。 */
const toolCall = name => ({ type: 'tool/call', data: { name, callId: `c-${name}` } })

/** 造一次带参数的工具调用事件。 */
const toolCallWith = (name, args) => ({
  type: 'tool/call',
  data: { name, callId: `c-${name}-${Math.random().toString(16).slice(2)}`, arguments: args },
})

/** 造一条助手正文事件。 */
const assistantMessage = text => ({
  type: 'assistant/message',
  data: { message: { content: [{ type: 'text', text }] } },
})

test('审阅提示词族：与工具模式分开，静默优先 + NO_CONCERNS 结局，且两次审阅逐字相同', () => {
  const review = buildAdvisorPolicy('general', 'silent-review')
  assert.ok(review.includes('NO_CONCERNS'))
  assert.ok(review.includes('Reply with exactly NO_CONCERNS and nothing else'))
  assert.ok(/silence is the default/i.test(review), '审阅族默认沉默')
  // 中途审阅与交付前审阅的 system prompt 必须逐字相同（provider 前缀缓存要靠它）。
  assert.equal(buildAdvisorPolicy('general', 'silent-review'), buildAdvisorPolicy('general', 'silent-review'))
  // 工具模式仍是三段式散文（与上游一致：审阅与工具询问是两套提示词）。
  const tool = buildAdvisorPolicy('general', 'review')
  assert.ok(tool.includes('Requirements'))
  assert.ok(!tool.includes('NO_CONCERNS'))
  // 两阶段的说明放在转录之后，且彼此不同。
  assert.notEqual(REVIEW_NOTE_PROACTIVE, REVIEW_NOTE_FINAL)
  assert.ok(REVIEW_NOTE_PROACTIVE.includes('unfinished'))
  assert.ok(REVIEW_NOTE_FINAL.includes('before the final delivery'))
})

test('审阅结局解析：NO_CONCERNS 归为静默，其余归为建议', () => {
  assert.equal(isNoConcerns('NO_CONCERNS'), true)
  assert.equal(isNoConcerns('**NO_CONCERNS**'), true)
  assert.equal(isNoConcerns('`NO_CONCERNS`'), true)
  assert.equal(isNoConcerns('NO_CONCERNS.'), true)
  assert.equal(isNoConcerns('the agent should check X'), false)

  assert.deepEqual(parseReviewOutcome('NO_CONCERNS'), { ok: true, outcome: 'no_concerns', text: '', truncated: false })
  const advice = parseReviewOutcome('Check the sign handling in src/a.js')
  assert.equal(advice.ok, true)
  assert.equal(advice.outcome, 'advice')
  assert.equal(advice.text, 'Check the sign handling in src/a.js')
  assert.equal(parseReviewOutcome('').ok, false)
})

test('交付前审阅：模型干了活且顾问有新发现时，建议被交回主模型', async () => {
  const ctx = makeCtx('Check the sign handling in src/a.js')
  const runtime = createRuntime()
  const session = { id: 's-final', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  runtime.recordSessionEvent(session, userMessage('Fix the parser'), 100)
  runtime.recordSessionEvent(session, toolCall('read'), 100)
  runtime.recordSessionEvent(session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, 100)

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })

  assert.equal(ctx.calls.length, 2, '应发起一次顾问请求')
  assert.equal(ctx.calls[1].request.system, buildAdvisorPolicy('general', 'silent-review'))
  assert.ok(ctx.calls[1].request.messages[0].content[0].text.includes(REVIEW_NOTE_FINAL))
  assert.equal(agent.injected.length, 1, '建议应作为一条 next-step 消息交回主模型')
  assert.equal(agent.injected[0].role, 'user')
  assert.ok(agent.injected[0].content[0].text.startsWith(ADVISOR_REVIEW_OPENING_TAG))
  assert.ok(agent.injected[0].content[0].text.includes('Check the sign handling'))

  const stats = runtime.statsOf('s-final')
  assert.equal(stats.finalReviewCalls, 1)
  assert.equal(stats.finalReviewAdvices, 1)
  assert.equal(stats.finalReviewNoConcerns, 0)
})

test('交付前审阅：顾问说 NO_CONCERNS 时不打扰主模型（静默结局）', async () => {
  const ctx = makeCtx('NO_CONCERNS')
  const runtime = createRuntime()
  const session = { id: 's-quiet', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  runtime.recordSessionEvent(session, userMessage('Fix the parser'), 100)
  runtime.recordSessionEvent(session, toolCall('read'), 100)

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })

  assert.equal(ctx.calls.length, 2)
  assert.equal(agent.injected.length, 0, '静默结局不应打扰主模型')
  const stats = runtime.statsOf('s-quiet')
  assert.equal(stats.finalReviewCalls, 1)
  assert.equal(stats.finalReviewNoConcerns, 1)
})

test('交付前审阅：模型没干活 / 顾问已看过 / 开关关闭时都不发起请求', async () => {
  // 1) 模型只答了一句话，没有工具调用 → 没有可审的工作。
  const ctxA = makeCtx('something')
  const runtimeA = createRuntime()
  const sessionA = { id: 's-nowork', header: { delegationDepth: 0, isSeeded: false } }
  runtimeA.recordSessionEvent(sessionA, userMessage('What time is it?'), 100)
  const hookA = createFinalReviewHook({
    ctx: ctxA,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime: runtimeA,
  })
  await hookA({ agent: makeAgent(sessionA), turn: 1, signal: new AbortController().signal })
  assert.equal(ctxA.calls.length, 0, '没有工具工作时不应请顾问')

  // 2) 模型自己问过顾问（工具模式）→ 顾问已经看过这批工作。
  const ctxB = makeCtx('something')
  const runtimeB = createRuntime()
  const sessionB = { id: 's-consulted', header: { delegationDepth: 0, isSeeded: false } }
  runtimeB.recordSessionEvent(sessionB, userMessage('Fix the parser'), 100)
  runtimeB.recordSessionEvent(sessionB, toolCall('consult_advisor'), 100)
  const hookB = createFinalReviewHook({
    ctx: ctxB,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime: runtimeB,
  })
  await hookB({ agent: makeAgent(sessionB), turn: 1, signal: new AbortController().signal })
  assert.equal(ctxB.calls.length, 0, '模型已自问过顾问时不应再审')

  // 3) 开关关闭 → 完全不审。
  const ctxC = makeCtx('something')
  const runtimeC = createRuntime()
  const sessionC = { id: 's-off', header: { delegationDepth: 0, isSeeded: false } }
  runtimeC.recordSessionEvent(sessionC, userMessage('Fix the parser'), 100)
  runtimeC.recordSessionEvent(sessionC, toolCall('read'), 100)
  const hookC = createFinalReviewHook({
    ctx: ctxC,
    readConfig: () => ({ ...CONFIG, finalReview: false }),
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime: runtimeC,
  })
  await hookC({ agent: makeAgent(sessionC), turn: 1, signal: new AbortController().signal })
  assert.equal(ctxC.calls.length, 0, '关闭时不应请顾问')
})

test('交付前审阅：防环——改写回复后同一轮不再审，且每轮最多审 maxFinalReviewsPerTurn 次', async () => {
  const ctx = makeCtx('Some advice')
  const runtime = createRuntime()
  const session = { id: 's-loop', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  runtime.recordSessionEvent(session, userMessage('Fix the parser'), 100)
  runtime.recordSessionEvent(session, toolCall('read'), 100)

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 2, '第一次应审')

  // 模型只是改写了回复，没有新工具调用 → 不再审。
  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 2, '同一批工作不应重复审')

  // 模型又干了新活 → 允许再审一次，但仍受每轮上限约束。
  runtime.recordSessionEvent(session, toolCall('write'), 100)
  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 4, '有新活时应再审一次')

  runtime.recordSessionEvent(session, toolCall('write'), 100)
  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 4, '同一轮超过上限后不再审')
})

test('交付前审阅：顾问调用失败时 fail-open，回合照常关闭', async () => {
  const ctx = {
    calls: [],
    get: () => undefined,
    llm: {
      async prepareCall() {
        return {
          config: {},
          stream() {
            return (async function* () {
              yield { type: 'finish', reason: { kind: 'error', failure: { status: 503, code: 'UNAVAILABLE' } } }
            })()
          },
        }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  const runtime = createRuntime()
  const session = { id: 's-fail', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)
  runtime.recordSessionEvent(session, userMessage('Fix the parser'), 100)
  runtime.recordSessionEvent(session, toolCall('read'), 100)

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })
  await hook({ agent, turn: 1, signal: new AbortController().signal })

  assert.equal(agent.injected.length, 0, '失败时不应注入建议')
  const stats = runtime.statsOf('s-fail')
  assert.equal(stats.finalReviewCalls, 1)
  assert.equal(stats.finalReviewAdvices, 0)
})

test('会话重建：<advisor-review> 建议与普通巡检 notice 分开命名，且 notice 摘要语言无关', () => {
  const reviewMessage = buildFinalReviewMessage({ advice: 'Check X', route: 'custom-gpt/gpt-6.2-sol' })
  assert.equal(reviewMessage.source.kind, 'plugin:consult-advisor')
  assert.equal(reviewMessage.source.form, 'notice')
  assert.equal(reviewMessage.source.summary, 'Advisor final review (route=custom-gpt/gpt-6.2-sol, outcome=advice)')
  const conv = buildConversation([
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Original task' }] } },
    { type: 'user/message', data: reviewMessage },
  ])
  assert.equal(conv.userMessages.length, 1, '审阅建议不算人工输入')
  assert.equal(conv.messages.length, 2)
  assert.equal(conv.messages[1].name, 'advisor_review')
  assert.ok(conv.messages[1].content.includes(ADVISOR_REVIEW_OPENING_TAG))
})

// --- 痛点 2：实质交付 vs 只读巡检 / 异步等待 ---

/**
 * 造一个「查了日志 + 注册了定时任务 + 回一句进度」的回合。
 * @param {object} runtime 运行时。
 * @param {object} session 会话。
 * @param {string} reply 收尾回复。
 */
function feedInterimTurn(runtime, session, reply) {
  runtime.recordSessionEvent(session, userMessage('跟进后台任务进展'), 100)
  runtime.recordSessionEvent(session, toolCallWith('pwsh', '{"command":"Get-Content C:\\\\tmp\\\\run.log"}'), 100)
  runtime.recordSessionEvent(session, toolCallWith('schedule_create', '{"title":"复查"}'), 100)
  runtime.recordSessionEvent(session, assistantMessage(reply), 100)
}

test('中途汇报回合（只读巡检 + 挂起 + 回复在等）跳过收尾审阅，且不消耗审阅配额', async () => {
  const ctx = makeCtx('NO_CONCERNS')
  const runtime = createRuntime()
  const session = { id: 's-interim', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  feedInterimTurn(runtime, session, '已注册定时任务，等后台唤醒后再汇报进度')

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 0, '中途汇报不应请顾问')
  assert.equal(agent.injected.length, 0)
  assert.equal(runtime.statsOf('s-interim').finalReviewCalls, 0, '跳过不计入顾问调用统计')

  // 跳过不消耗审阅配额：这一轮后来真的交付了，仍然要审。
  runtime.recordSessionEvent(session, toolCallWith('write', '{"path":"a.md"}'), 100)
  runtime.recordSessionEvent(session, assistantMessage('报告已写好，见 a.md。'), 100)
  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 2, '真正的交付仍然要被审')
})

test('同样的工具但回复是完成确认 → 视为交付，照常审', async () => {
  const ctx = makeCtx('NO_CONCERNS')
  const runtime = createRuntime()
  const session = { id: 's-confirm', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  feedInterimTurn(runtime, session, '已按计划启动定时任务')

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => CONFIG,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 2, '完成确认是交付，应照常审')
  assert.ok(ctx.calls[1].request.messages[0].content[0].text.includes(REVIEW_NOTE_FINAL))
})

test('interim 模式设为 review 时照审，但改用阶段巡检口径', async () => {
  const ctx = makeCtx('NO_CONCERNS')
  const runtime = createRuntime()
  const session = { id: 's-interim-review', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  feedInterimTurn(runtime, session, '已注册定时任务，等后台唤醒后再汇报进度')

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => ({ ...CONFIG, finalReviewInterimMode: 'review' }),
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 2, 'review 模式应照审')
  const text = ctx.calls[1].request.messages[0].content[0].text
  assert.ok(text.includes(REVIEW_NOTE_PROACTIVE), '中途回合用阶段巡检口径')
  assert.ok(!text.includes(REVIEW_NOTE_FINAL), '不得拿「此刻没有东西留到以后」去审中途回合')
})

// --- 痛点 4：proactive 模式的早停兜底 ---

test('proactive 早停兜底：回合没走到巡检步数就收尾时补一次审阅', async () => {
  const ctx = makeCtx('NO_CONCERNS')
  const runtime = createRuntime()
  const session = { id: 's-proactive', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  runtime.recordSessionEvent(session, userMessage('审计部署脚本'), 100)
  runtime.recordSessionEvent(session, toolCallWith('read', '{"path":"deploy.sh"}'), 100)
  runtime.recordSessionEvent(session, toolCallWith('read', '{"path":"deploy.sh"}'), 100)
  runtime.recordSessionEvent(session, assistantMessage('审计完成，发现 2 处风险。'), 100)

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => ({
      ...CONFIG,
      strategy: 'proactive',
      finalReview: false,
      finalReviewProactiveFallback: true,
    }),
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 2, '早停回合应补一次收尾审阅')
  assert.ok(ctx.calls[1].request.messages[0].content[0].text.includes(REVIEW_NOTE_FINAL))
})

test('proactive 早停兜底：巡检已覆盖过这一轮时不重复审', async () => {
  const ctx = makeCtx('NO_CONCERNS')
  const runtime = createRuntime()
  const session = { id: 's-proactive-covered', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  runtime.recordSessionEvent(session, userMessage('审计部署脚本'), 100)
  runtime.recordSessionEvent(session, toolCallWith('read', '{"path":"deploy.sh"}'), 100)
  // 这一轮已经巡检过一次。
  runtime.resetProactiveSteps(session, true)
  runtime.recordSessionEvent(session, assistantMessage('审计完成。'), 100)

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => ({
      ...CONFIG,
      strategy: 'proactive',
      finalReview: false,
      finalReviewProactiveFallback: true,
    }),
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 0, '已被巡检覆盖的回合不再补审')
})

test('proactive 早停兜底可被显式关闭', async () => {
  const ctx = makeCtx('NO_CONCERNS')
  const runtime = createRuntime()
  const session = { id: 's-proactive-off', header: { delegationDepth: 0, isSeeded: false } }
  const agent = makeAgent(session)

  runtime.recordSessionEvent(session, userMessage('审计部署脚本'), 100)
  runtime.recordSessionEvent(session, toolCallWith('read', '{"path":"deploy.sh"}'), 100)

  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => ({
      ...CONFIG,
      strategy: 'proactive',
      finalReview: false,
      finalReviewProactiveFallback: false,
    }),
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })

  await hook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctx.calls.length, 0, '显式关闭兜底后不审')
})
