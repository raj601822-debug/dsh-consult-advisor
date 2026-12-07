/**
 * 会话重建（纯函数）。
 *
 * MiniMax 顾问拿到的是**完整对话**（含工具结果、图片），而不是本轮摘要。
 * 这里把宿主事件流重建成标准 messages 数组，并按顾问模型的上下文窗口裁剪：
 * 超窗时保留系统提示、第一条消息（原始任务）与最近的消息，中间用省略标记
 * 说明"这里漏了什么"——与 MiniMax 的行为一致。
 */

/** 一条消息最多保留的文本字节（单条超长时截断，避免一条日志吃掉整个窗口）。 */
const MAX_MESSAGE_BYTES = 24_000

/** 省略标记。 */
export const OMITTED_MARKER = '[…earlier messages omitted to fit the advisor context window…]'

/**
 * 把内容块数组压成纯文本；图片保留为可转发的块。
 * @param {readonly object[]} blocks 内容块。
 * @returns {{text: string, images: object[]}} 文本与图片块。
 */
export function splitBlocks(blocks) {
  if (!Array.isArray(blocks)) return { text: '', images: [] }
  const parts = []
  const images = []
  for (const block of blocks) {
    if (block === null || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') {
      if (block.text.length > 0) parts.push(block.text)
      continue
    }
    if (block.type === 'image') {
      if (block.offloaded !== true) {
        images.push(block)
        parts.push('[image]')
      } else {
        parts.push('[image (offloaded)]')
      }
      continue
    }
    if (block.type === 'file') {
      parts.push('[file attachment]')
      continue
    }
  }
  return { text: parts.join('\n'), images }
}

/**
 * 按 UTF-8 字节截断单条消息，保留头部。
 * @param {string} text 文本。
 * @param {number} maxBytes 上限。
 * @returns {{text: string, truncated: boolean}} 结果。
 */
function clip(text, maxBytes = MAX_MESSAGE_BYTES) {
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes <= maxBytes) return { text, truncated: false }
  let cut = text
  while (Buffer.byteLength(cut, 'utf8') > maxBytes && cut.length > 0) cut = cut.slice(0, -1)
  return { text: `${cut}\n[…truncated…]`, truncated: true }
}

/**
 * 从会话事件重建完整对话。
 *
 * 顺序与角色对齐宿主真实历史：用户消息、助手正文、工具调用与工具结果。
 * 推理、系统提示、压缩摘要不进入对话。
 * @param {readonly {type: string, seq: number, data: any}[]} events 会话事件（按 seq 递增）。
 * @returns {{messages: object[], userMessages: string[], toolResultCount: number}} 重建结果。
 */
export function buildConversation(events) {
  const messages = []
  const userMessages = []
  let toolResultCount = 0
  if (!Array.isArray(events)) return { messages, userMessages, toolResultCount }

  // 工具调用名按 callId 索引，用于给工具结果加标签（顾问需要知道"这是哪个工具的输出"）。
  const callNames = new Map()
  for (const event of events) {
    if (event.type === 'tool/call' && typeof event.data?.callId === 'string') {
      callNames.set(event.data.callId, event.data.name)
    }
  }

  for (const event of events) {
    if (event.type === 'user/message') {
      const message = event.data
      if (message?.source?.kind !== 'user') continue
      const { text, images } = splitBlocks(message.content)
      if (text.trim().length === 0 && images.length === 0) continue
      const clipped = clip(text)
      userMessages.push(clipped.text)
      messages.push({
        role: 'user',
        content: clipped.text,
        ...(images.length > 0 ? { images } : {}),
      })
      continue
    }
    if (event.type === 'assistant/message') {
      const message = event.data?.message
      const { text } = splitBlocks(message?.content)
      if (text.trim().length === 0) continue
      messages.push({ role: 'assistant', content: clip(text).text })
      continue
    }
    if (event.type === 'tool/result') {
      const message = event.data?.message
      const callId = message?.source?.callId
      if (message?.source?.kind !== 'tool') continue
      const name = callNames.get(callId) ?? 'tool'
      const { text, images } = splitBlocks(message.content)
      if (text.trim().length === 0 && images.length === 0) continue
      toolResultCount += 1
      messages.push({
        role: 'tool',
        name,
        content: clip(text).text,
        isError: message.isError === true,
        ...(images.length > 0 ? { images } : {}),
      })
    }
  }
  return { messages, userMessages, toolResultCount }
}

/**
 * 按顾问上下文窗口裁剪对话。
 *
 * 超窗时：保留第一条用户消息（原始任务）与最近的若干条，中间插入省略标记。
 * @param {object[]} messages 完整对话。
 * @param {number} maxBytes 字节预算。
 * @returns {{messages: object[], omitted: number, truncated: boolean}} 裁剪结果。
 */
export function trimConversation(messages, maxBytes) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: [], omitted: 0, truncated: false, images: [] }
  }
  const collectImages = list => list.flatMap(message => (Array.isArray(message.images) ? message.images : []))
  const size = list => list.reduce((sum, message) => sum + Buffer.byteLength(String(message.content ?? ''), 'utf8') + 64, 0)
  if (size(messages) <= maxBytes) return { messages, omitted: 0, truncated: false, images: collectImages(messages) }

  // 先保住第一条用户消息（原始任务），再从尾部往前装最近的若干条。
  const firstUserIndex = messages.findIndex(message => message.role === 'user')
  const head = firstUserIndex >= 0 ? [messages[firstUserIndex]] : []
  const headBytes = size(head)
  const markerBytes = Buffer.byteLength(OMITTED_MARKER, 'utf8') + 64
  const budget = Math.max(maxBytes - headBytes - markerBytes, 0)

  const tail = []
  let used = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (i === firstUserIndex) continue
    const message = messages[i]
    const cost = Buffer.byteLength(String(message.content ?? ''), 'utf8') + 64
    if (used + cost > budget) break
    tail.unshift(message)
    used += cost
  }
  const omitted = messages.length - head.length - tail.length
  const result = [...head]
  if (omitted > 0) result.push({ role: 'user', content: OMITTED_MARKER })
  result.push(...tail)
  return { messages: result, omitted, truncated: omitted > 0, images: collectImages(result) }
}

const COMPACT_TOOL_KEEP = new Set([
  'write', 'edit', 'apply_patch', 'patch', 'bash', 'pwsh', 'shell', 'terminal', 'run_command', 'write_file', 'edit_file',
])
const COMPACT_READ_PREVIEW_BYTES = 1200

/**
 * 精简模式上下文压缩（参考 consult-llm 的增量聚焦思路）：
 * 保留全部用户消息、助手正文、失败与变更/命令类工具结果，以及最近 2 条工具结果；
 * 更早的只读类大段文件输出压缩为简短预览。
 * @param {object[]} messages 完整对话。
 * @returns {object[]} 压缩后的对话。
 */
export function compactConversation(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return []
  const toolIndices = []
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i]?.role === 'tool') toolIndices.push(i)
  }
  const recentTools = new Set(toolIndices.slice(-2))
  return messages.map((message, index) => {
    if (message?.role !== 'tool') return message
    if (message.isError === true || recentTools.has(index)) return message
    const toolName = String(message.name ?? '').toLowerCase()
    if (COMPACT_TOOL_KEEP.has(toolName)) return message
    const raw = String(message.content ?? '')
    if (Buffer.byteLength(raw, 'utf8') <= COMPACT_READ_PREVIEW_BYTES) return message
    const preview = clip(raw, COMPACT_READ_PREVIEW_BYTES).text
    return {
      ...message,
      content: `${preview}\n[earlier ${message.name ?? 'tool'} output compacted]`,
    }
  })
}
