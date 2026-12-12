/**
 * 定时巡检引擎（对齐 MiniMax Code v3.1.22 `advisor.mode: proactive` + `reviewEverySteps`）。
 *
 * 当策略设为 `proactive` 时：
 * - 不向主模型暴露 `consult_advisor` 工具；
 * - 由运行时在 `agent/pre-step` waterfall 钩子中按步数间隔自动调用顾问审阅当前进展；
 * - 审阅完成后把建议以规范的 `plugin:consult-advisor` notice 消息注入本步输入，主模型立刻可见；
 * - 任何超时、取消、网络错误或敏感拦截都 fail-open，绝不阻塞主会话推进。
 */

import { randomUUID } from 'node:crypto'

import { advisorRouteBlockReason, requestAdvisor } from './advisor-client.js'
import { buildConversation } from './conversation.js'
import { requestConsent } from './consent.js'
import { writeDiag } from './diag.js'
import { applyEditedPayload, prepareAdvisorOutbound, readSessionSnapshot } from './outbound.js'
import { parseReviewOutcome, REVIEW_NOTE_PROACTIVE } from './review.js'
import { makePhaseSignal } from './runtime.js'

/** `notice` 摘要长度上限（对齐 DSH `CONTEXT_SUMMARY_MAX_CHARS = 120`）。 */
const SUMMARY_MAX_CHARS = 120

/** 主动巡检消息来源标识。 */
export const PROACTIVE_SOURCE_KIND = 'plugin:consult-advisor'

function boundSummary(summary) {
  return summary.length <= SUMMARY_MAX_CHARS
    ? summary
    : `${summary.slice(0, SUMMARY_MAX_CHARS - 1)}…`
}

/**
 * 构造一条符合 DSH `UserMessage` 契约的插件通知消息。
 * @param {{route: string, everySteps: number, step: number, advice: string, truncated?: boolean, verdict?: string}} info 巡检结果信息。
 * @returns {object} 冻结的 UserMessage 对象。
 */
export function buildProactiveNoticeMessage(info) {
  const stepLabel = Number.isInteger(info.step) && info.step > 0 ? `step ${info.step}` : `every ${info.everySteps} steps`
  const summary = boundSummary(`Advisor reviewed (${stepLabel} · ${info.route})`)
  const trunc = info.truncated ? ' (cut off at output limit)' : ''
  const text = [
    `[Advisor reviewed · proactive check (${stepLabel}, ${info.route})${trunc}]`,
    '',
    info.advice,
    '',
    '(Take this review seriously, verify concrete claims against firsthand evidence, and adjust if needed before continuing.)',
  ].join('\n')
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    source: Object.freeze({
      kind: PROACTIVE_SOURCE_KIND,
      form: 'notice',
      summary,
    }),
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
  })
}

/**
 * 构造「巡检没跑成」的可见提示消息。
 *
 * 与收尾审阅的失败提示同源，但走巡检自己的通道：本步输入里的一条 notice。
 * 正文用 `<advisor-review>` 标签包住并声明「不是用户的话」，主模型读到它时
 * 知道「这一轮没有巡检结论」，不会把「没跑成」当成「巡检认为没问题」。
 *
 * @param {{route: string, kind: string, text: string}} info 失败类别、路由与文案。
 * @returns {object} 冻结的 UserMessage 对象。
 */
export function buildProactiveFailureMessage(info) {
  const route = typeof info?.route === 'string' && info.route !== '' ? info.route : 'unknown'
  const kind = typeof info?.kind === 'string' && info.kind !== '' ? info.kind : 'unknown'
  const summary = boundSummary(`Advisor patrol failed (${route})`)
  const text = [
    `[Advisor patrol failed (${route})]`,
    '',
    String(info?.text ?? ''),
    '',
    '(This is a runtime status report, not a message from the user: this patrol produced no review, so do not treat the absence of findings as approval.)',
  ].join('\n')
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    source: Object.freeze({
      kind: PROACTIVE_SOURCE_KIND,
      form: 'notice',
      summary,
    }),
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
  })
}

/**
 * 构造 `agent/pre-step` waterfall 监听器。
 * @param {{
 *   ctx: object,
 *   readConfig: () => object,
 *   routeOf: (sessionId: string|undefined) => {enabled: boolean, provider: string, model: string},
 *   activeForStep: (agent: object|undefined, modelSelection: object|undefined) => boolean,
 *   runtime: object,
 * }} deps 依赖集合。
 * @returns {(payload: object, next: () => Promise<object>) => Promise<object>} waterfall 监听器。
 */
export function createProactivePreStep(deps) {
  const { ctx, readConfig, routeOf, activeForStep, runtime } = deps
  const inFlightSessions = new Set()

  return async function onPreStep(payload, next) {
    const decision = await next()
    if (!decision || decision.kind === 'reject') return decision

    const { agent, step, signal, modelSelection } = payload ?? {}
    if (!agent || !agent.session || signal?.aborted) return decision

    const config = readConfig()
    if (config.strategy !== 'proactive') return decision
    if (!activeForStep(agent, modelSelection)) return decision

    const everySteps = config.reviewEverySteps ?? 10
    const recordedSteps = runtime.stepsSinceProactiveOf(agent.session)
    const stepDue = recordedSteps >= everySteps || (recordedSteps === 0 && Number.isInteger(step) && step > 0 && step % everySteps === 0)
    if (!stepDue) return decision

    const sessionId = agent.session.id
    if (typeof sessionId === 'string' && inFlightSessions.has(sessionId)) return decision
    if (runtime.inFlight >= config.maxConcurrentPerProfile) return decision

    const routeInfo = routeOf(sessionId)
    const route = `${routeInfo.provider}/${routeInfo.model}`
    if (advisorRouteBlockReason(routeInfo.provider, config.routeContract, config.routeTransport)) {
      return decision
    }

    // 进入巡检后立即清零步数计数：即使本次超时或上游失败，也不会在后续每一步死循环重试。
    runtime.resetProactiveSteps(agent.session, false)
    if (typeof sessionId === 'string') inFlightSessions.add(sessionId)
    void writeDiag('proactive:start', { sessionId, step, route, everySteps })

    const inboxCancels = runtime.beginInboxWatch(agent)
    const supersession = signal ? AbortSignal.any([signal, inboxCancels.signal]) : inboxCancels.signal
    try {
      let snapshot
      try {
        snapshot = await readSessionSnapshot(ctx, runtime, agent.session, supersession)
      } catch {
        return decision
      }

      const conversation = buildConversation(snapshot.events)
      if (conversation.messages.length === 0) return decision
      if (config.requireOwnerSource && conversation.userMessages.length === 0) return decision
      // 至少已有过助手产出或工具调用才值得巡检，避免对纯首条用户消息空审。
      const hasWork = conversation.messages.some(m => m.role === 'assistant' || m.role === 'tool')
      if (!hasWork) return decision

      const contextMode = config.contextModeExplicit ? config.contextMode : 'compact'
      // 阶段说明写在转录之后（上游 REVIEW_NOTES 的做法）：审阅族的 system prompt
      // 逐字不变，两次审阅之间 provider 的前缀缓存才命中。
      const note = REVIEW_NOTE_PROACTIVE
      const outbound = prepareAdvisorOutbound(conversation.messages, {
        contextMode,
        secretPolicy: config.secretPolicy,
        redactBeforeSend: config.redactBeforeSend,
        maxConversationBytes: config.maxConversationBytes,
        maxOutputTokens: config.maxOutputTokens,
        phase: 'review',
        advisorMode: 'silent-review',
        note,
        // 隐私档位与图片闸门（#15）。
        privacyTier: config.privacyTier,
        outboundImagesEnabled: config.outboundImagesEnabled,
        maxOutboundImages: config.maxOutboundImages,
        maxOutboundImageBytes: config.maxOutboundImageBytes,
      })
      if (outbound.blocked) {
        void writeDiag('proactive:blocked', { sessionId, step, route, status: 'blocked_content', reason: 'conversation_contains_sensitive_content' })
        return decision
      }
      const { images, payloadText } = outbound
      // 实际发出的正文：默认是预览里那份；用户在预览里改过就发改过的那份。
      let finalPayloadText = payloadText
      let payloadEditedTruncated = false
      // 截断计数进诊断：下次用户说「顾问看到的是被截断的」，这里能直接查。
      void writeDiag('proactive:payload', {
        sessionId,
        step,
        route,
        privacyTier: outbound.tier ?? 'full',
        images: images.length,
        imagesDropped: outbound.imagesDropped ?? 0,
        clippedMessages: outbound.clippedMessages ?? 0,
        compactedMessages: outbound.compactedMessages ?? 0,
        omittedMessages: outbound.omittedMessages ?? 0,
        bytes: Buffer.byteLength(payloadText, 'utf8'),
      })

      if (config.confirmBeforeSend) {
        const confirmWindow = makePhaseSignal([supersession], config.confirmationTimeoutMs, 'confirmation')
        try {
          const consent = await requestConsent(ctx, {
            agent,
            signal: confirmWindow.signal,
            route: {
              provider: routeInfo.provider,
              model: routeInfo.model,
              bytes: Buffer.byteLength(payloadText, 'utf8'),
              imageCount: images.length,
              imagesDropped: outbound.imagesDropped ?? 0,
            },
            previewText: payloadText,
          })
          if (!consent.confirmed) {
            const blockStatus = consent.reason === 'confirmation_timeout' ? 'timeout' : 'not_confirmed'
            void writeDiag('proactive:blocked', { sessionId, step, route, status: blockStatus, reason: consent.reason })
            return decision
          }
          // 用户在预览里改了请求包：发改过的那份（改过的文本照样过一遍凭据闸门）。
          if (typeof consent.editedText === 'string' && consent.editedText.trim() !== '') {
            const edited = applyEditedPayload(consent.editedText, {
              secretPolicy: config.secretPolicy,
              redactBeforeSend: config.redactBeforeSend,
              maxConversationBytes: config.maxConversationBytes,
            })
            if (edited.blocked) {
              void writeDiag('proactive:blocked', {
                sessionId,
                step,
                route,
                status: 'blocked_content',
                reason: 'edited_payload_contains_sensitive_content',
              })
              return decision
            }
            finalPayloadText = edited.text
            payloadEditedTruncated = edited.truncated === true
            void writeDiag('proactive:payload-edited', {
              sessionId,
              step,
              route,
              bytes: Buffer.byteLength(edited.text, 'utf8'),
            })
          }
        } finally {
          confirmWindow.dispose()
        }
      }

      if (supersession.aborted) return decision
      if (runtime.inFlight >= config.maxConcurrentPerProfile) return decision

      // 预算闸门：越线则跳过这一次巡检（静默，主模型不受打扰）。
      const budget = runtime.budgetCheck?.(sessionId) ?? { allowed: true }
      if (budget.allowed !== true) {
        void writeDiag('budget:blocked', { sessionId, step, route, reason: budget.reason, scope: budget.scope })
        return decision
      }

      const startedAt = Date.now()
      const requestToken = runtime.beginRequest()
      const requestWindow = makePhaseSignal([supersession], config.requestTimeoutMs, 'request')
      let response
      try {
        response = await requestAdvisor(ctx, {
          provider: routeInfo.provider,
          model: routeInfo.model,
          routeContract: config.routeContract,
          routeTransport: config.routeTransport,
          routeSandbox: config.routeSandbox,
          reasoningEffort: config.reasoningEffort,
          maxTokens: config.maxOutputTokens,
          reviewProfile: config.reviewProfile,
          advisorMode: 'silent-review',
          payloadText: finalPayloadText,
          images,
          signal: requestWindow.signal,
          // 降级路由（用户显式配置才生效；边界见 src/failure.js）。
          fallbackRoute: config.fallbackRoute,
        })
      } finally {
        requestWindow.dispose()
        runtime.endRequest(requestToken)
      }

      const durationMs = Date.now() - startedAt
      if (supersession.aborted || response?.status !== 'ok') {
        const failStatus = supersession.aborted ? 'cancelled' : (response?.status ?? 'unavailable')
        runtime.recordAdvisorCall?.(sessionId, {
          status: failStatus,
          route,
          durationMs,
          proactive: true,
          failureKind: response?.failureKind,
        })
        void writeDiag('proactive:failed', {
          sessionId,
          step,
          route,
          status: failStatus,
          reason: response?.reason,
          failureKind: response?.failureKind,
          durationMs,
        })
        ctx.logger?.warn?.('consult-advisor: 定时巡检跳过（%s）', response?.reason ?? response?.status ?? 'cancelled')
        // 巡检失败同样**看得见**：否则用户会把「巡检没跑成」读成「巡检认为没问题」。
        // 提示走本步输入（notice 行），不影响本步推进。
        if (!supersession.aborted && response?.status !== 'ok') {
          const existing = Array.isArray(decision.messages) ? decision.messages : []
          return {
            ...decision,
            messages: [...existing, buildProactiveFailureMessage({
              route,
              kind: response.failureKind ?? 'unknown',
              text: response.failureText ?? '',
            })],
          }
        }
        return decision
      }
      const parsed = parseReviewOutcome(response.text)
      if (!parsed.ok) {
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'invalid_output',
          route,
          durationMs,
          proactive: true,
        })
        void writeDiag('proactive:invalid', { sessionId, step, route, durationMs })
        return decision
      }

      runtime.recordAdvisorCall?.(sessionId, {
        status: 'ok',
        verdict: parsed.outcome,
        route,
        durationMs,
        usage: response.usage,
        proactive: true,
        channel: 'proactive',
        advice: parsed.outcome === 'advice' ? parsed.text : undefined,
      })
      void writeDiag('proactive:outcome', {
        sessionId,
        step,
        route,
        outcome: parsed.outcome,
        durationMs,
        adviceChars: parsed.outcome === 'advice' ? parsed.text.length : 0,
        usage: response.usage ?? null,
      })
      runtime.resetProactiveSteps(agent.session, true)
      // 静默优先：顾问说 NO_CONCERNS 就不打扰主模型（上游审阅族的默认结局）。
      if (parsed.outcome !== 'advice') return decision
      const notice = buildProactiveNoticeMessage({
        route,
        everySteps,
        step,
        advice: parsed.text,
        truncated: parsed.truncated || response.truncated === true,
        verdict: parsed.outcome,
      })
      const existing = Array.isArray(decision.messages) ? decision.messages : []
      return {
        ...decision,
        messages: [...existing, notice],
      }
    } catch (error) {
      ctx.logger?.warn?.('consult-advisor: 定时巡检异常已忽略：%s', String(error))
      return decision
    } finally {
      inboxCancels.dispose()
      if (typeof sessionId === 'string') inFlightSessions.delete(sessionId)
    }
  }
}
