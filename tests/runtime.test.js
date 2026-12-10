import test from 'node:test'
import assert from 'node:assert/strict'

import { createRuntime, isPhaseTimeout, makePhaseSignal, phaseTimeout } from '../src/runtime.js'

test('阶段超时带标记，可与普通取消区分', () => {
  const error = phaseTimeout('request')
  assert.equal(isPhaseTimeout(error), true)
  assert.equal(isPhaseTimeout(new Error('cancelled')), false)
  assert.equal(isPhaseTimeout(undefined), false)
})

test('超时到点后信号带超时原因', async () => {
  const window = makePhaseSignal([], 20, 'request')
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(window.signal.aborted, true)
  assert.equal(isPhaseTimeout(window.signal.reason), true)
  window.dispose()
})

test('基础信号取消时透传原因为取消而非超时', () => {
  const base = new AbortController()
  const window = makePhaseSignal([base.signal], 5000, 'request')
  base.abort(new Error('user stopped'))
  assert.equal(window.signal.aborted, true)
  assert.equal(isPhaseTimeout(window.signal.reason), false)
  window.dispose()
})

test('已取消的基础信号直接生效', () => {
  const base = new AbortController()
  base.abort(new Error('already'))
  const window = makePhaseSignal([base.signal], 5000, 'request')
  assert.equal(window.signal.aborted, true)
  window.dispose()
})

test('recordSessionEvent 跨轮累计完整会话，不在 turn/end 清空', () => {
  const runtime = createRuntime()
  const session = { id: 's-multi' }
  runtime.recordSessionEvent(session, { seq: 1, type: 'turn/start', data: { turn: 1 } }, 100)
  runtime.recordSessionEvent(session, { seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: '第一轮需求' }], source: { kind: 'user' } } }, 100)
  runtime.recordSessionEvent(session, { seq: 3, type: 'turn/end', data: { turn: 1 } }, 100)
  runtime.recordSessionEvent(session, { seq: 4, type: 'turn/start', data: { turn: 2 } }, 100)
  runtime.recordSessionEvent(session, { seq: 5, type: 'user/message', data: { content: [{ type: 'text', text: '第二轮追问' }], source: { kind: 'user' } } }, 100)

  const snap = runtime.observeTurn(session)
  assert.equal(snap.turn, 2)
  assert.equal(snap.overflow, false)
  assert.equal(snap.events.length, 5)
  assert.equal(snap.events[1].data.content[0].text, '第一轮需求')
  assert.equal(snap.events[4].data.content[0].text, '第二轮追问')
})

test('recordSessionEvent 超出 maxEvents 时保留首条用户消息与最近事件', () => {
  const runtime = createRuntime()
  const session = { id: 's-cap' }
  runtime.recordSessionEvent(session, { seq: 1, type: 'turn/start', data: { turn: 1 } }, 5)
  runtime.recordSessionEvent(session, { seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: 'FIRST' }], source: { kind: 'user' } } }, 5)
  for (let i = 0; i < 10; i += 1) {
    runtime.recordSessionEvent(session, { seq: 3 + i, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: `msg-${i}` }] } } }, 5)
  }
  const snap = runtime.observeTurn(session)
  assert.equal(snap.overflow, true)
  assert.equal(snap.events.length, 5)
  assert.equal(snap.events[0].data.content[0].text, 'FIRST')
  assert.equal(snap.events.at(-1).data.message.content[0].text, 'msg-9')
})

test('turnWorkSummary 按语义分类本轮工具调用，并记录收尾回复', () => {
  const runtime = createRuntime()
  const session = { id: 's-summary' }
  runtime.recordSessionEvent(session, { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '跟进' }], source: { kind: 'user' } } }, 100)
  runtime.recordSessionEvent(session, { seq: 2, type: 'tool/call', data: { name: 'pwsh', callId: 'c1', arguments: '{"command":"Get-Content a.log"}' } }, 100)
  runtime.recordSessionEvent(session, { seq: 3, type: 'tool/call', data: { name: 'schedule_create', callId: 'c2', arguments: '{}' } }, 100)
  runtime.recordSessionEvent(session, { seq: 4, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已注册，稍后复查' }] } } }, 100)

  const summary = runtime.turnWorkSummary(session)
  assert.equal(summary.readonly, 1)
  assert.equal(summary.async, 1)
  assert.equal(summary.mutating, 0)
  assert.equal(summary.unknown, 0)
  assert.equal(summary.tools.length, 2)
  assert.equal(summary.reply, '已注册，稍后复查')
})

test('新的人工输入重置本轮语义分类与收尾回复', () => {
  const runtime = createRuntime()
  const session = { id: 's-reset' }
  runtime.recordSessionEvent(session, { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '第一轮' }], source: { kind: 'user' } } }, 100)
  runtime.recordSessionEvent(session, { seq: 2, type: 'tool/call', data: { name: 'write', callId: 'c1', arguments: '{}' } }, 100)
  runtime.recordSessionEvent(session, { seq: 3, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '写好了' }] } } }, 100)
  assert.equal(runtime.turnWorkSummary(session).mutating, 1)

  runtime.recordSessionEvent(session, { seq: 4, type: 'user/message', data: { content: [{ type: 'text', text: '第二轮' }], source: { kind: 'user' } } }, 100)
  const summary = runtime.turnWorkSummary(session)
  assert.equal(summary.mutating, 0)
  assert.equal(summary.tools.length, 0)
  assert.equal(summary.reply, '')
})

test('主动巡检计数区分「总会话」与「自上次人工输入以来」', () => {
  const runtime = createRuntime()
  const session = { id: 's-proactive-count' }
  runtime.recordSessionEvent(session, { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '第一轮' }], source: { kind: 'user' } } }, 100)
  runtime.resetProactiveSteps(session, true)
  assert.equal(runtime.proactiveReviewCountOf(session), 1)
  assert.equal(runtime.proactiveReviewCountSinceUser(session), 1)

  runtime.recordSessionEvent(session, { seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: '第二轮' }], source: { kind: 'user' } } }, 100)
  assert.equal(runtime.proactiveReviewCountOf(session), 1, '总会话计数不清零')
  assert.equal(runtime.proactiveReviewCountSinceUser(session), 0, '人工输入后重新计数')
})

test('reviewWorkState 区分全部工具工作量与显式产物变更工作量，并在 noteReviewAttempted 后同步推进基线', () => {
  const runtime = createRuntime()
  const session = { id: 's-mutations' }
  runtime.recordSessionEvent(session, { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '查一下配置' }], source: { kind: 'user' } } }, 100)
  runtime.recordSessionEvent(session, { seq: 2, type: 'tool/call', data: { name: 'read', callId: 'c1', arguments: '{}' } }, 100)
  let state = runtime.reviewWorkState(session)
  assert.equal(state.hasWork, true)
  assert.equal(state.sinceReview, 1)
  assert.equal(state.mutationsSinceReview, 0)

  runtime.noteReviewAttempted(session)
  // 一审后做纯查证（含无写标记的 pwsh 脚本）→ sinceReview 增长但 mutationsSinceReview 保持 0。
  runtime.recordSessionEvent(session, { seq: 3, type: 'tool/call', data: { name: 'grep', callId: 'c2', arguments: '{}' } }, 100)
  runtime.recordSessionEvent(session, { seq: 4, type: 'tool/call', data: { name: 'pwsh', callId: 'c3', arguments: '{"command":"py -3.12 -c \\"print(1)\\""}' } }, 100)
  state = runtime.reviewWorkState(session)
  assert.equal(state.sinceReview, 2)
  assert.equal(state.mutationsSinceReview, 0)

  // 显式写入 → mutationsSinceReview 增长，重武装二审。
  runtime.recordSessionEvent(session, { seq: 5, type: 'tool/call', data: { name: 'edit', callId: 'c4', arguments: '{"file_path":"a.js"}' } }, 100)
  state = runtime.reviewWorkState(session)
  assert.equal(state.mutationsSinceReview, 1)

  runtime.noteReviewAttempted(session)
  assert.equal(runtime.reviewWorkState(session).mutationsSinceReview, 0)
})
