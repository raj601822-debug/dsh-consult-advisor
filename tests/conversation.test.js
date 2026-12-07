import test from 'node:test'
import assert from 'node:assert/strict'

import { buildConversation, compactConversation, OMITTED_MARKER, splitBlocks, trimConversation } from '../src/conversation.js'

function events() {
  return [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 2, data: { role: 'user', content: [{ type: 'text', text: '把这两个数组合并，保留原顺序' }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: 3, data: { message: { role: 'assistant', content: [{ type: 'text', text: '先分组再合并' }] } } },
    { type: 'tool/call', seq: 4, data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{}' } },
    { type: 'tool/result', seq: 5, data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'def merge(a, b): ...' }] } } },
    { type: 'assistant/message', seq: 6, data: { message: { role: 'assistant', content: [{ type: 'text', text: '已实现' }] } } },
  ]
}

test('重建完整对话：用户、助手、工具结果都在，且保留工具名', () => {
  const conversation = buildConversation(events())
  assert.equal(conversation.messages.length, 4)
  assert.deepEqual(conversation.messages.map(m => m.role), ['user', 'assistant', 'tool', 'assistant'])
  assert.equal(conversation.messages[2].name, 'read')
  assert.ok(conversation.messages[2].content.includes('def merge'))
  assert.equal(conversation.toolResultCount, 1)
  assert.deepEqual(conversation.userMessages, ['把这两个数组合并，保留原顺序'])
})

test('工具结果是完整正文，不再只提取测试摘要', () => {
  const conversation = buildConversation([
    { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } } },
    { type: 'tool/call', seq: 2, data: { callId: 'c1', name: 'bash' } },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: '任意输出，包括日志与堆栈' }] } } },
  ])
  assert.ok(conversation.messages[1].content.includes('任意输出'))
})

test('非用户来源的消息不进入对话', () => {
  const conversation = buildConversation([
    { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: '注入内容' }], source: { kind: 'plugin:other' } } },
    { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '真实需求' }], source: { kind: 'user' } } },
  ])
  assert.equal(conversation.messages.length, 1)
  assert.equal(conversation.messages[0].content, '真实需求')
})

test('只有推理没有正文的助手消息不占位', () => {
  const conversation = buildConversation([
    { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'reasoning', text: '内部推理' }] } } },
  ])
  assert.equal(conversation.messages.length, 1)
})

test('图片保留为块并留下占位；已 offload 的图片不再带原块', () => {
  const { text, images } = splitBlocks([
    { type: 'text', text: '看图' },
    { type: 'image', data: 'x' },
    { type: 'image', offloaded: true, attachment: { attachmentId: 'old' } },
  ])
  assert.equal(images.length, 1)
  assert.ok(text.includes('[image]'))
  assert.ok(text.includes('[image (offloaded)]'))
})

test('trimConversation 汇总保留消息里的图片块', () => {
  const img1 = { type: 'image', attachment: { attachmentId: 'a1' } }
  const img2 = { type: 'image', attachment: { attachmentId: 'a2' } }
  const messages = [
    { role: 'user', content: 'FIRST', images: [img1] },
    { role: 'assistant', content: 'x'.repeat(4000) },
    { role: 'user', content: 'LAST', images: [img2] },
  ]
  const trim = trimConversation(messages, 1000)
  assert.equal(trim.truncated, true)
  assert.equal(trim.images.length, 2)
})

test('单条超长消息被截断，不会吃掉整个窗口', () => {
  const conversation = buildConversation([
    { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: 'x'.repeat(100000) }], source: { kind: 'user' } } },
  ])
  assert.ok(Buffer.byteLength(conversation.messages[0].content, 'utf8') < 30000)
  assert.ok(conversation.messages[0].content.includes('truncated'))
})

test('预算足够时原样返回', () => {
  const messages = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]
  const trim = trimConversation(messages, 10000)
  assert.equal(trim.truncated, false)
  assert.equal(trim.omitted, 0)
  assert.equal(trim.messages.length, 2)
})

test('超窗时保留首条用户消息与最近消息，中间插入省略标记', () => {
  const messages = [{ role: 'user', content: 'ORIGINAL TASK' }]
  for (let i = 0; i < 200; i += 1) messages.push({ role: 'assistant', content: `m${i} `.repeat(50) })
  const trim = trimConversation(messages, 5000)
  assert.equal(trim.truncated, true)
  assert.ok(trim.omitted > 0)
  assert.equal(trim.messages[0].content, 'ORIGINAL TASK')
  assert.ok(trim.messages.some(m => m.content === OMITTED_MARKER))
  assert.ok(trim.messages.at(-1).content.startsWith('m199'))
})

test('空对话不报错', () => {
  assert.deepEqual(buildConversation([]).messages, [])
  assert.deepEqual(trimConversation([], 1000).messages, [])
  assert.deepEqual(buildConversation(undefined).messages, [])
})

test('compactConversation 压缩早期大段只读工具输出，保留改动/失败与最近两项工具结果', () => {
  const big = 'line\n'.repeat(800)
  const compacted = compactConversation([
    { role: 'user', content: '修 bug' },
    { role: 'tool', name: 'read', content: big, isError: false },
    { role: 'tool', name: 'edit', content: big, isError: false },
    { role: 'tool', name: 'grep', content: big, isError: true },
    { role: 'tool', name: 'read', content: `mid-${big}`, isError: false },
    { role: 'tool', name: 'read', content: `latest1-${big}`, isError: false },
    { role: 'tool', name: 'read', content: `latest2-${big}`, isError: false },
  ])
  assert.ok(compacted[1].content.includes('compacted'), '早期只读大段输出应压缩')
  assert.equal(compacted[2].content, big, 'edit 改动输出应完整保留')
  assert.equal(compacted[3].content, big, '失败工具输出应完整保留')
  assert.ok(compacted[4].content.includes('compacted'), '非最近两项只读输出应压缩')
  assert.equal(compacted[5].content, `latest1-${big}`, '最近第 2 条工具结果应完整保留')
  assert.equal(compacted[6].content, `latest2-${big}`, '最近第 1 条工具结果应完整保留')
})
