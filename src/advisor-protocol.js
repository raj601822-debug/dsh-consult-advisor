/**
 * 顾问输出协议（纯函数）。
 *
 * 对齐 MiniMax：顾问回的是**三段式散文建议**，不是 JSON。
 * 因此这里不做字段校验，只做三件事：
 *   1. 去掉偶发的代码围栏；
 *   2. 截断到字节上限（MiniMax 的行为也是"写到上限就返回已写部分并注明被截断"）；
 *   3. 标记是否像"一切正常"的一句话收尾。
 */

import { cutToBytes } from './redaction.js'

/** 顾问正文返回上限（字节）。约 300 词的建议远小于这个值。 */
export const MAX_BODY_BYTES = 16384

/** 判定"一切正常"的短语（中英双语，用于 verdict 归类，不改变正文）。 */
const ON_TRACK_PATTERNS = [
  /\ball (?:the )?requirements? (?:are|is) met\b/i,
  /\beverything (?:is|looks) (?:on track|correct|complete|fine)\b/i,
  /\bnothing (?:to flag|to report|further to check)\b/i,
  /\bno issues? (?:found|to report)\b/i,
  /\bon track\b/i,
  /\bno gaps?\b/i,
  /(?:一切正常|整体正常|没有发现(?:明显)?(?:问题|风险)|未发现(?:明显)?(?:问题|风险)|无(?:明显)?风险|没有需要(?:补充|修改|指出)的(?:问题|风险)|所有需求(?:均)?已满足|无需(?:额外)?修改)/,
]

/** 判定正文中带有明确风险或反驳信号（避免“前半句正常、后半句提风险”误判为 on_track）。 */
const ISSUE_OVERRIDE_PATTERNS = [
  /(?:^|\n)\s*2\.\s*(?:Risks?|风险)/i,
  /(?:但是|不过|存在(?:以下|如下)?(?:风险|问题)|需要(?:修复|修正|修改|排查))/,
]

/** 判定"证据不足"的短语（中英双语）。 */
const INSUFFICIENT_PATTERNS = [
  /\b(?:cannot|can't|unable to) (?:judge|assess|tell|verify)\b/i,
  /\bnot enough (?:information|evidence|context)\b/i,
  /\binsufficient (?:information|evidence|context)\b/i,
  /\bno (?:tool results?|evidence) (?:is |are )?(?:visible|available)\b/i,
  /(?:无法判断|难以判断|无法评估|无法验证|信息不足|证据不足|上下文不足|看不到(?:任何)?(?:工具结果|测试输出|日志|文件内容))/,
]

/**
 * 去掉包裹整段正文的外层代码围栏（顾问偶尔会把整份建议包在单个 ``` 里）。
 * 若正文内部包含多个独立代码块，则原样保留，不破坏内部代码块。
 * @param {string} text 原文。
 * @returns {string} 清理后的文本。
 */
function stripFence(text) {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) return trimmed
  const openMatch = /^```[A-Za-z0-9_-]*\s*\r?\n/.exec(trimmed)
  if (!openMatch) return trimmed
  const inner = trimmed.slice(openMatch[0].length, trimmed.length - 3)
  // 若中间还有闭合围栏，说明不是“单个外层围栏包整段”，保留原文以免撕裂正文里的代码块。
  if (/^```/m.test(inner)) return trimmed
  return inner.trim()
}

/**
 * 按 UTF-8 字节截断，保留已写部分并注明被截断。
 * @param {string} text 文本。
 * @param {number} maxBytes 上限。
 * @returns {{text: string, truncated: boolean}} 结果。
 */
function clipToBytes(text, maxBytes) {
  const cut = cutToBytes(text, maxBytes)
  if (!cut.truncated) return { text: cut.text, truncated: false }
  return { text: `${cut.text}\n\n[The advice reached the advisor model's output limit and was cut off here.]`, truncated: true }
}

/**
 * 解析顾问输出。
 *
 * 与 v2 的严格 JSON 校验不同：MiniMax 的顾问回散文，任何"看起来合理的一段建议"
 * 都应当被采用。这里只拒绝空输出。
 * @param {string} text 顾问正文。
 * @returns {{ok: boolean, reason?: string, text?: string, verdict?: string, truncated?: boolean}} 解析结果。
 */
export function parseAdvisorOutput(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, reason: 'empty_output' }
  }
  const body = stripFence(text)
  if (body.length === 0) return { ok: false, reason: 'empty_output' }

  const clipped = clipToBytes(body, MAX_BODY_BYTES)
  const verdict = classify(clipped.text)
  return {
    ok: true,
    text: clipped.text,
    verdict,
    truncated: clipped.truncated,
  }
}

/**
 * 从散文建议里归类一个粗略裁决，仅供工具结果展示；不改变建议正文。
 * @param {string} text 建议正文。
 * @returns {'on_track'|'issues_found'|'insufficient_evidence'} 裁决。
 */
function classify(text) {
  const head = text.slice(0, 2000)
  if (INSUFFICIENT_PATTERNS.some(pattern => pattern.test(head))) return 'insufficient_evidence'
  if (ON_TRACK_PATTERNS.some(pattern => pattern.test(head))
    && !ISSUE_OVERRIDE_PATTERNS.some(pattern => pattern.test(head))) {
    return 'on_track'
  }
  return 'issues_found'
}
