/**
 * 工具结果契约（纯数据）。
 *
 * 对齐 MiniMax：结果就是顾问写的那段建议（advice 字段）+ 简短状态，
 * 不再有 findings 数组与严格 JSON 结构。
 */

/** 全部状态码。 */
export const STATUSES = Object.freeze([
  'ok',
  'not_applicable',
  'blocked_content',
  'not_confirmed',
  'busy',
  'turn_limit',
  'stale',
  'cancelled',
  'timeout',
  'unavailable',
  'truncated',
  'invalid_output',
])

/** 非 ok 状态的短提示。 */
const REASONS = {
  not_applicable: '本轮没有匹配的顾问请求，未发送任何内容。',
  blocked_content: '内容策略拦截，未发送任何内容。',
  not_confirmed: '未获确认，未发送任何内容。',
  busy: '并发已满，未发送任何内容。',
  turn_limit: '本轮已用过一次顾问请求。',
  stale: '确认期间会话已变化，请重新发起。',
  cancelled: '请求已取消。',
  timeout: '请求超时。',
  unavailable: '顾问路由不可用。',
  truncated: '顾问输出被截断。',
  invalid_output: '顾问输出为空，未采用。',
}

/**
 * 构造工具结果值。
 * @param {string} status 状态码。
 * @param {object} extra 附加字段（advice/verdict/route/usage/durationMs/reason）。
 * @returns {object} 工具结果值。
 */
export function buildResult(status, extra = {}) {
  if (!STATUSES.includes(status)) throw new Error(`unknown consult_advisor status: ${status}`)
  const result = { status }
  if (status === 'ok') {
    result.verdict = extra.verdict
    result.advice = extra.advice ?? ''
    if (extra.truncated === true) result.truncated = true
    if (typeof extra.confidence === 'number') result.confidence = extra.confidence
    if (typeof extra.refinement === 'string' && extra.refinement.length > 0) result.refinement = extra.refinement
  } else {
    result.reason = extra.reason ?? REASONS[status]
  }
  if (typeof extra.route === 'string' && extra.route.length > 0) result.route = extra.route
  if (typeof extra.durationMs === 'number') result.durationMs = extra.durationMs
  if (extra.usage !== undefined) result.usage = extra.usage
  // 主模型侧用量（咨询期间的增量）：与顾问侧 usage 分开，单位不同不能相加。
  if (extra.mainUsage !== undefined) result.mainUsage = extra.mainUsage
  return result
}

/** 工具输出的原始 JSON Schema（宿主强制校验）。 */
export const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status'],
  properties: {
    status: { type: 'string', enum: [...STATUSES] },
    reason: { type: 'string' },
    verdict: { type: 'string', enum: ['on_track', 'issues_found', 'insufficient_evidence'] },
    advice: { type: 'string' },
    truncated: { type: 'boolean' },
    confidence: { type: 'number' },
    refinement: { type: 'string' },
    route: { type: 'string' },
    durationMs: { type: 'number' },
    usage: {
      type: 'object',
      additionalProperties: false,
      properties: {
        inputTokens: { type: 'number' },
        outputTokens: { type: 'number' },
        totalTokens: { type: 'number' },
        reasoningTokens: { type: 'number' },
        cacheReadTokens: { type: 'number' },
        cacheWriteTokens: { type: 'number' },
      },
    },
    mainUsage: {
      type: 'object',
      additionalProperties: false,
      description: '主模型在本次咨询期间额外消耗的 token（宿主 sessionProjections.tokenUsage 投影的增量）。',
      properties: {
        uncachedInputTokens: { type: 'number' },
        outputTokens: { type: 'number' },
        cacheReadTokens: { type: 'number' },
        cacheWriteTokens: { type: 'number' },
        billedInputTokens: { type: 'number' },
        totalTokens: { type: 'number' },
      },
    },
  },
}

/**
 * 把工具结果渲染成模型可见文本。
 *
 * ok 时直接把建议正文放在最前面，主模型读到的就是顾问原话。
 * @param {unknown} args 工具参数。
 * @param {object} value 工具结果值。
 * @returns {{type: string, text: string}[]} 内容块。
 */
export function renderResult(_args, value) {
  if (value?.status === 'ok' && typeof value.advice === 'string') {
    const meta = [value.route, typeof value.durationMs === 'number' ? `${Math.round(value.durationMs / 1000)}s` : undefined]
      .filter(Boolean).join(' · ')
    const header = `[advisor${meta ? ` — ${meta}` : ''}]`
    const footer = value.truncated === true ? '\n\n(advice was cut off at the output limit)' : ''
    const refine = typeof value.refinement === 'string' && value.refinement.length > 0
      ? `\n\n${value.refinement}`
      : ''
    return [{ type: 'text', text: `${header}\n\n${value.advice}${footer}${refine}` }]
  }
  return [{ type: 'text', text: JSON.stringify(value) }]
}
