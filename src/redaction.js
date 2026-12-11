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
    // 本地部分放宽至 128 字符（RFC 5321 上限 64，额外覆盖非标准长账号），同时保持左边界避免回溯。
    pattern: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,128}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}\b/g,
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
]

/** 结构化参数与文本键值对里明确不是凭据的配置/统计/分页键名白名单（归一化小写、去分隔符）。 */
const NON_SENSITIVE_ARG_KEYS = new Set([
  'secretpolicy',
  'maxtokens',
  'maxoutputtokens',
  'maxinputtokens',
  'inputtokens',
  'outputtokens',
  'prompttokens',
  'completiontokens',
  'cachedtokens',
  'totaltokens',
  'reasoningtokens',
  'cachereadtokens',
  'cachewritetokens',
  'budgetmaxtokenspersession',
  'budgetmaxtokensperday',
  'tokencount',
  'tokenscount',
  'requesttoken',
  'cancellationtoken',
  'pagetoken',
  'nextpagetoken',
  'prevpagetoken',
  'continuationtoken',
  'synctoken',
])

/** 凭据字段上常见的非秘密占位值（小写精确匹配），避免对良性默认值过度打码或 block 误拦。 */
const BENIGN_PLACEHOLDER_VALUES = new Set([
  'none',
  'null',
  'nil',
  'undefined',
  'false',
  'true',
  'disabled',
  'enabled',
  'off',
  'on',
  'empty',
  'n/a',
  'na',
  'redacted',
  'omitted',
  'masked',
  'placeholder',
  'changeme',
  'example',
  'sample',
  'dummy',
  'unset',
  'unknown',
  '[凭据已脱敏]',
  '[私钥已脱敏]',
])

function isNonSensitiveKeyName(keyName) {
  if (typeof keyName !== 'string') return true
  const trimmed = keyName.trim()
  if (trimmed === '') return true
  const compactFull = trimmed.toLowerCase().replace(/[_.-]/g, '')
  if (NON_SENSITIVE_ARG_KEYS.has(compactFull)) return true
  const lastSeg = trimmed.split('.').pop() ?? trimmed
  const compactSeg = lastSeg.toLowerCase().replace(/[_-]/g, '')
  return NON_SENSITIVE_ARG_KEYS.has(compactSeg)
}

function isBenignPlaceholderValue(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed.length === 0) return true
  if (BENIGN_PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return true
  // 全星号/掩码符（如 `***`、`••••••`、`xxxxxx`）
  if (/^[*•·xX\-_]+$/.test(trimmed)) return true
  // 模板/环境变量占位符（如 `${OPENAI_API_KEY}`、`{{API_KEY}}`、`<YOUR_TOKEN>`、`YOUR_API_KEY`）
  if (/^(?:\$\{[A-Za-z0-9_.-]+\}|\{\{[A-Za-z0-9_.-]+\}\}|<[A-Za-z0-9_.\s-]{2,64}>|your[_-][a-z0-9_-]+)$/i.test(trimmed)) {
    return true
  }
  return false
}

function isBarePwdKey(keyName) {
  if (typeof keyName !== 'string') return false
  const lastSeg = keyName.trim().split('.').pop() ?? ''
  return lastSeg.toLowerCase() === 'pwd'
}

function looksLikeFilePath(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..') return true
  if (
    trimmed.startsWith('/')
    || trimmed.startsWith('~/')
    || trimmed.startsWith('./')
    || trimmed.startsWith('../')
    || trimmed.startsWith('\\\\')
  ) {
    return true
  }
  return /^[A-Za-z]:[\\/]/.test(trimmed)
}

/** 通用高置信凭据键名片段（中英文，含复数与 pwd；排除裸 `key`，非凭据键与路径型 `pwd` 由共享谓词过滤）。 */
const CREDENTIAL_KEY_CORE =
  '(?:api[_-]?(?:keys?|tokens?|secrets?)|secret[_-]?(?:keys?|tokens?)|client[_-]?secrets?|app[_-]?secrets?|jwt[_-]?secrets?|signing[_-]?secrets?|webhook[_-]?secrets?|private[_-]?keys?|access[_-]?(?:keys?|tokens?)|auth[_-]?tokens?|refresh[_-]?tokens?|session[_-]?tokens?|bearer[_-]?tokens?|encryption[_-]?keys?|master[_-]?keys?|passphrases?|passwd|passwords?|secrets?|tokens?|pwd|密码|口令|密钥)'

/** 引号内 ASCII 可打印凭据值（允许 `!@#$%^&*` 等口令特殊字符，排除空白、引号、反斜杠与中文散文）。 */
const QUOTED_CRED_VALUE = '[!#$%&()*+,\\-./0-9:;<=>?@A-Z[\\]^_`a-z{|}~]{8,}'

/** 未加引号的凭据值（允许常见口令特殊字符，停在空白/引号/逗号/括号前）。 */
const BARE_CRED_VALUE = '[A-Za-z0-9_\\-./+=!@#$%^&*~?]{8,}'

// 键名前缀必须带左边界与 64 字符上限，避免长无分隔串触发 O(n^2) 回溯；同时兼容引号键与二次转义 `\"`。
const ASSIGNED_QUOTED_RE = new RegExp(
  `((?:\\\\?["'])?(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,64}${CREDENTIAL_KEY_CORE})(?:\\\\?["'])?\\s*[:=]\\s*)(\\\\?)(["'])(?!\\[凭据已脱敏\\])(${QUOTED_CRED_VALUE})\\3\\4`,
  'gi',
)

const ASSIGNED_BARE_RE = new RegExp(
  `((?:\\\\?["'])?(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,64}${CREDENTIAL_KEY_CORE})(?:\\\\?["'])?\\s*[:=]\\s*)(?!\\\\?["'])(?!\\[凭据已脱敏\\])(${BARE_CRED_VALUE})`,
  'gi',
)

function isSensitiveAssignedPair(keyName, value) {
  if (isNonSensitiveKeyName(keyName)) return false
  if (isBarePwdKey(keyName) && looksLikeFilePath(value)) return false
  if (isBenignPlaceholderValue(value)) return false
  return true
}

function hasAssignedCredential(text) {
  ASSIGNED_QUOTED_RE.lastIndex = 0
  let match
  while ((match = ASSIGNED_QUOTED_RE.exec(text)) !== null) {
    if (isSensitiveAssignedPair(match[2], match[5])) return true
  }
  ASSIGNED_BARE_RE.lastIndex = 0
  while ((match = ASSIGNED_BARE_RE.exec(text)) !== null) {
    if (isSensitiveAssignedPair(match[2], match[3])) return true
  }
  return false
}

function maskAssignedCredentials(text) {
  const afterQuoted = text.replace(ASSIGNED_QUOTED_RE, (full, prefix, keyName, esc, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${esc}${quote}[凭据已脱敏]${esc}${quote}`
  })
  return afterQuoted.replace(ASSIGNED_BARE_RE, (full, prefix, keyName, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}[凭据已脱敏]`
  })
}

const PRIVATE_KEY_HEADER = '-----BEGIN (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_FOOTER = '-----END (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_SCAN_RE = new RegExp(PRIVATE_KEY_HEADER)
const PRIVATE_KEY_FOOTER_SCAN_RE = new RegExp(PRIVATE_KEY_FOOTER)
const PRIVATE_KEY_HEADER_G = new RegExp(PRIVATE_KEY_HEADER, 'g')
const PRIVATE_KEY_FULL_RE = new RegExp(`${PRIVATE_KEY_HEADER}[\\s\\S]*?${PRIVATE_KEY_FOOTER}`, 'g')
const PEM_METADATA_LINE_RE = /^(?:[-+>| \t]{0,4})?(?:Proc-Type|DEK-Info|Version|Comment|Charset|Hash|MessageID)\s*:/i
const MAX_TRUNCATED_PEM_CHARS = 16_384
const MAX_TRUNCATED_PEM_LINES = 64

function matchLineBreak(text, pos, limit) {
  const ch = text[pos]
  if (ch === '\r') return pos + 1 < limit && text[pos + 1] === '\n' ? 2 : 1
  if (ch === '\n') return 1
  if (ch === '\\' && pos + 1 < limit) {
    // 兼容 JSON 单重/双重转义换行（`\n`、`\r\n`、`\\n`、`\\r\\n`）。
    if (text[pos + 1] === 'n') return 2
    if (text[pos + 1] === 'r' && pos + 3 < limit && text[pos + 2] === '\\' && text[pos + 3] === 'n') return 4
    if (text[pos + 1] === '\\' && pos + 2 < limit) {
      if (text[pos + 2] === 'n') return 3
      if (text[pos + 2] === 'r' && pos + 5 < limit && text[pos + 3] === '\\' && text[pos + 4] === '\\' && text[pos + 5] === 'n') {
        return 6
      }
    }
  }
  return 0
}

function isQuoteStop(text, pos, limit) {
  const ch = text[pos]
  if (ch === '"' || ch === "'") return true
  // 二次转义引号 `\"` / `\'`：只在前面不是反斜杠（即奇数个反斜杠起始）时停在 `\` 前，
  // 避免把 JSON 里的 `\\"`（字面反斜杠 + 闭合引号）误判在 `\\` 之前。
  if (ch === '\\' && pos + 1 < limit && (text[pos + 1] === '"' || text[pos + 1] === "'")) {
    let prevSlashes = 0
    for (let j = pos - 1; j >= 0 && text[j] === '\\'; j -= 1) prevSlashes += 1
    return prevSlashes % 2 === 0
  }
  return false
}

/**
 * 线性时间脱敏无 END 的截断私钥：采用「持续吞噬 + 硬上限（64 行 / 16KB）」的 fail-safe 策略，
 * 覆盖 git diff 前缀、日志缩进、引用/制表符前缀、单行粘贴、超长行与同行尾随文本；
 * 同时在 JSON 引号边界、下一个 BEGIN 块、转录分节与正文后的空行段落处安全收口。
 * @param {string} text 已经处理完完整 BEGIN..END 块的文本。
 * @returns {string} 截断私钥脱敏后的文本。
 */
function maskTruncatedPrivateKeys(text) {
  if (!PRIVATE_KEY_SCAN_RE.test(text)) return text
  let out = ''
  let cursor = 0
  PRIVATE_KEY_HEADER_G.lastIndex = 0
  let match
  while ((match = PRIVATE_KEY_HEADER_G.exec(text)) !== null) {
    const start = match.index
    const headerEnd = start + match[0].length
    const limit = Math.min(text.length, headerEnd + MAX_TRUNCATED_PEM_CHARS)

    let pos = headerEnd
    let lines = 0
    let seenBodyContent = false
    let blankStreak = 0

    // 1. 先吞掉头部同一行剩余内容（覆盖单行 PEM 与同行尾随文字），遇引号/换行/下一 BEGIN 即停。
    let firstBreakLen = 0
    while (pos < limit) {
      if (isQuoteStop(text, pos, limit)) break
      if (text.startsWith('-----BEGIN ', pos)) break
      const br = matchLineBreak(text, pos, limit)
      if (br > 0) {
        firstBreakLen = br
        break
      }
      if (text[pos] !== ' ' && text[pos] !== '\t') seenBodyContent = true
      pos += 1
    }

    // 2. 逐行吞噬后续密钥体（不依赖纯 base64 形态），最多 MAX_TRUNCATED_PEM_LINES 行。
    let consumeEnd = pos
    if (firstBreakLen > 0) {
      let lineStart = pos + firstBreakLen
      while (lineStart < limit && lines < MAX_TRUNCATED_PEM_LINES) {
        let scan = lineStart
        let hitQuote = false
        let hitNextBegin = false
        let brLen = 0
        while (scan < limit) {
          if (isQuoteStop(text, scan, limit)) {
            hitQuote = true
            break
          }
          if (text.startsWith('-----BEGIN ', scan)) {
            hitNextBegin = true
            break
          }
          const br = matchLineBreak(text, scan, limit)
          if (br > 0) {
            brLen = br
            break
          }
          scan += 1
        }
        const lineText = text.slice(lineStart, scan)
        const trimmed = lineText.trim()

        // 已吞过正文后遇到转录标题/新 diff 文件头/空行段落，保留该边界及后续正文。
        if (seenBodyContent && (trimmed === '' || trimmed.startsWith('### ') || trimmed.startsWith('diff --git '))) {
          break
        }
        if (trimmed === '') {
          // 兼容 PGP 头部（Version: ...）与密文体之间的单个空行；连续两个空行则收口。
          if (blankStreak >= 1) break
          blankStreak += 1
        } else {
          blankStreak = 0
          if (!PEM_METADATA_LINE_RE.test(lineText)) seenBodyContent = true
        }

        consumeEnd = scan
        lines += 1
        if (hitQuote || hitNextBegin || brLen === 0) break
        lineStart = scan + brLen
      }
    }

    out += `${text.slice(cursor, start)}[私钥已脱敏]`
    cursor = consumeEnd
    PRIVATE_KEY_HEADER_G.lastIndex = Math.max(consumeEnd, headerEnd)
  }
  out += text.slice(cursor)
  return out
}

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
    mask: text => {
      if (!PRIVATE_KEY_SCAN_RE.test(text)) return text
      const afterFull = PRIVATE_KEY_FOOTER_SCAN_RE.test(text)
        ? text.replace(PRIVATE_KEY_FULL_RE, '[私钥已脱敏]')
        : text
      return maskTruncatedPrivateKeys(afterFull)
    },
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
    scan: /\bAuthorization(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?Basic\s+(?!\[凭据已脱敏\])[A-Za-z0-9+/]{8,}={0,2}/i,
    mask: text => text.replace(
      /\b(Authorization(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?Basic\s+)(?!\[凭据已脱敏\])[A-Za-z0-9+/]{8,}={0,2}/gi,
      '$1[凭据已脱敏]',
    ),
  },
  {
    id: 'cookie-header',
    confidence: 'high',
    scan: /\b(?:Set-)?Cookie(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?(?!\[凭据已脱敏\])[^\r\n"'=\\]{1,64}=[^\r\n"'\\]{8,}/i,
    mask: text => text.replace(
      /\b((?:Set-)?Cookie(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?)(?!\[凭据已脱敏\])[^\r\n"'=\\]{1,64}=[^\r\n"'\\]{8,}/gi,
      '$1[凭据已脱敏]',
    ),
  },
  {
    id: 'assigned-credential',
    confidence: 'high',
    scan: hasAssignedCredential,
    mask: maskAssignedCredentials,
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

function normalizeArgKey(key) {
  return key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
}

const SENSITIVE_ARG_KEY_RE =
  /(?:^|[_.-])(?:passwords?|passwd|passphrases?|pgpassword|pwd|secrets?|tokens?|api[_-]?keys?|secret[_-]?keys?|private[_-]?keys?|access[_-]?keys?|encryption[_-]?keys?|master[_-]?keys?|authorization|cookies?|set[_-]?cookie|x[_-]?api[_-]?keys?|x[_-]?auth[_-]?tokens?)$|(?:密码|口令|密钥)$/i

/**
 * 判断结构化 JSON 参数的键名是否代表凭据字段（兼容 camelCase、snake_case、kebab-case 与复数形态）。
 * 裸 `pwd` 仅在值不像文件系统路径时视为凭据键。
 * @param {string} key 对象键名。
 * @param {unknown} [value] 可选的对应键值（用于区分路径型 `pwd` 与口令型 `pwd`）。
 * @returns {boolean} 是否敏感键名。
 */
export function isSensitiveArgKey(key, value) {
  if (typeof key !== 'string' || key.trim() === '') return false
  if (isNonSensitiveKeyName(key)) return false
  if (isBarePwdKey(key) && typeof value === 'string' && looksLikeFilePath(value)) return false
  return SENSITIVE_ARG_KEY_RE.test(normalizeArgKey(key))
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

function testRule(rule, text) {
  return typeof rule.scan === 'function' ? rule.scan(text) : rule.scan.test(text)
}

/**
 * 扫描疑似凭据（含低置信类别，如 32+ 十六进制串与内网 IP）。
 * @deprecated 外发阻断闸门请使用 `scanHighConfidenceSecrets`，避免误拦 Git SHA 与本机 IP。
 * @param {string} text 待扫描文本。
 * @returns {string[]} 命中的类别 id（去重）。
 */
export function scanSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const hits = []
  for (const rule of SECRET_RULES) {
    if (testRule(rule, text)) hits.push(rule.id)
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
    if (testRule(rule, text)) hits.push(rule.id)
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

const MAX_STRUCTURED_DEPTH = 20
const MAX_STRUCTURED_NODES = 2_000
const MAX_STRUCTURED_LEAVES = 2_000
const MAX_STRUCTURED_TOTAL_CHARS = 262_144
const PER_LEAF_CHAR_CHARGE_CAP = 8_192

/**
 * 递归扫描结构化工具参数中的高置信凭据（同时按键名子树、未转义字符串与数值凭据判断）。
 *
 * 与 `sanitizeStructuredValue` 共享完全一致的深度/节点/叶子/字符预算与遍历顺序：
 * - 超出预算的分支不加入凭据命中（避免 clean 的大列表或深配置在 `block` 模式下误拦）；
 * - 对应分支在 `sanitizeStructuredValue` 中会被严格降级为 `[结构过深已省略]` / `[结构过大已省略]`，
 *   保证任何未扫描叶子绝不会出现在外发载荷里。
 * @param {unknown} value 结构化参数值。
 * @returns {string[]} 命中的高置信类别 id（去重）。
 */
export function scanStructuredSecrets(value) {
  const hits = new Set()
  const ancestors = new WeakSet()
  let visitedNodes = 0
  let visitedLeaves = 0
  let scannedChars = 0
  let budgetExceeded = false

  const walk = (node, key, depth, inSensitive) => {
    if (budgetExceeded || node === null || node === undefined) return
    if (depth > MAX_STRUCTURED_DEPTH) return
    const sensitiveHere = inSensitive || isSensitiveArgKey(key, node)
    if (typeof node === 'string') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES || scannedChars >= MAX_STRUCTURED_TOTAL_CHARS) {
        budgetExceeded = true
        return
      }
      scannedChars += Math.min(node.length, PER_LEAF_CHAR_CHARGE_CAP)
      if (node.trim().length === 0) return
      if (sensitiveHere && !isBenignPlaceholderValue(node)) {
        hits.add(PRIVATE_KEY_SCAN_RE.test(node) ? 'private-key' : 'assigned-credential')
      }
      for (const id of scanHighConfidenceSecrets(node)) hits.add(id)
      return
    }
    if (typeof node === 'number' || typeof node === 'bigint') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return
      }
      if (sensitiveHere) hits.add('assigned-credential')
      return
    }
    if (typeof node !== 'object') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) budgetExceeded = true
      return
    }
    if (ancestors.has(node)) return
    visitedNodes += 1
    if (visitedNodes > MAX_STRUCTURED_NODES) {
      budgetExceeded = true
      return
    }
    ancestors.add(node)
    try {
      if (Array.isArray(node)) {
        for (const item of node) {
          if (budgetExceeded) break
          walk(item, '', depth + 1, sensitiveHere)
        }
        return
      }
      for (const [childKey, childVal] of Object.entries(node)) {
        if (budgetExceeded) break
        walk(childVal, childKey, depth + 1, sensitiveHere)
      }
    } finally {
      ancestors.delete(node)
    }
  }

  walk(value, '', 0, false)
  return [...hits]
}

/**
 * 递归净化结构化工具参数（不修改原对象）：在序列化为 JSON 前直接处理未转义字符串、敏感键子树与数值凭据。
 * 与 `scanStructuredSecrets` 保持同序、同上限遍历，超出预算的分支统一降级为省略占位符。
 * @param {unknown} value 结构化参数值。
 * @param {{mask?: boolean, scrub?: boolean, maxStringBytes?: number}} [options] 处理选项。
 * @returns {unknown} 净化后的新结构。
 */
export function sanitizeStructuredValue(value, options = {}) {
  const mask = options.mask !== false
  const scrub = options.scrub !== false
  const maxStringBytes = Number.isFinite(options.maxStringBytes) && options.maxStringBytes > 0
    ? Math.floor(options.maxStringBytes)
    : 0
  const ancestors = new WeakSet()
  let visitedNodes = 0
  let visitedLeaves = 0
  let scannedChars = 0
  let budgetExceeded = false

  const walk = (node, key, depth, inSensitive) => {
    if (node === null || node === undefined) return node
    if (budgetExceeded) return '[结构过大已省略]'
    if (depth > MAX_STRUCTURED_DEPTH) return '[结构过深已省略]'
    const sensitiveHere = inSensitive || isSensitiveArgKey(key, node)
    if (typeof node === 'string') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES || scannedChars >= MAX_STRUCTURED_TOTAL_CHARS) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      scannedChars += Math.min(node.length, PER_LEAF_CHAR_CHARGE_CAP)
      if (mask && sensitiveHere && !isBenignPlaceholderValue(node)) {
        return PRIVATE_KEY_SCAN_RE.test(node) ? '[私钥已脱敏]' : '[凭据已脱敏]'
      }
      let target = node
      if (maxStringBytes > 0 && target.length > maxStringBytes / 3 && Buffer.byteLength(target, 'utf8') > maxStringBytes) {
        const clipped = cutToBytes(target, maxStringBytes)
        target = clipped.truncated ? `${clipped.text}…[truncated]` : clipped.text
      }
      return sanitizeText(target, { mask, scrub })
    }
    if (typeof node === 'number' || typeof node === 'bigint') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      if (mask && sensitiveHere) return '[凭据已脱敏]'
      return node
    }
    if (typeof node !== 'object') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return node
    }
    if (ancestors.has(node)) return '[circular]'
    visitedNodes += 1
    if (visitedNodes > MAX_STRUCTURED_NODES) {
      budgetExceeded = true
      return '[结构过大已省略]'
    }
    ancestors.add(node)
    try {
      if (Array.isArray(node)) {
        const out = []
        for (const item of node) {
          if (budgetExceeded) {
            out.push('[结构过大已省略]')
            break
          }
          const next = walk(item, '', depth + 1, sensitiveHere)
          out.push(next)
          if (budgetExceeded) break
        }
        return out
      }
      const out = {}
      for (const [childKey, childVal] of Object.entries(node)) {
        if (budgetExceeded) {
          out.__truncated__ = '[结构过大已省略]'
          break
        }
        out[childKey] = walk(childVal, childKey, depth + 1, sensitiveHere)
        if (budgetExceeded) break
      }
      return out
    } finally {
      ancestors.delete(node)
    }
  }

  return walk(value, '', 0, false)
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
