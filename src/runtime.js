/**
 * 插件运行时状态：并发占用、每轮额度、取消广播。
 *
 * 这里只放"必须活过单次工具调用"的状态；会话内容一律从会话日志现取。
 */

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
 * 创建运行时状态。
 * @returns {object} 运行时。
 */
export function createRuntime() {
  const watches = new Map()
  const activeRequests = new Set()
  // 按会话累计跨轮事件（Fallback 路径，当 sessionQuery 不可用时保证完整对话不断档）。
  const sessionLogs = new WeakMap()
  const runtime = {
    recordSessionEvent(session, event, maxEvents) {
      if (session === null || session === undefined || typeof session !== 'object') return
      let current = sessionLogs.get(session)
      if (!current) {
        current = { events: [], overflow: false, turn: undefined }
        sessionLogs.set(session, current)
      }
      if (event.type === 'turn/start' && event.data?.turn !== undefined) {
        current.turn = event.data.turn
      }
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
    },
  }
  return runtime
}
