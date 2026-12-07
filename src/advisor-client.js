/**
 * 顾问路由调用（有界消费 + 结果校验）。
 *
 * 一次独立请求：不带工具、不带主会话上下文、不传 sessionId，
 * 只有一段固定 system 策略和一条无指令权的用户数据消息。
 */

import { buildAdvisorPolicy } from './policy.js'
import { createRouteObserver, evaluateRouteObservation } from './route-observer.js'
import { isPhaseTimeout } from './runtime.js'

/** 单次响应最多收集的字符数。 */
const MAX_COLLECTED_CHARS = 65536

// Adapters whose auxiliary path may re-dispatch below prepared.stream and whose
// native tool isolation is unattested. Config decides the contract explicitly,
// so adding a provider here does not silently reopen the boundary.
export const UNVERIFIED_ROUTE_CONTRACTS = Object.freeze(['allow-unverified'])

/**
 * 该路由是否由"可观测但可能重派发"的第三方适配器提供。
 *
 * 目前只有 dsh-agy-link 的 `antigravity`：它在 `prepared.stream` 之下仍可能
 * ACP→CLI 换路、effort 拒答重放、以及配额/鉴权失败时换账号重派发，并且自带
 * 原生工具（辅助调用强制 `--mode plan`，但只读工具未必被拒）。因此对它的
 * 单次派发与零工具只能"结构性收窄 + 事后观测强制"，不能靠信任。
 * @param {string} provider 顾问路由的 provider。
 * @returns {boolean} 是否需要按调用注入观测。
 */
export function isObservableRoute(provider) {
  return typeof provider === 'string' && provider.toLowerCase() === 'antigravity'
}

/**
 * 判断固定顾问路由在当前契约下是否必须拦下（零确认、零派发）。
 * @param {string} provider 顾问路由的 provider。
 * @param {string} routeContract 路由契约：`single-dispatch` 或 `allow-unverified`。
 * @param {string} [routeTransport] 顾问调用要用的传输（`cli` 表示按调用强制一次性 CLI）。
 * @returns {string|undefined} 拦截原因；undefined 表示放行。
 */
export function advisorRouteBlockReason(provider, routeContract, routeTransport = '') {
  if (routeContract === 'allow-unverified') return undefined
  if (!isObservableRoute(provider)) return undefined
  // 单次派发契约下必须按调用把传输钉成 cli：默认 acp 失败会自动换 cli，
  // 那就是同一次工具调用里的第二次派发。
  return routeTransport === 'cli' ? undefined : 'antigravity_requires_cli_transport'
}

/**
 * 把一个取消归类成状态码：阶段超时是 timeout，其余是 cancelled。
 * @param {AbortSignal} signal 取消信号。
 * @returns {string} 状态码。
 */
function abortStatus(signal) {
  return isPhaseTimeout(signal.reason) ? 'timeout' : 'cancelled'
}

/**
 * 读一个错误的稳定机器码（不含可能含上游原文的消息）。
 * @param {unknown} error 错误。
 * @returns {string|undefined} 错误码。
 */
function errorCode(error) {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = error.code
    if (typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)) return code
  }
  return undefined
}

/**
 * 判断一次带图请求的失败是否像“顾问模型不支持图像输入”。
 * @param {object} result 首次调用结果。
 * @returns {boolean} 是否应降级纯文本重试一次。
 */
function isUnsupportedImageError(result) {
  if (!result || result.status !== 'unavailable') return false
  const haystack = [
    result.reason,
    result.code,
    result.failure?.code,
    result.failure?.message,
  ].filter(v => typeof v === 'string').join(' ').toLowerCase()
  if (/(?:image|vision|multimodal|modality|input_image|image_url)/i.test(haystack)
    && /(?:unsupported|not support|invalid|cannot|does not accept|disallowed|400|bad_request)/i.test(haystack)) {
    return true
  }
  return false
}

/**
 * 调用顾问路由一次并读完整个流。
 * @param {object} ctx 宿主上下文（用到 ctx.llm）。
 * @param {{provider: string, model: string, reasoningEffort?: string, maxTokens: number, payloadText: string, images?: object[], signal: AbortSignal, routeContract?: string, routeTransport?: string, routeSandbox?: boolean, reviewProfile?: string, advisorMode?: string}} request 请求参数。
 * @returns {Promise<{status: string, reason?: string, text?: string, usage?: object, observation?: object, imagesOmitted?: boolean}>} 调用结果。
 */
export async function requestAdvisor(ctx, request) {
  const result = await dispatchOnce(ctx, request)
  const imageCount = Array.isArray(request.images)
    ? request.images.filter(img => img !== null && typeof img === 'object' && img.type === 'image').length
    : 0
  // 跨厂商兜底：若选中的顾问模型不支持图像输入（且未处于单次派发强约束的 antigravity 路由），
  // 自动剥离图片降级纯文本重试一次，避免顾问直接报错不可用。
  const observed = isObservableRoute(request.provider)
  const enforce = observed && request.routeContract !== 'allow-unverified'
  if (imageCount > 0 && !enforce && !request.signal?.aborted && isUnsupportedImageError(result)) {
    const fallbackNote = `\n\n[Note: ${imageCount} image(s) from the conversation were omitted because this advisor model does not accept image inputs.]`
    const retry = await dispatchOnce(ctx, {
      ...request,
      images: [],
      payloadText: `${request.payloadText}${fallbackNote}`,
    })
    return retry.status === 'ok' ? { ...retry, imagesOmitted: true } : retry
  }
  return result
}

async function dispatchOnce(ctx, request) {
  const {
    provider, model, reasoningEffort, maxTokens, payloadText, images, signal,
    routeContract, routeTransport, routeSandbox, reviewProfile, advisorMode,
  } = request
  const routeBlock = advisorRouteBlockReason(provider, routeContract, routeTransport)
  if (routeBlock) return { status: 'unavailable', reason: routeBlock }
  if (signal.aborted) return { status: abortStatus(signal) }
  // 可观测路由：始终注入观测；只有 single-dispatch 契约才据此丢弃结果。
  const observed = isObservableRoute(provider)
  const enforce = observed && routeContract !== 'allow-unverified'
  const observer = observed ? createRouteObserver() : undefined
  /** 契约越界时返回的结果（整份顾问输出作废）。 */
  const contractViolation = streamCompleted => {
    if (!enforce || signal.aborted) return undefined
    const snapshot = observer.snapshot()
    const verdict = evaluateRouteObservation(snapshot, { streamCompleted })
    return verdict.ok ? undefined : { status: verdict.status, reason: verdict.reason, observation: snapshot }
  }
  let prepared
  try {
    prepared = await ctx.llm.prepareCall({
      provider,
      model,
      maxTokens,
      ...(reasoningEffort === undefined || reasoningEffort === '' ? {} : { reasoningEffort }),
    }, signal)
  } catch (error) {
    if (signal.aborted) return { status: abortStatus(signal) }
    // 只带出稳定的错误码：消息可能含上游原文，不进工具结果（工具结果会进会话日志）。
    const code = errorCode(error)
    return {
      status: 'unavailable',
      reason: code === undefined ? 'route_unavailable' : `route_unavailable:${code}`,
      ...code === undefined ? {} : { code },
    }
  }

  if (signal.aborted) return { status: abortStatus(signal) }
  const userContent = [{ type: 'text', text: payloadText }]
  if (Array.isArray(images)) {
    for (const image of images) {
      if (image !== null && typeof image === 'object' && image.type === 'image') {
        userContent.push(image)
      }
    }
  }
  let stream
  try {
    stream = prepared.stream({
      ...prepared.config,
      system: buildAdvisorPolicy(reviewProfile, advisorMode),
      messages: [{ role: 'user', content: userContent }],
      tools: [],
      purpose: 'advisor',
      signal,
      // 以下三项只对 antigravity 适配器有意义；其它适配器不传未知字段。
      ...observed ? { agyOnEvent: observer.onEvent } : {},
      ...observed && routeTransport === 'cli' ? { agyTransport: 'cli' } : {},
      ...observed && routeSandbox === true ? { agySandbox: true } : {},
    })
  } catch (error) {
    if (signal.aborted) return { status: abortStatus(signal) }
    return { status: 'unavailable', reason: 'dispatch_failed', code: errorCode(error) }
  }

  const byIndex = new Map()
  let usage
  let finish
  let sawToolCall = false
  let overflow = false

  try {
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') {
        const current = byIndex.get(chunk.index) ?? ''
        if (current.length + chunk.text.length > MAX_COLLECTED_CHARS) {
          overflow = true
          break
        }
        byIndex.set(chunk.index, current + chunk.text)
        continue
      }
      if (chunk.type === 'tool-call-start' || chunk.type === 'tool-call-delta'
        || (chunk.type === 'block-start' && chunk.block?.type === 'tool-call')) {
        sawToolCall = true
        break
      }
      if (chunk.type === 'block-end') {
        const block = chunk.block
        if (block?.type === 'tool-call') {
          sawToolCall = true
          break
        }
        if (block?.type === 'text' && !byIndex.has(chunk.index)) {
          byIndex.set(chunk.index, block.text)
        }
        continue
      }
      if (chunk.type === 'usage') {
        usage = chunk.usage
        continue
      }
      if (chunk.type === 'finish') {
        finish = chunk.reason
        break
      }
    }
  } catch (error) {
    if (signal.aborted) return { status: abortStatus(signal) }
    const violation = contractViolation(false)
    if (violation !== undefined) return violation
    return { status: 'unavailable', reason: 'stream_failed', code: errorCode(error) }
  }

  const observation = observer?.snapshot()
  const violation = contractViolation(finish?.kind === 'stop')
  if (violation !== undefined) return violation

  if (sawToolCall || finish?.kind === 'tool-calls') return { status: 'invalid_output', reason: 'advisor_emitted_tool_call' }
  if (overflow) return { status: 'truncated', reason: 'response_too_large' }
  if (finish === undefined) return { status: 'unavailable', reason: 'no_terminal_state' }
  if (finish.kind === 'aborted') {
    const status = abortStatus(signal)
    return { status, ...usage === undefined ? {} : { usage } }
  }
  if (finish.kind === 'error') {
    return {
      status: 'unavailable',
      reason: 'provider_error',
      ...usage === undefined ? {} : { usage },
      ...finish.failure === undefined ? {} : { failure: finish.failure },
      ...observation === undefined ? {} : { observation },
    }
  }
  const text = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]).join('')
  if (finish.kind === 'max-tokens') {
    if (text.trim().length > 0) {
      return {
        status: 'ok',
        text,
        truncated: true,
        ...usage === undefined ? {} : { usage },
        ...observation === undefined ? {} : { observation },
      }
    }
    return { status: 'truncated', reason: 'max_tokens', ...usage === undefined ? {} : { usage } }
  }
  if (finish.kind !== 'stop') return { status: 'unavailable', reason: 'unexpected_finish' }

  return {
    status: 'ok',
    text,
    ...usage === undefined ? {} : { usage },
    ...observation === undefined ? {} : { observation },
  }
}
