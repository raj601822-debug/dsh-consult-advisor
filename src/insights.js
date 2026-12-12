/**
 * 效果观测层：把「顾问到底有没有用」变成可跨会话汇总的事实。
 *
 * 它把三件事接在一起：
 *
 *   1. **决策日志**（`decision-log.js`）：每次介入的元数据落盘；
 *   2. **采纳推断**（`adoption.js`）：送达之后主模型做了什么，决定这条建议算不算数；
 *   3. **预算闸门**（`budget.js`）：会话/日两个维度的次数与 token 上限。
 *
 * 三者共用一条时间线，所以它们必须由同一个对象持有，否则「谁先谁后」说不清：
 * 例如预算要按**日志里的今日用量**判（跨重启有效），而日志又需要知道这次调用
 * 到底成没成功。
 *
 * 写入时机
 * --------
 * - `record()`：一次顾问请求**有了结局**之后调用（无论成功、失败还是被丢弃）；
 * - `noteResponse()`：采纳推断给出结论之后调用，把结论补写成一条 response 记录。
 *
 * 两者都只写元数据与建议哈希，正文永远不落盘。
 */

import { CHANNEL, RESPONSE, createAdoptionTracker } from './adoption.js'
import { createBudgetGuard } from './budget.js'
import { createDecisionLog, dayKey, hashAdvice } from './decision-log.js'

/**
 * 创建观测层。
 *
 * @param {{
 *   readConfig: () => object,
 *   now?: () => number,
 *   sessionUsage?: (sessionId: string) => {totalCalls: number, totalTokens: number},
 * }} deps 依赖集合。
 * @returns {object} 观测层。
 */
export function createInsights(deps) {
  const { readConfig, now = () => Date.now(), sessionUsage = () => ({ totalCalls: 0, totalTokens: 0 }) } = deps
  const adoption = createAdoptionTracker({ now })

  // 进程内的当日计数（只算真正派发成功的调用）。
  // 它的作用是**兜底**：关掉决策日志后，日志里就没有任何记录，
  // 每日上限会退化成「永不触发」——那等于给了一个假的安全感。
  // 所以每日用量取「日志口径」与「本进程口径」的较大值：
  // 日志开着时日志是全集（它也包含本进程写的），日志关着时本进程是唯一来源。
  const dayCounters = new Map()

  /**
   * 记一次成功派发到本进程的当日计数。
   * @param {string} day 日期键。
   * @param {number} tokens 本次消耗的 token。
   */
  const countInProcess = (day, tokens) => {
    const current = dayCounters.get(day) ?? { calls: 0, tokens: 0 }
    current.calls += 1
    if (Number.isFinite(tokens)) current.tokens += tokens
    dayCounters.set(day, current)
  }

  // 日志与预算都读配置，但配置是易失的（用户在设置页改一下就变），
  // 所以每次使用时现读，而不是构造时读死。
  const decisionLog = {
    /**
     * 当前生效的日志写入器。
     * @returns {object} 写入器。
     */
    writer() {
      const config = readConfig() ?? {}
      return createDecisionLog({
        enabled: config.decisionLogEnabled !== false,
        path: typeof config.decisionLogPath === 'string' && config.decisionLogPath !== ''
          ? config.decisionLogPath
          : undefined,
        maxBytes: config.decisionLogMaxBytes,
        maxFiles: config.decisionLogMaxFiles,
        now,
      })
    },
  }

  const budget = createBudgetGuard({
    readConfig,
    now,
    dayKey: ts => dayKey(ts),
    sessionUsage,
    // 日志口径与本进程口径取较大值：日志开着时它是全集，
    // 日志关着时本进程是唯一来源（否则每日上限会形同虚设）。
    dayUsage: day => {
      const fromLog = decisionLog.writer().dayTotals(day)
      const inProcess = dayCounters.get(day) ?? { calls: 0, tokens: 0 }
      return {
        calls: Math.max(fromLog.calls, inProcess.calls),
        tokens: Math.max(fromLog.tokens, inProcess.tokens),
      }
    },
  })

  // 决策 id 计数器：同一进程内单调递增，配合时间戳构成可追踪的 id。
  let sequence = 0

  /**
   * 造一个决策 id。
   * @returns {string} 决策 id。
   */
  const nextId = () => {
    sequence += 1
    return `d-${now().toString(36)}-${sequence.toString(36)}`
  }

  /**
   * 记录一次顾问介入。
   *
   * @param {{
   *   sessionId?: string,
   *   channel: string,
   *   status: string,
   *   route?: string,
   *   verdict?: string,
   *   outcome?: string,
   *   durationMs?: number,
   *   tokens?: number,
   *   advice?: string,
   *   severity?: object,
   *   failureKind?: string,
   *   turn?: number,
   * }} entry 本次介入的元数据。
   * @returns {string} 决策 id（未写盘时也返回，便于上层关联）。
   */
  const record = entry => {
    const config = readConfig() ?? {}
    const id = nextId()
    const ts = now()
    const channel = entry?.channel ?? CHANNEL.TOOL
    const outcome = entry?.outcome
      ?? (entry?.status === 'ok' ? 'advice' : 'failed')
    const adviceHash = hashAdvice(entry?.advice)
    const tokens = Number.isFinite(entry?.tokens) ? entry.tokens : 0
    const status = entry?.status ?? 'unknown'
    // 本进程计数：只算真正派发成功的调用（失败/被拦下的没花顾问额度）。
    // 它独立于日志，所以关掉日志时每日上限依然有效。
    if (status === 'ok') countInProcess(dayKey(ts), tokens)
    if (config.decisionLogEnabled === false) return id
    const writer = decisionLog.writer()
    writer.append({
      kind: 'decision',
      id,
      sessionId: typeof entry?.sessionId === 'string' ? entry.sessionId : '',
      channel,
      status,
      outcome,
      ...entry?.verdict === undefined ? {} : { verdict: entry.verdict },
      ...entry?.route === undefined ? {} : { route: entry.route },
      ...Number.isFinite(entry?.durationMs) ? { durationMs: entry.durationMs } : {},
      tokens,
      adviceHash,
      adviceChars: typeof entry?.advice === 'string' ? entry.advice.length : 0,
      // 严重度门限的元数据：只有计数与固定枚举（decision-log 侧再白名单化一次）。
      ...entry?.severity === undefined ? {} : { severity: entry.severity },
      // 失败类别：固定枚举之一（见 src/failure.js），不含上游原文。
      ...entry?.failureKind === undefined ? {} : { failureKind: entry.failureKind },
      ...entry?.turn === undefined ? {} : { turn: entry.turn },
      day: dayKey(ts),
    })
    // 有建议才需要等采纳信号；静默与失败都没有「后续动作」可言。
    if (outcome === 'advice' && adviceHash !== '') {
      adoption.note(entry?.sessionId, {
        id,
        channel,
        adviceHash,
        turn: entry?.turn,
      })
    }
    return id
  }

  /**
   * 记录一次**降级路由切换**（主路由失败 → 换用户配置的备用路由再试一次）。
   *
   * 这是独立于 `decision` 的第三种记录类型：它记的不是一次顾问调用，而是
   * 「这次是靠备用路由才拿到意见的」这个事实。字段只有路由名与失败类别，
   * **不含任何正文**。
   *
   * @param {{sessionId?: string, channel?: string, from: string, to: string, reason: string, status?: string}} entry 切换信息。
   * @returns {string} 记录 id。
   */
  const recordFallback = entry => {
    const config = readConfig() ?? {}
    const id = nextId()
    if (config.decisionLogEnabled === false) return id
    decisionLog.writer().append({
      kind: 'fallback',
      id,
      sessionId: typeof entry?.sessionId === 'string' ? entry.sessionId : '',
      channel: typeof entry?.channel === 'string' ? entry.channel : CHANNEL.TOOL,
      from: typeof entry?.from === 'string' ? entry.from : '',
      to: typeof entry?.to === 'string' ? entry.to : '',
      reason: typeof entry?.reason === 'string' ? entry.reason : '',
      ...entry?.status === undefined ? {} : { status: entry.status },
      day: dayKey(now()),
    })
    return id
  }

  /**
   * 记录一次**用户主动忽略**某条顾问建议。
   *
   * 语义与 `src/adoption.js` 的采纳结论对齐：用户点「忽略」= 这条建议**没有采纳**，
   * 也就是采纳推断里的 `none` 结局（`RESPONSE.NONE`）——只不过来源不同：
   * 推断是「没观察到采纳信号」，用户明说是「我不采纳」。后者是更强的事实。
   *
   * 因此这里写一条**独立**的 `kind:'ignore'` 记录，而不是改写推断写出的 `response`：
   * 决策日志是**只追加**的，`response` 记录由采纳推断独占写入，用户动作另起一种
   * 记录类型，两者互不覆盖，事后可分别统计（见 `scripts/report.mjs`）。
   *
   * 只写元数据：决策 id、会话 id、路由、日期。**建议正文一个字节都不进盘**。
   *
   * @param {{sessionId?: string, decisionId?: string, route?: string}} entry 忽略信息。
   * @returns {{id: string, recorded: boolean}} 记录 id 与是否真的落盘。
   */
  const recordIgnore = entry => {
    const config = readConfig() ?? {}
    const id = nextId()
    const decisionId = typeof entry?.decisionId === 'string' ? entry.decisionId : ''
    if (config.decisionLogEnabled === false) return { id, recorded: false }
    decisionLog.writer().append({
      kind: 'ignore',
      id,
      decisionId,
      sessionId: typeof entry?.sessionId === 'string' ? entry.sessionId : '',
      // 与采纳结论同一套词汇：用户明说没采纳 = none。
      response: RESPONSE.NONE,
      ...entry?.route === undefined ? {} : { route: entry.route },
      day: dayKey(now()),
    })
    return { id, recorded: true }
  }

  /**
   * 记录一次采纳结论。
   *
   * @param {{id: string, response: string, sessionId?: string}} entry 结论。
   */
  const noteResponse = entry => {
    const config = readConfig() ?? {}
    if (config.decisionLogEnabled === false) return
    if (typeof entry?.id !== 'string' || entry.id === '') return
    decisionLog.writer().append({
      kind: 'response',
      id: entry.id,
      ...entry?.sessionId === undefined ? {} : { sessionId: entry.sessionId },
      response: entry?.response ?? RESPONSE.NONE,
    })
  }

  /**
   * 观察一次会话事件，产出采纳结论。
   *
   * @param {{id?: string, sessionId?: string}} session 会话对象。
   * @param {object} event 会话事件。
   */
  const observeEvent = (session, event) => {
    const sessionId = typeof session?.id === 'string' ? session.id : undefined
    if (sessionId === undefined) return
    if (event?.type === 'tool/call') {
      const args = event.data?.arguments ?? event.data?.args ?? event.data?.input
      for (const hit of adoption.observeToolCall(sessionId, event.data?.name, args)) {
        noteResponse({ id: hit.id, response: hit.response, sessionId })
      }
      return
    }
    if (event?.type === 'assistant/message') {
      for (const hit of adoption.observeAssistantMessage(sessionId)) {
        noteResponse({ id: hit.id, response: hit.response, sessionId })
      }
    }
  }

  /**
   * 回合结束：把还没等到信号的记录结为「未观察到采纳」。
   *
   * @param {{id?: string, sessionId?: string}} session 会话对象。
   */
  const settleTurn = session => {
    const sessionId = typeof session?.id === 'string' ? session.id : undefined
    if (sessionId === undefined) return
    for (const record of adoption.settle(sessionId)) {
      if (record.responded) continue
      noteResponse({ id: record.id, response: RESPONSE.NONE, sessionId })
    }
  }

  return {
    record,
    recordFallback,
    recordIgnore,
    noteResponse,
    observeEvent,
    settleTurn,
    budget,
    /**
     * 决策日志写入器（惰性：构造时读配置会碰到尚未初始化的宿主状态）。
     * @returns {object} 写入器。
     */
    get decisionLog() {
      return decisionLog.writer()
    },
  }
}
