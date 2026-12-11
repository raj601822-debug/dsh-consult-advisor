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
    dayUsage: day => decisionLog.writer().dayTotals(day),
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
   *   turn?: number,
   * }} entry 本次介入的元数据。
   * @returns {string} 决策 id（未写盘时也返回，便于上层关联）。
   */
  const record = entry => {
    const config = readConfig() ?? {}
    if (config.decisionLogEnabled === false) return ''
    const id = nextId()
    const ts = now()
    const channel = entry?.channel ?? CHANNEL.TOOL
    const outcome = entry?.outcome
      ?? (entry?.status === 'ok' ? 'advice' : 'failed')
    const adviceHash = hashAdvice(entry?.advice)
    const tokens = Number.isFinite(entry?.tokens) ? entry.tokens : 0
    const writer = decisionLog.writer()
    writer.append({
      kind: 'decision',
      id,
      sessionId: typeof entry?.sessionId === 'string' ? entry.sessionId : '',
      channel,
      status: entry?.status ?? 'unknown',
      outcome,
      ...entry?.verdict === undefined ? {} : { verdict: entry.verdict },
      ...entry?.route === undefined ? {} : { route: entry.route },
      ...Number.isFinite(entry?.durationMs) ? { durationMs: entry.durationMs } : {},
      tokens,
      adviceHash,
      adviceChars: typeof entry?.advice === 'string' ? entry.advice.length : 0,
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
