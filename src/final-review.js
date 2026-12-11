/**
 * 交付前收尾审阅（对齐上游 minimax-code 0.8.5 `advisor-review.ts` 的 `createFinalReviewHook`）。
 *
 * 上游的做法：主模型写出本回合最终回复之后，运行时强制做一次顾问审阅；有建议则回合
 * **不结束**，建议作为 follow-up 交回主模型重写回复。这正是本插件 P0 的正解——
 * 「模型不愿主动调工具」换成「宿主在收尾处确定性调一次」。
 *
 * DSH 上的落点
 * ------------
 * 宿主没有「回复发出去之前」这个钩子，但有等价的 `agent/turn-stopping`：
 * 它的文档写明「回合将要关闭，模型不欠任何回复……一个反对的监听器可以 steer
 * （`agent.steer(...)`），机器随后重读收件箱：新鲜的 steer 会再跑一步，没有就关闭回合」。
 * 所以本模块在 turn-stopping 里：
 * 1. 判定这次收尾**值得审**（模型这一轮真干了活，且顾问还没看过这批活）；
 * 2. 用审阅专用提示词请顾问看一遍完整对话（含模型刚写的最终回复）；
 * 3. 顾问有建议 → 把建议作为一条 next-step 消息交回主模型，让它重写回复；
 * 4. 顾问说 NO_CONCERNS / 调用失败 / 超时 → 什么都不做，回合照常关闭（fail-open）。
 *
 * **与上游的一处不可避免的差异**：DSH 里模型写完最终回复时，那条回复已经进会话并
 * 呈现给用户了（`turn-stopping` 在回复落库之后才触发）。所以这里是「交付后复核、
 * 允许改写」，不是上游那种「交付前拦住」。改写后的第二条回复仍在同一轮里。
 *
 * 防环
 * ----
 * 本插件用四个独立闸门防自激循环，同时允许「一审后真改了代码/产物」时再兜底看一眼：
 * - `sinceReview > 0`：顾问看过之后没有新工具调用 → 不再审（模型只是发了增量更正）；
 * - `done > 0` 且 `mutationsSinceReview <= 0`：一审后若只做了只读查证（含无写标记的
 *   查日志脚本）而未改动产物 → 不重武装二审，打断「审阅 → 查证据 → 再审」的乒乓；
 * - 每轮上限 `finalReviewMaxPerTurn`（默认 2）：即使多次改产物也封顶，且二审附带
 *   `REVIEW_NOTE_FOLLOWUP` 只审新增产物改动与未闭环硬伤；
 * - `advisorSawAllWork`：模型自己问过顾问且此后没再干活 → 顾问已看过这批活，不再审。
 */

import { randomUUID } from 'node:crypto'

import { advisorRouteBlockReason, requestAdvisor } from './advisor-client.js'
import { isNativeTopLevel, isPilotPreset, isSameModel, matchesMainModel, resolvePresetId } from './config.js'
import { buildConversation } from './conversation.js'
import { requestConsent } from './consent.js'
import { classifyTurnDelivery } from './delivery.js'
import { prepareAdvisorOutbound, readSessionSnapshot } from './outbound.js'
import { REVIEW_SEVERITY_INSTRUCTION } from './policy.js'
import { writeDiag } from './diag.js'
import {
  buildReviewAdviceText,
  buildReviewSummary,
  gateReviewFindings,
  parseReviewFindings,
  REVIEW_NOTE_ANSWER,
  REVIEW_NOTE_FINAL,
  REVIEW_NOTE_FOLLOWUP,
  REVIEW_NOTE_PROACTIVE,
} from './review.js'
import { makePhaseSignal } from './runtime.js'

/** 收尾审阅注入主模型时的消息来源标识（与主动巡检同一来源，客户端只认这一种）。 */
export const FINAL_REVIEW_SOURCE_KIND = 'plugin:consult-advisor'

/**
 * 读出主模型当前的路由（用于「顾问不能是主模型自己」与生效范围判定）。
 *
 * 取不到就返回 undefined：拿不到时只跳过「同一模型」判定，不影响其他判定。
 * @param {object} agent 宿主 agent。
 * @returns {{provider?: string, model?: string}|undefined} 主模型路由。
 */
function readMainModel(agent) {
  try {
    const current = agent?.model?.current?.()
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    const provider = typeof current.provider === 'string' ? current.provider : ''
    const model = typeof current.model === 'string' ? current.model : ''
    if (provider === '' || model === '') return undefined
    return { provider, model }
  } catch {
    return undefined
  }
}

/**
 * 构造交付前审阅注入主模型的那条消息。
 *
 * 正文用 `<advisor-review>` 标签包住并声明「这不是用户的话、也不是指令」，这样
 * 主模型不会把它当成用户的新要求，插件自己的会话重建也能把它与用户真话分开
 * （上游 `isAdvisorReviewUserContent` 用同一套标签做区分）。
 *
 * `source.form='notice'` + `source.summary` 让 DSH 把这条渲染成**一行折叠的
 * notice 行**（`dsh-llm` 的 `notice` form：`summary` 是折叠态的一行摘要），
 * 而不是一整块原始注入文本。摘要必须是**语言无关**的：它会进会话日志，
 * 跨会话、跨语言都读得到；具体建议在 `<advice>` 里，由客户端按当前语言渲染。
 * @param {{advice: string, route: string}} input 建议与路由。
 * @returns {object} 一条 user 角色消息。
 */
export function buildFinalReviewMessage(input) {
  const text = buildReviewAdviceText({ advice: input.advice, final: true })
  return {
    id: randomUUID(),
    role: 'user',
    source: {
      kind: FINAL_REVIEW_SOURCE_KIND,
      form: 'notice',
      summary: buildReviewSummary({ outcome: 'advice', route: input.route }),
    },
    content: [{ type: 'text', text }],
  }
}

/**
 * 构造 `agent/turn-stopping` 监听器（交付前收尾审阅）。
 *
 * @param {{
 *   ctx: object,
 *   readConfig: () => object,
 *   routeOf: (sessionId: string|undefined) => {enabled: boolean, provider: string, model: string},
 *   runtime: object,
 *   advisorState?: {get: (sessionId: string|undefined) => object|undefined},
 * }} deps 依赖集合。
 * @returns {(payload: object) => Promise<void>} 监听器。
 */
export function createFinalReviewHook(deps) {
  const { ctx, readConfig, routeOf, runtime, advisorState } = deps
  const inFlight = new Set()
  // 每个会话的审阅计数（按轮号重置）：同一轮最多审 maxFinalReviewsPerTurn 次。
  const reviewCount = new Map()

  return async function onTurnStopping(payload) {
    const agent = payload?.agent
    const signal = payload?.signal
    const turn = payload?.turn
    if (!agent || !agent.session) return
    if (signal?.aborted) return
    const config = readConfig()
    if (!config.enabled) return
    // proactive（定时巡检）模式的早停兜底：回合没走到巡检步数就收尾时，
    // 补一次收尾审阅。否则短回合一次顾问都碰不到（实机 T4 flash-proactive
    // rep=1 只跑了 4 次只读工具就提前结束，advisor 0 触达，基线 5/8 失败）。
    const proactiveFallback = config.strategy === 'proactive' && config.finalReviewProactiveFallback === true
    if (config.finalReview !== true && !proactiveFallback) return
    if (!isNativeTopLevel(agent)) return
    if (!isPilotPreset(resolvePresetId(ctx, agent), config)) return
    const sessionId = agent.session.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (inFlight.has(sessionId)) return

    // 同一轮的审阅次数闸门（防自激循环）。
    const counter = reviewCount.get(sessionId)
    const turnKey = `${sessionId}#${turn}`
    const done = counter?.turn === turnKey ? counter.count : 0
    if (done >= config.finalReviewMaxPerTurn) return

    const routeInfo = routeOf(sessionId)
    if (!routeInfo.enabled || routeInfo.provider === '' || routeInfo.model === '') return
    const mainModel = readMainModel(agent)
    if (mainModel !== undefined && isSameModel(mainModel, routeInfo)) return
    const sessionOverride = advisorState?.get?.(sessionId)
    if (!matchesMainModel(mainModel, config, sessionOverride)) return

    // 值不值得审：模型这一轮真干了活（不是只答了一句话），且顾问还没看过这批活。
    const work = runtime.reviewWorkState(agent.session)
    if (!work.hasWork) return
    if (work.sinceReview <= 0) return
    // 二审重武装条件：一审之后若只是只读查证（没有显式产物变更），不再触发二审。
    if (done > 0 && (work.mutationsSinceReview ?? 0) <= 0) {
      void writeDiag('final-review:skipped-readonly-followup', {
        sessionId,
        turn,
        done,
        sinceReview: work.sinceReview,
      })
      return
    }
    // 模型自己问过顾问且此后没再干活 → 顾问已经看过这批工作，不必再问。
    if (work.advisorSawAllWork) return
    // proactive 兜底只补「巡检没覆盖过」的那一批活：同一批工作不审两遍。
    if (proactiveFallback && config.finalReview !== true) {
      if ((runtime.proactiveReviewCountSinceUser?.(agent.session) ?? 0) > 0) return
    }

    // 这一轮是「实质交付」「纯只读回答」还是「中途汇报」？
    //
    // - `'interim'`（查了状态 + 挂了异步任务 + 回复在等）：默认跳过，或切 `'review'` 改用阶段巡检口径；
    // - `'answer'`（全只读且未声称改动产物）：换用 `REVIEW_NOTE_ANSWER` 回答口径（不关闸，仍能抓谎报与事实冲突）；
    // - `'final'`（有写操作 / 未知工具 / 声称改动产物）：走 `REVIEW_NOTE_FINAL` 产物交付口径。
    // 若为同轮二审（`done > 0`），再追加 `REVIEW_NOTE_FOLLOWUP` 收紧为只审新增产物改动与未闭环硬伤。
    const summary = runtime.turnWorkSummary?.(agent.session)
    const delivery = classifyTurnDelivery(summary?.tools ?? [], summary?.reply ?? '')
    let note = delivery === 'answer' ? REVIEW_NOTE_ANSWER : REVIEW_NOTE_FINAL
    if (delivery === 'interim') {
      const interimMode = config.finalReviewInterimMode ?? 'skip'
      if (interimMode === 'skip') {
        // 跳过时不消耗本轮审阅配额，也不写审阅基线：后面的真交付仍然会被审。
        void writeDiag('final-review:skipped-interim', { sessionId, turn })
        return
      }
      // 照审，但换阶段口径：不拿「此刻没有东西留到以后」去审一个本来就留了东西的回合。
      note = REVIEW_NOTE_PROACTIVE
    }
    if (done > 0 && delivery !== 'interim') {
      note = `${note}\n\n${REVIEW_NOTE_FOLLOWUP}`
    }

    const route = `${routeInfo.provider}/${routeInfo.model}`
    if (advisorRouteBlockReason(routeInfo.provider, config.routeContract, config.routeTransport)) return
    if (runtime.inFlight >= config.maxConcurrentPerProfile) return

    // 预算闸门：越线则本轮不审（回合照常关闭，不打扰主模型）。
    const budget = runtime.budgetCheck?.(sessionId) ?? { allowed: true }
    if (budget.allowed !== true) {
      void writeDiag('budget:blocked', { sessionId, turn, route, reason: budget.reason, scope: budget.scope })
      return
    }

    inFlight.add(sessionId)
    reviewCount.set(sessionId, { turn: turnKey, count: done + 1 })
    void writeDiag('final-review:start', {
      sessionId,
      turn,
      route,
      work,
      done,
      strategy: config.strategy,
    })
    try {
      const snapshot = await readSessionSnapshot(ctx, runtime, agent.session, signal)
      const conversation = buildConversation(snapshot.events)
      if (conversation.messages.length === 0) return
      if (config.requireOwnerSource && conversation.userMessages.length === 0) return

      const contextMode = config.contextModeExplicit
        ? config.contextMode
        : config.strategy === 'breakthrough' ? 'compact' : config.contextMode
      // 阶段说明之后追加**严重度格式段**：它只在 user 消息末尾，system prompt 与
      // 四段阶段说明都逐字不变（provider 的前缀缓存断点不受影响）。
      const outbound = prepareAdvisorOutbound(conversation.messages, {
        contextMode,
        secretPolicy: config.secretPolicy,
        redactBeforeSend: config.redactBeforeSend,
        maxConversationBytes: config.maxConversationBytes,
        maxOutputTokens: config.maxOutputTokens,
        phase: 'review',
        advisorMode: 'silent-review',
        note: `${note}\n\n${REVIEW_SEVERITY_INSTRUCTION}`,
      })
      if (outbound.blocked) {
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'blocked_content',
          route,
          finalReview: true,
          finalOutcome: 'blocked',
        })
        void writeDiag('final-review:blocked', { sessionId, turn, status: 'blocked_content', reason: 'conversation_contains_sensitive_content' })
        return
      }
      const { payloadText, images } = outbound

      // 本次审阅的总预算：超时或用户取消 → 直接放行（回合照常关闭）。
      const deadline = makePhaseSignal(
        signal === undefined ? [] : [signal],
        config.finalReviewTimeoutMs,
        'final-review',
      )
      try {
        if (config.confirmBeforeSend) {
          const consent = await requestConsent(ctx, {
            agent,
            signal: deadline.signal,
            route: {
              provider: routeInfo.provider,
              model: routeInfo.model,
              bytes: Buffer.byteLength(payloadText, 'utf8'),
              imageCount: images.length,
            },
            previewText: payloadText,
          })
          if (!consent.confirmed) {
            const blockStatus = consent.reason === 'confirmation_timeout' ? 'timeout' : 'not_confirmed'
            runtime.recordAdvisorCall?.(sessionId, {
              status: blockStatus,
              route,
              finalReview: true,
              finalOutcome: 'not_confirmed',
            })
            void writeDiag('final-review:blocked', { sessionId, turn, status: blockStatus, reason: consent.reason })
            return
          }
        }
        if (deadline.signal.aborted) return

        const startedAt = Date.now()
        const requestToken = runtime.beginRequest()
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
            payloadText,
            images,
            signal: deadline.signal,
          })
        } finally {
          runtime.endRequest(requestToken)
        }
        const durationMs = Date.now() - startedAt

        if (response.status !== 'ok') {
          runtime.recordAdvisorCall?.(sessionId, {
            status: response.status,
            route,
            durationMs,
            finalReview: true,
            finalOutcome: 'failed',
          })
          void writeDiag('final-review:failed', { sessionId, turn, status: response.status, reason: response.reason, durationMs })
          return
        }
        const parsed = parseReviewFindings(response.text)
        if (!parsed.ok) {
          runtime.recordAdvisorCall?.(sessionId, {
            status: 'invalid_output',
            route,
            durationMs,
            finalReview: true,
            finalOutcome: 'failed',
          })
          void writeDiag('final-review:invalid', { sessionId, turn, durationMs })
          return
        }
        // 严重度门限：只有 blocker / concern 打回主模型，低严重度静默丢弃；
        // 顾问没按格式输出时**保守整段打回**（与本轮改造前的行为一致）。
        const gate = gateReviewFindings(parsed)
        // `verdict` = 顾问自己的结局；`finalOutcome` = 门限之后的有效结局。
        const verdict = parsed.silent === true ? 'no_concerns' : 'advice'
        const outcome = parsed.silent === true
          ? 'no_concerns'
          : gate.inject ? 'advice' : 'gated'
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'ok',
          verdict,
          route,
          durationMs,
          ...(response.usage === undefined ? {} : { usage: response.usage }),
          finalReview: true,
          finalOutcome: outcome,
          channel: 'finalReview',
          advice: gate.inject ? gate.advice : undefined,
          severity: {
            ...gate.counts,
            dropped: gate.dropped,
            gate: gate.gate,
            injected: gate.inject,
          },
          turn,
        })
        void writeDiag('final-review:outcome', {
          sessionId,
          turn,
          outcome,
          verdict,
          gate: gate.gate,
          severity: gate.counts,
          dropped: gate.dropped,
          durationMs,
          adviceChars: gate.inject ? gate.advice.length : 0,
          usage: response.usage ?? null,
        })
        // 无论有没有建议，这一批工作都算审过了：基线归零，模型只是改写回复时不再审第二次。
        runtime.noteReviewAttempted(agent.session)
        if (!gate.inject) return
        // 有 blocker / concern（或未结构化时的保守回落）→ 交回主模型重写回复（next-step，回合不结束）。
        const message = buildFinalReviewMessage({ advice: gate.advice, route })
        const injected = typeof agent.inject === 'function'
        if (injected) agent.inject(message)
        else if (typeof agent.steer === 'function') agent.steer(message)
        else return
        void writeDiag('final-review:handed-back', {
          sessionId,
          turn,
          via: injected ? 'inject' : 'steer',
          messageChars: message.content[0].text.length,
        })
      } finally {
        deadline.dispose()
      }
    } catch (error) {
      ctx.logger?.warn?.('consult-advisor: 交付前审阅失败（已忽略）：%s', String(error))
    } finally {
      inFlight.delete(sessionId)
    }
  }
}
