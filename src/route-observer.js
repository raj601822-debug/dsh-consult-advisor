/**
 * 顾问路由观测（纯函数，无外部依赖）。
 *
 * 背景：固定顾问路由若由第三方适配器提供（例如 dsh-agy-link 的 `antigravity`），
 * 插件无法从外面阻止它在 `prepared.stream` 之下再次派发，也无法阻止它自带的
 * 原生工具被模型调用。可强制的部分只有两件：
 *   1. 结构性收窄：按调用传 `agyTransport: 'cli'`，去掉 ACP→CLI 的自动换路；
 *   2. 事后观测：按调用传 `agyOnEvent`，数清"真实尝试次数"与"原生工具步骤"，
 *      一旦越界就整份丢弃顾问输出，绝不把第二意见或带工具的产出回灌主会话。
 *
 * 观测只读事件形状（kind / stepKind / 工具名），不记录任何正文、路径或哈希。
 * 事件形状来自适配器对 `agy --output-format stream-json` 的解析：
 *   - `kind: 'init'`   每次真实 spawn 一条 → 尝试计数
 *   - `kind: 'step'`   `stepKind: 'tool'`（或带 `tool`）→ 原生工具步骤
 *   - `kind: 'result'` 每次尝试的终态
 *   - `kind: 'garbage'` 无法解析的行
 */

/** 记录到诊断里的工具名上限（只记名字，不记参数）。 */
const MAX_TOOL_NAMES = 8

/**
 * 创建一个一次调用用的观测器。
 * @returns {{onEvent: (event: unknown) => void, snapshot: () => object}} 观测器。
 */
export function createRouteObserver() {
  const state = {
    events: 0,
    attempts: 0,
    results: 0,
    toolSteps: 0,
    garbage: 0,
    toolNames: [],
  }
  return {
    onEvent(event) {
      if (event === null || typeof event !== 'object') return
      state.events += 1
      const kind = event.kind
      if (kind === 'init') {
        state.attempts += 1
        return
      }
      if (kind === 'result') {
        state.results += 1
        return
      }
      if (kind === 'garbage') {
        state.garbage += 1
        return
      }
      if (kind !== 'step') return
      const tool = event.tool
      const isTool = event.stepKind === 'tool' || (tool !== undefined && tool !== null)
      if (!isTool) return
      state.toolSteps += 1
      const name = typeof tool?.name === 'string' ? tool.name : undefined
      if (name !== undefined && state.toolNames.length < MAX_TOOL_NAMES && !state.toolNames.includes(name)) {
        state.toolNames.push(name)
      }
    },
    snapshot() {
      return {
        events: state.events,
        attempts: state.attempts,
        results: state.results,
        toolSteps: state.toolSteps,
        garbage: state.garbage,
        toolNames: [...state.toolNames],
      }
    },
  }
}

/**
 * 判定一次调用的观测是否满足"单次派发、零原生工具"契约。
 *
 * 规则（按严重度排序）：
 *   - 出现任何原生工具步骤 → `invalid_output / advisor_used_native_tool`；
 *   - 尝试次数 > 1 → `unavailable / route_redispatched`（第二意见作废）；
 *   - 尝试次数 = 0 且流本身正常结束 → `unavailable / route_unobserved`
 *     （适配器没走可观测的 CLI 路径，例如走了 ACP，无法证明单次派发）。
 *
 * 尝试次数 = 0 且流以错误结束的情况不在这里判定：spawn 失败、凭据槽超时等
 * 本来就可能一次真实请求都没发出，交给调用方保留原始错误码。
 * @param {object} snapshot {@link createRouteObserver} 的快照。
 * @param {{streamCompleted?: boolean}} [options] 流是否以正常终态结束。
 * @returns {{ok: boolean, status?: string, reason?: string}} 判定结果。
 */
export function evaluateRouteObservation(snapshot, options = {}) {
  if (snapshot.toolSteps > 0) {
    return { ok: false, status: 'invalid_output', reason: 'advisor_used_native_tool' }
  }
  if (snapshot.attempts > 1) {
    return { ok: false, status: 'unavailable', reason: 'route_redispatched' }
  }
  if (snapshot.attempts === 0 && options.streamCompleted === true) {
    return { ok: false, status: 'unavailable', reason: 'route_unobserved' }
  }
  return { ok: true }
}
