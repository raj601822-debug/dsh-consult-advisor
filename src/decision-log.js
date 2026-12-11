/**
 * 决策日志（append-only JSONL）：把每次顾问介入的**元数据**落到磁盘，
 * 让「这个顾问到底有没有用」变成可跨会话汇总的事实，而不是内存里的一个数字。
 *
 * 为什么只记元数据 + 建议哈希
 * ----------------------------
 * 建议正文是顾问对**这一段对话**的评价，里面可能有用户的话、路径、代码片段。
 * 落盘就等于把它复制到一个不受会话保留策略管辖的地方。所以这里只写：
 *
 *   - 何时、哪个会话、哪一轮、走的是哪条通道（tool / proactive / finalReview）；
 *   - 结局（advice / no_concerns / failed）与顾问自己的 verdict；
 *   - 耗时与 token 用量（成本口径）；
 *   - 建议正文的 **SHA-256 前 12 位**——足以判断「同一段建议是否重复出现」，
 *     又无法还原正文。
 *   - 严重度门限的**计数**（各档 finding 条数、被丢弃条数、门限取值）——
 *     同样只有数字与固定枚举，正文一个字节都不进盘（见 `normalizeSeverityMeta`）。
 *
 * 追加两种记录：
 *   - `{ kind: 'decision', ... }`：一次顾问介入的结局；
 *   - `{ kind: 'response', id, response }`：这条建议后来**有没有被采纳**。
 *
 * 轮转
 * ----
 * 按字节数轮转，保留最近 N 个文件。历史文件用 `decisions.1.jsonl` 这样的序号名，
 * 越靠前越旧。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 默认日志文件名。 */
const LOG_NAME = 'decisions.jsonl'

/**
 * 解析 DSH 主目录。
 *
 * 与宿主 `@deepseek-ai/dsh-home-paths` 的口径一致：显式路径优先，其次环境变量，
 * 最后是 `~/.dsh`；空串环境变量视为未设置（不能把主目录指到当前工作目录）。
 *
 * @returns {string} 主目录绝对路径。
 */
export function resolveDshHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  return join(homedir(), '.dsh')
}

/**
 * 决策日志的默认目录：`$DSH_HOME/consult-advisor/`。
 * @returns {string} 目录绝对路径。
 */
export function decisionsDir() {
  return join(resolveDshHome(), 'consult-advisor')
}

/**
 * 严重度元数据的字段白名单：只允许计数与固定枚举，**绝不落正文**。
 *
 * 严重度门限（结构化 findings）要求日志记住「每条 finding 的严重度」与
 * 「被丢弃/打回的条数」，但正文一个字都不能进盘。所以这里做**写入侧**的白名单：
 * 认不出的键直接丢掉，数值取整且不许为负，枚举只认固定几个值。
 */

/** 允许落盘的严重度计数键。 */
const SEVERITY_COUNT_KEYS = Object.freeze(['blocker', 'concern', 'nit', 'unknown'])

/** 允许落盘的门限取值。 */
const SEVERITY_GATE_VALUES = Object.freeze(['severity', 'fallback', 'silent', 'invalid', 'none'])

/**
 * 把严重度元数据规整成**只含计数与固定枚举**的形状。
 *
 * @param {unknown} value 原始元数据。
 * @returns {{blocker: number, concern: number, nit: number, unknown: number, dropped: number, gate: string, injected: boolean}} 规整后的元数据。
 */
export function normalizeSeverityMeta(value) {
  const meta = {
    blocker: 0,
    concern: 0,
    nit: 0,
    unknown: 0,
    dropped: 0,
    gate: 'none',
    injected: false,
  }
  if (value === null || typeof value !== 'object') return meta
  for (const key of SEVERITY_COUNT_KEYS) {
    const count = value[key]
    if (typeof count === 'number' && Number.isFinite(count) && count >= 0) meta[key] = Math.floor(count)
  }
  if (typeof value.dropped === 'number' && Number.isFinite(value.dropped) && value.dropped >= 0) {
    meta.dropped = Math.floor(value.dropped)
  }
  if (typeof value.gate === 'string' && SEVERITY_GATE_VALUES.includes(value.gate)) meta.gate = value.gate
  if (typeof value.injected === 'boolean') meta.injected = value.injected
  return meta
}

/**
 * 决策日志的默认文件路径。
 * @returns {string} 文件绝对路径。
 */
export function decisionsPath() {
  return join(decisionsDir(), LOG_NAME)
}

/**
 * 建议正文的短哈希（SHA-256 前 12 位十六进制）。
 *
 * 只用于「同一段建议是否重复出现」这类判断，不用于任何需要还原正文的场合。
 *
 * @param {unknown} text 建议正文。
 * @returns {string} 短哈希；正文为空时返回空串。
 */
export function hashAdvice(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12)
}

/**
 * 取本地日期键（YYYY-MM-DD），用于按天聚合预算与报告。
 * @param {number} ts 毫秒时间戳。
 * @returns {string} 日期键。
 */
export function dayKey(ts) {
  const date = new Date(ts)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/**
 * 判断一个路径上的文件当前字节数（不存在时为 0）。
 * @param {string} file 文件路径。
 * @returns {number} 字节数。
 */
function sizeOf(file) {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

/**
 * 轮转日志：把当前文件挪成 `.1`，旧的依次后移，超出保留上限的删掉。
 *
 * @param {string} file 当前日志路径。
 * @param {number} maxFiles 保留的文件数（含当前文件，最小 1）。
 */
function rotate(file, maxFiles) {
  const keep = Math.max(1, Math.floor(maxFiles))
  // 先把最老的挪走：decisions.N-1 → decisions.N
  for (let index = keep - 1; index >= 1; index -= 1) {
    const from = `${file}.${index}`
    const to = `${file}.${index + 1}`
    if (!existsSync(from)) continue
    try {
      renameSync(from, to)
    } catch {
      // 轮转失败不影响主流程。
    }
  }
  const oldest = `${file}.${keep}`
  try {
    if (existsSync(oldest)) rmSync(oldest, { force: true })
  } catch {
    // 忽略。
  }
  try {
    renameSync(file, `${file}.1`)
  } catch {
    // 忽略。
  }
}

/**
 * 创建决策日志写入器。
 *
 * 写日志**永远不能影响主流程**：任何 IO 失败都静默吞掉，只少一条记录而已，
 * 不能让用户的任务因为写不动磁盘而失败。
 *
 * @param {{enabled?: boolean, path?: string, maxBytes?: number, maxFiles?: number, now?: () => number}} [options]
 *   可选依赖：`enabled` 是否写盘（默认开）、`path` 文件路径、`maxBytes` 轮转阈值、
 *   `maxFiles` 保留文件数、`now` 时钟（测试可注入）。
 * @returns {{append: (entry: object) => boolean, readAll: () => object[], path: string, dayTotals: (day: string) => {calls: number, tokens: number}}}
 */
export function createDecisionLog(options = {}) {
  const enabled = options.enabled !== false
  const file = typeof options.path === 'string' && options.path !== '' ? options.path : decisionsPath()
  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : 1024 * 1024
  const maxFiles = Number.isFinite(options.maxFiles) && options.maxFiles > 0 ? Math.floor(options.maxFiles) : 3
  const now = typeof options.now === 'function' ? options.now : () => Date.now()

  /**
   * 追加一条记录。
   * @param {object} entry 记录内容。
   * @returns {boolean} 是否写入成功。
   */
  const append = entry => {
    if (!enabled) return false
    if (entry === null || typeof entry !== 'object') return false
    try {
      mkdirSync(dirname(file), { recursive: true })
      if (sizeOf(file) >= maxBytes) rotate(file, maxFiles)
      const payload = { ts: now(), ...entry }
      // 严重度元数据走白名单：正文与任何未登记的字段都进不了盘。
      if (entry.severity !== undefined) payload.severity = normalizeSeverityMeta(entry.severity)
      const line = `${JSON.stringify(payload)}\n`
      appendFileSync(file, line, 'utf8')
      return true
    } catch {
      return false
    }
  }

  /**
   * 读回全部记录（当前文件 + 轮转出来的历史文件，按时间从旧到新）。
   * @returns {object[]} 记录列表。
   */
  const readAll = () => {
    const files = []
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      const candidate = `${file}.${index}`
      if (existsSync(candidate)) files.push(candidate)
    }
    if (existsSync(file)) files.push(file)
    const records = []
    for (const each of files) {
      let raw
      try {
        raw = readFileSync(each, 'utf8')
      } catch {
        continue
      }
      for (const line of raw.split(/\r?\n/)) {
        if (line.trim() === '') continue
        try {
          records.push(JSON.parse(line))
        } catch {
          // 损坏行跳过：日志不该因为一行脏数据整体不可读。
        }
      }
    }
    return records
  }

  /**
   * 某个本地日期的顾问调用次数与 token 合计（用于跨重启的日预算）。
   *
   * **只算真正派发出去的调用**：顾问请求根本没发出去（路由不可用、被闸门
   * 拦下、被取消、输出无法解析）时，用户既没花顾问的额度也没得到建议，
   * 不该扣他的每日预算。判据是 `status === 'ok'`。
   *
   * @param {string} day 日期键（YYYY-MM-DD）。
   * @returns {{calls: number, tokens: number}} 合计。
   */
  const dayTotals = day => {
    let calls = 0
    let tokens = 0
    for (const record of readAll()) {
      if (record?.kind !== 'decision') continue
      if (record?.day !== day) continue
      // 只有真正拿到结局（成功派发）的调用才占额度。
      if (record?.status !== 'ok') continue
      calls += 1
      if (Number.isFinite(record?.tokens)) tokens += record.tokens
    }
    return { calls, tokens }
  }

  /**
   * 某个本地日期的**全部**调用次数（不过滤失败）。
   * @param {string} day 日期键（YYYY-MM-DD）。
   * @returns {number} 次数。
   */
  const dayCallsAll = day => {
    let calls = 0
    for (const record of readAll()) {
      if (record?.kind !== 'decision') continue
      if (record?.day !== day) continue
      calls += 1
    }
    return calls
  }

  return { append, readAll, dayTotals, dayCallsAll, path: file }
}
