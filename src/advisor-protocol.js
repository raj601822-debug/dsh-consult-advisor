/**
 * 顾问输出协议（纯函数）。
 *
 * 对齐 MiniMax：顾问回的是**三段式散文建议**，不是 JSON。
 * 因此这里不做字段校验，只做三件事：
 *   1. 去掉偶发的代码围栏；
 *   2. 截断到字节上限（MiniMax 的行为也是"写到上限就返回已写部分并注明被截断"）；
 *   3. 标记是否像"一切正常"的一句话收尾。
 */

/** 顾问正文返回上限（字节）。约 300 词的建议远小于这个值。 */
export const MAX_BODY_BYTES = 16384

/** 判定"一切正常"的短语（用于 verdict 归类，不改变正文）。 */
const ON_TRACK_PATTERNS = [
  /\ball (?:the )?requirements? (?:are|is) met\b/i,
  /\beverything (?:is|looks) (?:on track|correct|complete|fine)\b/i,
  /\bnothing (?:to flag|to report|further to check)\b/i,
  /\bno issues? (?:found|to report)\b/i,
  /\bon track\b/i,
  /\bno gaps?\b/i,
]

/** 判定"证据不足"的短语。 */
const INSUFFICIENT_PATTERNS = [
  /\b(?:cannot|can't|unable to) (?:judge|assess|tell|verify)\b/i,
  /\bnot enough (?:information|evidence|context)\b/i,
  /\binsufficient (?:information|evidence|context)\b/i,
  /\bno (?:tool results?|evidence) (?:is |are )?(?:visible|available)\b/i,
]

/**
 * 去掉包裹整段正文的代码围栏（顾问偶尔会把建议包在 ``` 里）。
 * @param {string} text 原文。
 * @returns {string} 清理后的文本。
 */
function stripFence(text) {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```')) return trimmed
  const withoutOpen = trimmed.replace(/^```[A-Za-z0-9_-]*\s*\n?/, '')
  return withoutOpen.replace(/\n?```\s*$/, '').trim()
}

/**
 * 按 UTF-8 字节截断，保留已写部分并注明被截断。
 * @param {string} text 文本。
 * @param {number} maxBytes 上限。
 * @returns {{text: string, truncated: boolean}} 结果。
 */
function clipToBytes(text, maxBytes) {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return { text, truncated: false }
  let cut = text
  while (Buffer.byteLength(cut, 'utf8') > maxBytes && cut.length > 0) cut = cut.slice(0, -1)
  return { text: `${cut}\n\n[The advice reached the advisor model's output limit and was cut off here.]`, truncated: true }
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
  if (ON_TRACK_PATTERNS.some(pattern => pattern.test(head))) return 'on_track'
  return 'issues_found'
}
