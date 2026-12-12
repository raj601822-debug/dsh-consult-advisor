/**
 * consult_advisor 工具：把完整对话交给顾问模型复核。
 *
 * 对齐 MiniMax Code 顾问模式：
 *   - 主模型自主决定何时咨询，**没有触发词**；
 *   - 发送的是**完整对话**（含工具结果、图片），不是本轮摘要；
 *   - 顾问回三段式散文建议，直接作为工具结果回到主模型；
 *   - 每次咨询独立计费，不把转发内容再加回主上下文。
 *
 * 保留的本地约束（MiniMax 没有、但本机外发必需）：
 *   - 固定路由 + 单次派发观测；
 *   - 逐次确认预览（可选关闭，见 config.confirmBeforeSend）。
 */

import { advisorRouteBlockReason, requestAdvisor } from './advisor-client.js'
import { buildConversation } from './conversation.js'
import { toolCard } from './dsh-go/card.js'
import { advisorCardView } from './dsh-go/views.js'
import { parseAdvisorOutput } from './advisor-protocol.js'
import { PHASES, isNativeTopLevel, isPilotPreset, isSameModel, resolvePresetId } from './config.js'
import { CONFIRM_LABEL, payloadHash, requestConsent } from './consent.js'
import { writeDiag } from './diag.js'
import { applyEditedPayload, prepareAdvisorOutbound, readSessionSnapshot, renderConversation } from './outbound.js'
import { REVIEW_PROFILES } from './policy.js'
import { scanHighConfidenceSecrets } from './redaction.js'
import { buildRefinementPrompt, readConfidence, shouldRefine } from './refinement.js'
import { buildResult, OUTPUT_SCHEMA, renderResult } from './result.js'
import { makePhaseSignal } from './runtime.js'

// focus 追加在转录之后，独立限长，避免挤占 maxConversationBytes 或改变转录前缀。
const MAX_FOCUS_CODE_POINTS = 2048
const FOCUS_LIMIT_HINT = `Limit: ${MAX_FOCUS_CODE_POINTS} Unicode code points after trimming. Longer requests are not sent; shorten focus and retry.`

/** 工具描述（模型可见；同时兼顾不转发系统提示词的桥接主模型）。 */
const DESCRIPTION = [
  'Ask the user-configured advisor model (a second model) to review this conversation or help break through a hard problem.',
  'Use it when stuck, facing a tricky decision or conflicting evidence, confirming a high-stakes plan/structure, or double-checking complex deliverables (coding, writing, slides, learning, or any task).',
  'Pass a concise `focus` question when asking for help.',
  FOCUS_LIMIT_HINT,
  'The advisor sees the conversation including tool results; it has no tools and cannot act.',
  'Its answer is guidance you must verify yourself; you still do all the work and deliver the result.',
].join(' ')

/** 工具参数 schema（原始 JSON Schema，直接交给宿主投影给模型）。 */
const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    phase: {
      type: 'string',
      enum: [...PHASES],
      description: 'Optional: plan (confirm plan/structure), stuck (blocked/failing), pivot (changing direction), final (before delivering), solve (hard problem/derivation), decide (high-stakes trade-off).',
    },
    focus: {
      type: 'string',
      description: `Optional: what you want the advisor to look at. Added as a note. ${FOCUS_LIMIT_HINT}`,
    },
    profile: {
      type: 'string',
      enum: [...REVIEW_PROFILES],
      description: 'Optional: general (default) or security to emphasize auth, injection, secret exposure, and trust boundaries.',
    },
    context: {
      type: 'string',
      enum: ['full', 'compact'],
      description: 'Optional: full (default) sends the complete conversation; compact condenses older read-only tool dumps.',
    },
  },
}

/** 用量字段白名单：适配器可能上报额外字段，原样透传会让工具结果校验失败。 */
const USAGE_FIELDS = Object.freeze([
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'reasoningTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
])

/**
 * 只保留白名单里的用量字段。
 * @param {Record<string, unknown>} usage 适配器上报的用量。
 * @returns {Record<string, number>} 白名单字段。
 */
function sanitizeUsage(usage) {
  const out = {}
  for (const field of USAGE_FIELDS) {
    const value = usage[field]
    if (typeof value === 'number' && Number.isFinite(value)) out[field] = value
  }
  return out
}

/**
 * 构造工具定义。
 *
 * 配置在每次调用时现读：设置页把顾问关掉后，下一步就应当拒绝咨询，
 * 而不是等宿主重载插件。
 *
 * @param {object} ctx 宿主上下文。
 * @param {object|(() => object)} readConfig 归一化配置，或读当前配置的函数。
 * @param {object} runtime 运行时状态。
 * @param {(session: object) => object} observeTurn 取当前会话事件的函数。
 * @param {object} [advisorState] 会话级模型覆盖（`/advisor` 命令写入）。
 * @param {(sessionId: string|undefined) => boolean} [isLive] 当前是否真的开启且路由齐全。
 * @returns {object} 工具定义。
 */
export function createTool(
  ctx,
  readConfig,
  runtime,
  observeTurn,
  advisorState,
  isLive = () => true,
) {
  const read = typeof readConfig === 'function' ? readConfig : () => readConfig
  const initial = read()
  const loadSnapshot = (session, signal) => readSessionSnapshot(ctx, runtime, session, signal, observeTurn)
  return {
    name: 'consult_advisor',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    // 超时按初始配置给一个上界；每次调用再用当时的配置收窄。
    timeoutMs: initial.confirmationTimeoutMs + initial.requestTimeoutMs + 15000,
    output: {
      schema: OUTPUT_SCHEMA,
      render: renderResult,
      // DSH Go 原生工具卡：同一份结果在 dsh-go App 里画成卡片，其他主机忽略这个字段。
      // presentationMeta 抛错会让整次工具调用失败，所以用 toolCard 包住，永不抛。
      presentationMeta: toolCard(advisorCardView),
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const agent = exec.agent
      const sessionId = agent?.session?.id
      // 每次调用现读配置：设置页关掉顾问后，下一步就该被拦下。
      const config = read()

      // 会话级覆盖优先（`/advisor <provider>/<model>`）。
      const session = advisorState?.get(sessionId)
      const sessionRoute = {
        enabled: config.enabled,
        provider: session?.provider || config.provider,
        model: session?.model || config.model,
      }
      const route = `${sessionRoute.provider}/${sessionRoute.model}`

      const phase = typeof args?.phase === 'string' && PHASES.includes(args.phase) ? args.phase : 'plan'
      const focusText = typeof args?.focus === 'string' ? args.focus.trim() : ''
      const reviewProfile = args?.profile === 'security' || (args?.profile === undefined && config.reviewProfile === 'security')
        ? 'security'
        : 'general'
      const advisorMode = phase === 'solve' || phase === 'decide'
        || (config.strategy === 'breakthrough' && phase !== 'final')
        ? 'breakthrough'
        : 'review'
      const defaultContextMode = config.contextModeExplicit
        ? config.contextMode
        : (config.strategy === 'breakthrough' ? 'compact' : config.contextMode)
      const contextMode = args?.context === 'compact' || args?.context === 'full'
        ? args.context
        : defaultContextMode

      if (agent === undefined) return buildResult('not_applicable', { reason: 'no_agent_context' })
      if (exec.parent !== undefined) return buildResult('not_applicable', { reason: 'nested_call' })
      if (exec.signal.aborted) return buildResult('cancelled', { reason: 'aborted_before_start' })
      if (!isNativeTopLevel(agent) || !isPilotPreset(resolvePresetId(ctx, agent), config)) {
        return buildResult('not_applicable', { reason: 'outside_pilot_scope' })
      }
      if (sessionRoute.enabled === false) {
        return buildResult('not_applicable', { reason: 'advisor_off_for_session' })
      }
      if (sessionRoute.provider === '' || sessionRoute.model === '') {
        return buildResult('not_applicable', { reason: 'advisor_route_not_configured' })
      }
      if (typeof isLive === 'function' && !isLive(sessionId)) {
        return buildResult('not_applicable', { reason: 'advisor_off' })
      }
      if (isSameModel(exec.modelSelection, sessionRoute)) {
        return buildResult('not_applicable', { reason: 'same_model_as_main', route })
      }
      // 先用 UTF-16 长度排除必超限的大输入，仅对边界区间展开计数。
      if (focusText.length > MAX_FOCUS_CODE_POINTS * 2
        || (focusText.length > MAX_FOCUS_CODE_POINTS && [...focusText].length > MAX_FOCUS_CODE_POINTS)) {
        return buildResult('not_applicable', {
          reason: 'focus_too_long',
          failureText: `focus 超过 ${MAX_FOCUS_CODE_POINTS} 个 Unicode 码点，未发送给顾问，本轮没有给出意见。请压缩问题后重发。`,
          route,
        })
      }
      if (config.secretPolicy === 'block' && focusText.length > 0 && scanHighConfidenceSecrets(focusText).length > 0) {
        return buildResult('blocked_content', { reason: 'focus_contains_sensitive_content', route })
      }
      if (runtime.inFlight >= config.maxConcurrentPerProfile) return buildResult('busy', { route })

      if (typeof sessionId !== 'string') return buildResult('not_applicable', { reason: 'no_session' })

      const routeBlock = advisorRouteBlockReason(sessionRoute.provider, config.routeContract, config.routeTransport)
      if (routeBlock) return buildResult('unavailable', { reason: routeBlock, route })

      // 读完整会话事件（优先用宿主 sessionQuery 拿到跨轮/恢复后的全量日志）。
      let snapshot
      try {
        snapshot = await loadSnapshot(agent.session, exec.signal)
      } catch {
        if (exec.signal.aborted) return buildResult('cancelled')
        return buildResult('unavailable', { reason: 'session_observation_failed' })
      }

      const conversation = buildConversation(snapshot.events)
      if (conversation.messages.length === 0) {
        return buildResult('not_applicable', { reason: 'empty_conversation' })
      }
      if (config.requireOwnerSource && conversation.userMessages.length === 0) {
        return buildResult('not_applicable', { reason: 'no_owner_user_message' })
      }

      // MiniMax 原味模式每轮默认最多 maxConsultationsPerTurn 次（4 次）；
      // 难题突破模式默认收紧到 breakthroughMaxPerTurn（2 次）以控成本；
      // 开启改进轮次时按 maxRefinements 追加额度。
      const turnKey = `${sessionId}#${snapshot.turn ?? 'live'}`
      const refinements = runtime.refinementsOf(turnKey)
      const configuredMax = config.maxConsultationsPerTurn ?? 4
      const baseLimit = config.strategy === 'breakthrough'
        ? Math.min(configuredMax, config.breakthroughMaxPerTurn ?? 2)
        : configuredMax
      const maxInTurn = baseLimit + (config.refineEnabled ? config.maxRefinements : 0)
      if (runtime.requestCountOf(turnKey) >= maxInTurn) {
        return buildResult('turn_limit', { route })
      }
      if (runtime.promptCountOf(turnKey) >= maxInTurn) {
        return buildResult('turn_limit', { reason: 'already_prompted_this_turn', route })
      }

      // 预算闸门：会话/日的次数与 token 上限。越线即停发，并带上原因。
      const budget = runtime.budgetCheck?.(sessionId) ?? { allowed: true }
      if (budget.allowed !== true) {
        void writeDiag('budget:blocked', { sessionId, route, reason: budget.reason, scope: budget.scope })
        return buildResult('unavailable', { reason: budget.reason ?? 'budget_exceeded', route })
      }

      const inboxCancels = runtime.beginInboxWatch(agent)
      const supersession = AbortSignal.any([exec.signal, inboxCancels.signal])
      try {
        const prepareOutbound = messages => prepareAdvisorOutbound(messages, {
          contextMode,
          secretPolicy: config.secretPolicy,
          redactBeforeSend: config.redactBeforeSend,
          maxConversationBytes: config.maxConversationBytes,
          maxOutputTokens: config.maxOutputTokens,
          phase,
          advisorMode,
          focusText,
          // 隐私档位与图片闸门（#15）。
          privacyTier: config.privacyTier,
          outboundImagesEnabled: config.outboundImagesEnabled,
          maxOutboundImages: config.maxOutboundImages,
          maxOutboundImageBytes: config.maxOutboundImageBytes,
        })

        const outbound = prepareOutbound(conversation.messages)
        if (outbound.blocked) {
          return buildResult('blocked_content', { reason: 'conversation_contains_sensitive_content', route })
        }
        const { trim, images, payloadText } = outbound
        // 实际发出的正文：默认就是预览里那份；用户在预览里改过就发改过的那份。
        let finalPayloadText = payloadText
        let payloadEdited = false
        let payloadEditedTruncated = false

        void writeDiag('payload', {
          phase,
          profile: reviewProfile,
          contextMode,
          messages: trim.messages.length,
          omitted: trim.omitted,
          images: images.length,
          bytes: Buffer.byteLength(payloadText, 'utf8'),
          toolResults: conversation.toolResultCount,
          refinements,
          privacyTier: outbound.tier ?? 'full',
          imagesDropped: outbound.imagesDropped ?? 0,
          clippedMessages: outbound.clippedMessages ?? 0,
          compactedMessages: outbound.compactedMessages ?? 0,
          omittedMessages: outbound.omittedMessages ?? 0,
        })

        const hashOf = (text, imgs) => (
          imgs.length === 0
            ? payloadHash(text)
            : payloadHash(`${text}\n[images:${imgs.map(img => img?.attachment?.attachmentId ?? img?.data?.slice?.(0, 32) ?? 'image').join(',')}]`)
        )
        const confirmedHash = hashOf(payloadText, images)

        // 确认：默认开启（本机外发必需）；confirmBeforeSend=false 时跳过。
        if (config.confirmBeforeSend) {
          runtime.notePrompt(turnKey)
          const confirmWindow = makePhaseSignal([supersession], config.confirmationTimeoutMs, 'confirmation')
          let consent
          try {
            consent = await requestConsent(ctx, {
              agent,
              signal: confirmWindow.signal,
              route: {
                provider: sessionRoute.provider,
                model: sessionRoute.model,
                bytes: Buffer.byteLength(payloadText, 'utf8'),
                imageCount: images.length,
              imagesDropped: outbound.imagesDropped ?? 0,
              },
              previewText: payloadText,
            })
          } finally {
            confirmWindow.dispose()
          }
          if (!consent.confirmed) {
            const status = consent.reason === 'confirmation_timeout'
              ? 'timeout'
              : consent.reason === 'cancelled' ? 'cancelled' : 'not_confirmed'
            return buildResult(status, { reason: consent.reason, route })
          }
          // 用户在预览里改了请求包：发改过的那份（改过的文本照样过一遍凭据闸门）。
          if (typeof consent.editedText === 'string' && consent.editedText.trim() !== '') {
            const edited = applyEditedPayload(consent.editedText, {
              secretPolicy: config.secretPolicy,
              redactBeforeSend: config.redactBeforeSend,
              maxConversationBytes: config.maxConversationBytes,
            })
            if (edited.blocked) {
              return buildResult('blocked_content', { reason: 'edited_payload_contains_sensitive_content', route })
            }
            finalPayloadText = edited.text
            payloadEditedTruncated = edited.truncated === true
            payloadEdited = true
            void writeDiag('payload-edited', {
              phase,
              bytes: Buffer.byteLength(edited.text, 'utf8'),
              truncated: edited.truncated === true,
            })
          }
          // 复核：确认之后会话必须还是同一份字节与图片。
          let again
          try {
            again = await loadSnapshot(agent.session, supersession)
          } catch {
            if (supersession.aborted) return buildResult('cancelled', { route })
            return buildResult('unavailable', { reason: 'session_observation_failed' })
          }
          const rebuilt = prepareOutbound(buildConversation(again.events).messages)
          if (rebuilt.blocked) {
            return buildResult('blocked_content', { reason: 'conversation_contains_sensitive_content', route })
          }
          if (hashOf(rebuilt.payloadText, rebuilt.images) !== confirmedHash) {
            return buildResult('stale', { reason: 'conversation_changed_after_confirmation' })
          }
        }

        if (supersession.aborted) return buildResult('cancelled', { route })
        if (runtime.inFlight >= config.maxConcurrentPerProfile) return buildResult('busy', { route })
        runtime.noteRequest(turnKey)

        const startedAt = Date.now()
        const requestToken = runtime.beginRequest()
        const requestWindow = makePhaseSignal([supersession], config.requestTimeoutMs, 'request')
        let response
        let superseded = false
        try {
          response = await requestAdvisor(ctx, {
            provider: sessionRoute.provider,
            model: sessionRoute.model,
            routeContract: config.routeContract,
            routeTransport: config.routeTransport,
            routeSandbox: config.routeSandbox,
            reasoningEffort: config.reasoningEffort,
            maxTokens: config.maxOutputTokens,
            reviewProfile,
            advisorMode,
            payloadText: finalPayloadText,
            images,
            signal: requestWindow.signal,
            // 降级路由（用户显式配置才生效；边界见 src/fallback.js）。
            fallbackRoute: config.fallbackRoute,
          })
          superseded = supersession.aborted
          if (!superseded && requestWindow.signal.aborted) response = { status: 'timeout', reason: 'request_timeout' }
        } finally {
          requestWindow.dispose()
          runtime.endRequest(requestToken)
        }

        const durationMs = Date.now() - startedAt
        // 走了备用路由：这次调用实际由另一条路由服务，日志与结果都标出来。
        const effectiveRoute = response.fallbackUsed === undefined
          ? route
          : `${response.fallbackUsed.provider}/${response.fallbackUsed.model}`
        if (response.fallbackUsed !== undefined) {
          runtime.recordAdvisorFallback?.({
            sessionId,
            channel: 'tool',
            from: route,
            to: effectiveRoute,
            reason: response.failureKind ?? 'unknown',
          })
          void writeDiag('route_fallback', {
            sessionId,
            from: route,
            to: effectiveRoute,
            reason: response.failureKind ?? 'unknown',
          })
        }

        if (response.status !== 'ok') {
          const rawCode = response.code ?? response.failure?.code
          const code = typeof rawCode === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(rawCode) ? rawCode : undefined
          runtime.recordAdvisorCall?.(sessionId, {
            status: response.status,
            route,
            durationMs,
            proactive: false,
            failureKind: response.failureKind,
          })
          void writeDiag('route_failure', {
            sessionId,
            route,
            status: response.status,
            reason: response.reason,
            code,
            failureKind: response.failureKind,
            httpStatus: Number.isInteger(response.failure?.status) ? response.failure.status : undefined,
            ...response.observation === undefined ? {} : { observation: response.observation },
          })
          return buildResult(response.status, {
            reason: response.reason,
            ...code === undefined ? {} : { code },
            ...response.failureKind === undefined ? {} : { failureKind: response.failureKind },
            ...response.failureText === undefined ? {} : { failureText: response.failureText },
            ...response.fallbackTried === undefined
              ? {}
              : { fallbackRoute: `${response.fallbackTried.provider}/${response.fallbackTried.model}` },
            route,
            durationMs,
          })
        }
        if (response.observation !== undefined) {
          void writeDiag('route_observation', { route, observation: response.observation })
        }
        // 晚到的结果一律丢弃：会话已经变了，旧建议不该进上下文。
        if (superseded) {
          runtime.recordAdvisorCall?.(sessionId, {
            status: 'cancelled',
            route,
            durationMs,
            proactive: false,
          })
          return buildResult('cancelled', { reason: 'superseded_while_streaming', route, durationMs })
        }

        const parsed = parseAdvisorOutput(response.text)
        if (!parsed.ok) {
          runtime.recordAdvisorCall?.(sessionId, {
            status: 'invalid_output',
            route,
            durationMs,
            proactive: false,
          })
          return buildResult('invalid_output', { reason: parsed.reason, route, durationMs })
        }

        // 改进轮次：顾问自评完成度低于阈值时附跟进提示，并放宽本轮额度。
        const confidence = readConfidence(parsed.text)
        const nextRefinement = refinements + 1
        const refine = shouldRefine({
          confidence,
          enabled: config.refineEnabled,
          threshold: config.refineThreshold,
          refinements,
          max: config.maxRefinements,
        })
        if (refine) runtime.noteRefinement(turnKey)
        const refinement = refine
          ? buildRefinementPrompt({
            confidence: confidence ?? 0,
            refinement: nextRefinement,
            max: config.maxRefinements,
            advice: parsed.text,
          })
          : undefined

        const sanitizedUsage = response.usage === undefined ? undefined : sanitizeUsage(response.usage)
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'ok',
          verdict: parsed.verdict,
          route: effectiveRoute,
          durationMs,
          usage: sanitizedUsage,
          proactive: false,
          channel: 'tool',
          advice: parsed.text,
        })
        void writeDiag('usage', {
          route: effectiveRoute,
          ...response.fallbackUsed === undefined ? {} : { fallbackFrom: route },
          phase,
          profile: reviewProfile,
          contextMode,
          verdict: parsed.verdict,
          durationMs,
          ...(sanitizedUsage === undefined ? {} : { usage: sanitizedUsage }),
        })

        return buildResult('ok', {
          verdict: parsed.verdict,
          advice: parsed.text,
          truncated: parsed.truncated || response.truncated === true,
          payloadTruncated: payloadEditedTruncated,
          ...confidence === undefined ? {} : { confidence },
          ...refinement === undefined ? {} : { refinement },
          route: effectiveRoute,
          durationMs,
          ...sanitizedUsage === undefined ? {} : { usage: sanitizedUsage },
        })
      } finally {
        inboxCancels.dispose()
      }
    },
  }
}

/** 供外部与测试复用的渲染函数与确认按钮文案。 */
export { renderConversation, CONFIRM_LABEL }
