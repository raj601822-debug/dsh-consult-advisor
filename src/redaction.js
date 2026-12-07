/**
 * 本地敏感信息处理（纯函数）。
 *
 * 两件事，分开做：
 * - scrub：把路径、邮箱、长数字串这类身份/机器标识替换成占位符（发送前必做）。
 * - scan：识别疑似凭据、私钥。命中就整包不发（blocked_content）。
 *
 * 扫描会漏检，所以"扫描通过"不等于"可以放心外发"，确认预览仍然是最后一道闸。
 */

const SCRUBBERS = [
  {
    id: 'windows-path',
    pattern: /[A-Za-z]:\\(?:[^\\/\s:*?"<>|\r\n]+\\)*[^\\/\s:*?"<>|\r\n]*/g,
    replacement: '[路径已省略]',
  },
  {
    id: 'unc-path',
    pattern: /\\\\[^\\/\s:*?"<>|\r\n]+\\[^\\/\s:*?"<>|\r\n]+/g,
    replacement: '[路径已省略]',
  },
  {
    id: 'posix-home-path',
    pattern: /(?:^|[\s("'`])\/(?:home|Users|root|var|tmp|opt|mnt|private)\/[^\s"'`)]*/g,
    replacement: '$1[路径已省略]',
  },
  {
    id: 'email',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[邮箱已省略]',
  },
  {
    id: 'long-number',
    pattern: /\b\d{8,}\b/g,
    replacement: '[编号已省略]',
  },
  {
    id: 'user-home-name',
    pattern: /(?:\/Users\/|\/home\/)([A-Za-z0-9._-]+)/g,
    replacement: '/users/[用户已省略]',
  },
]

const SECRET_SCANNERS = [
  { id: 'private-key', pattern: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/ },
  { id: 'openai-style-key', pattern: /\bsk-[A-Za-z0-9_-]{16,}/ },
  { id: 'github-token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/ },
  { id: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/ },
  { id: 'bearer-token', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/ },
  {
    id: 'assigned-credential',
    pattern: /(?:api[_-]?key|secret[_-]?key|client[_-]?secret|password|passwd|auth[_-]?token|access[_-]?token|refresh[_-]?token)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{12,}/i,
  },
  { id: 'long-hex', pattern: /\b[0-9a-fA-F]{32,}\b/ },
  { id: 'private-ipv4', pattern: /\b(?:10|172|192)\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/ },
]

/** 高置信凭据类别（不会误伤 Git SHA 或内网 IP）。 */
const HIGH_CONFIDENCE_SECRET_IDS = new Set([
  'private-key',
  'openai-style-key',
  'github-token',
  'aws-access-key',
  'jwt',
  'bearer-token',
  'assigned-credential',
])

const SECRET_MASKERS = [
  {
    pattern: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z ]+ )?PRIVATE KEY-----|$)/g,
    replacement: '[私钥已脱敏]',
  },
  { pattern: /\bsk-[A-Za-z0-9_-]{16,}/g, replacement: '[凭据已脱敏]' },
  { pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, replacement: '[凭据已脱敏]' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: '[凭据已脱敏]' },
  { pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/g, replacement: '[凭据已脱敏]' },
  { pattern: /\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/g, replacement: '$1[凭据已脱敏]' },
  {
    pattern: /((?:api[_-]?key|secret[_-]?key|client[_-]?secret|password|passwd|auth[_-]?token|access[_-]?token|refresh[_-]?token)\s*[:=]\s*["']?)[A-Za-z0-9_\-./+=]{12,}/gi,
    replacement: '$1[凭据已脱敏]',
  },
]

/**
 * 去掉机器标识与身份标识。
 * @param {string} text 原始文本。
 * @returns {string} 清洗后的文本。
 */
export function scrubText(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  let out = text
  for (const scrubber of SCRUBBERS) out = out.replace(scrubber.pattern, scrubber.replacement)
  return out
}

/**
 * 扫描疑似凭据。
 * @param {string} text 待扫描文本。
 * @returns {string[]} 命中的类别 id（去重）。
 */
export function scanSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const hits = []
  for (const scanner of SECRET_SCANNERS) {
    if (scanner.pattern.test(text)) hits.push(scanner.id)
  }
  return hits
}

/**
 * 仅扫描高置信凭据（排除 git SHA 与常见内网 IP 等开发常见字面量）。
 * @param {string} text 待扫描文本。
 * @returns {string[]} 命中的高置信类别 id。
 */
export function scanHighConfidenceSecrets(text) {
  return scanSecrets(text).filter(id => HIGH_CONFIDENCE_SECRET_IDS.has(id))
}

/**
 * 原地脱敏高置信凭据值，保留字段名等上下文线索。
 * @param {string} text 原始文本。
 * @returns {string} 脱敏后的文本。
 */
export function maskSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  let out = text
  for (const masker of SECRET_MASKERS) out = out.replace(masker.pattern, masker.replacement)
  return out
}

/**
 * 按 UTF-8 字节裁剪文本，O(1) 对齐多字节字符边界，绝不切断 UTF-8 字符或代理对。
 * @param {string} text 原始文本。
 * @param {number} maxBytes 字节上限。
 * @returns {{text: string, bytes: number, truncated: boolean}} 裁剪结果。
 */
export function cutToBytes(text, maxBytes) {
  if (typeof text !== 'string' || text.length === 0) return { text: '', bytes: 0, truncated: false }
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= limit) return { text, bytes: buf.length, truncated: false }
  if (limit === 0) return { text: '', bytes: 0, truncated: true }
  // 若 buf[limit] 是 UTF-8 续字节（10xxxxxx），回退到该字符的首字节之前（最多 3 字节）。
  let end = limit
  if ((buf[end] & 0xc0) === 0x80) {
    while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1
  }
  const slice = buf.subarray(0, end)
  return { text: slice.toString('utf8'), bytes: slice.length, truncated: true }
}

/**
 * 按 UTF-8 字节裁剪文本，保留头尾、丢弃中段。
 *
 * 只留头部会丢掉收尾的论证与结论——审阅对象恰恰在那里。
 * 中段用省略标记占位，让读的人知道这里被裁过。
 * @param {string} text 原始文本。
 * @param {number} maxBytes 字节上限。
 * @returns {{text: string, bytes: number, truncated: boolean}} 裁剪结果。
 */
export function cutToBytesKeepingEnds(text, maxBytes) {
  if (typeof text !== 'string' || text.length === 0) return { text: '', bytes: 0, truncated: false }
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= limit) return { text, bytes: buf.length, truncated: false }
  const marker = '……（中段按长度上限省略）……'
  const markerBytes = Buffer.byteLength(marker, 'utf8')
  // 至少给头尾各留一半预算，否则截出来的片段没有意义。
  const budget = Math.max(limit - markerBytes, 0)
  const headBudget = Math.floor(budget / 2)
  const tailBudget = budget - headBudget
  let headEnd = headBudget
  if (headEnd > 0 && headEnd < buf.length && (buf[headEnd] & 0xc0) === 0x80) {
    while (headEnd > 0 && (buf[headEnd] & 0xc0) === 0x80) headEnd -= 1
  }
  let tailStart = Math.max(buf.length - tailBudget, headEnd)
  while (tailStart < buf.length && (buf[tailStart] & 0xc0) === 0x80) tailStart += 1
  const head = buf.subarray(0, headEnd).toString('utf8')
  const tail = buf.subarray(tailStart).toString('utf8')
  const out = `${head}${marker}${tail}`
  return { text: out, bytes: Buffer.byteLength(out, 'utf8'), truncated: true }
}
