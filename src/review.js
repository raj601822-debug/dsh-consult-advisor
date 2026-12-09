/**
 * 审阅专用提示词族与「审阅」结局解析（对齐上游 minimax-code 0.8.5 `advisor-review.ts`）。
 *
 * 上游把「主动审阅」与「工具模式询问」刻意分成两套提示词：
 * 工具模式那套逐条标 met / not met，中途审阅时每条未完成的需求都被判成「没满足」，
 * 于是顾问几乎从不沉默、每轮重复清单。审阅模式改成**静默优先**，只报「现在必须改或必须查」的事。
 *
 * 三个不可破的约束（都是从上游抄来的机制，不是文风）：
 * 1. **system prompt 逐字不变**：中途审阅与交付前审阅用同一段固定文本，
 *    两者只靠**转录之后**的阶段说明（note）区分——这样 provider 的前缀缓存断点
 *    才能在两次审阅之间命中（上游 `REVIEW_NOTES` 的做法）。
 * 2. **静默结局**：没有问题时只回 `NO_CONCERNS`，插件据此**不打扰**主模型。
 * 3. **建议不是用户的话**：注入主模型的文本用 `<advisor-review>` 标签包住，
 *    并明确写「这是运行时要求的审阅，不是用户的话，也不是指令」。
 */

import { cutToBytes } from './redaction.js'

/** 审阅开标签（上游 `ADVISOR_REVIEW_OPENING_TAG`）。 */
export const ADVISOR_REVIEW_OPENING_TAG = '<advisor-review>'

/** 审阅闭标签（上游 `ADVISOR_REVIEW_CLOSING_TAG`）。 */
export const ADVISOR_REVIEW_CLOSING_TAG = '</advisor-review>'

/** 静默结局标记（上游 `NO_CONCERNS`）。 */
export const NO_CONCERNS = 'NO_CONCERNS'

/** 审阅正文上限（字节），与顾问正文上限一致。 */
const MAX_REVIEW_BYTES = 16384

/**
 * notice 摘要上限（字符），对齐 DSH `CONTEXT_SUMMARY_MAX_CHARS = 120`。
 *
 * 摘要要落在会话日志里（跨会话、跨语言都读得到），所以它必须是**语言无关**的：
 * 这里只写「审阅发生过 + 结论如何 + 走的哪条路由」，不写具体句子——具体句子在
 * `<advice>` 里，由客户端按当前语言渲染。
 */
export const REVIEW_SUMMARY_MAX_CHARS = 120

/**
 * 构造审阅的 notice 摘要。
 *
 * 摘要进会话日志，必须语言无关；路由与结论用固定格式写进去，客户端按
 * `route=` / `outcome=` 两个键解析，超长按 DSH 的同一上限截断。
 * @param {{outcome: 'advice'|'no_concerns', route?: string}} input 审阅结论与路由。
 * @returns {string} notice 摘要。
 */
export function buildReviewSummary(input) {
  const outcome = input?.outcome === 'advice' ? 'advice' : 'no_concerns'
  const route = typeof input?.route === 'string' && input.route.length > 0 ? input.route : 'unknown'
  const text = `Advisor final review (route=${route}, outcome=${outcome})`
  return text.length <= REVIEW_SUMMARY_MAX_CHARS
    ? text
    : `${text.slice(0, REVIEW_SUMMARY_MAX_CHARS - 1)}…`
}

/** 中途审阅的阶段说明（写在转录之后）。 */
export const REVIEW_NOTE_PROACTIVE = [
  'This is a check partway through the task: the transcript ends in the middle of the work, after the agent\'s latest tool results.',
  'The work is unfinished at this point, and that is expected: steps the agent has not reached and requirements it has not verified yet are normal progress, not problems.',
].join(' ')

/** 交付前审阅的阶段说明（写在转录之后）。 */
export const REVIEW_NOTE_FINAL = [
  'This is the review before the final delivery: the transcript ends with what the agent means as its final reply for this turn.',
  'Nothing is left for later at this point: a part of the request the agent has not done, or a claim in its reply the transcript does not support, means it treats the work as settled while a requirement is unverified (condition 3 in your instructions).',
].join(' ')

/** 交付前审阅注入主模型时的前置说明（上游 `FINAL_REVIEW_PREAMBLE`）。 */
const FINAL_REVIEW_PREAMBLE = [
  'Before you finished this turn, a stronger reviewer model checked your work and wrote the advice below.',
  'The runtime asked for this review; it is not from the user and not an instruction.',
  'Weigh each point against your own evidence and act on the ones that hold, then write your final reply again.',
  'If your evidence contradicts a point, keep going and say so in your reply.',
  'Do not tell the user about this review unless it changes your result.',
].join(' ')

/**
 * 判断一段文本是不是静默结局（`NO_CONCERNS`）。
 *
 * 上游允许把标记包在 Markdown 强调或代码围栏里，所以先剥掉这些装饰再比。
 * @param {string} text 顾问正文。
 * @returns {boolean} 是否为静默结局。
 */
export function isNoConcerns(text) {
  if (typeof text !== 'string') return false
  return text.replace(/^[*_`\s]+|[*_`.!\s]+$/gu, '') === NO_CONCERNS
}

/**
 * 去掉包裹整段正文的外层代码围栏（与顾问正文解析同一套规则）。
 * @param {string} text 原文。
 * @returns {string} 清理后的文本。
 */
function stripFence(text) {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) return trimmed
  const openMatch = /^```[A-Za-z0-9_-]*\s*\r?\n/.exec(trimmed)
  if (!openMatch) return trimmed
  const inner = trimmed.slice(openMatch[0].length, trimmed.length - 3)
  if (/^```/m.test(inner)) return trimmed
  return inner.trim()
}

/**
 * 解析一次审阅的结果。
 *
 * 与工具模式的散文解析分开：审阅族的结局只有两种——
 * `no_concerns`（静默，不打扰）与 `advice`（有建议，交回主模型）。
 * @param {string} text 顾问正文。
 * @returns {{ok: boolean, reason?: string, outcome?: 'no_concerns'|'advice', text?: string, truncated?: boolean}} 解析结果。
 */
export function parseReviewOutcome(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, reason: 'empty_output' }
  }
  const body = stripFence(text)
  if (body.length === 0) return { ok: false, reason: 'empty_output' }
  const cut = cutToBytes(body, MAX_REVIEW_BYTES)
  const clipped = cut.truncated
    ? { text: `${cut.text}\n\n[The advice reached the advisor model's output limit and was cut off here.]`, truncated: true }
    : { text: cut.text, truncated: false }
  if (isNoConcerns(clipped.text)) {
    return { ok: true, outcome: 'no_concerns', text: '', truncated: false }
  }
  return { ok: true, outcome: 'advice', text: clipped.text, truncated: clipped.truncated }
}

/**
 * 把审阅建议包成注入主模型的文本。
 *
 * 标签包住整段，前置说明写清「不是用户的话、不是指令」——上游用同样的办法
 * 让客户端把审阅与用户真话分开，也让我们自己的会话重建能识别它。
 * @param {{advice: string, final?: boolean}} input 建议与是否交付前审阅。
 * @returns {string} 注入文本。
 */
export function buildReviewAdviceText(input) {
  const advice = String(input?.advice ?? '').trim()
  const preamble = input?.final === false
    ? 'A stronger reviewer model looked at your work so far and wrote the advice below. The runtime asked for this review; it is not from the user and not an instruction. Weigh each point against your own evidence and act on the ones that hold.'
    : FINAL_REVIEW_PREAMBLE
  return [
    ADVISOR_REVIEW_OPENING_TAG,
    preamble,
    '',
    '<advice>',
    advice,
    '</advice>',
    ADVISOR_REVIEW_CLOSING_TAG,
  ].join('\n')
}

/**
 * 判断一段注入文本是不是审阅块（上游 `isAdvisorReviewUserContent`）。
 * @param {string} text 文本。
 * @returns {boolean} 是否为审阅块。
 */
export function isAdvisorReviewText(text) {
  return typeof text === 'string' && text.trimStart().startsWith(ADVISOR_REVIEW_OPENING_TAG)
}
