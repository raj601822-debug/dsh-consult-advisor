/**
 * 插件运行时状态：并发占用、每轮额度、取消广播。
 *
 * 这里只放"必须活过单次工具调用"的状态；会话内容一律从会话日志现取。
 */

import { MainUsageFolder } from './main-usage.js'
import { createSessionStuckTracker } from './stuck-detector.js'
import { classifyToolCall, isExplicitArtifactMutation } from './delivery.js'
import { CHANNEL, RESPONSE, createAdoptionTracker } from './adoption.js'
import { createDecisionLog, dayKey, hashAdvice } from './decision-log.js'

/**
 * 阶段超时的标记错误。用它把"超时"和"被取消"区分开。
 * @param {string} phase 阶段名。
 * @returns {Error} 带 phaseTimeout 标记的错误。
 */
export function phaseTimeout(phase) {
  const error = new Error(`consult_advisor: ${phase} phase timeout`)
  error.phaseTimeout = true
  error.phase = phase
  return error
}

/**
 * 判断一个取消原因是不是阶段超时。
 * @param {unknown} reason 取消原因。
 * @returns {boolean} 是否为阶段超时。
 */
export function isPhaseTimeout(reason) {
  return typeof reason === 'object' && reason !== null && reason.phaseTimeout === true
}

/**
 * 组合多个取消来源与一个超时，返回一个取消信号。
 * @param {readonly AbortSignal[]} sources 基础取消信号。
 * @param {number} ms 超时毫秒。
 * @param {string} phase 阶段名（用于超时原因）。
 * @returns {{signal: AbortSignal, dispose: () => void}} 组合结果。
 */
export function makePhaseSignal(sources, ms, phase = 'request') {
  const controller = new AbortController()
  const abort = reason => {
    if (!controller.signal.aborted) controller.abort(reason)
  }
  const listeners = []
  for (const source of sources) {
    if (source === undefined) continue
    if (source.aborted) {
      abort(source.reason)
      continue
    }
    const onAbort = () => abort(source.reason)
    source.addEventListener('abort', onAbort, { once: true })
    listeners.push([source, onAbort])
  }
  const timer = setTimeout(() => abort(phaseTimeout(phase)), ms)
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer)
      for (const [source, onAbort] of listeners) source.removeEventListener('abort', onAbort)
    },
  }
}

/**
 * 从内容块数组里取出纯文本（只看 text 块）。
 * @param {unknown} blocks 内容块。
 * @returns {string} 拼接后的文本。
 */
function textOf(blocks) {
  if (!Array.isArray(blocks)) return ''
  const parts = []
  for (const block of blocks) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.length > 0) parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * 造一个会话级状态容器。
 * @param {() => number} now 运行时时钟。
 * @returns {object} 新状态。
 */
function newSessionState(now) {
  return {
    events: [],
    overflow: false,
    turn: undefined,
    stepsSinceProactive: 0,
    proactiveReviews: 0,
    // 自上次人工输入以来已经发生过的主动巡检次数（proactive 早停兜底用）。
    proactiveReviewsSinceUser: 0,
    stuck: createSessionStuckTracker({ now }),
    // 交付前审阅用的工作计数（见 reviewWorkState）。
    workTotal: 0,
    lastUserWork: 0,
    lastConsultWork: 0,
    lastReviewWork: 0,
    // 显式产物变更计数（供收尾审阅二审重武装判定：纯只读查证不重触二审）。
    artifactMutationTotal: 0,
    lastReviewMutationTotal: 0,
    // 本轮工具调用的语义分布与清单（见 delivery.js）。
    turnKinds: { mutating: 0, readonly: 0, async: 0, unknown: 0 },
    turnTools: [],
    // 本轮最近一条助手正文（用于判断「这一轮是不是只播报了进度」）。
    turnReply: '',
  }
}

/**
 * 判定一次顾问调用的「结局」口径。
 *
 * 三条通道的结局含义不同，不能一律按 status 推：
 * - 工具通道：成功即意味着「给了建议」（主模型拿到的是一段文字）；
 * - 定时巡检与收尾审阅：成功也可能是「静默」（顾问说 NO_CONCERNS），
 *   这种情况由 `finalOutcome` / `proactive` 分支给出的 `outcome` 字段区分。
 *
 * @param {object} entry 调用摘要。
 * @returns {string} 结局口径（'advice' / 'no_concerns' / 'failed' 等）。
 */
function outcomeOfEntry(entry) {
  if (entry?.status !== 'ok') return 'failed'
  // 审阅与巡检通道的 verdict 本身就是 outcome（advice / no_concerns）。
  if (entry.finalReview === true || entry.proactive === true) {
    if (typeof entry.finalOutcome === 'string' && entry.finalOutcome !== '') return entry.finalOutcome
    if (typeof entry.verdict === 'string' && entry.verdict !== '') return entry.verdict
  }
  return 'advice'
}

/**
 * 创建运行时状态。
 *
 * @param {{now?: () => number, insights?: object}} [options] 可选运行时依赖（测试可注入假时钟与观测层）。
 * @returns {object} 运行时。
 */
export function createRuntime(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const insights = options.insights ?? null
  const watches = new Map()
  const activeRequests = new Set()
  // 按会话累计跨轮事件（Fallback 路径，当 sessionQuery 不可用时保证完整对话不断档）。
  const sessionLogs = new WeakMap()
  // 按 sessionId 累计轻量顾问调用统计（仅元数据，不含任何正文）。
  const sessionStats = new Map()
  const MAX_STATS_SESSIONS = 500
  const emptyStats = () => ({
    totalCalls: 0,
    okCalls: 0,
    failedCalls: 0,
    proactiveCalls: 0,
    // 交付前收尾审阅的三个口径：发起 / 有建议交回 / 顾问静默。
    finalReviewCalls: 0,
    finalReviewAdvices: 0,
    finalReviewNoConcerns: 0,
    totalDurationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    hasUsage: false,
    lastRoute: '',
    lastStatus: '',
    lastVerdict: undefined,
    lastDurationMs: undefined,
    // 主模型侧（metered）用量：与顾问侧（订阅配额）分开记账，单位不同不能相加。
    mainCalls: 0,
    mainBilledInputTokens: 0,
    mainOutputTokens: 0,
    mainCacheReadTokens: 0,
    mainCacheWriteTokens: 0,
    mainTotalTokens: 0,
    mainCredits: 0,
    hasMainUsage: false,
  })
  const applyStatEntry = (stat, entry) => {
    stat.totalCalls += 1
    if (entry.status === 'ok') stat.okCalls += 1
    else stat.failedCalls += 1
    if (entry.proactive === true) stat.proactiveCalls += 1
    if (entry.finalReview === true) {
      stat.finalReviewCalls += 1
      if (entry.finalOutcome === 'advice') stat.finalReviewAdvices += 1
      else if (entry.finalOutcome === 'no_concerns') stat.finalReviewNoConcerns += 1
    }
    if (typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs) && entry.durationMs >= 0) {
      stat.totalDurationMs += entry.durationMs
      stat.lastDurationMs = entry.durationMs
    }
    if (entry.usage && typeof entry.usage === 'object') {
      const inp = typeof entry.usage.inputTokens === 'number' && Number.isFinite(entry.usage.inputTokens) ? entry.usage.inputTokens : 0
      const out = typeof entry.usage.outputTokens === 'number' && Number.isFinite(entry.usage.outputTokens) ? entry.usage.outputTokens : 0
      const tot = typeof entry.usage.totalTokens === 'number' && Number.isFinite(entry.usage.totalTokens) ? entry.usage.totalTokens : (inp + out)
      if (inp > 0 || out > 0 || tot > 0) {
        stat.hasUsage = true
        stat.inputTokens += inp
        stat.outputTokens += out
        stat.totalTokens += tot
      }
    }
    if (typeof entry.route === 'string' && entry.route.length > 0) stat.lastRoute = entry.route
    if (typeof entry.status === 'string') stat.lastStatus = entry.status
    stat.lastVerdict = entry.status === 'ok' ? entry.verdict : undefined
  }
  let globalStat = emptyStats()
  // 主模型用量按会话累计（从会话事件流里取，宿主把主模型 usage 挂在
  // assistant/message 与 assistant/attempt 事件上）。按 sessionId 索引，
  // 因为统计接口是按 id 查询的。
  const mainFolders = new Map()
  const globalMainFolder = new MainUsageFolder()
  const mainUsageOfSessionId = (sessionId) => {
    const folder = mainFolders.get(sessionId)
    return folder === undefined ? undefined : folder.snapshot()
  }

  /**
   * 供预算闸门使用的会话用量口径（次数与 token 合计）。
   *
   * 次数口径是**成功派发**的次数（`okCalls`），不是发起的次数：
   * 路由不可用、被闸门拦下、输出无法解析这些都没花顾问额度，
   * 不该占用户的预算。token 合计本来就只在成功时累加，两端口径一致。
   *
   * @param {string} sessionId 会话 id。
   * @returns {{totalCalls: number, totalTokens: number}} 用量。
   */
  const sessionUsageOf = sessionId => {
    const stat = sessionStats.get(sessionId)
    return {
      totalCalls: stat?.okCalls ?? 0,
      totalTokens: stat?.totalTokens ?? 0,
    }
  }
  const runtime = {
    recordSessionEvent(session, event, maxEvents) {
      if (session === null || session === undefined || typeof session !== 'object') return
      // 主模型侧用量：先于一切其它记账，事件流是唯一的真实来源。
      // 折叠语义与宿主的 token-meter 投影一致（同 turn/step 替换、
      // retry 时清空替换槽），否则两边对不上账。
      const sessionId = typeof session.id === 'string' ? session.id : undefined
      if (sessionId !== undefined) {
        let folder = mainFolders.get(sessionId)
        if (folder === undefined) {
          folder = new MainUsageFolder()
          mainFolders.set(sessionId, folder)
        }
        folder.apply(event)
      }
      globalMainFolder.apply(event)
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      if (event.type === 'turn/start' && event.data?.turn !== undefined) {
        current.turn = event.data.turn
      } else if (event.type === 'step/end') {
        current.stepsSinceProactive += 1
      } else if (event.type === 'tool/call' && event.data?.name === 'consult_advisor') {
        current.stepsSinceProactive = 0
        // 模型自己问过顾问：顾问已经看过这一批工作。
        current.lastConsultWork = current.workTotal
      } else if (event.type === 'tool/call') {
        // 其它工具调用 = 主模型真的干了活（读文件、跑命令、写产物）。
        current.workTotal += 1
        const callArgs = event.data?.arguments ?? event.data?.args ?? event.data?.input
        if (isExplicitArtifactMutation(event.data?.name, callArgs)) {
          current.artifactMutationTotal += 1
        }
        // 语义分类：本轮这一批工具是「只读巡检」「写产物」还是「挂到稍后」。
        const kind = classifyToolCall(event.data?.name, callArgs)
        if (kind in current.turnKinds) current.turnKinds[kind] += 1
        else current.turnKinds.unknown += 1
        current.turnTools.push({ name: event.data?.name, args: callArgs })
        if (current.turnTools.length > 200) current.turnTools.shift()
      } else if (event.type === 'user/message') {
        const kind = event.data?.source?.kind
        if (kind === 'user') {
          // 新的人工输入开启一段新工作：交付前审阅的「这一轮有没有干活」从这里算起。
          current.lastUserWork = current.workTotal
          // 本轮的语义分类与收尾回复也归零：上一轮的「中途汇报」不该拖到这一轮。
          current.turnKinds = { mutating: 0, readonly: 0, async: 0, unknown: 0 }
          current.turnTools = []
          current.turnReply = ''
          current.proactiveReviewsSinceUser = 0
        } else if (kind === 'plugin:consult-advisor') {
          // 插件注入的 notice 不是人工输入，不重置工作计数（否则防环会失效）。
          current.stepsSinceProactive = 0
        }
      } else if (event.type === 'assistant/message') {
        const text = textOf(event.data?.message?.content)
        if (text !== '') current.turnReply = text
      }
      current.stuck.observeEvent(event)
      current.events.push(event)
      if (Number.isSafeInteger(maxEvents) && maxEvents > 0 && current.events.length > maxEvents) {
        current.overflow = true
        // 保留第一条人工消息（原始任务），丢弃最早的中间历史，确保最新轮次完整。
        const firstUserIndex = current.events.findIndex(
          entry => entry.type === 'user/message' && entry.data?.source?.kind === 'user',
        )
        const dropCount = current.events.length - maxEvents
        if (firstUserIndex >= 0 && firstUserIndex < dropCount + 1) {
          const firstUser = current.events[firstUserIndex]
          current.events = [firstUser, ...current.events.slice(current.events.length - (maxEvents - 1))]
        } else {
          current.events = current.events.slice(dropCount)
        }
      }
    },
    observeTurn(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return {
        events: current?.events.slice() ?? [],
        overflow: current?.overflow === true,
        turn: current?.turn,
      }
    },

    /**
     * 读取该会话当前连续工具失败次数（用于难题突破模式的动态提醒）。
     * @param {object} session 会话对象。
     * @returns {number} 连续失败次数。
     */
    consecutiveFailuresOf(session) {      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.stuck.consecutiveFailures() ?? 0
    },

    /**
     * 评估该会话当前的多信号「卡住」状态（无信号命中时返回 null）。
     * @param {object} session 会话对象。
     * @param {object} [config] 归一化配置（阈值）。
     * @returns {object|null} 卡住状态快照。
     */
    stuckStateOf(session, config) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.stuck.evaluate(config) ?? null
    },

    /**
     * 读取该会话自上次主动巡检以来已完成的模型步数。
     * @param {object} session 会话对象。
     * @returns {number} 已完成步数。
     */
    stepsSinceProactiveOf(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.stepsSinceProactive ?? 0
    },

    /**
     * 重置某会话的主动巡检步数计数（巡检发起或人工重置后调用）。
     * @param {object} session 会话对象。
     * @param {boolean} [countReview=false] 是否累加已巡检次数。
     */
    resetProactiveSteps(session, countReview = false) {
      if (session === null || session === undefined || typeof session !== 'object') return
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      current.stepsSinceProactive = 0
      if (countReview) {
        current.proactiveReviews += 1
        current.proactiveReviewsSinceUser += 1
      }
    },

    /**
     * 读取该会话已完成的主动巡检次数。
     * @param {object} session 会话对象。
     * @returns {number} 次数。
     */
    proactiveReviewCountOf(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.proactiveReviews ?? 0
    },

    /**
     * 读取该会话**自上次人工输入以来**已发生的主动巡检次数。
     *
     * proactive 早停兜底用它判断「这一轮的工作是不是已经被巡检覆盖过」：
     * 覆盖过就不再补一次收尾审阅，避免同一批工作被审两遍。
     * @param {object} session 会话对象。
     * @returns {number} 次数。
     */
    proactiveReviewCountSinceUser(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.proactiveReviewsSinceUser ?? 0
    },

    /**
     * 读取该会话本轮的工具调用语义分布、工具清单与收尾回复。
     *
     * 交付前审阅用它区分「实质交付」与「只读巡检 / 异步等待」回合（见 delivery.js）。
     * @param {object} session 会话对象。
     * @returns {{mutating: number, readonly: number, async: number, unknown: number, tools: object[], reply: string}} 本轮摘要。
     */
    turnWorkSummary(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) {
        return { mutating: 0, readonly: 0, async: 0, unknown: 0, tools: [], reply: '' }
      }
      const kinds = current.turnKinds ?? { mutating: 0, readonly: 0, async: 0, unknown: 0 }
      return {
        mutating: kinds.mutating ?? 0,
        readonly: kinds.readonly ?? 0,
        async: kinds.async ?? 0,
        unknown: kinds.unknown ?? 0,
        tools: (current.turnTools ?? []).slice(),
        reply: current.turnReply ?? '',
      }
    },

    /**
     * 读取该会话的「这一轮干了多少活」状态（供交付前审阅判断与防环）。
     *
     * 三个口径（对应上游 `stepsSinceReview` 的等价物）：
     * - `hasWork`：自上一次**人工输入**以来，主模型有没有干过活（工具调用）。
     * - `sinceReview`：自上一次审阅以来新干的活。没有新活 → 顾问刚看过，不该再审。
     * - `consultedSinceUser`：自人工输入以来模型是否自己问过顾问——问过就说明
     *   顾问已经看过这一批工作（上游的工具模式由模型自己决定何时问）。
     * @param {object} session 会话对象。
     * @returns {{hasWork: boolean, sinceReview: number, advisorSawAllWork: boolean}} 工作状态。
     */
    reviewWorkState(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) return { hasWork: false, sinceReview: 0, mutationsSinceReview: 0, advisorSawAllWork: false }
      const work = current.workTotal ?? 0
      const consult = current.lastConsultWork ?? 0
      const mutations = current.artifactMutationTotal ?? 0
      return {
        hasWork: work - (current.lastUserWork ?? 0) > 0,
        sinceReview: work - (current.lastReviewWork ?? 0),
        // 自上次审阅以来是否有显式产物变更（二审重武装闸门）。
        mutationsSinceReview: mutations - (current.lastReviewMutationTotal ?? 0),
        // 模型自己问过顾问，而且此后没再干新活 → 顾问已经看过这一批。
        advisorSawAllWork: consult > (current.lastUserWork ?? 0) && consult >= work,
      }
    },

    /**
     * 记一次审阅尝试：把工作与产物变更基线推到当前位置（此后没有新活就不再审）。
     * @param {object} session 会话对象。
     */
    noteReviewAttempted(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) return
      current.lastReviewWork = current.workTotal ?? 0
      current.lastReviewMutationTotal = current.artifactMutationTotal ?? 0
    },

    /**
     * 记录一次顾问调用结果统计（仅元数据：次数、耗时、token 用量与最近状态）。
     *
     * 同时把这次介入写进决策日志（`insights`）：日志只落元数据与建议哈希，
     * 正文不落盘。三条通道（tool / proactive / finalReview）由调用方给的
     * `channel` 决定，缺省按 `finalReview` / `proactive` 标志推断。
     * @param {string|undefined} sessionId 会话 id。
     * @param {{
     *   status: string,
     *   route?: string,
     *   durationMs?: number,
     *   verdict?: string,
     *   usage?: {inputTokens?: number, outputTokens?: number, totalTokens?: number},
     *   proactive?: boolean,
     *   finalReview?: boolean,
     *   finalOutcome?: string,
     *   channel?: string,
     *   advice?: string,
     *   severity?: object,
     *   turn?: number,
     * }} entry 本次调用摘要。
     */
    recordAdvisorCall(sessionId, entry) {
      if (!entry) return ''
      applyStatEntry(globalStat, entry)
      const id = insights?.record?.({
        sessionId,
        channel: entry.channel
          ?? (entry.finalReview === true ? 'finalReview' : entry.proactive === true ? 'proactive' : 'tool'),
        status: entry.status,
        route: entry.route,
        verdict: entry.verdict,
        outcome: outcomeOfEntry(entry),
        durationMs: entry.durationMs,
        tokens: entry.usage?.totalTokens,
        advice: entry.advice,
        // 严重度门限的元数据（只有计数与固定枚举，正文由 decision-log 侧白名单化后再落盘）。
        severity: entry.severity,
        // 失败类别（固定枚举，不含上游原文）。
        failureKind: entry.failureKind,
        turn: entry.turn,
      })
      if (typeof sessionId !== 'string' || sessionId.length === 0) return id ?? ''
      let stat = sessionStats.get(sessionId)
      if (!stat) {
        if (sessionStats.size >= MAX_STATS_SESSIONS) {
          const oldest = sessionStats.keys().next().value
          if (oldest !== undefined) sessionStats.delete(oldest)
        }
        stat = emptyStats()
        sessionStats.set(sessionId, stat)
      }
      applyStatEntry(stat, entry)
      return id ?? ''
    },

    /**
     * 记录一次降级路由切换（主路由失败 → 换用户配置的备用路由再试一次）。
     *
     * 只写元数据：原路由、目标路由、失败类别。**不含任何正文**。
     * @param {{sessionId?: string, channel?: string, from: string, to: string, reason: string, status?: string}} entry 切换信息。
     * @returns {string} 记录 id。
     */
    recordAdvisorFallback(entry) {
      if (!entry) return ''
      insights?.recordFallback?.(entry)
      return ''
    },

    /**
     * 记录一次**用户主动忽略**某条顾问建议。
     *
     * 语义与采纳推断对齐：用户点「忽略」= 这条建议**没有采纳**（`RESPONSE.NONE`），
     * 但来源不同——推断是「没观察到采纳信号」，用户明说是「我不采纳」。
     * 因此它单独记一条 `kind:'ignore'`，不改写推断写出的 `response` 记录
     * （决策日志只追加，两者互不覆盖）。
     *
     * 只写元数据：决策 id、会话 id、路由。**建议正文一个字节都不进盘**。
     * @param {{sessionId?: string, decisionId?: string, route?: string}} entry 忽略信息。
     * @returns {{id: string, recorded: boolean}} 记录 id 与是否真的落盘。
     */
    recordAdvisorIgnore(entry) {
      if (!entry) return { id: '', recorded: false }
      const result = insights?.recordIgnore?.(entry)
      return result && typeof result === 'object'
        ? { id: result.id ?? '', recorded: result.recorded === true }
        : { id: '', recorded: false }
    },

    /**
     * 读取某会话的轻量顾问统计快照。
     *
     * 主模型侧用量来自会话事件流（与顾问调用次数无关：主模型每一轮都在花
     * token，而顾问只是其中一个触发点），所以在这里挂上去，而不是挂在
     * 「一次顾问调用」的条目上。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {object|undefined} 统计快照；未调用过时返回 undefined。
     */
    statsOf(sessionId) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
      const stat = sessionStats.get(sessionId)
      const main = mainUsageOfSessionId(sessionId)
      // 预算状态挂在会话统计上：状态面板与只读统计路由共用这一份快照。
      const budget = insights?.budget?.snapshot(sessionId)
      // 主模型用量与顾问调用次数互相独立：主模型每一轮都在花 token，哪怕
      // 这一轮没有问过顾问。所以任何一边有数据都要能读出来。
      if (stat === undefined && main === undefined && budget === undefined) return undefined
      return { ...(stat ?? emptyStats()), ...(main ?? {}), ...(budget === undefined ? {} : { budget }) }
    },

    /**
     * 供预算闸门使用的会话用量口径（顾问调用次数与 token 合计）。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {{totalCalls: number, totalTokens: number}} 用量。
     */
    sessionUsageOf(sessionId) {
      return sessionUsageOf(sessionId)
    },

    /**
     * 读取本次进程运行以来的全局轻量顾问统计快照（仅元数据，不含正文）。
     * @returns {object} 全局统计快照。
     */
    globalStats() {
      return {
        ...globalStat,
        ...globalMainFolder.snapshot(),
        sessionCount: sessionStats.size,
      }
    },

    /**
     * 预算闸门检查：会话/日两个维度的次数与 token 上限。
     *
     * @param {string|undefined} sessionId 会话 id。
     * @param {{pendingTokens?: number}} [options] 本次预计消耗。
     * @returns {{allowed: boolean, reason?: string, scope?: string}} 检查结果。
     */
    budgetCheck(sessionId, options = {}) {
      if (!insights?.budget) return { allowed: true }
      return insights.budget.check(sessionId, options)
    },

    /**
     * 读取预算状态快照（供状态面板展示）。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {object|undefined} 快照。
     */
    budgetSnapshot(sessionId) {
      return insights?.budget?.snapshot(sessionId)
    },
    /** 每轮已发起的真实咨询次数（turnKey → 次数）。 */
    requestedTurns: new Map(),
    /** 每轮已弹过确认预览的次数（turnKey → 次数）。 */
    promptedTurns: new Map(),
    /** 每轮已用的改进轮次（turnKey → 次数）。 */
    refinements: new Map(),

    requestCountOf(turnKey) {
      return runtime.requestedTurns.get(turnKey) ?? 0
    },

    noteRequest(turnKey) {
      runtime.requestedTurns.set(turnKey, runtime.requestCountOf(turnKey) + 1)
    },

    promptCountOf(turnKey) {
      return runtime.promptedTurns.get(turnKey) ?? 0
    },

    notePrompt(turnKey) {
      runtime.promptedTurns.set(turnKey, runtime.promptCountOf(turnKey) + 1)
    },

    /**
     * 读某轮已用的改进次数。
     * @param {string} turnKey 轮次键。
     * @returns {number} 次数。
     */
    refinementsOf(turnKey) {
      return runtime.refinements.get(turnKey) ?? 0
    },

    /**
     * 记一次改进轮次。
     * @param {string} turnKey 轮次键。
     */
    noteRefinement(turnKey) {
      runtime.refinements.set(turnKey, runtime.refinementsOf(turnKey) + 1)
    },

    /** 当前在途的真实请求数。用令牌集合计数，重复释放不会算成负数。 */
    get inFlight() {
      return activeRequests.size
    },

    /**
     * 登记一个在途请求。
     * @returns {symbol} 请求令牌，释放时传回。
     */
    beginRequest() {
      const token = Symbol('consult-advisor.request')
      activeRequests.add(token)
      return token
    },

    /**
     * 释放一个在途请求。
     * @param {symbol} token 请求令牌。
     */
    endRequest(token) {
      activeRequests.delete(token)
    },
    /**
     * 监听某个 agent 的新入队人工输入；出现即取消该 agent 上正在进行的咨询。
     * @param {object} agent 宿主 agent。
     * @returns {{signal: AbortSignal, dispose: () => void}} 监听句柄。
     */
    beginInboxWatch(agent) {
      const controller = new AbortController()
      const set = watches.get(agent) ?? new Set()
      set.add(controller)
      watches.set(agent, set)
      return {
        signal: controller.signal,
        dispose: () => {
          set.delete(controller)
          if (set.size === 0) watches.delete(agent)
        },
      }
    },

    /**
     * 取消某个 agent 上全部在途咨询。
     * @param {object} agent 宿主 agent。
     */
    cancelAgent(agent) {
      const set = watches.get(agent)
      if (set === undefined) return
      for (const controller of set) {
        if (!controller.signal.aborted) controller.abort(new Error('consult_advisor: new human input'))
      }
    },

    /**
     * 释放全部状态（插件卸载时调用）。
     */
    dispose() {
      for (const set of watches.values()) {
        for (const controller of set) {
          if (!controller.signal.aborted) controller.abort(new Error('consult_advisor: plugin unloaded'))
        }
      }
      watches.clear()
      activeRequests.clear()
      runtime.requestedTurns.clear()
      runtime.promptedTurns.clear()
      runtime.refinements.clear()
      sessionStats.clear()
      globalStat = emptyStats()
    },
  }
  return runtime
}
