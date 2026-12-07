/**
 * 配置解析与校验（纯函数，无外部依赖）。
 *
 * 对齐 MiniMax Code 顾问模式：默认关闭、固定一条顾问路由、固定一个试点 preset。
 * 任何一项不满足都在激活阶段拒绝注册，绝不"临时挑一条路由"兜底。
 *
 * 两种输入形态都要能读：
 *   - 普通字面配置（profile patch 里的 `config:`）；
 *   - volatile 引用（settings 表单投影出来的 `{ get() }`），见 `src/live.js`。
 */

import { readValue } from './live.js'

/** 配置字段默认值。 */
export const DEFAULTS = Object.freeze({
  enabled: false,
  pilotPreset: '',
  provider: '',
  model: '',
  reasoningEffort: '',
  maxInputTokens: 6000,
  maxOutputTokens: 2048,
  // 顾问看的是完整对话；这是送给顾问的对话字节预算（超出按"保留首条+最近若干条"裁剪）。
  maxConversationBytes: 120000,
  // 会话事件窗口上限：只影响本地内存，不影响发送内容。
  maxEvents: 2000,
  // 外发前是否弹一次确认预览。MiniMax 只在开启时提示一次；本机保留逐次确认
  // 作为默认（本机外发闸门），需要完全对齐 MiniMax 行为时设为 false。
  confirmBeforeSend: true,
  confirmationTimeoutMs: 900000,
  // MiniMax 默认 5 分钟；这里放宽到 10 分钟以免慢路由被误判超时。
  requestTimeoutMs: 600000,
  maxConcurrentPerProfile: 2,
  // 外发前对完整对话做机器标识脱敏（路径/邮箱/长数字）与凭据处理。
  redactBeforeSend: true,
  // 正文命中高置信凭据时的动作：'mask' 原地打码（保留上下文）；'block' 整包拦截。
  secretPolicy: 'mask',
  // 上下文构造模式：'full' 完整转发（对齐 MiniMax）；'compact' 压缩早期只读输出以省 token。
  contextMode: 'full',
  // 默认审阅侧重点：'general' 通用三段复核；'security' 追加安全审计清单。
  reviewProfile: 'general',
  // 单轮最多允许的咨询次数（默认 4 次，足以覆盖同一任务内"动手前/卡住/换方向/收尾"）。
  maxConsultationsPerTurn: 4,
  requireOwnerSource: true,
  // 改进轮次（取自 OpenHands Critic 的 iterative refinement）：
  // 顾问自评完成度低于阈值时，工具结果附跟进提示，并放宽本轮额度允许再咨询。
  refineEnabled: false,
  refineThreshold: 0.6,
  maxRefinements: 3,
  // Adapter contract for the single-dispatch guarantee. Default refuses adapters
  // known to re-dispatch below prepared.stream (antigravity); relax only after
  // verifying that specific adapter end-to-end.
  routeContract: 'single-dispatch',
  // 顾问调用要用的传输（只对 antigravity 有意义）：
  //   ''    不干预，适配器用自己的默认（acp，且失败会自动换 cli → 两次派发）
  //   'cli' 按调用传 agyTransport:'cli'，结构性去掉 ACP→CLI 自动换路
  // single-dispatch 契约下 antigravity 必须填 'cli'，否则整轮零确认零派发。
  routeTransport: '',
  // 按调用传 agySandbox:true（agy --sandbox，终端受限）。纵深防御，默认关闭：
  // 契约靠 route-observer 的事后观测强制，不靠沙箱。
  routeSandbox: false,
})

/** 允许的审阅阶段。 */
export const PHASES = Object.freeze(['plan', 'stuck', 'pivot', 'final'])

function positiveInt(value, fallback) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

/**
 * 归一化插件行配置。
 * @param {unknown} raw 插件行里的 config 对象（字面值或 volatile 引用字段）。
 * @returns {{ok: boolean, config: typeof DEFAULTS, problems: string[]}} 归一化结果与问题列表。
 */
export function normalizeConfig(raw) {
  const source = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}
  const read = (key, fallback) => readValue(source[key], fallback)
  const problems = []
  const config = { ...DEFAULTS }

  config.enabled = read('enabled', DEFAULTS.enabled) === true
  config.pilotPreset = text(read('pilotPreset', DEFAULTS.pilotPreset))
  config.provider = text(read('provider', DEFAULTS.provider))
  config.model = text(read('model', DEFAULTS.model))
  config.reasoningEffort = text(read('reasoningEffort', DEFAULTS.reasoningEffort))
  config.requireOwnerSource = bool(read('requireOwnerSource', DEFAULTS.requireOwnerSource), DEFAULTS.requireOwnerSource)
  config.confirmBeforeSend = bool(read('confirmBeforeSend', DEFAULTS.confirmBeforeSend), DEFAULTS.confirmBeforeSend)
  config.redactBeforeSend = bool(read('redactBeforeSend', DEFAULTS.redactBeforeSend), DEFAULTS.redactBeforeSend)
  config.secretPolicy = read('secretPolicy', DEFAULTS.secretPolicy) === 'block' ? 'block' : 'mask'
  config.contextMode = read('contextMode', DEFAULTS.contextMode) === 'compact' ? 'compact' : 'full'
  config.reviewProfile = read('reviewProfile', DEFAULTS.reviewProfile) === 'security' ? 'security' : 'general'
  config.routeContract = read('routeContract', DEFAULTS.routeContract) === 'allow-unverified' ? 'allow-unverified' : 'single-dispatch'
  config.routeTransport = read('routeTransport', DEFAULTS.routeTransport) === 'cli' ? 'cli' : ''
  config.routeSandbox = read('routeSandbox', DEFAULTS.routeSandbox) === true

  // pilotPreset 为空串表示不按 preset 筛选：没有 agent preset 的部署
  // （例如 SDK profile）里所有原生顶层会话都在范围内。

  config.maxInputTokens = positiveInt(read('maxInputTokens', DEFAULTS.maxInputTokens), DEFAULTS.maxInputTokens)
  config.maxOutputTokens = positiveInt(read('maxOutputTokens', DEFAULTS.maxOutputTokens), DEFAULTS.maxOutputTokens)
  config.maxConversationBytes = positiveInt(read('maxConversationBytes', DEFAULTS.maxConversationBytes), DEFAULTS.maxConversationBytes)
  config.maxEvents = positiveInt(read('maxEvents', DEFAULTS.maxEvents), DEFAULTS.maxEvents)
  config.confirmationTimeoutMs = positiveInt(read('confirmationTimeoutMs', DEFAULTS.confirmationTimeoutMs), DEFAULTS.confirmationTimeoutMs)
  config.requestTimeoutMs = positiveInt(read('requestTimeoutMs', DEFAULTS.requestTimeoutMs), DEFAULTS.requestTimeoutMs)
  config.maxConcurrentPerProfile = positiveInt(read('maxConcurrentPerProfile', DEFAULTS.maxConcurrentPerProfile), DEFAULTS.maxConcurrentPerProfile)
  config.maxConsultationsPerTurn = positiveInt(read('maxConsultationsPerTurn', DEFAULTS.maxConsultationsPerTurn), DEFAULTS.maxConsultationsPerTurn)
  config.refineEnabled = read('refineEnabled', DEFAULTS.refineEnabled) === true
  const threshold = read('refineThreshold', DEFAULTS.refineThreshold)
  config.refineThreshold = typeof threshold === 'number' && Number.isFinite(threshold)
    && threshold >= 0 && threshold <= 1
    ? threshold
    : DEFAULTS.refineThreshold
  config.maxRefinements = positiveInt(read('maxRefinements', DEFAULTS.maxRefinements), DEFAULTS.maxRefinements)

  if (config.enabled) {
    if (config.provider === '') problems.push('enabled=true 时必须配置 provider')
    if (config.model === '') problems.push('enabled=true 时必须配置 model')
  }
  if (config.maxOutputTokens > config.maxInputTokens) {
    problems.push('maxOutputTokens 不得大于 maxInputTokens')
  }
  return { ok: problems.length === 0, config, problems }
}

/**
 * 判断某个 agent 是否属于试点范围。
 *
 * `pilotPreset` 为空字符串表示"不按 preset 筛选"：这类部署（例如 SDK profile，
 * 它根本没有 agent preset）里所有原生顶层会话都在范围内。
 * @param {string|undefined} presetId 该 agent 实际绑定的 preset id。
 * @param {typeof DEFAULTS} config 归一化配置。
 * @returns {boolean} 是否属于试点范围。
 */
export function isPilotPreset(presetId, config) {
  if (config.pilotPreset === '') return true
  return typeof presetId === 'string' && presetId === config.pilotPreset
}

/**
 * 读出某个 agent 当前实际绑定的 preset id。
 *
 * 优先用注册表按会话投影读到的"已提交选择"（会话中途换过 preset 也会跟着变），
 * 再回退到会话头里记录的创建时 preset。
 * @param {object} ctx 宿主上下文。
 * @param {object} agent 宿主 agent。
 * @returns {string|undefined} preset id。
 */
export function resolvePresetId(ctx, agent) {
  const session = agent?.session
  try {
    const registry = typeof ctx?.get === 'function' ? ctx.get('agentPresets') : undefined
    const recorded = registry?.presetForSession?.(session)
    if (typeof recorded === 'string' && recorded.length > 0) return recorded
  } catch {
    // 注册表不可用时回退到会话头。
  }
  const header = session?.header
  return typeof header?.agentPreset === 'string' ? header.agentPreset : undefined
}

/**
 * 判断会话是否为原生顶层会话（排除子代理、fork 继承、Goal 续轮）。
 * @param {{session?: {header?: {origin?: string, delegationDepth?: number, isSeeded?: boolean}}}} agent 宿主 agent。
 * @returns {boolean} 是否为原生顶层会话。
 */
export function isNativeTopLevel(agent) {
  const header = agent?.session?.header
  if (header === undefined) return false
  if (header.origin === 'subagent') return false
  if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return false
  if (header.isSeeded === true) return false
  return true
}
