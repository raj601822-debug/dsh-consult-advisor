/**
 * 顾问路由调用（有界消费 + 结果校验）。
 *
 * 一次独立请求：不带工具、不带主会话上下文、不传 sessionId，
 * 只有一段固定 system 策略和一条无指令权的用户数据消息。
 */

import { buildAdvisorPolicy } from './policy.js'
import { createRouteObserver, evaluateRouteObservation } from './route-observer.js'
import { classifyFailure, failureText, isFallbackEligible, normalizeFallbackRoute } from './failure.js'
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
 * 读一个上游失败对象的 HTTP 状态码（若带）。
 * @param {unknown} failure 上游失败对象。
 * @returns {number|undefined} HTTP 状态码。
 */
function failureHttpStatus(failure) {
  if (failure !== null && typeof failure === 'object') {
    const status = failure.status
    if (Number.isInteger(status) && status >= 100 && status <= 599) return status
  }
  return undefined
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
 * 调用顾问路由并读完整个流。
 *
 * **降级路由重试在这一层做**，三个通道（工具 / 收尾审阅 / 巡检）因此共用同一套边界：
 *
 *   1. 只在用户**显式配置**了 `fallbackRoute` 时才换路，绝不「临时挑一条路由兜底」；
 *   2. 只重试一次，失败就照常报错；
 *   3. 只对限流 / 5xx / 路由不可用换路——超时、输出无法解析、被取消一律不换；
 *   4. 可观测路由（antigravity）**不换路**：那条路由的「单次派发」契约正是为了
 *      禁止多次派发，换路会绕过这个契约；
 *   5. 换路是**第二次外发**：载荷是同一份已脱敏、已确认的文本，不重新构造内容；
 *      预算与决策日志由调用方按「两次调用」记账（返回 `fallbackUsed` 供调用方写日志）。
 *
 * 失败时结果带 `failureKind`（可判定类别）与 `failureText`（用户能看懂的一句话），
 * 见 `src/failure.js`。
 *
 * @param {object} ctx 宿主上下文（用到 ctx.llm）。
 * @param {{provider: string, model: string, reasoningEffort?: string, maxTokens: number, payloadText: string, images?: object[], signal: AbortSignal, routeContract?: string, routeTransport?: string, routeSandbox?: boolean, reviewProfile?: string, advisorMode?: string, fallbackRoute?: string}} request 请求参数。
 * @returns {Promise<{status: string, reason?: string, text?: string, usage?: object, observation?: object, imagesOmitted?: boolean, failureKind?: string, failureText?: string, fallbackUsed?: {provider: string, model: string}, fallbackTried?: {provider: string, model: string, reason: string}}>} 调用结果。
 */
export async function requestAdvisor(ctx, request) {
  const raw = await dispatchOnce(ctx, request)
  const imageCount = Array.isArray(request.images)
    ? request.images.filter(img => img !== null && typeof img === 'object' && img.type === 'image').length
    : 0
  // 跨厂商兜底：若选中的顾问模型不支持图像输入（且未处于单次派发强约束的 antigravity 路由），
  // 自动剥离图片降级纯文本重试一次，避免顾问直接报错不可用。
  const observed = isObservableRoute(request.provider)
  const enforce = observed && request.routeContract !== 'allow-unverified'
  if (imageCount > 0 && !enforce && !request.signal?.aborted && isUnsupportedImageError(raw)) {
    const fallbackNote = `\n\n[Note: ${imageCount} image(s) from the conversation were omitted because this advisor model does not accept image inputs.]`
    const retry = await dispatchOnce(ctx, {
      ...request,
      images: [],
      payloadText: `${request.payloadText}${fallbackNote}`,
    })
    if (retry.status === 'ok') return { ...retry, imagesOmitted: true }
    return decorateFailure(retry)
  }

  // 先分类，再判降级：可降级与否取决于失败**类别**（限流 / 5xx / 路由不可用），
  // 不是错误文本。
  const result = decorateFailure(raw)
  const fallback = resolveFallback(request)
  if (fallback !== undefined && shouldFallback(result, fallback)) {
    const retry = await dispatchOnce(ctx, {
      ...request,
      provider: fallback.provider,
      model: fallback.model,
    })
    if (retry.status === 'ok') {
      return {
        ...retry,
        fallbackUsed: { provider: fallback.provider, model: fallback.model },
      }
    }
    // 备用路由也失败：**报主路由的类别**（它解释了为什么会发生这次切换，
    // 也是用户自己配的那条路由），备用路由自己的类别单列在 fallbackTried 里。
    const fallbackFailure = decorateFailure(retry)
    return {
      ...fallbackFailure,
      failureKind: result.failureKind,
      failureText: result.failureText,
      fallbackTried: {
        provider: fallback.provider,
        model: fallback.model,
        reason: result.failureKind,
        failureKind: fallbackFailure.failureKind,
      },
    }
  }
  return result
}

/**
 * 解析出这次请求允许的降级路由（不可观测路由才允许）。
 * @param {object} request 请求参数。
 * @returns {{provider: string, model: string}|undefined} 降级路由。
 */
function resolveFallback(request) {
  const fallback = normalizeFallbackRoute(request?.fallbackRoute)
  if (fallback === undefined) return undefined
  // 可观测路由（antigravity）的「单次派发」契约禁止多次派发：换路会绕过它。
  if (isObservableRoute(request.provider) || isObservableRoute(fallback.provider)) return undefined
  if (fallback.provider === request.provider && fallback.model === request.model) return undefined
  return fallback
}

/**
 * 判断一次失败是否值得换一条路由重试。
 * @param {object} response 顾问调用结果（带 failureKind）。
 * @param {{provider: string, model: string}|undefined} fallback 降级路由。
 * @returns {boolean} 是否应当降级重试。
 */
function shouldFallback(response, fallback) {
  if (!response || response.status === 'ok') return false
  if (fallback === undefined) return false
  const kind = typeof response.failureKind === 'string' ? response.failureKind : ''
  if (kind === '') return false
  return isFallbackEligible(kind)
}

/**
 * 给失败结果补上可判定的失败类别与用户可见文案。
 *
 * 成功结果原样返回（不带这两个字段）——只有失败才需要「用户看得见」。
 * @param {object} result 调用结果。
 * @returns {object} 失败时带 failureKind / failureText 的结果。
 */
function decorateFailure(result) {
  if (result.status === 'ok') return result
  const kind = classifyFailure({
    status: result.status,
    reason: result.reason,
    code: result.code,
    httpStatus: failureHttpStatus(result.failure),
    failure: result.failure,
  })
  return {
    ...result,
    failureKind: kind,
    failureText: failureText(kind),
  }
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
          // 超长：**先把这块能收的收下**，再标记溢出。
          // 之前这里直接 `break`，等于把已经收到的正文整段丢掉——
          // 顾问明明已经写了（很可能已点出真问题），用户却只看到「失败」。
          const room = Math.max(MAX_COLLECTED_CHARS - current.length, 0)
          if (room > 0) byIndex.set(chunk.index, current + chunk.text.slice(0, room))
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
  // 响应过长：**已经收集到的正文要保留**。
  //
  // 之前这里直接 `return { status: 'truncated' }`，把 byIndex 里已经收到的正文
  // 整个丢掉——顾问明明已经写了（很可能已经点出了真问题），用户却只看到
  // 「失败，本轮没有给出意见」。半条建议也比没有建议强得多。
  if (overflow) {
    const partial = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]).join('')
    if (partial.trim().length > 0) {
      return {
        status: 'ok',
        text: partial,
        truncated: true,
        ...usage === undefined ? {} : { usage },
        ...observation === undefined ? {} : { observation },
      }
    }
    return { status: 'truncated', reason: 'response_too_large', ...usage === undefined ? {} : { usage } }
  }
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
