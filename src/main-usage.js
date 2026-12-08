/**
 * 主模型侧 token 记账（零 LLM 调用）。
 *
 * 为什么需要它
 * ------------
 * 这个插件的立项主张是「flash 主模型 + 强模型顾问」比「全程强模型」省 token。
 * 但插件此前只统计顾问侧的用量（`runtime.recordAdvisorCall`），主模型这一侧
 * 完全空白 —— 于是这个主张既无法证实，也无法证伪。
 *
 * 数字从哪来
 * ----------
 * 宿主已经把这个数算好了：`ctx.get('sessionProjections')` 的 `tokenUsage`
 * 投影，是宿主对会话内 `assistant/message` / `assistant/attempt` 事件的
 * `usage` 字段做的累加（dsh-token-meter 的 usage-projection）。
 *
 *   uncachedInputTokens / outputTokens / cacheReadTokens / cacheWriteTokens
 *
 * 四个桶互斥；计费输入 = uncachedInput + cacheRead + cacheWrite。
 * `reasoningTokens` 已含在 outputTokens 内，不重复计。
 *
 * 读它是纯本地的（宿主侧一次折叠运算），**不产生任何 LLM 调用、不花 token**。
 *
 * 与顾问侧统计的组合
 * ------------------
 * 主模型侧（按 profile 的 creditMultiplier 折算成 credits）+ 顾问侧（订阅
 * 配额桶，不按 token 计费）= 一次咨询的真实成本。两者单位不同，不能直接相加，
 * 所以这里只负责把主模型侧的四个桶原样记下来并算出 credits 估算。
 */

/** 主模型 usage 的四个互斥桶。 */
const USAGE_BUCKETS = Object.freeze([
  'uncachedInputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
])

/**
 * 把宿主的 TokenUsageProjection 归一成插件内部的记账结构。
 *
 * @param {unknown} projection `sessionProjections` 的 tokenUsage 投影。
 * @returns {{uncachedInputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, billedInputTokens: number, totalTokens: number}|undefined}
 */
export function normalizeMainUsage(projection) {
  if (projection === null || projection === undefined || typeof projection !== 'object') return undefined
  const read = (key) => {
    const value = projection[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
  }
  const uncachedInputTokens = read('uncachedInputTokens')
  const outputTokens = read('outputTokens')
  const cacheReadTokens = read('cacheReadTokens')
  const cacheWriteTokens = read('cacheWriteTokens')
  // 计费输入：未缓存输入 + 缓存读取 + 缓存写入（宿主把 inputTokens 定义为
  // 仅未缓存输入，见 dsh-llm/src/types.ts 的 TokenUsage 注释）。
  const billedInputTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens
  const totalTokens = billedInputTokens + outputTokens
  if (totalTokens === 0) return undefined
  return {
    uncachedInputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    billedInputTokens,
    totalTokens,
  }
}

/**
 * 读取一个会话当前的主模型累计用量。
 *
 * 走宿主的 sessionProjections 投影：这是宿主已经算好的累计值，读取不触发
 * 任何模型调用。投影不可用时返回 undefined（调用方应据此跳过记账，而不是
 * 记 0 —— 0 与"没数据"是两回事）。
 *
 * @param {object} ctx 宿主上下文。
 * @param {object|undefined} session 会话对象。
 * @returns {ReturnType<typeof normalizeMainUsage>|undefined}
 */
export function readMainUsage(ctx, session) {
  if (session === null || session === undefined) return undefined
  let projections
  try {
    projections = typeof ctx?.get === 'function' ? ctx.get('sessionProjections') : undefined
  } catch {
    return undefined
  }
  if (projections === undefined || projections === null) return undefined
  try {
    const snapshot = projections.snapshot(session, ['tokenUsage'])
    const values = snapshot?.values
    return normalizeMainUsage(values?.tokenUsage)
  } catch {
    return undefined
  }
}

/**
 * 两次读取之间的差值：一次咨询期间主模型额外花掉的 token。
 *
 * 负数（理论上不该出现：宿主累加值只增不减）按 0 处理，并标记为不可信。
 *
 * @param {ReturnType<typeof normalizeMainUsage>|undefined} before 咨询前的累计值。
 * @param {ReturnType<typeof normalizeMainUsage>|undefined} after 咨询后的累计值。
 * @returns {{delta: ReturnType<typeof normalizeMainUsage>, reliable: boolean}|undefined}
 */
export function diffMainUsage(before, after) {
  if (after === undefined) return undefined
  if (before === undefined) return { delta: after, reliable: false }
  const pick = (key) => after[key] - before[key]
  const uncachedInputTokens = pick('uncachedInputTokens')
  const outputTokens = pick('outputTokens')
  const cacheReadTokens = pick('cacheReadTokens')
  const cacheWriteTokens = pick('cacheWriteTokens')
  const billedInputTokens = pick('billedInputTokens')
  const totalTokens = pick('totalTokens')
  const reliable = uncachedInputTokens >= 0 && outputTokens >= 0 && cacheReadTokens >= 0 && cacheWriteTokens >= 0
  return {
    delta: {
      uncachedInputTokens: Math.max(0, uncachedInputTokens),
      outputTokens: Math.max(0, outputTokens),
      cacheReadTokens: Math.max(0, cacheReadTokens),
      cacheWriteTokens: Math.max(0, cacheWriteTokens),
      billedInputTokens: Math.max(0, billedInputTokens),
      totalTokens: Math.max(0, totalTokens),
    },
    reliable,
  }
}

/**
 * 用 profile 的 creditMultiplier 把主模型 token 折算成 credits 估算。
 *
 * creditMultiplier 是该模型相对基准价的倍率（profile 的 cordis.patch.yml 里
 * 每个模型都有一项，例如 deepseek-v4.1-flash x0.11 / deepseek-v4-pro x0.51）。
 * 拿不到倍率时返回 undefined —— 不猜价。
 *
 * @param {object|undefined} usage 主模型 usage。
 * @param {number|undefined} multiplier 该模型的 creditMultiplier。
 * @returns {number|undefined} credits 估算。
 */
export function estimateCredits(usage, multiplier) {
  if (usage === undefined) return undefined
  if (typeof multiplier !== 'number' || !Number.isFinite(multiplier) || multiplier < 0) return undefined
  // 计费口径：输入按 billedInputTokens，输出按 outputTokens。
  return (usage.billedInputTokens + usage.outputTokens) * multiplier
}

export { USAGE_BUCKETS }
