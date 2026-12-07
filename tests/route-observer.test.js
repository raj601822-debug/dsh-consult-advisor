import test from 'node:test'
import assert from 'node:assert/strict'

import { createRouteObserver, evaluateRouteObservation } from '../src/route-observer.js'

test('观测器按事件形状计数，不记录正文', () => {
  const observer = createRouteObserver()
  observer.onEvent({ kind: 'init', conversationId: 'c1', raw: { secret: 'do-not-keep' } })
  observer.onEvent({ kind: 'step', stepKind: 'text', text: '正文不应被记录' })
  observer.onEvent({ kind: 'step', stepKind: 'tool', tool: { name: 'read', args: { path: '/secret' } } })
  observer.onEvent({ kind: 'step', stepKind: 'tool', tool: { name: 'read' } })
  observer.onEvent({ kind: 'step', stepKind: 'tool', tool: { name: 'bash' } })
  observer.onEvent({ kind: 'result', ok: true, response: '正文' })
  observer.onEvent({ kind: 'garbage', line: 'x' })
  observer.onEvent(null)
  observer.onEvent('init')
  const snapshot = observer.snapshot()
  assert.deepEqual(snapshot, {
    events: 7,
    attempts: 1,
    results: 1,
    toolSteps: 3,
    garbage: 1,
    toolNames: ['read', 'bash'],
  })
  assert.equal(JSON.stringify(snapshot).includes('secret'), false)
  assert.equal(JSON.stringify(snapshot).includes('正文'), false)
})

test('带 tool 字段的 step 即使没写 stepKind 也算原生工具步骤', () => {
  const observer = createRouteObserver()
  observer.onEvent({ kind: 'step', tool: { name: 'list_dir' } })
  assert.equal(observer.snapshot().toolSteps, 1)
})

test('工具名去重且有上限', () => {
  const observer = createRouteObserver()
  for (let i = 0; i < 20; i += 1) observer.onEvent({ kind: 'step', stepKind: 'tool', tool: { name: `tool-${i % 3}` } })
  for (let i = 0; i < 20; i += 1) observer.onEvent({ kind: 'step', stepKind: 'tool', tool: { name: `extra-${i}` } })
  const { toolNames, toolSteps } = observer.snapshot()
  assert.equal(toolSteps, 40)
  assert.equal(toolNames.length, 8)
  assert.deepEqual(toolNames.slice(0, 3), ['tool-0', 'tool-1', 'tool-2'])
})

test('契约判定：原生工具优先于重派发', () => {
  const verdict = evaluateRouteObservation({ attempts: 3, toolSteps: 1, results: 3, garbage: 0, events: 9, toolNames: ['read'] })
  assert.deepEqual(verdict, { ok: false, status: 'invalid_output', reason: 'advisor_used_native_tool' })
})

test('契约判定：多次尝试判为重派发', () => {
  const verdict = evaluateRouteObservation({ attempts: 2, toolSteps: 0, results: 2, garbage: 0, events: 6, toolNames: [] }, { streamCompleted: true })
  assert.deepEqual(verdict, { ok: false, status: 'unavailable', reason: 'route_redispatched' })
})

test('契约判定：流正常结束却零尝试判为不可观测', () => {
  const verdict = evaluateRouteObservation({ attempts: 0, toolSteps: 0, results: 0, garbage: 0, events: 0, toolNames: [] }, { streamCompleted: true })
  assert.deepEqual(verdict, { ok: false, status: 'unavailable', reason: 'route_unobserved' })
})

test('契约判定：零尝试但流以错误结束时保留原始错误', () => {
  const verdict = evaluateRouteObservation({ attempts: 0, toolSteps: 0, results: 0, garbage: 0, events: 0, toolNames: [] }, { streamCompleted: false })
  assert.deepEqual(verdict, { ok: true })
})

test('契约判定：单次尝试零工具放行', () => {
  const verdict = evaluateRouteObservation({ attempts: 1, toolSteps: 0, results: 1, garbage: 0, events: 4, toolNames: [] }, { streamCompleted: true })
  assert.deepEqual(verdict, { ok: true })
})
