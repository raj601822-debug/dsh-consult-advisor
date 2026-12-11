/**
 * 本地敏感信息处理（纯函数）。
 *
 * 两件事，分开做，互不耦合：
 * - mask / scan：凭据、私钥、DSN 口令等高置信秘密（由 `secretPolicy` 控制打码或整包拦截，
 *   不受 `redactBeforeSend` 开关影响）。
 * - scrub：路径、邮箱、长编号等机器/身份标识（由 `redactBeforeSend` 控制，
 *   且必须在凭据打码之后执行，避免破坏凭据特征）。
 *
 * 扫描与打码共用同一份 `SECRET_RULES` 事实源；结构化工具参数另提供按键/按值递归处理。
 */

const UUID_PATTERN = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g

/** 13 位毫秒级 Unix 时间戳（2014–2033），避免误伤日志里的常见时间戳。 */
const EPOCH_MS_PATTERN = /^1[4-9]\d{11}$/

/**
 * 判断匹配区间是否落在 UUID 内部（避免抹掉 UUID 的 12 位尾段）。
 * @param {string} text 原文本。
 * @param {number} start 起始下标。
 * @param {number} end 结束下标。
 * @returns {boolean} 是否位于 UUID 内。
 */
function insideUuid(text, start, end) {
  const windowStart = Math.max(0, start - 24)
  const windowEnd = Math.min(text.length, end + 24)
  const slice = text.slice(windowStart, windowEnd)
  UUID_PATTERN.lastIndex = 0
  let match
  while ((match = UUID_PATTERN.exec(slice)) !== null) {
    const absStart = windowStart + match.index
    const absEnd = absStart + match[0].length
    if (start >= absStart && end <= absEnd) return true
  }
  return false
}

const SCRUBBERS = [
  {
    // JSON 转义形态的 Windows 路径（如 `C:\\Users\\Alice\\migrate.py`），优先于普通反斜杠规则，
    // 且绝不吞掉 JSON 结尾的 `\"`。
    id: 'windows-json-path',
    pattern: /(?<![A-Za-z0-9_])[A-Za-z]:\\\\(?:[^\\/\s:*?"<>|\r\n]+(?:\\\\|\/))*[^\\/\s:*?"<>|\r\n]*/g,
    replacement: '[路径已省略]',
  },
  {
    // 普通 Windows 路径（反斜杠与正斜杠：`C:\Users\Alice\a.py`、`C:/Users/Alice/a.py`），
    // 排除 `x://` URL 与 `\"` JSON 转义引号。
    id: 'windows-path',
    pattern: /(?<![A-Za-z0-9_])[A-Za-z]:(?:\\(?![\\"])|\/(?!\/))(?:[^\\/\s:*?"<>|\r\n]+(?:\\(?![\\"])|\/))*[^\\/\s:*?"<>|\r\n]*/g,
    replacement: '[路径已省略]',
  },
  {
    // JSON 转义形态的 UNC 路径（如 `\\\\fileserver\\share\\dir\\file`）。
    id: 'unc-json-path',
    pattern: /\\\\\\\\[^\\/\s:*?"<>|\r\n]+\\\\[^\\/\s:*?"<>|\r\n]+(?:\\\\[^\\/\s:*?"<>|\r\n]+)*/g,
    replacement: '[路径已省略]',
  },
  {
    id: 'unc-path',
    pattern: /\\\\[^\\/\s:*?"<>|\r\n]+\\[^\\/\s:*?"<>|\r\n]+(?:\\[^\\/\s:*?"<>|\r\n]+)*/g,
    replacement: '[路径已省略]',
  },
  {
    // 用 lookbehind 保留前导分隔符/引号与 file:// 前缀，绝不输出 `$1`、不破坏 JSON、不误伤 http(s) URL。
    id: 'posix-home-path',
    pattern: /(?<=^|[\s("'`=,:]|file:\/\/)\/(?:home|Users|root|var|tmp|opt|mnt|private)\/[^\s"'`),}\]]*/g,
    replacement: '[路径已省略]',
  },
  {
    id: 'email',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[邮箱已省略]',
  },
  {
    // 仅脱敏 11 位及以上的长编号（手机号/卡号/身份证号/长账号），避开 8 位日期、10/13 位时间戳与 UUID。
    id: 'long-number',
    pattern: /\b(?:\d{17}[0-9Xx]|\d{11,})\b/g,
    replacement: (match, offset, full) => {
      if (EPOCH_MS_PATTERN.test(match)) return match
      if (insideUuid(full, offset, offset + match.length)) return match
      return '[编号已省略]'
    },
  },
  {
    id: 'user-home-name',
    pattern: /(?<=^|[\s("'`=,:]|file:\/\/)(?:\/Users\/|\/home\/)([A-Za-z0-9._-]+)/g,
    replacement: '/users/[用户已省略]',
  },
]

/** 通用高置信凭据键名片段（中英文，避开 `pwd`、`maxTokens`、`secretPolicy` 等常见非凭据键）。 */
const CREDENTIAL_KEY_CORE =
  '(?:api[_-]?(?:key|token|secret)|secret[_-]?(?:key|token)|client[_-]?secret|app[_-]?secret|jwt[_-]?secret|signing[_-]?secret|webhook[_-]?secret|private[_-]?key|access[_-]?(?:key|token)|auth[_-]?token|refresh[_-]?token|session[_-]?token|bearer[_-]?token|encryption[_-]?key|master[_-]?key|passphrase|passwd|password|密码|口令|密钥)'

/** 引号内 ASCII 可打印凭据值（允许 `!@#$%^&*` 等口令特殊字符，排除空白、引号、反斜杠与中文散文）。 */
const QUOTED_CRED_VALUE = '[!#$%&()*+,\\-./0-9:;<=>?@A-Z[\\]^_`a-z{|}~]{8,}'

/** 未加引号的凭据值（允许常见口令特殊字符，停在空白/引号/逗号/括号前）。 */
const BARE_CRED_VALUE = '[A-Za-z0-9_\\-./+=!@#$%^&*~?]{8,}'

const ASSIGNED_QUOTED_RE = new RegExp(
  `(["']?[A-Za-z0-9_.-]*${CREDENTIAL_KEY_CORE}["']?\\s*[:=]\\s*)(["'])(?!\\[凭据已脱敏\\])(${QUOTED_CRED_VALUE})\\2`,
  'gi',
)

const ASSIGNED_BARE_RE = new RegExp(
  `([A-Za-z0-9_.-]*${CREDENTIAL_KEY_CORE}\\s*[:=]\\s*)(?!["'])(?!\\[凭据已脱敏\\])(${BARE_CRED_VALUE})`,
  'gi',
)

const PRIVATE_KEY_HEADER = '-----BEGIN (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_FOOTER = '-----END (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_SCAN_RE = new RegExp(PRIVATE_KEY_HEADER)
const PRIVATE_KEY_FULL_RE = new RegExp(`${PRIVATE_KEY_HEADER}[\\s\\S]*?${PRIVATE_KEY_FOOTER}`, 'g')
// 无 END 的截断私钥：遇到未转义引号（JSON/字符串边界）即停，避免吞掉后续 JSON 字段。
const PRIVATE_KEY_TRUNCATED_RE = new RegExp(
  `${PRIVATE_KEY_HEADER}(?:(?!(?:-----END |(?<!\\\\)["']))[\\s\\S])*`,
  'g',
)

/**
 * 凭据检测与打码的单一事实源。
 *
 * - `confidence: 'high'`：进入 `scanHighConfidenceSecrets()`，且必有对应打码器，
 *   满足不变量 `scanHighConfidenceSecrets(maskSecrets(x)) === []`。
 * - `confidence: 'low'`：仅进入 `scanSecrets()`（如 32+ 十六进制哈希与内网 IP），
 *   默认不拦截也不打码，避免破坏 Git SHA 与本机排障上下文。
 */
const SECRET_RULES = [
  {
    id: 'private-key',
    confidence: 'high',
    scan: PRIVATE_KEY_SCAN_RE,
    mask: text => text
      .replace(PRIVATE_KEY_FULL_RE, '[私钥已脱敏]')
      .replace(PRIVATE_KEY_TRUNCATED_RE, '[私钥已脱敏]'),
  },
  {
    id: 'dsn-password',
    confidence: 'high',
    scan: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver|clickhouse|s?ftp|https?):\/\/[^:\s/@"'`]+:(?!\[凭据已脱敏\])[^@\s/"'`\\]{4,}@/i,
    mask: text => text.replace(
      /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver|clickhouse|s?ftp|https?):\/\/[^:\s/@"'`]+:)(?!\[凭据已脱敏\])[^@\s/"'`\\]{4,}@/gi,
      '$1[凭据已脱敏]@',
    ),
  },
  {
    id: 'openai-style-key',
    confidence: 'high',
    scan: /\bsk-(?:proj-|live-|test-|ant-api\d*-)?[A-Za-z0-9_-]{16,}/,
    mask: text => text.replace(/\bsk-(?:proj-|live-|test-|ant-api\d*-)?[A-Za-z0-9_-]{16,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'stripe-key',
    confidence: 'high',
    scan: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/,
    mask: text => text.replace(/\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'github-token',
    confidence: 'high',
    scan: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/,
    mask: text => text.replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[凭据已脱敏]'),
  },
  {
    id: 'gitlab-token',
    confidence: 'high',
    scan: /\bglpat-[A-Za-z0-9_-]{20,}/,
    mask: text => text.replace(/\bglpat-[A-Za-z0-9_-]{20,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'slack-token',
    confidence: 'high',
    scan: /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
    mask: text => text.replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'google-api-key',
    confidence: 'high',
    scan: /\bAIza[0-9A-Za-z_-]{35}\b/,
    mask: text => text.replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'npm-token',
    confidence: 'high',
    scan: /\bnpm_[A-Za-z0-9]{30,}\b/,
    mask: text => text.replace(/\bnpm_[A-Za-z0-9]{30,}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'aws-access-key',
    confidence: 'high',
    scan: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    mask: text => text.replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'aliyun-access-key',
    confidence: 'high',
    scan: /\bLTAI[A-Za-z0-9]{12,24}\b/,
    mask: text => text.replace(/\bLTAI[A-Za-z0-9]{12,24}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'tencent-secret-id',
    confidence: 'high',
    scan: /\bAKID[A-Za-z0-9]{28,40}\b/,
    mask: text => text.replace(/\bAKID[A-Za-z0-9]{28,40}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'jwt',
    confidence: 'high',
    scan: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/,
    mask: text => text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'bearer-token',
    confidence: 'high',
    scan: /\bBearer\s+(?!\[凭据已脱敏\])[A-Za-z0-9._~+/-]{16,}=*/,
    mask: text => text.replace(/\b(Bearer\s+)(?!\[凭据已脱敏\])[A-Za-z0-9._~+/-]{16,}=*/g, '$1[凭据已脱敏]'),
  },
  {
    id: 'basic-auth',
    confidence: 'high',
    scan: /\bAuthorization["']?\s*[:=]\s*["']?Basic\s+(?!\[凭据已脱敏\])[A-Za-z0-9+/]{8,}={0,2}/i,
    mask: text => text.replace(
      /\b(Authorization["']?\s*[:=]\s*["']?Basic\s+)(?!\[凭据已脱敏\])[A-Za-z0-9+/]{8,}={0,2}/gi,
      '$1[凭据已脱敏]',
    ),
  },
  {
    id: 'cookie-header',
    confidence: 'high',
    scan: /\b(?:Set-)?Cookie["']?\s*[:=]\s*["']?(?!\[凭据已脱敏\])[^\r\n"'=]{1,64}=[^\r\n"']{8,}/i,
    mask: text => text.replace(
      /\b((?:Set-)?Cookie["']?\s*[:=]\s*["']?)(?!\[凭据已脱敏\])[^\r\n"'=]{1,64}=[^\r\n"']{8,}/gi,
      '$1[凭据已脱敏]',
    ),
  },
  {
    id: 'assigned-credential',
    confidence: 'high',
    scan: new RegExp(`${ASSIGNED_QUOTED_RE.source}|${ASSIGNED_BARE_RE.source}`, 'i'),
    mask: text => text
      .replace(ASSIGNED_QUOTED_RE, '$1$2[凭据已脱敏]$2')
      .replace(ASSIGNED_BARE_RE, '$1[凭据已脱敏]'),
  },
  {
    id: 'long-hex',
    confidence: 'low',
    scan: /\b[0-9a-fA-F]{32,}\b/,
  },
  {
    id: 'private-ipv4',
    confidence: 'low',
    scan: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})\b/,
  },
]

const HIGH_CONFIDENCE_RULES = SECRET_RULES.filter(rule => rule.confidence === 'high')

/** 结构化参数里明确不是凭据的配置/统计键名白名单。 */
const NON_SENSITIVE_ARG_KEYS = new Set([
  'secretpolicy',
  'maxtokens',
  'maxoutputtokens',
  'maxinputtokens',
  'inputtokens',
  'outputtokens',
  'totaltokens',
  'reasoningtokens',
  'cachereadtokens',
  'cachewritetokens',
  'budgetmaxtokenspersession',
  'budgetmaxtokensperday',
  'requesttoken',
  'cancellationtoken',
  'pwd',
])

const SENSITIVE_ARG_KEY_RE = /(?:^|[_.-])(?:password|passwd|passphrase|pgpassword|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|encryption[_-]?key|master[_-]?key|authorization|cookie|set[_-]?cookie|x[_-]?api[_-]?key|x[_-]?auth[_-]?token)$|(?:密码|口令|密钥)$/i

/**
 * 判断结构化 JSON 参数的键名是否代表凭据字段。
 * @param {string} key 对象键名。
 * @returns {boolean} 是否敏感键名。
 */
export function isSensitiveArgKey(key) {
  if (typeof key !== 'string' || key.trim() === '') return false
  const trimmed = key.trim()
  const compact = trimmed.toLowerCase().replace(/[_-]/g, '')
  if (NON_SENSITIVE_ARG_KEYS.has(compact)) return false
  return SENSITIVE_ARG_KEY_RE.test(trimmed)
}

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
 * 扫描疑似凭据（含低置信类别，如 32+ 十六进制串与内网 IP）。
 * @param {string} text 待扫描文本。
 * @returns {string[]} 命中的类别 id（去重）。
 */
export function scanSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const hits = []
  for (const rule of SECRET_RULES) {
    if (rule.scan.test(text)) hits.push(rule.id)
  }
  return hits
}

/**
 * 仅扫描高置信凭据（排除 git SHA 与常见内网 IP 等开发常见字面量）。
 * @param {string} text 待扫描文本。
 * @returns {string[]} 命中的高置信类别 id。
 */
export function scanHighConfidenceSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const hits = []
  for (const rule of HIGH_CONFIDENCE_RULES) {
    if (rule.scan.test(text)) hits.push(rule.id)
  }
  return hits
}

/**
 * 原地脱敏高置信凭据值，保留字段名等上下文线索。
 * @param {string} text 原始文本。
 * @returns {string} 脱敏后的文本。
 */
export function maskSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  let out = text
  for (const rule of HIGH_CONFIDENCE_RULES) {
    if (typeof rule.mask === 'function') out = rule.mask(out)
  }
  return out
}

/**
 * 对单段文本执行外发净化：先凭据打码，再身份/路径脱敏。
 * @param {string} text 原始文本。
 * @param {{mask?: boolean, scrub?: boolean}} [options] 处理选项。
 * @returns {string} 净化后的文本。
 */
export function sanitizeText(text, options = {}) {
  if (typeof text !== 'string' || text.length === 0) return ''
  const mask = options.mask !== false
  const scrub = options.scrub !== false
  let out = text
  if (mask) out = maskSecrets(out)
  if (scrub) out = scrubText(out)
  return out
}

const MAX_STRUCTURED_DEPTH = 12

/**
 * 递归扫描结构化工具参数中的高置信凭据（同时按键名与未转义字符串值判断）。
 * @param {unknown} value 结构化参数值。
 * @returns {string[]} 命中的高置信类别 id（去重）。
 */
export function scanStructuredSecrets(value) {
  const hits = new Set()
  const seen = new WeakSet()

  const walk = (node, key, depth) => {
    if (depth > MAX_STRUCTURED_DEPTH || node === null || node === undefined) return
    if (typeof node === 'string') {
      const trimmed = node.trim()
      if (trimmed.length === 0) return
      if (isSensitiveArgKey(key) && trimmed !== '[凭据已脱敏]' && trimmed !== '[私钥已脱敏]') {
        hits.add('assigned-credential')
      }
      for (const id of scanHighConfidenceSecrets(node)) hits.add(id)
      return
    }
    if (typeof node !== 'object') return
    if (seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) {
      for (const item of node) walk(item, '', depth + 1)
      return
    }
    for (const [childKey, childVal] of Object.entries(node)) {
      walk(childVal, childKey, depth + 1)
    }
  }

  walk(value, '', 0)
  return [...hits]
}

/**
 * 递归净化结构化工具参数（不修改原对象）：在序列化为 JSON 前直接处理未转义字符串与敏感键。
 * @param {unknown} value 结构化参数值。
 * @param {{mask?: boolean, scrub?: boolean}} [options] 处理选项。
 * @returns {unknown} 净化后的新结构。
 */
export function sanitizeStructuredValue(value, options = {}) {
  const mask = options.mask !== false
  const scrub = options.scrub !== false
  const seen = new WeakSet()

  const walk = (node, key, depth) => {
    if (depth > MAX_STRUCTURED_DEPTH || node === null || node === undefined) return node
    if (typeof node === 'string') {
      if (mask && isSensitiveArgKey(key) && node.trim().length > 0) {
        return PRIVATE_KEY_SCAN_RE.test(node) ? '[私钥已脱敏]' : '[凭据已脱敏]'
      }
      return sanitizeText(node, { mask, scrub })
    }
    if (typeof node !== 'object') return node
    if (seen.has(node)) return '[circular]'
    seen.add(node)
    if (Array.isArray(node)) {
      return node.map(item => walk(item, '', depth + 1))
    }
    const out = {}
    for (const [childKey, childVal] of Object.entries(node)) {
      out[childKey] = walk(childVal, childKey, depth + 1)
    }
    return out
  }

  return walk(value, '', 0)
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
