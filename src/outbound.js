/**
 * 共享顾问外发管线（供 `src/tool.js` 与 `src/proactive.js` 共用）。
 *
 * 统一负责：
 *   1. 读取跨轮会话事件快照（优先 `sessionQuery.observeSession`，回退 `runtime.observeTurn`）；
 *   2. 精简压缩（compact）、高置信凭据扫描（含 tool args）、脱敏（scrub + mask）；
 *   3. 窗口裁剪与顾问消息渲染（含 tool call 参数与字数软约束）。
 */

import {
  MAX_MESSAGE_BYTES,
  MAX_TOOL_ARGS_BYTES,
  clipMessageText,
  compactConversation,
  formatToolArgs,
  parseToolArgs,
  trimConversation,
} from './conversation.js'
import { advisorBrevityHint } from './policy.js'
import {
  maskSecrets,
  sanitizeStructuredValue,
  sanitizeText,
  scanHighConfidenceSecrets,
  scanStructuredSecrets,
  snapshotStructuredArgs,
} from './redaction.js'

/**
 * 读取当前会话事件快照（优先宿主 `sessionQuery`，并确保租约释放）。
 * @param {object} ctx 宿主上下文。
 * @param {object} runtime 插件运行时状态。
 * @param {object} session 会话对象。
 * @param {AbortSignal} [signal] 取消信号。
 * @param {(session: object) => object} [observeTurn] 测试注入的自定义读取器。
 * @returns {Promise<{events: object[], overflow: boolean, turn: unknown}>} 事件快照。
 */
export async function readSessionSnapshot(ctx, runtime, session, signal, observeTurn) {
  if (typeof observeTurn === 'function') return observeTurn(session)
  const sessionQuery = typeof ctx?.get === 'function' ? ctx.get('sessionQuery') : undefined
  if (typeof sessionQuery?.observeSession === 'function' && typeof session?.id === 'string') {
    const observation = await sessionQuery.observeSession(session.id, { projectionMode: 'none', signal })
    try {
      const events = Array.isArray(observation?.events) ? [...observation.events] : []
      let turn
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (events[i]?.type === 'turn/start' && events[i]?.data?.turn !== undefined) {
          turn = events[i].data.turn
          break
        }
      }
      return { events, overflow: false, turn }
    } finally {
      if (typeof observation?.[Symbol.dispose] === 'function') observation[Symbol.dispose]()
      else if (typeof observation?.dispose === 'function') observation.dispose()
    }
  }
  return runtime.observeTurn(session)
}

/**
 * 把裁剪后的对话渲染成一条顾问消息。
 * @param {{messages: object[], omitted: number}} trim 裁剪结果。
 * @param {string} phase 阶段。
 * @param {string} [note=''] 可选的 focus 或巡检说明。
 * @param {{maxOutputTokens?: number, advisorMode?: string}} [options] 渲染选项。
 * @returns {string} 发送正文。
 */
export function renderConversation(trim, phase, note = '', options = {}) {
  const lines = []
  lines.push(`[Review phase: ${phase}]`)
  if (trim.omitted > 0) {
    lines.push(`[${trim.omitted} earlier message(s) omitted to fit the context window]`)
  }
  lines.push('')
  for (const message of trim.messages) {
    if (message.role === 'user') {
      lines.push(`### User\n${message.content}`)
    } else if (message.role === 'assistant') {
      lines.push(`### Assistant\n${message.content}`)
    } else if (message.role === 'notice') {
      // 运行时事件（定时唤醒、Webhook、团队消息…）：明确标出它不是用户的话，
      // 免得顾问把「调度器叫醒的」当成用户的新要求。
      lines.push(`### Runtime notice (${message.name ?? 'runtime'})\n${message.content}`)
    } else {
      const header = `### Tool result (${message.name ?? 'tool'}${message.isError === true ? ', failed' : ''})`
      const parts = [header]
      if (typeof message.args === 'string' && message.args.length > 0) {
        parts.push(`Args: ${message.args}`)
      }
      if (typeof message.content === 'string' && message.content.length > 0) {
        parts.push(message.content)
      }
      lines.push(parts.join('\n'))
    }
    lines.push('')
  }
  if (note.length > 0) lines.push(note.trim())
  if (typeof options?.maxOutputTokens === 'number') {
    lines.push('')
    lines.push(advisorBrevityHint(options.maxOutputTokens, options.advisorMode))
  }
  return lines.join('\n')
}

/**
 * 统一构造发往顾问模型的安全外发载荷。
 *
 * 会同时对 `message.content` 与 `message.args`（工具调用参数）执行凭据扫描与脱敏，
 * 防止敏感路径、密钥或令牌经由工具入参绕过外发闸门。
 * @param {object[]} messages 重建后的完整对话。
 * @param {{
 *   contextMode: 'full'|'compact',
 *   secretPolicy: 'mask'|'block',
 *   redactBeforeSend: boolean,
 *   maxConversationBytes: number,
 *   maxOutputTokens: number,
 *   phase: string,
 *   advisorMode: 'review'|'breakthrough'|'probe',
 *   focusText?: string,
 *   note?: string,
 * }} options 外发选项。
 * @returns {{blocked: true}|{blocked: false, trim: object, images: object[], payloadText: string}} 外发载荷。
 */
function resolveStructuredArgs(message) {
  if (message?.argsData !== undefined) return message.argsData
  if (typeof message?.rawArgsText === 'string' && message.rawArgsText.length > 0) {
    return parseToolArgs(message.rawArgsText)
  }
  if (typeof message?.args === 'string' && message.args.length > 0) return parseToolArgs(message.args)
  return undefined
}

function resolveRawArgsString(message) {
  if (typeof message?.rawArgsText === 'string' && message.rawArgsText.length > 0) return message.rawArgsText
  if (typeof message?.args === 'string' && message.args.length > 0) return message.args
  return ''
}

export function prepareAdvisorOutbound(messages, options) {
  // 先对每条消息的完整未截断原文与结构化参数做一次性纯数据快照：
  // 1. 消除 buildConversation 预截断（24KB/2KB）造成的跨边界半截凭据；
  // 2. 丢弃自有/继承 toJSON 与函数叶子，且避免带副作用 getter 在扫描与脱敏两次读取间产生 TOCTOU。
  const prepared = messages.map(message => {
    const fullContent = typeof message?.rawContent === 'string'
      ? message.rawContent
      : String(message?.content ?? '')
    const structured = resolveStructuredArgs(message)
    const argsSnapshot = structured !== undefined ? snapshotStructuredArgs(structured) : undefined
    const rawArgsString = argsSnapshot === undefined ? resolveRawArgsString(message) : ''
    return { message, fullContent, argsSnapshot, rawArgsString }
  })

  // 顺序固定为：先对完整原文与纯数据参数快照做 block 扫描与脱敏，再执行单条 24KB/2KB 截断、compact 与窗口裁剪。
  if (options.secretPolicy === 'block') {
    for (const entry of prepared) {
      if (scanHighConfidenceSecrets(entry.fullContent).length > 0) {
        return { blocked: true }
      }
      if (entry.argsSnapshot !== undefined) {
        if (scanStructuredSecrets(entry.argsSnapshot).length > 0) return { blocked: true }
      } else if (entry.rawArgsString.length > 0
        && scanHighConfidenceSecrets(entry.rawArgsString).length > 0) {
        return { blocked: true }
      }
    }
    if (typeof options.note === 'string' && options.note.length > 0
      && scanHighConfidenceSecrets(options.note).length > 0) {
      return { blocked: true }
    }
    if (typeof options.focusText === 'string' && options.focusText.length > 0
      && scanHighConfidenceSecrets(options.focusText).length > 0) {
      return { blocked: true }
    }
  }
  // 凭据打码始终生效（由 secretPolicy 管辖），不受 redactBeforeSend（身份/路径脱敏）影响；
  // 且顺序固定为「先凭据打码、再身份脱敏、最后按字节上限裁剪」。
  const sanitizeOpts = { mask: true, scrub: options.redactBeforeSend === true }
  const sanitized = []
  for (const { message, fullContent, argsSnapshot, rawArgsString } of prepared) {
    const {
      args: _args,
      argsData: _argsData,
      rawArgsText: _rawArgsText,
      rawContent: _rawContent,
      argsMaxBytes,
      ...rest
    } = message
    const effectiveArgsMaxBytes = typeof argsMaxBytes === 'number' ? argsMaxBytes : MAX_TOOL_ARGS_BYTES
    let nextArgs
    if (argsSnapshot !== undefined) {
      const cleaned = sanitizeStructuredValue(argsSnapshot, {
        ...sanitizeOpts,
        maxStringBytes: effectiveArgsMaxBytes + 1024,
      })
      nextArgs = formatToolArgs(cleaned, typeof argsMaxBytes === 'number' ? argsMaxBytes : undefined)
    } else if (rawArgsString.length > 0) {
      const cleanedRawArgs = sanitizeText(rawArgsString, sanitizeOpts)
      nextArgs = formatToolArgs(cleanedRawArgs, effectiveArgsMaxBytes)
    }
    // 纵深防线：序列化后的最终 Args 文本复扫/复打码，防止任何序列化边缘形态残余高置信凭据。
    if (typeof nextArgs === 'string' && nextArgs.length > 0) {
      if (options.secretPolicy === 'block' && scanHighConfidenceSecrets(nextArgs).length > 0) {
        return { blocked: true }
      }
      nextArgs = maskSecrets(nextArgs)
    }
    const cleanedContent = sanitizeText(fullContent, sanitizeOpts)
    const clippedContent = clipMessageText(cleanedContent, MAX_MESSAGE_BYTES)
    sanitized.push({
      ...rest,
      ...(typeof nextArgs === 'string' && nextArgs.length > 0 ? { args: nextArgs } : {}),
      content: clippedContent,
    })
  }
  const scoped = options.contextMode === 'compact' ? compactConversation(sanitized) : sanitized
  const trim = trimConversation(scoped, options.maxConversationBytes)
  let note = typeof options.note === 'string' && options.note.length > 0
    ? sanitizeText(options.note, sanitizeOpts)
    : ''
  if (note === '' && typeof options.focusText === 'string' && options.focusText.length > 0) {
    const safeFocus = sanitizeText(options.focusText, sanitizeOpts)
    note = `\n\n[The other model asked you to look at: ${safeFocus}]`
  }
  const payloadText = renderConversation(trim, options.phase, note, {
    maxOutputTokens: options.maxOutputTokens,
    advisorMode: options.advisorMode,
  })
  return { blocked: false, trim, images: trim.images ?? [], payloadText }
}
