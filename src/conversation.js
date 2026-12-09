/**
 * 会话重建（纯函数）。
 *
 * MiniMax 顾问拿到的是**完整对话**（含工具调用参数、工具结果、图片），而不是本轮摘要。
 * 这里把宿主事件流重建成标准 messages 数组，并按顾问模型的上下文窗口裁剪：
 * 超窗时保留系统提示、第一条消息（原始任务）与最近的消息，中间用省略标记
 * 说明"这里漏了什么"——与 MiniMax 的行为一致。
 */

import { cutToBytes } from './redaction.js'
import { ADVISOR_REVIEW_OPENING_TAG } from './review.js'

/** 一条消息最多保留的文本字节（单条超长时截断，避免一条日志吃掉整个窗口）。 */
const MAX_MESSAGE_BYTES = 24_000

/** 单条工具调用参数最多保留的字节（避免整文件写入参数撑爆窗口）。 */
const MAX_TOOL_ARGS_BYTES = 2_000

/** compact 模式下早期只读工具调用参数最多保留的字节。 */
const COMPACT_TOOL_ARGS_BYTES = 400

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
 * 按 UTF-8 字节截断单条消息，保留头部（O(1) UTF-8 边界对齐）。
 * @param {string} text 文本。
 * @param {number} maxBytes 上限。
 * @returns {{text: string, truncated: boolean}} 结果。
 */
function clip(text, maxBytes = MAX_MESSAGE_BYTES) {
  const cut = cutToBytes(text, maxBytes)
  if (!cut.truncated) return { text: cut.text, truncated: false }
  return { text: `${cut.text}\n[…truncated…]`, truncated: true }
}

/**
 * 把 `tool/call` 的调用参数归一化为紧凑文本；空对象 `{}` 或空值返回空串。
 * @param {unknown} rawArgs 原始 arguments 字段。
 * @param {number} [maxBytes=MAX_TOOL_ARGS_BYTES] 最大字节数。
 * @returns {string} 紧凑参数文本。
 */
export function formatToolArgs(rawArgs, maxBytes = MAX_TOOL_ARGS_BYTES) {
  if (rawArgs === undefined || rawArgs === null) return ''
  let normalized = ''
  if (typeof rawArgs === 'string') {
    const trimmed = rawArgs.trim()
    if (trimmed === '' || trimmed === '{}') return ''
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length === 0) {
        return ''
      }
      normalized = JSON.stringify(parsed)
    } catch {
      normalized = trimmed
    }
  } else if (typeof rawArgs === 'object') {
    if (!Array.isArray(rawArgs) && Object.keys(rawArgs).length === 0) return ''
    try {
      normalized = JSON.stringify(rawArgs)
    } catch {
      return ''
    }
  } else {
    normalized = String(rawArgs).trim()
  }
  if (normalized === '' || normalized === '{}') return ''
  const cut = cutToBytes(normalized, maxBytes)
  return cut.truncated ? `${cut.text}…[truncated]` : cut.text
}

/**
 * 从会话事件重建完整对话。
 *
 * 顺序与角色对齐宿主真实历史：用户消息、助手正文、工具调用参数与工具结果。
 * 推理、系统提示、压缩摘要不进入对话。
 * @param {readonly {type: string, seq: number, data: any}[]} events 会话事件（按 seq 递增）。
 * @returns {{messages: object[], userMessages: string[], toolResultCount: number}} 重建结果。
 */
export function buildConversation(events) {
  const messages = []
  const userMessages = []
  let toolResultCount = 0
  if (!Array.isArray(events)) return { messages, userMessages, toolResultCount }

  // 工具调用名与调用参数按 callId 索引，配对到对应的 tool/result。
  const callMeta = new Map()
  for (const event of events) {
    if (event.type === 'tool/call' && typeof event.data?.callId === 'string') {
      const args = formatToolArgs(event.data.arguments ?? event.data.args ?? event.data.input)
      callMeta.set(event.data.callId, {
        name: event.data.name,
        args,
      })
    }
  }

  for (const event of events) {
    if (event.type === 'user/message') {
      const message = event.data
      const kind = message?.source?.kind
      if (kind === 'plugin:consult-advisor') {
        const { text } = splitBlocks(message.content)
        if (text.trim().length > 0) {
          // 交付前审阅的建议用 <advisor-review> 标签包住（上游同款）：顾问看到自己
          // 之前的建议时，要能把它与「用户真话」分开。
          const isReview = text.trimStart().startsWith(ADVISOR_REVIEW_OPENING_TAG)
          messages.push({
            role: 'tool',
            name: isReview ? 'advisor_review' : 'consult_advisor',
            content: clip(text).text,
            isError: false,
          })
        }
        continue
      }
      if (kind !== 'user') continue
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
      const meta = callMeta.get(callId)
      const name = meta?.name ?? 'tool'
      const args = meta?.args ?? ''
      const { text, images } = splitBlocks(message.content)
      if (text.trim().length === 0 && images.length === 0 && args.length === 0) continue
      toolResultCount += 1
      messages.push({
        role: 'tool',
        name,
        ...(args.length > 0 ? { args } : {}),
        content: clip(text).text,
        isError: message.isError === true,
        ...(images.length > 0 ? { images } : {}),
      })
    }
  }
  return { messages, userMessages, toolResultCount }
}

function messageCost(message) {
  const contentBytes = Buffer.byteLength(String(message?.content ?? ''), 'utf8')
  const argsBytes = typeof message?.args === 'string' && message.args.length > 0
    ? Buffer.byteLength(message.args, 'utf8') + 16
    : 0
  return contentBytes + argsBytes + 64
}

/**
 * 按顾问上下文窗口裁剪对话。
 *
 * 超窗时：保留第一条用户消息（原始任务）与最近的若干条，中间插入省略标记。
 * @param {object[]} messages 完整对话。
 * @param {number} maxBytes 字节预算。
 * @returns {{messages: object[], omitted: number, truncated: boolean, images: object[]}} 裁剪结果。
 */
export function trimConversation(messages, maxBytes) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: [], omitted: 0, truncated: false, images: [] }
  }
  const collectImages = list => list.flatMap(message => (Array.isArray(message.images) ? message.images : []))
  const size = list => list.reduce((sum, message) => sum + messageCost(message), 0)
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
    const cost = messageCost(message)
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
 * 更早的只读类大段文件输出压缩为简短预览，同时保留调用参数摘要（路径/关键词等诊断线索）。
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
    const rawArgs = typeof message.args === 'string' ? message.args : ''
    const compactArgs = rawArgs.length > 0 && Buffer.byteLength(rawArgs, 'utf8') > COMPACT_TOOL_ARGS_BYTES
      ? `${cutToBytes(rawArgs, COMPACT_TOOL_ARGS_BYTES).text}…[truncated]`
      : rawArgs
    if (Buffer.byteLength(raw, 'utf8') <= COMPACT_READ_PREVIEW_BYTES) {
      return compactArgs !== rawArgs ? { ...message, args: compactArgs } : message
    }
    const preview = clip(raw, COMPACT_READ_PREVIEW_BYTES).text
    return {
      ...message,
      ...(compactArgs.length > 0 ? { args: compactArgs } : {}),
      content: `${preview}\n[earlier ${message.name ?? 'tool'} output compacted]`,
    }
  })
}
