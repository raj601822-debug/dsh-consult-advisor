/**
 * #15 隐私档位（summary / full）+ 可编辑请求包 + 图片外发三道闸门的离线单测。
 *
 * 这一组锁住的是「**什么真的出了本机**」：
 *   1. `summary` 档：工具结果、工具参数、运行时通知与图片一律不进外发载荷；
 *   2. `full` 档：行为与旧版逐字一致（一个字都不少）；
 *   3. 图片三道闸门：总开关 → 张数上限 → 单图体积上限，逐道生效且**看得见**（计数回报）；
 *   4. 可编辑请求包：改过的文本仍要过凭据闸门，且**编辑不等于豁免**；
 *   5. 确认卡片的语义：第一问手输文字仍然是「不确认」，只有第二问的自由文本才是改稿。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyEditedPayload,
  applyImageLimits,
  imageBytes,
  prepareAdvisorOutbound,
  summarizeConversation,
} from '../src/outbound.js'
import { CONFIRM_QUESTION_ID, EDIT_KEEP_LABEL, EDIT_QUESTION_ID, requestConsent } from '../src/consent.js'
import { normalizeConfig } from '../src/config.js'

/**
 * 造一批带工具结果与图片的消息。
 * @returns {object[]} 消息。
 */
function sampleMessages() {
  return [
    { role: 'user', content: '把这两个数组合并' },
    { role: 'assistant', content: '先分组再合并。' },
    {
      role: 'tool',
      name: 'read',
      args: '{"path":"C:\\Users\\Z\\secret.txt"}',
      content: 'def merge(a, b): ...',
    },
    { role: 'notice', name: 'tool-jobs', content: '后台作业 finished' },
    { role: 'assistant', content: '合并完成。' },
  ]
}

/**
 * 造一张带精确字节数的图片块。
 * @param {number} bytes 字节数。
 * @returns {object} 图片块。
 */
function fakeImage(bytes) {
  return { type: 'image', attachment: { attachmentId: `img-${bytes}`, bytes } }
}

test('隐私档位 summary：工具结果、工具参数、运行时通知与图片一律不进外发载荷', () => {
  const messages = sampleMessages()
  messages[0] = { ...messages[0], images: [fakeImage(1024)] }

  const out = prepareAdvisorOutbound(messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    privacyTier: 'summary',
  })

  assert.equal(out.blocked, false)
  assert.equal(out.tier, 'summary')
  // 工具结果与运行时通知都被丢弃。
  assert.ok(!out.payloadText.includes('def merge'), '工具结果正文不得外发')
  assert.ok(!out.payloadText.includes('后台作业'), '运行时通知不得外发')
  // 工具参数也不得外发。
  assert.ok(!out.payloadText.includes('secret.txt'), '工具参数不得外发')
  // 对话文字仍然在。
  assert.ok(out.payloadText.includes('把这两个数组合并'))
  assert.ok(out.payloadText.includes('合并完成'))
  // 图片也不在（摘要档的承诺是「只发对话文字」）。
  assert.equal(out.images.length, 0, '摘要档不得外发图片')
  // 顾问自己知道这是摘要档。
  assert.ok(out.payloadText.includes('[Privacy tier: summary'))
})

test('隐私档位 full：行为与旧版一致，工具结果、参数与图片都还在', () => {
  const messages = sampleMessages()
  messages[0] = { ...messages[0], images: [fakeImage(1024)] }

  const out = prepareAdvisorOutbound(messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    privacyTier: 'full',
  })

  assert.equal(out.tier, 'full')
  assert.ok(out.payloadText.includes('def merge'), 'full 档必须照旧转发工具结果')
  assert.ok(out.payloadText.includes('后台作业'))
  assert.equal(out.images.length, 1, 'full 档照旧外发图片')
  assert.ok(!out.payloadText.includes('[Privacy tier: summary'))
})

test('summarizeConversation：只保留用户与助手的文字轮次，并报出丢弃条数', () => {
  const result = summarizeConversation([
    { role: 'user', content: 'a', images: [fakeImage(10)] },
    { role: 'assistant', content: 'b' },
    { role: 'tool', content: 'c' },
    { role: 'notice', content: 'd' },
  ])
  assert.equal(result.messages.length, 2)
  assert.equal(result.dropped, 2)
  assert.equal(result.messages[0].images.length, 0, '摘要档要连图片一起丢')
})

test('图片闸门：总开关关掉就一张都不发', () => {
  const result = applyImageLimits([fakeImage(10), fakeImage(20)], { enabled: false })
  assert.equal(result.images.length, 0)
  assert.equal(result.dropped, 2)
})

test('图片闸门：张数上限生效，超出的被丢且计数回报', () => {
  const result = applyImageLimits([fakeImage(10), fakeImage(20), fakeImage(30)], {
    enabled: true,
    maxImages: 2,
    maxBytes: 0,
  })
  assert.equal(result.images.length, 2)
  assert.equal(result.dropped, 1)
})

test('图片闸门：单图体积上限生效，超过的图片被丢且计数回报', () => {
  const result = applyImageLimits([fakeImage(100), fakeImage(5000)], {
    enabled: true,
    maxImages: 0,
    maxBytes: 1000,
  })
  assert.equal(result.images.length, 1)
  assert.equal(result.dropped, 1)
})

test('图片闸门：张数上限为 0 表示不限（不是「一张都不发」）', () => {
  const result = applyImageLimits([fakeImage(10), fakeImage(20), fakeImage(30)], {
    enabled: true,
    maxImages: 0,
    maxBytes: 0,
  })
  assert.equal(result.images.length, 3)
  assert.equal(result.dropped, 0)
})

test('imageBytes：引用图片用精确字节数，内联 base64 按长度反推', () => {
  assert.equal(imageBytes(fakeImage(1234)), 1234)
  // 'AAAA' → 3 字节。
  assert.equal(imageBytes({ type: 'image', data: 'AAAA' }), 3)
  // 拿不到大小就报 0（表示「未知」，不因此拦下）。
  assert.equal(imageBytes({ type: 'image' }), 0)
  assert.equal(imageBytes(null), 0)
})

test('图片闸门：被丢掉的图片在外发载荷里有计数回报（用户看得见）', () => {
  const messages = [{ role: 'user', content: '看图', images: [fakeImage(10), fakeImage(20)] }]
  const out = prepareAdvisorOutbound(messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    privacyTier: 'full',
    outboundImagesEnabled: true,
    maxOutboundImages: 1,
    maxOutboundImageBytes: 0,
  })
  assert.equal(out.images.length, 1)
  assert.equal(out.imagesDropped, 1)
})

test('可编辑请求包：改过的文本仍要过凭据闸门（编辑不等于豁免）', () => {
  const blocked = applyEditedPayload('token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', {
    secretPolicy: 'block',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
  })
  assert.equal(blocked.blocked, true, '改稿里命中高置信凭据必须整包拦截')

  const masked = applyEditedPayload('token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', {
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
  })
  assert.equal(masked.blocked, false)
  assert.ok(!masked.text.includes('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'), '改稿也必须打码')
})

test('可编辑请求包：空文本按拦截处理（不能发一份空的）', () => {
  assert.equal(applyEditedPayload('   ', { secretPolicy: 'mask' }).blocked, true)
  assert.equal(applyEditedPayload('', { secretPolicy: 'mask' }).blocked, true)
})

test('可编辑请求包：被截断时必须留痕（不能无声切掉用户改稿的尾部）', () => {
  const long = 'a'.repeat(5000)
  const out = applyEditedPayload(long, {
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 1000,
  })
  assert.equal(out.blocked, false)
  assert.equal(out.truncated, true, '截断必须被报告出来')
  assert.ok(out.text.includes('cut off here'), '正文里要有截断标记')
  assert.ok(out.text.length < long.length + 200, '超长的部分确实被切掉了')

  // 没超限时：没有标记，也没截断。
  const ok = applyEditedPayload('短稿', {
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 1000,
  })
  assert.equal(ok.truncated, false)
  assert.ok(!ok.text.includes('cut off here'))
})

test('输入侧截断可见性：顾问必须知道自己看到的是残缺内容', () => {
  // 一条超长消息（超过单条 24KB 上限）。
  const huge = 'x'.repeat(30000)
  const out = prepareAdvisorOutbound([
    { role: 'user', content: '短问题' },
    { role: 'assistant', content: huge },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    privacyTier: 'full',
  })
  assert.equal(out.blocked, false)
  assert.ok(out.clippedMessages >= 1, '被截的条数必须计数')
  assert.ok(out.payloadText.includes('were cut off at a per-message size limit'), '载荷头部要有截断声明')
  // 没被截时不声明。
  const clean = prepareAdvisorOutbound([{ role: 'user', content: '短问题' }], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    privacyTier: 'full',
  })
  assert.equal(clean.clippedMessages, 0)
  assert.ok(!clean.payloadText.includes('were cut off at a per-message size limit'))
})

test('截断计数只统计保留的消息：正文与参数去重，排除整条省略和字面标记', () => {
  const options = { phase: 'plan', maxConversationBytes: 120000 }
  const both = { role: 'tool', name: 'read', content: '文'.repeat(9000), args: 'a'.repeat(2100) }
  const kept = prepareAdvisorOutbound([both], options)
  assert.equal(kept.clippedMessages, 1)
  assert.match(kept.payloadText, /\[1 message\(s\).*were cut off/)
  const omitted = prepareAdvisorOutbound([both, { role: 'user', human: true, content: '问题' }],
    { ...options, maxConversationBytes: 1500 })
  assert.equal(omitted.omittedMessages, 1)
  assert.equal(omitted.clippedMessages, 0)
  assert.doesNotMatch(omitted.payloadText, /were cut off/)
  const literal = prepareAdvisorOutbound([{ ...both, content: '短', args: '…[truncated]' }], options)
  assert.equal(literal.clippedMessages, 0)
  const overByOne = prepareAdvisorOutbound([{ role: 'assistant', content: 'a'.repeat(24001) }], options)
  assert.equal(overByOne.clippedMessages, 1)
})

test('截断计数包含预算裁短的单个锚点，即使没有整条省略', () => {
  const out = prepareAdvisorOutbound([{ role: 'user', human: true, content: '题'.repeat(2000) }],
    { phase: 'plan', maxConversationBytes: 1500 })
  assert.equal(out.clippedMessages, 1)
  assert.equal(out.omittedMessages, 0)
  assert.equal(out.trim.truncated, true)
  assert.match(out.payloadText, /\[1 message\(s\).*were cut off/)
})

test('截断计数覆盖 compact 正文与仅参数缩短，单列压缩子集并排除窗口省略', () => {
  const tool = { role: 'tool', name: 'read', content: '短' }
  const messages = [
    { ...tool, content: '文'.repeat(9000) }, { ...tool, args: 'a'.repeat(500) },
    { ...tool, content: '文'.repeat(500) }, tool, tool,
  ]
  const options = { phase: 'plan', contextMode: 'compact', maxConversationBytes: 120000 }
  const out = prepareAdvisorOutbound(messages, options)
  assert.equal(out.clippedMessages, 3)
  assert.equal(out.compactedMessages, 3)
  assert.match(out.payloadText, /\[3 message\(s\).*were cut off/)
  const small = prepareAdvisorOutbound(messages, { ...options, maxConversationBytes: 1000 })
  assert.equal(small.omittedMessages, 3)
  assert.equal(small.clippedMessages, 0)
  assert.equal(small.compactedMessages, 0)
  const full = prepareAdvisorOutbound(messages, { ...options, contextMode: 'full' })
  assert.equal(full.clippedMessages, 1)
  assert.equal(full.compactedMessages, 0)
})

test('输入侧截断可见性：整段省略的条数也有出口（omitted 透传）', () => {
  const messages = []
  for (let i = 0; i < 40; i += 1) {
    messages.push({ role: 'assistant', content: `第 ${i} 条消息，内容足够长以便占用预算空间。`.repeat(40) })
  }
  messages.unshift({ role: 'user', content: '最初的任务' })
  messages.push({ role: 'user', content: '最新的诉求' })
  const out = prepareAdvisorOutbound(messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 20000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    privacyTier: 'full',
  })
  assert.equal(out.blocked, false)
  assert.ok(out.omittedMessages > 0, '被整段丢弃的条数必须计数')
  assert.ok(out.payloadText.includes('earlier message(s) omitted'), '载荷里要有省略声明')
})

test('确认卡片：第一问手输文字仍然是不确认（与旧版语义逐字一致）', async () => {
  const asked = []
  const ctx = {
    userQuestions: {
      async ask(request) {
        asked.push(request)
        return {
          answers: [{
            id: CONFIRM_QUESTION_ID,
            selected: [],
            custom: '我想先看看，别发',
          }],
        }
      },
    },
  }
  const result = await requestConsent(ctx, {
    agent: {},
    signal: new AbortController().signal,
    route: { provider: 'p', model: 'm', bytes: 10, imageCount: 0 },
    previewText: 'preview',
  })
  assert.equal(result.confirmed, false)
  assert.equal(result.reason, 'custom_answer')
  assert.equal(result.editedText, undefined)
  // 第一问的选项没有被悄悄改掉。
  assert.equal(asked[0].questions[0].options[0].label, '发送这一次')
})

test('确认卡片：第二问的自由文本才是改过的请求包', async () => {
  const ctx = {
    userQuestions: {
      async ask() {
        return {
          answers: [
            { id: CONFIRM_QUESTION_ID, selected: ['发送这一次'] },
            { id: EDIT_QUESTION_ID, selected: [], custom: '改过的请求包' },
          ],
        }
      },
    },
  }
  const result = await requestConsent(ctx, {
    agent: {},
    signal: new AbortController().signal,
    route: { provider: 'p', model: 'm', bytes: 10, imageCount: 0 },
    previewText: 'preview',
  })
  assert.equal(result.confirmed, true)
  assert.equal(result.editedText, '改过的请求包')
})

test('确认卡片：第二问跳过或选「不改」都按原样发', async () => {
  const shapes = [
    { id: EDIT_QUESTION_ID, selected: [] },
    { id: EDIT_QUESTION_ID, selected: [EDIT_KEEP_LABEL] },
  ]
  for (const edit of shapes) {
    const ctx = {
      userQuestions: {
        async ask() {
          return {
            answers: [
              { id: CONFIRM_QUESTION_ID, selected: ['发送这一次'] },
              edit,
            ],
          }
        },
      },
    }
    const result = await requestConsent(ctx, {
      agent: {},
      signal: new AbortController().signal,
      route: { provider: 'p', model: 'm', bytes: 10, imageCount: 0 },
      previewText: 'preview',
    })
    assert.equal(result.confirmed, true)
    assert.equal(result.editedText, undefined, '不改就等于没有改稿')
  }
})

test('确认卡片：被丢掉的图片在提问文案里看得见', async () => {
  const asked = []
  const ctx = {
    userQuestions: {
      async ask(request) {
        asked.push(request)
        return { answers: [{ id: CONFIRM_QUESTION_ID, selected: ['发送这一次'] }] }
      },
    },
  }
  await requestConsent(ctx, {
    agent: {},
    signal: new AbortController().signal,
    route: { provider: 'p', model: 'm', bytes: 10, imageCount: 3, imagesDropped: 2 },
    previewText: 'preview',
  })
  const question = asked[0].questions[0].question
  assert.ok(question.includes('含 3 张图片'))
  assert.ok(question.includes('另有 2 张因超出张数或体积上限未发送'))
})

test('配置归一化：隐私档位写坏了就当 full（不悄悄少发内容）', () => {
  assert.equal(normalizeConfig({ privacyTier: 'summary' }).config.privacyTier, 'summary')
  assert.equal(normalizeConfig({ privacyTier: 'full' }).config.privacyTier, 'full')
  assert.equal(normalizeConfig({ privacyTier: 'nonsense' }).config.privacyTier, 'full')
  assert.equal(normalizeConfig({}).config.privacyTier, 'full')
})

test('配置归一化：图片上限的数字与数字串都生效，非法值回落默认', () => {
  assert.equal(normalizeConfig({ maxOutboundImages: 8 }).config.maxOutboundImages, 8)
  assert.equal(normalizeConfig({ maxOutboundImages: '8' }).config.maxOutboundImages, 8)
  assert.equal(normalizeConfig({ maxOutboundImages: 0 }).config.maxOutboundImages, 0, '0 表示不限')
  assert.equal(normalizeConfig({ maxOutboundImages: -3 }).config.maxOutboundImages, 4)
  assert.equal(normalizeConfig({ maxOutboundImageBytes: 262144 }).config.maxOutboundImageBytes, 262144)
  assert.equal(normalizeConfig({ maxOutboundImageBytes: '262144' }).config.maxOutboundImageBytes, 262144)
  assert.equal(normalizeConfig({ maxOutboundImageBytes: 0 }).config.maxOutboundImageBytes, 1048576)
  assert.equal(normalizeConfig({ maxOutboundImageBytes: 'abc' }).config.maxOutboundImageBytes, 1048576)
})
