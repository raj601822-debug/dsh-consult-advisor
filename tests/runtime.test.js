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
