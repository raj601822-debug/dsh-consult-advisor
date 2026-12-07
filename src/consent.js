/**
 * 发送前的一次性确认。
 *
 * 复用宿主现有的提问界面：完整展示接收方、用途和将要发送的最终文本，
 * 只有用户明确选中"发送这一次"才继续；跳过、超时、手输、关闭都不算确认。
 */

import { createHash } from 'node:crypto'
import { isPhaseTimeout } from './runtime.js'
import { ADVISOR_POLICY } from './policy.js'

/** 确认按钮文案（模型与界面共用同一常量，避免两边不一致）。 */
export const CONFIRM_LABEL = '发送这一次'

/** 取消按钮文案。 */
export const CANCEL_LABEL = '不发送'

/**
 * 计算要发送文本的散列（用于把确认绑定到这一份字节）。
 * @param {string} text 最终发送文本。
 * @returns {string} sha256 十六进制散列。
 */
export function payloadHash(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * 构造确认预览。
 * @param {{provider: string, model: string, bytes: number, phase: string}} route 路由信息。
 * @param {string} previewText 最终发送文本。
 * @returns {string} 预览文本。
 */
export function buildPreview(route, previewText) {
  // Desktop renders detail as Markdown. Choose a fence longer than any run of
  // backticks, so literals/JSON escaping display as text rather than markup.
  const fenced = text => {
    const longest = [...text.matchAll(/`+/g)].reduce((n, [run]) => Math.max(n, run.length), 2)
    const fence = '`'.repeat(longest + 1)
    return `${fence}\n${text}\n${fence}`
  }
  const imageSuffix = typeof route.imageCount === 'number' && route.imageCount > 0
    ? `，另附 ${route.imageCount} 张图片`
    : ''
  return [
    `接收方：${route.provider} / ${route.model}`,
    '用途：独立复核；顾问仅给建议，无工具。以下为两条完整模型消息；传输封装和认证信息另由宿主管理。',
    `固定系统策略（${Buffer.byteLength(ADVISOR_POLICY)} 字节）`,
    fenced(ADVISOR_POLICY),
    `本轮对话（${route.bytes} 字节，UTF-8${imageSuffix}）`,
    fenced(previewText),
  ].join('\n\n')
}

/**
 * 发起一次确认。
 * @param {object} ctx 宿主上下文（用到 ctx.userQuestions）。
 * @param {{agent: object, signal: AbortSignal, route: object, previewText: string}} input 输入。
 * @returns {Promise<{confirmed: boolean, reason?: string}>} 确认结果。
 */
export async function requestConsent(ctx, input) {
  const { agent, signal, route, previewText } = input
  const detail = buildPreview(route, previewText)
  let answer
  try {
    answer = await ctx.userQuestions.ask({
      agent,
      signal,
      questions: [{
        id: 'consult-advisor-send',
        header: '确认发送',
        question: `把当前对话发送给顾问路由 ${route.provider}/${route.model}（${route.bytes} 字节${typeof route.imageCount === 'number' && route.imageCount > 0 ? `，含 ${route.imageCount} 张图片` : ''}），用于一次审阅。是否发送这一次？`,
        detail,
        options: [{ label: CONFIRM_LABEL }, { label: CANCEL_LABEL }],
      }],
    })
  } catch (error) {
    if (signal.aborted) {
      // 阶段超时与被新输入取代要分开报，两者对主模型的意义完全不同。
      return { confirmed: false, reason: isPhaseTimeout(signal.reason) ? 'confirmation_timeout' : 'cancelled' }
    }
    return { confirmed: false, reason: 'no_answerer' }
  }

  if (signal.aborted) return { confirmed: false, reason: isPhaseTimeout(signal.reason) ? 'confirmation_timeout' : 'cancelled' }
  const answers = Array.isArray(answer?.answers) ? answer.answers : []
  const item = answers.find(entry => entry.id === 'consult-advisor-send')
  if (item === undefined) return { confirmed: false, reason: 'no_answer' }
  const selected = Array.isArray(item.selected) ? item.selected : []
  const custom = typeof item.custom === 'string' ? item.custom.trim() : ''
  if (custom.length > 0) return { confirmed: false, reason: 'custom_answer' }
  if (selected.length !== 1 || selected[0] !== CONFIRM_LABEL) {
    return { confirmed: false, reason: 'not_selected' }
  }
  return { confirmed: true }
}
