/**
 * 共享顾问外发管线（供 `src/tool.js` 与 `src/proactive.js` 共用）。
 *
 * 统一负责：
 *   1. 读取跨轮会话事件快照（优先 `sessionQuery.observeSession`，回退 `runtime.observeTurn`）；
 *   2. 精简压缩（compact）、高置信凭据扫描（含 tool args）、脱敏（scrub + mask）；
 *   3. 窗口裁剪与顾问消息渲染（含 tool call 参数与字数软约束）。
 */

import {
  MAX_TOOL_ARGS_BYTES,
  compactConversation,
  formatToolArgs,
  parseToolArgs,
  trimConversation,
} from './conversation.js'
import { advisorBrevityHint } from './policy.js'
import {
  sanitizeStructuredValue,
  sanitizeText,
  scanHighConfidenceSecrets,
  scanStructuredSecrets,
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
  if (typeof message?.args === 'string' && message.args.length > 0) return parseToolArgs(message.args)
  return undefined
}

export function prepareAdvisorOutbound(messages, options) {
  const scoped = options.contextMode === 'compact' ? compactConversation(messages) : messages
  if (options.secretPolicy === 'block') {
    for (const message of scoped) {
      if (scanHighConfidenceSecrets(String(message?.content ?? '')).length > 0) {
        return { blocked: true }
      }
      const argsData = resolveStructuredArgs(message)
      if (argsData !== undefined) {
        if (scanStructuredSecrets(argsData).length > 0) return { blocked: true }
      } else if (typeof message?.args === 'string' && message.args.length > 0
        && scanHighConfidenceSecrets(message.args).length > 0) {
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
  // 且顺序固定为「先凭据打码、再身份脱敏」。
  const sanitizeOpts = { mask: true, scrub: options.redactBeforeSend === true }
  const sanitized = scoped.map(message => {
    const { args: _args, argsData: _argsData, argsMaxBytes, ...rest } = message
    const argsData = resolveStructuredArgs(message)
    const effectiveArgsMaxBytes = typeof argsMaxBytes === 'number' ? argsMaxBytes : MAX_TOOL_ARGS_BYTES
    let nextArgs
    if (argsData !== undefined) {
      const cleaned = sanitizeStructuredValue(argsData, {
        ...sanitizeOpts,
        maxStringBytes: effectiveArgsMaxBytes + 1024,
      })
      nextArgs = formatToolArgs(cleaned, typeof argsMaxBytes === 'number' ? argsMaxBytes : undefined)
    } else if (typeof message?.args === 'string' && message.args.length > 0) {
      nextArgs = sanitizeText(message.args, sanitizeOpts)
    }
    return {
      ...rest,
      ...(typeof nextArgs === 'string' && nextArgs.length > 0 ? { args: nextArgs } : {}),
      content: sanitizeText(String(message?.content ?? ''), sanitizeOpts),
    }
  })
  const trim = trimConversation(sanitized, options.maxConversationBytes)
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
