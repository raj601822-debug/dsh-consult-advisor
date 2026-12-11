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

// 目录段允许含空格（每段最多 6 个空格，避免回溯与误吞普通散文）；尾段不含空格。
const WIN_DIR_SEG = '[^\\\\/\\s:*?"<>|\\r\\n]+(?: [^-\\\\/\\s:*?"<>|\\r\\n;&|,"\'`)}\\]][^\\\\/\\s:*?"<>|\\r\\n]*){0,6}'
const WIN_TAIL_SEG = '[^\\\\/\\s:*?"<>|\\r\\n]*'
const POSIX_HOME_ROOTS = '(?:home|Users|root|var|tmp|opt|mnt|private)'
// POSIX 未加引号路径支持反斜杠转义空格（如 `/Users/Alice\ Smith/app`）与目录段有界空格（每段最多 6 个），
// 同时排除 `and/or` 与 `(/` 等散文或括号分隔形态，避免误吞后续自然语言或多路径。
const POSIX_DIR_ATOM = '(?:\\\\ |[^\\s/"\'`),}\\]\\\\])'
const POSIX_UNQUOTED_TAIL_OPT = '(?:\\\\ |[^\\s/"\'`),}\\]])*'
const POSIX_UNQUOTED_TAIL_REQ = '(?:\\\\ |[^\\s/"\'`),}\\]])+'
const POSIX_SPACE_DIR_SEG = `${POSIX_DIR_ATOM}+(?: (?!and\\/or\\b|[(\\[{]\\/)[^-\\s/"'\`),}\\]\\\\;&|:]${POSIX_DIR_ATOM}*){0,6}`

/**
 * 判断整个字符串本身是否为单行独立绝对/家目录/UNC 路径（用于结构化参数中无引号带空格路径）。
 * @param {string} text 待检文本。
 * @returns {boolean} 是否单行独立可脱敏路径。
 */
function isStandaloneScrubbablePath(text) {
  if (typeof text !== 'string' || text.length === 0 || /[\r\n]/.test(text)) return false
  if (/(?:\s&&\s|\s\|\|\s|\s[;|]\s|\s--?[A-Za-z0-9]|["'`])/.test(text)) return false
  // 禁止空格紧跟路径分隔符（如 `cp /home/a /home/b` 或 `a.txt and /home/b`），避免把多路径合并吞掉。
  if (/\s[\\/]/.test(text)) return false
  // Windows 盘符路径（含 `C:\`、`C:\\`、`C:/`）：要求最后一个分隔符之后无空白，避免误吞 `C:\a.py is ready`。
  if (/^[A-Za-z]:(?:\\\\|\\|\/(?!\/))/.test(text)) {
    if (/\s[A-Za-z]:[\\/]/.test(text)) return false
    const lastSep = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
    return lastSep >= 2 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // UNC 路径（`\\server\share`、`\\\\server\\share`、`//server/share/rest`）
  if (/^(?:\\\\\\\\[^\\/\s:*?"<>|]+\\\\\\\\|\\\\[^\\/\s:*?"<>|]+\\|\/\/[A-Za-z0-9][A-Za-z0-9._-]*\/[^/\r\n]+\/)/.test(text)) {
    const lastSep = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
    return lastSep >= 2 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // `~/` 或 `~\` 家目录路径：要求最后一个 `/` 或 `\` 之后不含空白，避免误吞 `~/a is ready`
  if (/^~(?:\/|\\\\|\\)/.test(text)) {
    const lastSep = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
    return lastSep >= 1 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // POSIX 常见敏感根路径：要求存在目录段且最后一段不含空白，避免误吞 `/home/user/proj is ready`
  if (new RegExp(`^\\/${POSIX_HOME_ROOTS}\\/`).test(text)) {
    const lastSlash = text.lastIndexOf('/')
    return lastSlash > 0 && lastSlash < text.length - 1 && !/\s/.test(text.slice(lastSlash + 1))
  }
  return false
}

function isEmailLocalChar(code) {
  return (
    (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || code === 46
    || code === 95
    || code === 37
    || code === 43
    || code === 45
  )
}

function isEmailDomainChar(code) {
  return (
    (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || code === 46
    || code === 45
  )
}

function isWordChar(code) {
  return (
    (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || code === 95
  )
}

const EMAIL_DOMAIN_RE = /^(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/

/**
 * 线性时间邮箱脱敏：先定位 `@` 再向左右扩展，无本地部分 128 字符上限且零回溯。
 * @param {string} text 原文本。
 * @returns {string} 脱敏后的文本。
 */
function scrubEmails(text) {
  let at = text.indexOf('@')
  if (at === -1) return text
  let out = ''
  let cursor = 0
  let lastScanStop = 0
  while (at !== -1) {
    let localStart = at
    while (localStart > lastScanStop && isEmailLocalChar(text.charCodeAt(localStart - 1))) {
      localStart -= 1
    }
    if (localStart < at) {
      let domainEnd = at + 1
      const domainLimit = Math.min(text.length, at + 1 + 255)
      while (domainEnd < domainLimit && isEmailDomainChar(text.charCodeAt(domainEnd))) {
        domainEnd += 1
      }
      while (domainEnd > at + 1 && (text.charCodeAt(domainEnd - 1) === 46 || text.charCodeAt(domainEnd - 1) === 45)) {
        domainEnd -= 1
      }
      const boundaryOk = domainEnd === text.length || !isWordChar(text.charCodeAt(domainEnd))
      const domain = text.slice(at + 1, domainEnd)
      if (boundaryOk && domain.length <= 255 && EMAIL_DOMAIN_RE.test(domain)) {
        out += `${text.slice(cursor, localStart)}[邮箱已省略]`
        cursor = domainEnd
        lastScanStop = domainEnd
        at = text.indexOf('@', domainEnd)
        continue
      }
    }
    lastScanStop = at + 1
    at = text.indexOf('@', at + 1)
  }
  if (cursor === 0) return text
  return out + text.slice(cursor)
}

function isLongSensitiveNumber(digits) {
  if (EPOCH_MS_PATTERN.test(digits)) return false
  return /^(?:\d{17}[0-9Xx]|\d{11,})$/.test(digits)
}

function skipWsLeft(text, idx) {
  let i = idx
  while (i >= 0 && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')) i -= 1
  return i
}

function skipWsRight(text, idx) {
  let i = idx
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')) i += 1
  return i
}

function isJsonArrayStart(text, bracketIdx) {
  const before = skipWsLeft(text, bracketIdx - 1)
  if (before < 0) return true
  const ch = text[before]
  return ch === ':' || ch === ',' || ch === '['
}

/**
 * 判断长数字是否处于 JSON 裸数值位置（对象属性值或任意长度数组元素），以便替换为合法 JSON 字符串。
 * @param {string} full 原文本。
 * @param {number} numStart 数值起始下标（含可选负号）。
 * @param {number} numEnd 数值结束下标。
 * @param {Array<{kind: '['|'{', isJsonArray: boolean, poisoned: boolean}>} containers 当前词法容器栈。
 * @returns {boolean} 是否处于 JSON 裸数值位置。
 */
function isJsonBareNumberContext(full, numStart, numEnd, containers) {
  const leftIdx = skipWsLeft(full, numStart - 1)
  const rightIdx = skipWsRight(full, numEnd)
  const leftCh = leftIdx >= 0 ? full[leftIdx] : ''
  const rightCh = rightIdx < full.length ? full[rightIdx] : ''
  // JSON 对象属性值：`"key": 6222021234567890123`
  if (leftCh === ':' && (rightCh === ',' || rightCh === '}' || rightIdx === full.length)) {
    const beforeColon = skipWsLeft(full, leftIdx - 1)
    if (beforeColon >= 0 && full[beforeColon] === '"') return true
  }
  // JSON 数组元素：`[6222021234567890123]` 或任意长度数组中的 `[0, 1, ..., 6222021234567890123]`
  if ((leftCh === '[' || leftCh === ',') && (rightCh === ',' || rightCh === ']')) {
    if (leftCh === '[') return isJsonArrayStart(full, leftIdx)
    const top = containers.length > 0 ? containers[containers.length - 1] : null
    return top !== null && top.kind === '[' && top.isJsonArray && !top.poisoned
  }
  return false
}

const LONG_NUMBER_RE = /(-?)(\b(?:\d{17}[0-9Xx]|\d{11,})\b)/g

function scrubLongNumbers(text) {
  let scanPos = 0
  let inDoubleQuote = false
  /** @type {Array<{kind: '['|'{', isJsonArray: boolean, poisoned: boolean}>} */
  const containers = []
  return text.replace(LONG_NUMBER_RE, (fullMatch, sign, digits, offset, full) => {
    const digitsStart = offset + sign.length
    const digitsEnd = digitsStart + digits.length
    // 避开浮点数小数部分（如 `3.141592653589793`）。
    if (sign === '' && digitsStart > 1 && full[digitsStart - 1] === '.') {
      const prevCode = full.charCodeAt(digitsStart - 2)
      if (prevCode >= 48 && prevCode <= 57) return fullMatch
    }
    if (EPOCH_MS_PATTERN.test(digits)) return fullMatch
    if (insideUuid(full, digitsStart, digitsEnd)) return fullMatch
    while (scanPos < offset) {
      const ch = full[scanPos]
      if (inDoubleQuote) {
        if (ch === '\n' || ch === '\r') {
          inDoubleQuote = false
        } else if (ch === '\\') {
          scanPos += 2
          continue
        } else if (ch === '"') {
          inDoubleQuote = false
        }
        scanPos += 1
        continue
      }
      if (ch === '"') {
        inDoubleQuote = true
      } else if (ch === '[') {
        containers.push({ kind: '[', isJsonArray: isJsonArrayStart(full, scanPos), poisoned: false })
      } else if (ch === '{') {
        containers.push({ kind: '{', isJsonArray: false, poisoned: false })
      } else if (ch === ']') {
        if (containers.length > 0 && containers[containers.length - 1].kind === '[') containers.pop()
      } else if (ch === '}') {
        if (containers.length > 0 && containers[containers.length - 1].kind === '{') containers.pop()
      } else if ((ch === ';' || ch === '=') && containers.length > 0) {
        containers[containers.length - 1].poisoned = true
      }
      scanPos += 1
    }
    if (!inDoubleQuote && isJsonBareNumberContext(full, offset, digitsEnd, containers)) {
      return '"[编号已省略]"'
    }
    return `${sign}[编号已省略]`
  })
}

const SCRUBBERS = [
  {
    // 引号包裹的 JSON 转义 Windows 路径（允许目录/文件名含空格，如 `{"path":"C:\\Users\\Alice Smith\\migrate.py"}`）。
    id: 'windows-quoted-json-path',
    pattern: /(\\")([A-Za-z]:\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(\\")|(?<!\\)(")([A-Za-z]:\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(")/g,
    replacement: (_full, eOpen, _eBody, eClose, open, _body, close) => (
      eOpen ? `${eOpen}[路径已省略]${eClose}` : `${open}[路径已省略]${close}`
    ),
  },
  {
    // JSON 转义形态的 Windows 路径（含目录空格），优先于普通反斜杠规则，绝不吞掉 JSON 结尾的 `\"`。
    id: 'windows-json-path',
    pattern: new RegExp(
      `(?<![A-Za-z0-9_])[A-Za-z]:\\\\\\\\(?:${WIN_DIR_SEG}(?:\\\\\\\\|\\/))*(?:${WIN_TAIL_SEG})`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的普通 Windows 路径（支持带空格目录与文件名，如 `"C:\Users\Alice Smith\my doc.py"`）；
    // 禁止把 JSON 字符串内的 `\"` / `\n` 误当作路径收口，保持 JSON 合法。
    id: 'windows-quoted-path',
    pattern: /(?<!\\)(["'`])([A-Za-z]:(?:\/(?!\/)[^"'`\\:*?<>|\r\n]+|\\(?![\\"])(?:[^"'`\\:*?<>|\r\n]|\\(?![\\"nrt]))+))(?<!\\)\1/g,
    replacement: '$1[路径已省略]$1',
  },
  {
    // 普通 Windows 路径（反斜杠与正斜杠，目录段支持空格），排除 `x://` URL 与 `\"` JSON 转义引号。
    id: 'windows-path',
    pattern: new RegExp(
      `(?<![A-Za-z0-9_])[A-Za-z]:(?:\\\\(?![\\\\"])|\\/(?!\\/))(?:${WIN_DIR_SEG}(?:\\\\(?![\\\\"])|\\/))*(?:${WIN_TAIL_SEG})`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的 JSON 转义 UNC 路径（支持带空格共享名/目录）。
    id: 'unc-quoted-json-path',
    pattern: /(\\")(\\\\\\\\[^"\\/\s:*?<>|\r\n]+\\\\\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(\\")|(?<!\\)(")(\\\\\\\\[^"\\/\s:*?<>|\r\n]+\\\\\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(")/g,
    replacement: (_full, eOpen, _eBody, eClose, open, _body, close) => (
      eOpen ? `${eOpen}[路径已省略]${eClose}` : `${open}[路径已省略]${close}`
    ),
  },
  {
    // JSON 转义形态的 UNC 路径（如 `\\\\fileserver\\share\\dir\\file`）。
    id: 'unc-json-path',
    pattern: new RegExp(
      `\\\\\\\\\\\\\\\\[^\\\\/\\s:*?"<>|\\r\\n]+\\\\\\\\(?:${WIN_DIR_SEG}\\\\\\\\)*[^\\\\/\\s:*?"<>|\\r\\n]+`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的普通 UNC 路径（反斜杠与正斜杠，支持空格，不跨 JSON `\"` / `\n` 转义）。
    id: 'unc-quoted-path',
    pattern: /(?<!\\)(["'`])(\\\\[^\\/\s:*?"<>|\r\n]+\\(?:[^"'`\\:*?<>|\r\n]|\\(?![\\"nrt]))+|\/\/[A-Za-z0-9][A-Za-z0-9._-]*\/[^"'`\\/\r\n]+\/[^"'`\\\r\n]+)(?<!\\)\1/g,
    replacement: '$1[路径已省略]$1',
  },
  {
    id: 'unc-path',
    pattern: new RegExp(
      `\\\\\\\\[^\\\\/\\s:*?"<>|\\r\\n]+\\\\(?:${WIN_DIR_SEG}\\\\)*[^\\\\/\\s:*?"<>|\\r\\n]+`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 正斜杠 UNC 路径（如 `//fileserver/share/team/secret.docx`），排除 `http(s)://`、`file://` 与 `// comment`。
    id: 'unc-slash-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,[{])\\/\\/[A-Za-z0-9][A-Za-z0-9._-]*\\/(?:${POSIX_SPACE_DIR_SEG}\\/)+[^\\s"'\`),}\\]]+`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的 POSIX 敏感根路径与 `~/` 家目录路径（允许空格，如 `{"path":"/Users/Alice Smith/app.js"}`，不跨 JSON `\"` / `\n`）。
    id: 'posix-quoted-path',
    pattern: new RegExp(
      `(\\\\["'])(\\/${POSIX_HOME_ROOTS}\\/[^"'\\\\\\r\\n]+|~(?:\\/|\\\\\\\\)[^"'\\\\\\r\\n]+)(\\1)|(?<!\\\\)(["'\`])(\\/${POSIX_HOME_ROOTS}\\/[^"'\`\\\\\\r\\n]+|~(?:\\/[^"'\`\\\\\\r\\n]+|\\\\\\\\(?:[^"'\`\\\\\\r\\n]|\\\\\\\\)+|\\\\(?![\\\\"])(?:[^"'\`\\\\\\r\\n]|\\\\(?![\\\\"nrt]))+))(?<!\\\\)\\4`,
      'g',
    ),
    replacement: (_full, eOpen, _eBody, eClose, open) => (
      eOpen ? `${eOpen}[路径已省略]${eClose}` : `${open}[路径已省略]${open}`
    ),
  },
  {
    // 用 lookbehind 保留前导分隔符/引号与 file:// 前缀，支持有界目录空格，绝不输出 `$1`、不破坏 JSON、不误伤 http(s) URL。
    id: 'posix-home-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,:]|file:\\/\\/)\\/${POSIX_HOME_ROOTS}\\/(?:${POSIX_SPACE_DIR_SEG}\\/+)*${POSIX_UNQUOTED_TAIL_OPT}`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // JSON 转义反斜杠家目录路径（如 `~\\Documents\\secret.txt`）。
    id: 'tilde-json-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,:])~\\\\\\\\(?:${WIN_DIR_SEG}(?:\\\\\\\\|\\/))*(?:[^\\\\/\\s:*?"<>|\\r\\n]+)`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // `~/...` 与 `~\...` 家目录路径（支持有界目录空格、反斜杠转义空格与 Windows 目录空格）。
    id: 'tilde-home-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,:])~(?:\\/(?:(?:${POSIX_SPACE_DIR_SEG}\\/+)+${POSIX_UNQUOTED_TAIL_OPT}|${POSIX_UNQUOTED_TAIL_REQ})|\\\\(?![\\\\"])(?:${WIN_DIR_SEG}(?:\\\\(?![\\\\"])|\\/))*(?:[^\\\\/\\s:*?"<>|\\r\\n]+))`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    id: 'email',
    apply: scrubEmails,
  },
  {
    // 仅脱敏 11 位及以上的长编号（手机号/卡号/身份证号/长账号），避开日期/时间戳/UUID/小数，并在 JSON 数值位保持 JSON 合法。
    id: 'long-number',
    apply: scrubLongNumbers,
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
  'change_me',
  'change-me',
  'replaceme',
  'replace_me',
  'replace-me',
  'replace_this',
  'replace-this',
  'not_set',
  'not-set',
  'notset',
  'not_configured',
  'not-configured',
  'todo',
  'tbd',
  'fixme',
  'set_me',
  'set-me',
  'fill_me',
  'fill-me',
  'insert_here',
  'insert-here',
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
  const compactFullNoVer = compactFull.replace(/(?:v?\d{1,3})$/, '')
  if (compactFullNoVer !== compactFull && NON_SENSITIVE_ARG_KEYS.has(compactFullNoVer)) return true
  const lastSeg = trimmed.split('.').pop() ?? trimmed
  const compactSeg = lastSeg.toLowerCase().replace(/[_-]/g, '')
  if (NON_SENSITIVE_ARG_KEYS.has(compactSeg)) return true
  const compactSegNoVer = compactSeg.replace(/(?:v?\d{1,3})$/, '')
  return compactSegNoVer !== compactSeg && NON_SENSITIVE_ARG_KEYS.has(compactSegNoVer)
}

const BENIGN_NAMED_PLACEHOLDER_RE =
  /^(?:your|example|sample|dummy|fake|placeholder)[_-](?:api[_-]?key|api[_-]?token|api[_-]?secret|access[_-]?key|access[_-]?token|auth[_-]?token|bearer[_-]?token|refresh[_-]?token|session[_-]?token|client[_-]?secret|app[_-]?secret|jwt[_-]?secret|webhook[_-]?secret|signing[_-]?secret|private[_-]?key|secret[_-]?key|secret[_-]?token|secret|token|password|passwd|passphrase|pwd|key|credential|cookie)(?:[_-]here)?$/i

function isLikelySecretTemplateInner(inner) {
  const s = inner.trim()
  if (s.length === 0) return false
  if (/^(?:sk-|rk_|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza|npm_|AKIA|ASIA|LTAI|AKID|eyJ)/.test(s)) {
    return true
  }
  // 排除混合大小写且含数字的不透明随机口令（如 `S3cureRealPass99`），
  // 同时允许全大写环境变量（`DB_PASS_2`、`OPENAI_API_KEY`）与无数字驼峰/点分变量（`secrets.apiKey`）。
  if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /\d/.test(s)) return true
  return false
}

function isBenignPlaceholderValue(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed.length === 0) return true
  if (BENIGN_PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return true
  // 全星号/掩码符（如 `***`、`••••••`、`xxxxxx`）
  if (/^[*•·xX\-_]+$/.test(trimmed)) return true
  // 精确的占位短语（如 `YOUR_API_KEY`、`your_token_here`）：仅允许全大写或全小写且命中已知有限短语集，
  // 彻底阻止 `your_S3cureRealPass99` 等真实口令借通配前缀绕过。
  if (
    (trimmed === trimmed.toUpperCase() || trimmed === trimmed.toLowerCase())
    && BENIGN_NAMED_PLACEHOLDER_RE.test(trimmed)
  ) {
    return true
  }
  // 模板/环境变量占位符（如 `${OPENAI_API_KEY}`、`%PASSWORD%`、`{{API_KEY}}`、`<YOUR_TOKEN>`）
  const tplMatch =
    /^(?:\$\{([A-Za-z0-9_.-]+)\}|\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|%([A-Za-z_][A-Za-z0-9_.-]{1,63})%|<([A-Za-z0-9_.\s-]{2,64})>)$/.exec(trimmed)
  if (tplMatch) {
    const inner = tplMatch[1] ?? tplMatch[2] ?? tplMatch[3] ?? tplMatch[4] ?? ''
    if (!isLikelySecretTemplateInner(inner)) return true
  }
  // Shell 环境变量占位符（仅全大写 `$PASSWORD` / `$API_KEY`，避免放过 `$supersecretpassword` 或 `$MyPass123`）
  if (/^\$[A-Z_][A-Z0-9_]{1,63}$/.test(trimmed)) {
    return true
  }
  return false
}

const KEY_VERSION_SUFFIX = '(?:[_-]?(?:v\\d{1,3}|\\d{1,3}|new|old|prod|dev|test|staging|local|backup|primary|secondary))?'
const CN_KEY_VERSION_SUFFIX = '(?:[_-]?(?:v\\d{1,3}|\\d{1,3}))?'
const PWD_KEY_RE = new RegExp(`(?:^|[_.-])pwd${KEY_VERSION_SUFFIX}$`, 'i')

function isPwdKey(keyName) {
  if (typeof keyName !== 'string') return false
  return PWD_KEY_RE.test(normalizeArgKey(keyName))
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

/** 通用高置信凭据键名片段（中英文，含复数、pwd 与有界版本/环境后缀；排除裸 `key`，非凭据键与路径型 `*pwd` 由共享谓词过滤）。 */
const CREDENTIAL_KEY_CORE =
  `(?:(?:api[_-]?(?:keys?|tokens?|secrets?)|secret[_-]?(?:keys?|tokens?)|client[_-]?secrets?|app[_-]?secrets?|jwt[_-]?secrets?|signing[_-]?secrets?|webhook[_-]?secrets?|private[_-]?keys?|access[_-]?(?:keys?|tokens?)|auth[_-]?tokens?|refresh[_-]?tokens?|session[_-]?tokens?|bearer[_-]?tokens?|encryption[_-]?keys?|master[_-]?keys?|passphrases?|passwd|passwords?|secrets?|tokens?|pwd)${KEY_VERSION_SUFFIX}|(?:密码|口令|密钥)${CN_KEY_VERSION_SUFFIX})`

const ASSIGNED_KEY_PREFIX =
  `((?:\\\\?["'])?(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,64}${CREDENTIAL_KEY_CORE})(?:\\\\?["'])?\\s*[:=]\\s*)`

/** 双引号内 JSON/ASCII 凭据值原子（支持完整 JSON 转义序列 `\\`、`\"`、`\uXXXX` 等，各分支首字符互斥、零回溯）。 */
const DOUBLE_QUOTED_CRED_VALUE =
  '(?:\\\\(?:u[0-9a-fA-F]{4}|[^\\r\\n])|[!#$%&\'()*+,\\-./0-9:;<=>?@A-Z[\\]^_`a-z{|}~]){8,}'

/** 单引号内凭据值原子（支持 `\'` / `\\` 转义与双引号字符）。 */
const SINGLE_QUOTED_CRED_VALUE =
  '(?:\\\\[^\\r\\n]|[!#$%&()*+,\\-./0-9:;<=>?@A-Z[\\]^_`a-z{|}~"]){8,}'

/**
 * 二次转义 JSON 引号（`\"...\"` / `\'...\'`）内凭据值原子：
 * - `\\\\\\\\`（4 反斜杠）代表内层字面反斜杠；
 * - `\\\\\\["']`（3 反斜杠 + 引号）代表内层转义引号；
 * - `\\\\[^"'\\\\\\r\\n]`（2 反斜杠 + 字符）代表内层 `\n`/`\t`/`\uXXXX` 等；
 * 单个 `\"`（或 `5` 个反斜杠里的尾 `\"`）留给闭合定界符，避免吃穿后续字段。
 */
const ESCAPED_QUOTED_CRED_VALUE =
  '(?:\\\\\\\\\\\\\\\\|\\\\\\\\\\\\["\']|\\\\\\\\[^"\'\\\\\\r\\n]|[!#$%&()*+,\\-./0-9:;<=>?@A-Z[\\]^_`a-z{|}~]){8,}'

/** 未加引号的凭据值（允许常见口令特殊字符，停在空白/引号/逗号/括号前）。 */
const BARE_CRED_VALUE = '[A-Za-z0-9_\\-./+=!@#$%^&*~?]{8,}'

// 键名前缀带左边界与 64 字符上限，避免长无分隔串触发 O(n^2) 回溯；拆分为双引号/单引号/二次转义/裸值四条无歧义规则。
const ASSIGNED_DOUBLE_QUOTED_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(?<!\\\\)(")(?!\\[凭据已脱敏\\])(${DOUBLE_QUOTED_CRED_VALUE})"`,
  'gi',
)

const ASSIGNED_SINGLE_QUOTED_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(?<!\\\\)(')(?!\\[凭据已脱敏\\])(${SINGLE_QUOTED_CRED_VALUE})'`,
  'gi',
)

const ASSIGNED_ESCAPED_QUOTED_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(\\\\)(["'])(?!\\[凭据已脱敏\\])(${ESCAPED_QUOTED_CRED_VALUE})\\3\\4`,
  'gi',
)

const ASSIGNED_BARE_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(?!\\\\?["'])(?!\\[凭据已脱敏\\])(${BARE_CRED_VALUE})`,
  'gi',
)

const DOTTED_IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\??\.[A-Za-z_$][A-Za-z0-9_$]*)+$/
const PURE_IDENTIFIER_RE = /^[A-Za-z_]+$/
const CODE_DECL_BEFORE_KEY_RE =
  /(?:^|[;{(\r\n\s])(?:const|let|var|val|final|private|public|protected|static|return)\s+$/
const SHELL_COMPAT_DECL_BEFORE_KEY_RE =
  /(?:^|[;{(\r\n\s])(?:local|readonly)\s+$/
const CODE_RECEIVER_KEY_RE =
  /^(?:this|self|cls|ctx|req|res|request|response|state|props|opts|options|cfg|config|params|headers|session|user|client)\./i
const TS_TYPE_TAIL_RE =
  /^\s*[|&]\s*(?:null|undefined|string|number|boolean|unknown|any|never|[A-Z][A-Za-z0-9_]*)\b/

function hasOpaqueTokenSegment(dottedValue) {
  for (const seg of dottedValue.split(/\??\./)) {
    if (seg.length < 16) continue
    if (/^[A-Z0-9_]+$/.test(seg) && seg.includes('_')) continue
    const digits = (seg.match(/\d/g) ?? []).length
    if (digits >= 3 && /[A-Za-z]/.test(seg)) return true
  }
  return false
}

function isPureIdentifierCodeContext(keyName, bareCtx) {
  const { text, matchStart, prefix, endIndex } = bareCtx
  if (typeof text !== 'string' || typeof matchStart !== 'number' || typeof prefix !== 'string') return false
  // 带引号的键（如 `"password": supersecret`）不属于代码变量声明
  if (prefix.startsWith('"') || prefix.startsWith('\'') || prefix.startsWith('\\')) return false
  if (prefix.includes('=')) {
    const hasSpacedEquals = /\s=\s/.test(prefix)
    // 1. 明确声明关键字前缀（如 `const token = defaultAuthToken`、`export const token = ...`）；
    //    刻意排除裸 `export `，且对同时属于 Shell 字面量赋值的 `local`/`readonly` 要求 `=` 两侧留白
    //    （`local PASSWORD=literal` / `readonly password=literal` 失败关闭，Lua/TS `local password = someVar` 保留）。
    const beforeKey = text.slice(Math.max(0, matchStart - 32), matchStart)
    if (CODE_DECL_BEFORE_KEY_RE.test(beforeKey)) return true
    if (hasSpacedEquals && SHELL_COMPAT_DECL_BEFORE_KEY_RE.test(beforeKey)) return true
    // 2. 代码对象接收器赋值（如 `this.token = incomingToken`、`self.password = raw_password`）；
    //    要求 `=` 两侧留白，确保无空格 `.properties`（如 `user.password=literal`、`config.password=literal`）失败关闭。
    if (hasSpacedEquals && CODE_RECEIVER_KEY_RE.test(keyName)) return true
  } else if (prefix.includes(':') && typeof endIndex === 'number') {
    // 3. 强类型联合/交叉标注（如 `password: PasswordSchema | undefined`）
    const tail = text.slice(endIndex, Math.min(text.length, endIndex + 32))
    if (TS_TYPE_TAIL_RE.test(tail)) return true
  }
  return false
}

const CODE_DOTTED_ROOT_RE =
  /^(?:process|env|os|sys|req|request|res|response|ctx|context|cfg|config|settings|app|client|server|session|user|auth|headers|cookies|params|query|body|state|props|opts|options|this|self|cls|localStorage|sessionStorage|document|window|globalThis|import|Deno|Bun|z)\??\./

function isBareCodeExpression(keyName, value, bareCtx) {
  const { text, prefix, endIndex } = bareCtx
  // 1. 紧跟函数调用 `(`、索引 `[`、泛型 `<`、作用域 `::` 或成员箭头 `->`
  if (typeof text === 'string' && typeof endIndex === 'number' && endIndex < text.length) {
    const nextCh = text[endIndex]
    if (nextCh === '(' || nextCh === '[' || nextCh === '<') return true
    if (nextCh === ':' && text[endIndex + 1] === ':') return true
    if (nextCh === '>' && value.endsWith('-')) return true
  }
  // 2. 点分属性/方法引用（如 `process.env.GITHUB_TOKEN`、`req.cookies.token`、`req?.headers?.authorization`）；
  //    无空格的 `.env` 形态（如 `password=alpha.beta.gamma`）若无已知代码根对象且非代码声明则失败关闭。
  if (DOTTED_IDENTIFIER_RE.test(value) && !hasOpaqueTokenSegment(value)) {
    const hasSpacedAssign = typeof prefix === 'string' && /(?:\s[:=]|[:=]\s)/.test(prefix)
    if (
      value.includes('?.')
      || CODE_DOTTED_ROOT_RE.test(value)
      || isPureIdentifierCodeContext(keyName, bareCtx)
      || hasSpacedAssign
    ) {
      return true
    }
  }
  // 3. 纯字母下划线裸标识符：仅在明确代码语法上下文（声明关键字/对象接收器/类型标注）中豁免，
  //    .env / INI / YAML / Shell / Query 中的纯字母裸口令（如 `password=supersecretpassword`）失败关闭。
  if (PURE_IDENTIFIER_RE.test(value) && isPureIdentifierCodeContext(keyName, bareCtx)) return true
  return false
}

function isSensitiveAssignedPair(keyName, value, bareCtx) {
  if (isNonSensitiveKeyName(keyName)) return false
  if (isPwdKey(keyName) && looksLikeFilePath(value)) return false
  if (isBenignPlaceholderValue(value)) return false
  if (bareCtx && isBareCodeExpression(keyName, value, bareCtx)) return false
  return true
}

function hasAssignedCredential(text) {
  for (const [re, valueGroup, isBare] of [
    [ASSIGNED_DOUBLE_QUOTED_RE, 4, false],
    [ASSIGNED_SINGLE_QUOTED_RE, 4, false],
    [ASSIGNED_ESCAPED_QUOTED_RE, 5, false],
    [ASSIGNED_BARE_RE, 3, true],
  ]) {
    re.lastIndex = 0
    let match
    while ((match = re.exec(text)) !== null) {
      const bareCtx = isBare
        ? { text, matchStart: match.index, prefix: match[1], endIndex: match.index + match[0].length }
        : undefined
      if (isSensitiveAssignedPair(match[2], match[valueGroup], bareCtx)) return true
    }
  }
  return false
}

function maskAssignedCredentials(text) {
  const afterDouble = text.replace(ASSIGNED_DOUBLE_QUOTED_RE, (full, prefix, keyName, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${quote}[凭据已脱敏]${quote}`
  })
  const afterSingle = afterDouble.replace(ASSIGNED_SINGLE_QUOTED_RE, (full, prefix, keyName, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${quote}[凭据已脱敏]${quote}`
  })
  const afterEscaped = afterSingle.replace(ASSIGNED_ESCAPED_QUOTED_RE, (full, prefix, keyName, esc, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${esc}${quote}[凭据已脱敏]${esc}${quote}`
  })
  return afterEscaped.replace(ASSIGNED_BARE_RE, (full, prefix, keyName, val, offset, whole) => {
    const bareCtx = { text: whole, matchStart: offset, prefix, endIndex: offset + full.length }
    if (!isSensitiveAssignedPair(keyName, val, bareCtx)) return full
    return `${prefix}[凭据已脱敏]`
  })
}

const PRIVATE_KEY_HEADER = '-----BEGIN (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_FOOTER = '-----END (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_SCAN_RE = new RegExp(PRIVATE_KEY_HEADER)
const PRIVATE_KEY_FOOTER_SCAN_RE = new RegExp(PRIVATE_KEY_FOOTER)
const PRIVATE_KEY_FULL_RE = new RegExp(`${PRIVATE_KEY_HEADER}[\\s\\S]*?${PRIVATE_KEY_FOOTER}`, 'g')
const PEM_METADATA_LINE_RE = /^(?:[-+>| \t]{0,4})?(?:Proc-Type|DEK-Info|Version|Comment|Charset|Hash|MessageID)\s*:/i
const MAX_PEM_ENVELOPE_DEPTH = 4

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

/**
 * 线性时间单行引号信封定位器：对同一物理行维持单调前进的词法游标，
 * 精确识别闭合的 JSON 字符串（`"..."`）、二次转义 JSON 字符串（`\"...\"`）或单引号字符串（`'...'`），
 * 区分内容中的转义引号（`\"`、`\\\"`、`\'`）与真正的字符串闭合定界符，且严格 O(N) 无回溯。
 * @param {string} text 原文本。
 */
function createLineEnvelopeLexer(text) {
  let lineBegin = -1
  let lineEnd = -1
  let pos = 0
  let doubleExhausted = false
  let escapedDoubleExhausted = false
  let singleExhausted = false

  return function findEnclosing(target) {
    if (target < lineBegin || target >= lineEnd) {
      lineBegin = text.lastIndexOf('\n', target - 1) + 1
      const nl = text.indexOf('\n', target)
      lineEnd = nl === -1 ? text.length : nl
      pos = lineBegin
      doubleExhausted = false
      escapedDoubleExhausted = false
      singleExhausted = false
    }
    while (pos < target && pos < lineEnd) {
      const ch = text[pos]
      if (ch === '"' && !doubleExhausted) {
        const open = pos
        let j = pos + 1
        let closed = -1
        while (j < lineEnd) {
          const c = text[j]
          if (c === '\\') {
            j += 2
            continue
          }
          if (c === '"') {
            closed = j
            break
          }
          j += 1
        }
        if (closed === -1) {
          doubleExhausted = true
          pos += 1
          continue
        }
        pos = closed + 1
        if (target > open && target < closed) {
          // 闭合双引号后面不能直接紧贴标识符字符（如 `prefix "-----BEGIN... MIIE"TAIL`），防止截断泄漏。
          if (closed + 1 >= lineEnd || !isWordChar(text.charCodeAt(closed + 1))) {
            return { kind: 'double', open, close: closed }
          }
        }
        continue
      }
      if (ch === '\\') {
        let b = 0
        while (pos + b < lineEnd && text[pos + b] === '\\') b += 1
        if (pos + b < lineEnd && text[pos + b] === '"' && b % 4 === 1 && !escapedDoubleExhausted) {
          const open = pos + b - 1
          let j = open + 2
          let closedQuote = -1
          let abortedAt = -1
          while (j < lineEnd) {
            const c = text[j]
            if (c === '\\') {
              let sb = 0
              while (j + sb < lineEnd && text[j + sb] === '\\') sb += 1
              if (j + sb < lineEnd && text[j + sb] === '"') {
                if (sb % 4 === 1) {
                  closedQuote = j + sb
                  break
                }
                if (sb % 2 === 0) {
                  abortedAt = j + sb
                  break
                }
                // sb % 4 === 3：内层转义引号（如 `\\\"`），属于字符串内容而非终点。
                j = j + sb + 1
                continue
              }
              j += sb + (j + sb < lineEnd ? 1 : 0)
              continue
            }
            if (c === '"') {
              abortedAt = j
              break
            }
            j += 1
          }
          if (closedQuote !== -1) {
            pos = closedQuote + 1
            if (target >= open + 2 && target <= closedQuote - 1) {
              if (closedQuote + 1 >= lineEnd || !isWordChar(text.charCodeAt(closedQuote + 1))) {
                return { kind: 'escaped-double', open, close: closedQuote }
              }
            }
            continue
          }
          if (abortedAt !== -1) {
            pos = abortedAt
            continue
          }
          escapedDoubleExhausted = true
          pos = open + 2
          continue
        }
        // 偶数反斜杠后紧跟 `"` 时停在 `"` 前，让下一轮按普通双引号处理。
        if (pos + b < lineEnd && text[pos + b] === '"' && b % 2 === 0) {
          pos += b
        } else {
          pos += b + (pos + b < lineEnd ? 1 : 0)
        }
        continue
      }
      if (ch === '\'' && !singleExhausted) {
        // 跳过英文缩略撇号（如 `don't`、`couldn't`）。
        if (
          pos > lineBegin
          && pos + 1 < lineEnd
          && isWordChar(text.charCodeAt(pos - 1))
          && isWordChar(text.charCodeAt(pos + 1))
        ) {
          pos += 1
          continue
        }
        const open = pos
        let j = pos + 1
        let closed = -1
        while (j < lineEnd) {
          const c = text[j]
          if (c === '\\') {
            j += 2
            continue
          }
          if (c === '\'') {
            closed = j
            break
          }
          j += 1
        }
        if (closed === -1) {
          singleExhausted = true
          pos += 1
          continue
        }
        pos = closed + 1
        if (target > open && target < closed) {
          if (closed + 1 >= lineEnd || !isWordChar(text.charCodeAt(closed + 1))) {
            return { kind: 'single', open, close: closed }
          }
        }
        continue
      }
      pos += 1
    }
    return null
  }
}

function looksLikePemBodyLine(line) {
  const cleaned = line.replace(/^[-+>| \t]{0,4}/, '').trim()
  if (cleaned.length < 8) return false
  if (/^[A-Za-z0-9+/]+={1,2}$/.test(cleaned)) return true
  if (cleaned.length >= 12 && /^[A-Za-z0-9+/=_-]+$/.test(cleaned)) {
    const hasUpper = /[A-Z]/.test(cleaned)
    const hasLower = /[a-z]/.test(cleaned)
    const hasDigitOrB64 = /[0-9+/=]/.test(cleaned)
    if (hasUpper && hasLower && hasDigitOrB64) return true
    if (cleaned.length >= 16) {
      return (hasUpper && hasLower) || (hasDigitOrB64 && (hasUpper || hasLower))
    }
  }
  return false
}

function peekNextNonEmptyLine(text, startPos, limit) {
  let pos = startPos
  while (pos < limit) {
    let scan = pos
    let brLen = 0
    let hitBegin = false
    while (scan < limit) {
      if (text[scan] === '-' && text.startsWith('-----BEGIN ', scan)) {
        hitBegin = true
        break
      }
      const br = matchLineBreak(text, scan, limit)
      if (br > 0) {
        brLen = br
        break
      }
      scan += 1
    }
    const line = text.slice(pos, scan)
    if (line.trim() !== '') {
      return { line, lineStart: pos, lineEnd: scan, brLen, hitBegin }
    }
    if (hitBegin || brLen === 0) return null
    pos = scan + brLen
  }
  return null
}

/**
 * 线性时间脱敏无 END 的截断私钥：
 * - 若落在合法 JSON 字符串 / 二次转义 JSON 字符串 / 单引号信封内，先解码信封层再递归脱敏，
 *   确保内容中的转义引号（`\"`、`\\\"`）绝不被误当终点，且输出保持合法 JSON；
 * - 否则在纯文本模式下持续吞噬至明确结构边界（下一 `-----BEGIN`、Markdown 代码围栏、
 *   转录标题 `### `、`diff --git `、正文后空行段落或文本末尾），不以固定字符/行数上限中途放行，
 *   防止超长截断私钥泄漏右侧正文。
 * @param {string} text 已经处理完完整 BEGIN..END 块的文本。
 * @param {number} [depth=0] 信封解码递归深度。
 * @returns {string} 截断私钥脱敏后的文本。
 */
function maskTruncatedPrivateKeys(text, depth = 0) {
  if (!PRIVATE_KEY_SCAN_RE.test(text)) return text
  const headerRe = new RegExp(PRIVATE_KEY_HEADER, 'g')
  const findEnclosing = depth < MAX_PEM_ENVELOPE_DEPTH ? createLineEnvelopeLexer(text) : null
  let out = ''
  let cursor = 0
  let match
  while ((match = headerRe.exec(text)) !== null) {
    const start = match.index
    const headerEnd = start + match[0].length

    const envelope = findEnclosing ? findEnclosing(start) : null
    if (envelope && envelope.open >= cursor) {
      if (envelope.kind === 'double') {
        const raw = text.slice(envelope.open, envelope.close + 1)
        try {
          const decoded = JSON.parse(raw)
          if (typeof decoded === 'string') {
            const maskedDecoded = maskPrivateKeysInner(decoded, depth + 1)
            out += `${text.slice(cursor, envelope.open)}${JSON.stringify(maskedDecoded)}`
            cursor = envelope.close + 1
            headerRe.lastIndex = cursor
            continue
          }
        } catch {
          // 非标准 JSON 转义（如裸 Windows 路径与私钥同串）：仍按已定位的闭合未转义双引号收口。
        }
        out += `${text.slice(cursor, start)}[私钥已脱敏]`
        cursor = envelope.close
        headerRe.lastIndex = envelope.close + 1
        continue
      }
      if (envelope.kind === 'escaped-double') {
        const innerStart = envelope.open + 2
        const innerEnd = envelope.close - 1
        const rawInner = text.slice(innerStart, innerEnd)
        try {
          const layer1 = JSON.parse(`"${rawInner}"`)
          const decoded = JSON.parse(`"${layer1}"`)
          if (typeof decoded === 'string') {
            const maskedDecoded = maskPrivateKeysInner(decoded, depth + 1)
            const reLayer1 = JSON.stringify(maskedDecoded).slice(1, -1)
            const reEscaped = JSON.stringify(reLayer1).slice(1, -1)
            out += `${text.slice(cursor, innerStart)}${reEscaped}`
            cursor = innerEnd
            headerRe.lastIndex = envelope.close + 1
            continue
          }
        } catch {
          // 非标准转义兜底：保留闭合 `\"`，绝不泄漏私钥正文。
        }
        out += `${text.slice(cursor, start)}[私钥已脱敏]`
        cursor = innerEnd
        headerRe.lastIndex = envelope.close + 1
        continue
      }
      if (envelope.kind === 'single') {
        const inner = text.slice(envelope.open + 1, envelope.close)
        const maskedInner = maskPrivateKeysInner(inner, depth + 1)
        out += `${text.slice(cursor, envelope.open + 1)}${maskedInner}`
        cursor = envelope.close
        headerRe.lastIndex = envelope.close + 1
        continue
      }
    }

    const limit = text.length
    let pos = headerEnd
    let seenBodyContent = false
    let blankStreak = 0

    // 1. 先吞掉头部同一行剩余内容（覆盖单行 PEM 与同行尾随文字），遇换行或下一 BEGIN 即停。
    let firstBreakLen = 0
    while (pos < limit) {
      if (text[pos] === '-' && text.startsWith('-----BEGIN ', pos)) break
      const br = matchLineBreak(text, pos, limit)
      if (br > 0) {
        firstBreakLen = br
        break
      }
      if (text[pos] !== ' ' && text[pos] !== '\t') seenBodyContent = true
      pos += 1
    }

    // 2. 逐行吞噬后续密钥体直至明确安全边界或文本末尾（fail-closed，不在密钥正文中途放行）。
    let consumeEnd = pos
    if (firstBreakLen > 0) {
      let lineStart = pos + firstBreakLen
      while (lineStart < limit) {
        let scan = lineStart
        let hitNextBegin = false
        let brLen = 0
        while (scan < limit) {
          if (text[scan] === '-' && text.startsWith('-----BEGIN ', scan)) {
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

        // 遇到 Markdown 代码围栏、转录标题或新 diff 文件头：
        // 若后续紧跟非空行仍呈 Base64 PEM 正文续段形态（疑似被空行/围栏切分），继续吞噬；否则收口保留后续正文。
        if (
          trimmed.startsWith('```')
          || trimmed.startsWith('~~~')
          || trimmed.startsWith('### ')
          || trimmed.startsWith('diff --git ')
        ) {
          const next = brLen > 0 ? peekNextNonEmptyLine(text, scan + brLen, limit) : null
          if (next && !next.hitBegin && looksLikePemBodyLine(next.line)) {
            seenBodyContent = true
            blankStreak = 0
            consumeEnd = next.lineEnd
            if (next.brLen === 0) break
            lineStart = next.lineEnd + next.brLen
            continue
          }
          break
        }
        if (trimmed === '') {
          // 兼容 PGP 头部（Version: ...）与密文体之间的单个空行；
          // 已吞过正文或连续空行时，仅在下一非空行不像 PEM Base64 续段时收口，防止空行切分泄漏后半段私钥。
          if (seenBodyContent || blankStreak >= 1) {
            const next = brLen > 0 ? peekNextNonEmptyLine(text, scan + brLen, limit) : null
            if (next && !next.hitBegin && looksLikePemBodyLine(next.line)) {
              seenBodyContent = true
              blankStreak = 0
              consumeEnd = next.lineEnd
              if (next.brLen === 0) break
              lineStart = next.lineEnd + next.brLen
              continue
            }
            break
          }
          blankStreak += 1
        } else {
          blankStreak = 0
          if (!PEM_METADATA_LINE_RE.test(lineText)) seenBodyContent = true
        }

        consumeEnd = scan
        if (hitNextBegin || brLen === 0) break
        lineStart = scan + brLen
      }
    }

    out += `${text.slice(cursor, start)}[私钥已脱敏]`
    cursor = consumeEnd
    headerRe.lastIndex = Math.max(consumeEnd, headerEnd)
  }
  out += text.slice(cursor)
  return out
}

function maskPrivateKeysInner(text, depth = 0) {
  if (!PRIVATE_KEY_SCAN_RE.test(text)) return text
  const afterFull = PRIVATE_KEY_FOOTER_SCAN_RE.test(text)
    ? text.replace(PRIVATE_KEY_FULL_RE, '[私钥已脱敏]')
    : text
  return maskTruncatedPrivateKeys(afterFull, depth)
}

const DSN_SCHEME_RE =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver|clickhouse|s?ftp|https?):\/\//gi

function isDsnHardStopChar(ch) {
  return (
    ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n'
    || ch === '/' || ch === '"' || ch === '\'' || ch === '`'
    || ch === '<' || ch === '>' || ch === '{' || ch === '}'
    || ch === '(' || ch === ')' || ch === ',' || ch === ';'
  )
}

/**
 * 线性时间定位 DSN 连接串中的口令区间（按 authority 内最后一个 `@` 切分主机，
 * 显式区分裸文本与 JSON 引号信封，支持口令含 `@`、`\`、`\n`、`\r` 与 JSON 双反斜杠）。
 * @param {string} text 原文本。
 * @returns {Array<[number, number]>} 需打码的口令起止下标列表。
 */
function findDsnPasswordRanges(text) {
  const ranges = []
  DSN_SCHEME_RE.lastIndex = 0
  let findEnclosing = null
  let match
  while ((match = DSN_SCHEME_RE.exec(text)) !== null) {
    if (findEnclosing === null) findEnclosing = createLineEnvelopeLexer(text)
    const envelope = findEnclosing(match.index)
    const inJsonEnvelope = envelope !== null && (envelope.kind === 'double' || envelope.kind === 'escaped-double')
    const authStart = match.index + match[0].length
    const scanLimit = inJsonEnvelope
      ? (envelope.kind === 'escaped-double' ? envelope.close - 1 : envelope.close)
      : text.length
    let pos = authStart
    let seenColon = false
    let lastAtPos = -1
    while (pos < scanLimit) {
      const ch = text[pos]
      if (inJsonEnvelope && ch === '\\') {
        const next = text[pos + 1]
        if (next === '"' || next === '\'') break
        if (next === '\\') {
          pos += 2
          continue
        }
        // JSON 字符串内遇到 `\n`/`\r`/`\t`：仅当此前已形成完整 `user:pass@host` 时才收口（防吃跨行日志），
        // 否则（如双引号包裹的 shell 命令里口令本身含 `\n`）继续扫描至 `@host`。
        if (next === 'n' || next === 'r' || next === 't') {
          if (seenColon && lastAtPos > authStart && pos > lastAtPos + 1) break
        }
        pos += 1
        continue
      }
      if (isDsnHardStopChar(ch)) break
      if (ch === ':') seenColon = true
      else if (ch === '@') lastAtPos = pos
      pos += 1
    }
    const segment = text.slice(authStart, pos)
    const lastAt = segment.lastIndexOf('@')
    if (lastAt > 0) {
      const hostPart = segment.slice(lastAt + 1)
      if (hostPart.length > 0 && /^[A-Za-z0-9_[-]/i.test(hostPart)) {
        const userinfo = segment.slice(0, lastAt)
        const firstColon = userinfo.indexOf(':')
        if (firstColon > 0) {
          const password = userinfo.slice(firstColon + 1)
          if (password.length >= 4 && password !== '[凭据已脱敏]' && !isBenignPlaceholderValue(password)) {
            ranges.push([authStart + firstColon + 1, authStart + lastAt])
          }
        }
      }
    }
    DSN_SCHEME_RE.lastIndex = pos
  }
  return ranges
}

function hasDsnPassword(text) {
  return findDsnPasswordRanges(text).length > 0
}

function maskDsnPasswords(text) {
  const ranges = findDsnPasswordRanges(text)
  if (ranges.length === 0) return text
  let out = ''
  let cursor = 0
  for (const [start, end] of ranges) {
    out += `${text.slice(cursor, start)}[凭据已脱敏]`
    cursor = end
  }
  return out + text.slice(cursor)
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
    mask: text => maskPrivateKeysInner(text, 0),
  },
  {
    id: 'dsn-password',
    confidence: 'high',
    scan: hasDsnPassword,
    mask: maskDsnPasswords,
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

const SENSITIVE_ARG_KEY_RE = new RegExp(
  `(?:^|[_.-])(?:passwords?|passwd|passphrases?|pgpassword|pwd|secrets?|tokens?|api[_-]?keys?|secret[_-]?keys?|private[_-]?keys?|access[_-]?keys?|encryption[_-]?keys?|master[_-]?keys?|authorization|cookies?|set[_-]?cookie|x[_-]?api[_-]?keys?|x[_-]?auth[_-]?tokens?)${KEY_VERSION_SUFFIX}$|(?:密码|口令|密钥)${CN_KEY_VERSION_SUFFIX}$`,
  'i',
)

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
  if (isPwdKey(key) && typeof value === 'string' && looksLikeFilePath(value)) return false
  return SENSITIVE_ARG_KEY_RE.test(normalizeArgKey(key))
}

const PATH_ARG_KEY_RE =
  /(?:^|[_.-])(?:path|filepath|filename|file|dir|dirpath|directory|folder|cwd|pwd|workdir|rootdir)$/i

function isPathLikeArgKey(key) {
  if (typeof key !== 'string' || key.trim() === '') return false
  return PATH_ARG_KEY_RE.test(normalizeArgKey(key))
}

function isScrubbableAbsolutePath(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || /[\r\n]/.test(raw)) return false
  if (/(?:\s&&\s|\s\|\|\s|\s[;|]\s|\s--?[A-Za-z0-9])/.test(raw)) return false
  return (
    /^[A-Za-z]:(?:\\\\|\\|\/(?!\/))/.test(raw)
    || /^(?:\\\\\\\\[^\\/\s:*?"<>|]+\\\\\\\\|\\\\[^\\/\s:*?"<>|]+\\|\/\/[A-Za-z0-9][A-Za-z0-9._-]*\/[^/\r\n]+\/)/.test(raw)
    || /^~(?:\/|\\\\|\\)/.test(raw)
    || new RegExp(`^\\/${POSIX_HOME_ROOTS}\\/`).test(raw)
  )
}

/**
 * 去掉机器标识与身份标识。
 * @param {string} text 原始文本。
 * @returns {string} 清洗后的文本。
 */
export function scrubText(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  if (isStandaloneScrubbablePath(text)) return '[路径已省略]'
  let out = text
  for (const scrubber of SCRUBBERS) {
    out = typeof scrubber.apply === 'function'
      ? scrubber.apply(out)
      : out.replace(scrubber.pattern, scrubber.replacement)
  }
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
 * 将结构化工具参数一次性快照为纯数据对象（供扫描与脱敏共用同一份不可变快照）：
 * - 丢弃所有 function / symbol 属性（尤其禁止自有或继承 `toJSON` 钩子进入后续序列化）；
 * - 消除带副作用 getter 在扫描与脱敏两次读取间的 TOCTOU 分歧；
 * - 保留 BigInt 与自有 `__proto__` 数据属性，并复用同一深度/节点/叶子/循环引用上限。
 * @param {unknown} value 原始结构化参数。
 * @returns {unknown} 纯数据快照。
 */
export function snapshotStructuredArgs(value) {
  const ancestors = new WeakSet()
  let visitedNodes = 0
  let visitedLeaves = 0
  let scannedChars = 0
  let budgetExceeded = false

  const walk = (node, depth) => {
    if (node === null || node === undefined) return node
    if (typeof node === 'function' || typeof node === 'symbol') return undefined
    if (budgetExceeded) return '[结构过大已省略]'
    if (depth > MAX_STRUCTURED_DEPTH) return '[结构过深已省略]'
    if (typeof node === 'string') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES || scannedChars >= MAX_STRUCTURED_TOTAL_CHARS) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      scannedChars += Math.min(node.length, PER_LEAF_CHAR_CHARGE_CAP)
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
    if (node instanceof Date) {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return Number.isNaN(node.getTime()) ? null : node.toISOString()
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
          if (typeof item === 'function' || typeof item === 'symbol') {
            visitedLeaves += 1
            if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
              budgetExceeded = true
              out.push('[结构过大已省略]')
              break
            }
            out.push(null)
            continue
          }
          out.push(walk(item, depth + 1))
          if (budgetExceeded) break
        }
        return out
      }
      const out = {}
      for (const [childKey, childVal] of Object.entries(node)) {
        if (typeof childVal === 'function' || typeof childVal === 'symbol') continue
        if (budgetExceeded) {
          Object.defineProperty(out, '__truncated__', {
            value: '[结构过大已省略]',
            enumerable: true,
            writable: true,
            configurable: true,
          })
          break
        }
        const snapped = walk(childVal, depth + 1)
        if (childKey === '__proto__') {
          Object.defineProperty(out, childKey, {
            value: snapped,
            enumerable: true,
            writable: true,
            configurable: true,
          })
        } else {
          out[childKey] = snapped
        }
        if (budgetExceeded) break
      }
      return out
    } finally {
      ancestors.delete(node)
    }
  }

  return walk(value, 0)
}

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
    if (typeof node === 'function' || typeof node === 'symbol') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) budgetExceeded = true
      return
    }
    if (typeof node !== 'object') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) budgetExceeded = true
      return
    }
    if (node instanceof Date) {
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
        if (typeof childVal === 'function' || typeof childVal === 'symbol') continue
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
      if (scrub && isPathLikeArgKey(key) && isScrubbableAbsolutePath(node)) {
        const maskedNode = mask ? maskSecrets(node) : node
        if (maskedNode === node) return '[路径已省略]'
        return scrubText(maskedNode)
      }
      // 先对完整字符串执行线性脱敏，再按 maxStringBytes 截断，彻底消除超长引号凭据跨窗口泄漏前缀的风险。
      const cleaned = sanitizeText(node, { mask, scrub })
      if (maxStringBytes > 0 && cleaned.length > maxStringBytes / 3 && Buffer.byteLength(cleaned, 'utf8') > maxStringBytes) {
        const clipped = cutToBytes(cleaned, maxStringBytes)
        return `${clipped.text}…[truncated]`
      }
      return cleaned
    }
    if (typeof node === 'number' || typeof node === 'bigint') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      if (mask && sensitiveHere) return '[凭据已脱敏]'
      if (scrub && (typeof node === 'bigint' || Number.isInteger(node))) {
        const rawDigits = String(node)
        const absDigits = rawDigits.startsWith('-') ? rawDigits.slice(1) : rawDigits
        if (isLongSensitiveNumber(absDigits)) return '[编号已省略]'
      }
      return node
    }
    if (typeof node === 'function' || typeof node === 'symbol') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return undefined
    }
    if (typeof node !== 'object') {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return node
    }
    if (node instanceof Date) {
      visitedLeaves += 1
      if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return Number.isNaN(node.getTime()) ? null : node.toISOString()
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
          if (typeof item === 'function' || typeof item === 'symbol') {
            visitedLeaves += 1
            if (visitedLeaves > MAX_STRUCTURED_LEAVES) {
              budgetExceeded = true
              out.push('[结构过大已省略]')
              break
            }
            out.push(null)
            continue
          }
          const next = walk(item, '', depth + 1, sensitiveHere)
          out.push(next)
          if (budgetExceeded) break
        }
        return out
      }
      const out = {}
      for (const [childKey, childVal] of Object.entries(node)) {
        // 丢弃函数/符号叶子（含自有 toJSON），禁止在后续 JSON.stringify 时触发钩子重生秘密。
        if (typeof childVal === 'function' || typeof childVal === 'symbol') continue
        if (budgetExceeded) {
          Object.defineProperty(out, '__truncated__', {
            value: '[结构过大已省略]',
            enumerable: true,
            writable: true,
            configurable: true,
          })
          break
        }
        const cleanedVal = walk(childVal, childKey, depth + 1, sensitiveHere)
        if (childKey === '__proto__') {
          Object.defineProperty(out, childKey, {
            value: cleanedVal,
            enumerable: true,
            writable: true,
            configurable: true,
          })
        } else {
          out[childKey] = cleanedVal
        }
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
