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
import { buildConversation, compactConversation, trimConversation } from './conversation.js'
import { parseAdvisorOutput } from './advisor-protocol.js'
import { PHASES, isNativeTopLevel, isPilotPreset, resolvePresetId } from './config.js'
import { CONFIRM_LABEL, payloadHash, requestConsent } from './consent.js'
import { REVIEW_PROFILES, advisorBrevityHint } from './policy.js'
import { maskSecrets, scanHighConfidenceSecrets, scrubText } from './redaction.js'
import { buildRefinementPrompt, readConfidence, shouldRefine } from './refinement.js'
import { buildResult, OUTPUT_SCHEMA, renderResult } from './result.js'
import { makePhaseSignal } from './runtime.js'

/** 工具描述（模型可见）。 */
const DESCRIPTION = [
  'Ask the advisor model to review this conversation and reply with written advice.',
  'Use it before acting, when stuck, before changing approach, or when you believe the task is done.',
  'The advisor sees the whole conversation including tool results; it has no tools and cannot act.',
  'Its answer is advice you must verify yourself; you still do all the work and deliver the result.',
].join(' ')

/** 工具参数 schema（原始 JSON Schema，直接交给宿主投影给模型）。 */
const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    phase: {
      type: 'string',
      enum: [...PHASES],
      description: 'Optional: plan before acting, stuck when blocked, pivot when changing direction, final before delivering.',
    },
    focus: {
      type: 'string',
      description: 'Optional: what you want the advisor to look at. Keep it short; it is added to the conversation as a note.',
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
 * 只把诊断元数据写进诊断文件：绝不写正文，绝不进会话日志。
 * @param {string} tag 事件标签。
 * @param {object} data 结构化元数据。
 */
async function writeDiag(tag, data) {
  if (process.env.CONSULT_ADVISOR_DIAG !== '1') return
  try {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(
      process.env.CONSULT_ADVISOR_DIAG_FILE ?? 'route-diag.log',
      `${new Date().toISOString()} ${tag} ${JSON.stringify(data)}\n`,
    )
  } catch { /* 诊断失败不影响主流程 */ }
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
  const readSessionSnapshot = async (session, signal) => {
    if (typeof observeTurn === 'function') return observeTurn(session)
    const sessionQuery = typeof ctx?.get === 'function' ? ctx.get('sessionQuery') : undefined
    if (typeof sessionQuery?.observeSession === 'function' && typeof session?.id === 'string') {
      const observation = await sessionQuery.observeSession(session.id, { projectionMode: 'none', signal })
      try {
        const events = Array.isArray(observation?.events) ? [...observation.events] : []
        let turn
        for (let i = events.length - 1; i >= 0; i -= 1) {
          if (events[i]?.type === 'turn/start' && events[i]?.data?.turn !== undefined) {
            turn = events[i].data.turn
            break
          }
        }
        return { events, overflow: false, turn }
      } finally {
        if (typeof observation?.[Symbol.dispose] === 'function') observation[Symbol.dispose]()
        else if (typeof observation?.dispose === 'function') observation.dispose()
      }
    }
    return runtime.observeTurn(session)
  }
  return {
    name: 'consult_advisor',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    // 超时按初始配置给一个上界；每次调用再用当时的配置收窄。
    timeoutMs: initial.confirmationTimeoutMs + initial.requestTimeoutMs + 15000,
    output: {
      schema: OUTPUT_SCHEMA,
      render: renderResult,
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
      const focusText = typeof args?.focus === 'string' ? args.focus.trim().slice(0, 500) : ''
      const reviewProfile = args?.profile === 'security' || (args?.profile === undefined && config.reviewProfile === 'security')
        ? 'security'
        : 'general'
      const contextMode = args?.context === 'compact' || (args?.context === undefined && config.contextMode === 'compact')
        ? 'compact'
        : 'full'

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
      if (focusText.length > 0 && scanHighConfidenceSecrets(focusText).length > 0) {
        return buildResult('blocked_content', { reason: 'focus_contains_sensitive_content', route })
      }
      if (runtime.inFlight >= config.maxConcurrentPerProfile) return buildResult('busy', { route })

      if (typeof sessionId !== 'string') return buildResult('not_applicable', { reason: 'no_session' })

      const routeBlock = advisorRouteBlockReason(sessionRoute.provider, config.routeContract, config.routeTransport)
      if (routeBlock) return buildResult('unavailable', { reason: routeBlock, route })

      // 读完整会话事件（优先用宿主 sessionQuery 拿到跨轮/恢复后的全量日志）。
      let snapshot
      try {
        snapshot = await readSessionSnapshot(agent.session, exec.signal)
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

      // 默认每轮最多允许 maxConsultationsPerTurn 次（覆盖动手前/卡住/换方向/收尾）；
      // 开启改进轮次时按 maxRefinements 追加额度。
      const turnKey = `${sessionId}#${snapshot.turn ?? 'live'}`
      const refinements = runtime.refinementsOf(turnKey)
      const baseLimit = config.maxConsultationsPerTurn ?? 4
      const maxInTurn = baseLimit + (config.refineEnabled ? config.maxRefinements : 0)
      if (runtime.requestCountOf(turnKey) >= maxInTurn) {
        return buildResult('turn_limit', { route })
      }
      if (runtime.promptCountOf(turnKey) >= maxInTurn) {
        return buildResult('turn_limit', { reason: 'already_prompted_this_turn', route })
      }

      const inboxCancels = runtime.beginInboxWatch(agent)
      const supersession = AbortSignal.any([exec.signal, inboxCancels.signal])
      try {
        const prepareOutbound = messages => {
          const scoped = contextMode === 'compact' ? compactConversation(messages) : messages
          if (config.secretPolicy === 'block') {
            for (const message of scoped) {
              if (scanHighConfidenceSecrets(String(message?.content ?? '')).length > 0) {
                return { blocked: true }
              }
            }
          }
          const sanitized = config.redactBeforeSend
            ? scoped.map(message => ({
              ...message,
              content: maskSecrets(scrubText(String(message?.content ?? ''))),
            }))
            : scoped
          const trim = trimConversation(sanitized, config.maxConversationBytes)
          const safeFocus = config.redactBeforeSend ? scrubText(focusText) : focusText
          const note = safeFocus.length > 0 ? `\n\n[The other model asked you to look at: ${safeFocus}]` : ''
          const payloadText = renderConversation(trim, phase, note, { maxOutputTokens: config.maxOutputTokens })
          return { blocked: false, trim, images: trim.images ?? [], payloadText }
        }

        const outbound = prepareOutbound(conversation.messages)
        if (outbound.blocked) {
          return buildResult('blocked_content', { reason: 'conversation_contains_sensitive_content', route })
        }
        const { trim, images, payloadText } = outbound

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
          // 复核：确认之后会话必须还是同一份字节与图片。
          let again
          try {
            again = await readSessionSnapshot(agent.session, supersession)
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
            payloadText,
            images,
            signal: requestWindow.signal,
          })
          superseded = supersession.aborted
          if (!superseded && requestWindow.signal.aborted) response = { status: 'timeout', reason: 'request_timeout' }
        } finally {
          requestWindow.dispose()
          runtime.endRequest(requestToken)
        }

        const durationMs = Date.now() - startedAt
        if (response.status !== 'ok') {
          const rawCode = response.code ?? response.failure?.code
          const code = typeof rawCode === 'string' && /^[A-Z0-9_]{1,64}$/.test(rawCode) ? rawCode : undefined
          void writeDiag('route_failure', {
            route,
            status: response.status,
            code,
            httpStatus: Number.isInteger(response.failure?.status) ? response.failure.status : undefined,
            ...response.observation === undefined ? {} : { observation: response.observation },
          })
          return buildResult(response.status, { reason: response.reason, route, durationMs })
        }
        if (response.observation !== undefined) {
          void writeDiag('route_observation', { route, observation: response.observation })
        }
        // 晚到的结果一律丢弃：会话已经变了，旧建议不该进上下文。
        if (superseded) return buildResult('cancelled', { reason: 'superseded_while_streaming', route, durationMs })

        const parsed = parseAdvisorOutput(response.text)
        if (!parsed.ok) return buildResult('invalid_output', { reason: parsed.reason, route, durationMs })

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
        void writeDiag('usage', {
          route,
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
          ...confidence === undefined ? {} : { confidence },
          ...refinement === undefined ? {} : { refinement },
          route,
          durationMs,
          ...sanitizedUsage === undefined ? {} : { usage: sanitizedUsage },
        })
      } finally {
        inboxCancels.dispose()
      }
    },
  }
}

/**
 * 把裁剪后的对话渲染成一条顾问消息。
 * @param {{messages: object[], omitted: number}} trim 裁剪结果。
 * @param {string} phase 阶段。
 * @param {string} [note=''] 可选的 focus 说明。
 * @param {{maxOutputTokens?: number}} [options] 渲染选项。
 * @returns {string} 发送正文。
 */
export function renderConversation(trim, phase, note = '', options = {}) {
  const lines = []
  lines.push(`[Review phase: ${phase}]`)
  if (trim.omitted > 0) {
    lines.push(`[${trim.omitted} earlier message(s) omitted to fit the context window]`)
  }
  lines.push('')
  for (const message of trim.messages) {
    if (message.role === 'user') lines.push(`### User\n${message.content}`)
    else if (message.role === 'assistant') lines.push(`### Assistant\n${message.content}`)
    else lines.push(`### Tool result (${message.name ?? 'tool'}${message.isError === true ? ', failed' : ''})\n${message.content}`)
    lines.push('')
  }
  if (note.length > 0) lines.push(note.trim())
  if (typeof options?.maxOutputTokens === 'number') {
    lines.push('')
    lines.push(advisorBrevityHint(options.maxOutputTokens))
  }
  return lines.join('\n')
}

/** 供外部引用的确认按钮文案（测试用）。 */
export { CONFIRM_LABEL }
