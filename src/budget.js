/**
 * 预算上限与熔断（纯逻辑，无外部依赖）。
 *
 * 为什么需要它
 * ------------
 * 顾问每��次介入都要占用一次独立的模型请求，并消耗主模型的一段上下文。
 * 「每轮几次」的单轮闸门（`maxConsultationsPerTurn`）只管得住**一轮之内**；
 * 一个长会话连着跑几十轮时，总量可以轻松越过任何合理预期。缺一个总量闸门，
 * 一次长任务就能把顾问的配额桶或主模型的上下文预算吃穿。
 *
 * 四个上限
 * --------
 *   - 会话内次数 / 会话内 token；
 *   - 每日次数 / 每日 token。
 *
 * 次数与 token 同时算，因为两者的稀缺性不同：次数对应**请求往返**与延迟，
 * token 对应主模型的上下文预算。二者任一越线即停发。
 *
 * 熔断语义
 * --------
 * 越线后**持续停发**，不是只拦下一次：
 *   - 会话上限：本次会话内不再发（会话结束自然恢复）；
 *   - 每日上限：直到下一个本地自然日才恢复（跨重启也保持——每日计数从
 *     决策日志里按日期统计，不依赖进程内存）。
 *
 * 「不猜」原则
 * ------------
 * 上限为 0 或非正数表示**不限**；拿不到有效数字时一律按不限处理，
 * 宁可多花也不要因为读不到配置就静默停发。
 */

/** 上限口径。 */
export const BUDGET_SCOPE = Object.freeze({
  /** 单个会话内。 */
  SESSION: 'session',
  /** 一个本地自然日内（跨会话、跨重启）。 */
  DAY: 'day',
})

/**
 * 归一化上限值：非正数或非法数字视为不限（返回 0）。
 * @param {unknown} value 原始值。
 * @returns {number} 上限（0 = 不限）。
 */
export function normalizeLimit(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.floor(value)
}

/**
 * 构造预算闸门。
 *
 * @param {{
 *   readConfig: () => object,
 *   now?: () => number,
 *   dayKey?: (ts: number) => string,
 *   sessionUsage?: (sessionId: string) => {totalCalls: number, totalTokens: number},
 *   dayUsage?: (day: string) => {calls: number, tokens: number},
 * }} deps 依赖集合。
 * @returns {{
 *   check: (sessionId: string|undefined, opts?: {pendingTokens?: number}) => {allowed: boolean, reason?: string, scope?: string},
 *   snapshot: (sessionId: string|undefined) => object,
 *   trip: (scope: string) => void,
 *   reset: () => void,
 * }}
 */
export function createBudgetGuard(deps) {
  const {
    readConfig,
    now = () => Date.now(),
    dayKey = ts => {
      const date = new Date(ts)
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      return `${date.getFullYear()}-${month}-${day}`
    },
    sessionUsage = () => ({ totalCalls: 0, totalTokens: 0 }),
    dayUsage = () => ({ calls: 0, tokens: 0 }),
  } = deps

  // 已熔断的作用域：'session' / 'day'，以及被熔断时的日期键（日熔断跨天自动恢复）。
  let trippedSession = false
  let trippedDay = ''
  let trippedDayKey = ''

  /**
   * 读出四个上限。
   * @returns {{sessionCalls: number, sessionTokens: number, dayCalls: number, dayTokens: number}} 上限。
   */
  const limits = () => {
    const config = readConfig() ?? {}
    return {
      sessionCalls: normalizeLimit(config.budgetMaxCallsPerSession),
      sessionTokens: normalizeLimit(config.budgetMaxTokensPerSession),
      dayCalls: normalizeLimit(config.budgetMaxCallsPerDay),
      dayTokens: normalizeLimit(config.budgetMaxTokensPerDay),
    }
  }

  /**
   * 判断某个作用域是否已熔断。
   * @param {string} scope 作用域。
   * @param {number} ts 当前时间戳。
   * @returns {boolean} 是否已熔断。
   */
  const isTripped = (scope, ts) => {
    if (scope === BUDGET_SCOPE.SESSION) return trippedSession
    if (scope === BUDGET_SCOPE.DAY) return trippedDayKey === dayKey(ts)
    return false
  }

  /**
   * 检查这一次是否允许发出顾问请求。
   *
   * @param {string|undefined} sessionId 会话 id。
   * @param {{pendingTokens?: number}} [options] 本次预计消耗的 token（用于会话 token 上限的预判）。
   * @returns {{allowed: boolean, reason?: string, scope?: string}} 检查结果。
   */
  const check = (sessionId, options = {}) => {
    const ts = now()
    const limit = limits()
    const today = dayKey(ts)

    // 已熔断的作用域优先短路：熔断后不再重复计算。
    if (isTripped(BUDGET_SCOPE.DAY, ts)) {
      return { allowed: false, reason: 'daily_budget_exceeded', scope: BUDGET_SCOPE.DAY }
    }
    if (isTripped(BUDGET_SCOPE.SESSION, ts)) {
      return { allowed: false, reason: 'session_budget_exceeded', scope: BUDGET_SCOPE.SESSION }
    }

    const session = sessionUsage(sessionId)
    const day = dayUsage(today)
    const pending = Number.isFinite(options.pendingTokens) && options.pendingTokens > 0 ? options.pendingTokens : 0

    if (limit.sessionCalls > 0 && session.totalCalls >= limit.sessionCalls) {
      return { allowed: false, reason: 'session_call_budget_exceeded', scope: BUDGET_SCOPE.SESSION }
    }
    if (limit.sessionTokens > 0 && session.totalTokens + pending > limit.sessionTokens) {
      return { allowed: false, reason: 'session_token_budget_exceeded', scope: BUDGET_SCOPE.SESSION }
    }
    if (limit.dayCalls > 0 && day.calls >= limit.dayCalls) {
      return { allowed: false, reason: 'daily_call_budget_exceeded', scope: BUDGET_SCOPE.DAY }
    }
    if (limit.dayTokens > 0 && day.tokens + pending > limit.dayTokens) {
      return { allowed: false, reason: 'daily_token_budget_exceeded', scope: BUDGET_SCOPE.DAY }
    }
    return { allowed: true }
  }

  /**
   * 读出当前预算状态（供状态面板展示）。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {object} 状态快照。
   */
  const snapshot = sessionId => {
    const ts = now()
    const limit = limits()
    const session = sessionUsage(sessionId)
    const day = dayUsage(dayKey(ts))
    return {
      sessionCalls: session.totalCalls,
      sessionTokens: session.totalTokens,
      dayCalls: day.calls,
      dayTokens: day.tokens,
      limitSessionCalls: limit.sessionCalls,
      limitSessionTokens: limit.sessionTokens,
      limitDayCalls: limit.dayCalls,
      limitDayTokens: limit.dayTokens,
      sessionTripped: isTripped(BUDGET_SCOPE.SESSION, ts),
      dayTripped: isTripped(BUDGET_SCOPE.DAY, ts),
    }
  }

  /**
   * 手动熔断一个作用域（越线时由调用方触发）。
   * @param {string} scope 作用域。
   */
  const trip = scope => {
    if (scope === BUDGET_SCOPE.SESSION) trippedSession = true
    if (scope === BUDGET_SCOPE.DAY) {
      trippedDay = 'manual'
      trippedDayKey = dayKey(now())
    }
  }

  /** 清除全部熔断状态。 */
  const reset = () => {
    trippedSession = false
    trippedDay = ''
    trippedDayKey = ''
  }

  return { check, snapshot, trip, reset }
}
