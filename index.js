/**
 * consult-advisor：DSH 的顾问模式插件（Host bundle + Web 卡片）。
 *
 * 对齐 MiniMax Code 顾问模式：
 *   - 设置里一个全局开关；
 *   - 输入框模型菜单里一行「顾问」，显示当前顾问模型并可一键开关；
 *   - `/advisor` 与设置页是**同一个全局开关**；
 *   - 打开后由**主模型自主决定**何时咨询，没有触发词；
 *   - 顾问只给书面建议，没有工具、没有读取权、没有授权权力。
 *
 * 三条入口写的是同一份配置：settings 表单写它、`/advisor` 写它、模型菜单那一行
 * 也写它。配置每次读都从 `rawConfig` 现算，所以改完立即生效，不需要重启宿主。
 */

import z from '@deepseek-ai/schemastery'

import {
  isNativeTopLevel,
  isPilotPreset,
  isSameModel,
  matchesMainModel,
  normalizeConfig,
  resolvePresetId,
} from './src/config.js'
import { createAdvisorCommand } from './src/advisor-command.js'
import { createAdvisorState } from './src/advisor-state.js'
import { mainModelSection, stuckNudge } from './src/policy.js'
import { createProactivePreStep } from './src/proactive.js'
import { probeAdvisorRoute, registerProbeRoute, registerStatsRoute } from './src/probe.js'
import { createRuntime } from './src/runtime.js'
import { createTool } from './src/tool.js'

/** 插件名。 */
export const name = 'consult-advisor'

/**
 * 设置页可写的活配置。
 *
 * 只有 `.volatile()` 字段会进 settings 表单，而且它们在这里是**引用**：宿主改
 * 设置时把新值写进引用，插件不需要重载。四个字段就是 MiniMax 的
 * 「开关 + 顾问模型 + 推理强度」。
 */
export const Config = z.object({
  /** 全局开关；关闭时保留上次选择的顾问模型，重新打开即恢复。 */
  enabled: z.boolean().default(false).volatile(),
  /** 顾问路由的 provider（无预设默认模型，记住上次选择）。 */
  provider: z.string().default('').volatile(),
  /** 顾问路由的 model（无预设默认模型，记住上次选择）。 */
  model: z.string().default('').volatile(),
  /** 顾问自己的推理强度；空串表示用适配器默认。 */
  reasoningEffort: z.string().default('').volatile(),
  /** 协作模式：minimax（节点把关）、breakthrough（疑难会诊）或 proactive（定时巡检）。 */
  strategy: z.string().default('minimax').volatile(),
  /** 定时巡检间隔步数（对齐 MiniMax Code v3.1.22 reviewEverySteps，默认 10 步）。 */
  reviewEverySteps: z.number().default(10).volatile(),
  /** 生效范围：all（所有主模型）或 selected（仅指定主模型）。 */
  scope: z.string().default('all').volatile(),
  /** 仅指定主模型时的白名单（每项形如 "provider/model"）。 */
  mainModels: z.array(z.string()).default([]).volatile(),
})

/**
 * 需要的宿主服务。
 *
 * `commands` 是硬依赖：MiniMax 的 `/advisor` 是三条入口之一，缺了它就不算对齐。
 * dsh-base 一直挂着 `commands`，所以这里写进 inject 是安全的；早先靠
 * `typeof ctx.commands?.register` 探测的写法在 cordis 下会直接抛
 * "cannot get property commands without inject"，被 catch 吞掉后命令静默消失。
 */
export const inject = ['tools', 'llm', 'userQuestions', 'systemPrompt', 'commands']

/** 配置命名空间（等于 profile patch 里这一行的 id）。 */
export const CONFIG_NAMESPACE = 'consult-advisor'

/**
 * 激活插件。
 * @param {object} ctx 宿主上下文。
 * @param {object} rawConfig 插件行配置（含 volatile 引用字段）。
 * @returns {() => void} 清理函数。
 */
export function apply(ctx, rawConfig) {
  const runtime = createRuntime()
  // 会话级模型覆盖（`/advisor <provider>/<model>` 用）；开关永远读全局配置。
  const advisorState = createAdvisorState()

  /**
   * 现读配置：volatile 字段是引用，改设置后下一次读就是新值。
   * @returns {{ok: boolean, config: object, problems: string[]}} 归一化结果。
   */
  const current = () => normalizeConfig(rawConfig)

  /**
   * 当前生效的顾问路由：会话覆盖优先，否则用全局配置。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {{enabled: boolean, provider: string, model: string}} 路由。
   */
  const routeOf = sessionId => {
    const config = current().config
    const session = advisorState.get(sessionId)
    return {
      enabled: config.enabled,
      provider: session.provider || config.provider,
      model: session.model || config.model,
    }
  }

  /**
   * 当前是否应该对外提供顾问：开着、路由齐全、配置没毛病。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {boolean} 是否可用。
   */
  const live = sessionId => {
    if (!current().ok) return false
    const route = routeOf(sessionId)
    return route.enabled && route.provider !== '' && route.model !== ''
  }

  // 新的人工输入会让在途咨询作废（只中止咨询，不动宿主队列）。
  const disposeInbox = ctx.on('agent/inbox/inserted', payload => {
    if (payload?.message?.source?.kind !== 'user') return
    runtime.cancelAgent(payload.agent)
  })

  const disposeEvents = ctx.on('session/event', (session, event) => {
    if (isNativeTopLevel({ session })) runtime.recordSessionEvent(session, event, current().config.maxEvents)
  })

  /**
   * 判断当前步骤（agent + modelSelection）是否应向主模型开放顾问。
   * 综合校验：开关/路由有效、原生顶层会话、pilotPreset 命中、主模型生效范围命中、非主=顾问自问。
   * @param {object|undefined} agent 宿主 agent。
   * @param {{provider?: string, model?: string}|undefined} modelSelection 当前主模型选择。
   * @returns {boolean} 是否开放。
   */
  const activeForStep = (agent, modelSelection) => {
    const sessionId = agent?.session?.id
    if (!live(sessionId)) return false
    const config = current().config
    if (agent !== undefined) {
      if (!isPilotPreset(resolvePresetId(ctx, agent), config) || !isNativeTopLevel(agent)) return false
    }
    const sessionOverride = advisorState.get(sessionId)
    if (!matchesMainModel(modelSelection, config, sessionOverride)) return false
    if (isSameModel(modelSelection, routeOf(sessionId))) return false
    return true
  }

  // 工具只对原生顶层会话可见，并且要求当前确实打开、路由齐全、命中主模型生效范围且非自问自答。
  // 定时巡检（proactive）模式下不向主模型暴露工具（对齐 MiniMax v3.1.22），改由运行时在 agent/pre-step 自动巡检。
  const disposeTool = ctx.tools.register(createTool(ctx, () => current().config, runtime, undefined, advisorState, live), {
    when: ({ agent, modelSelection }) => {
      if (current().config.strategy === 'proactive') return false
      return activeForStep(agent, modelSelection)
    },
  })

  // 定时巡检（proactive）：在 agent/pre-step 按步数间隔自动调用顾问并注入审阅建议。
  const disposeProactive = ctx.on('agent/pre-step', createProactivePreStep({
    ctx,
    readConfig: () => current().config,
    routeOf,
    activeForStep,
    runtime,
  }))

  // 提示词跟着开关走：关掉就整段消失；开启后按每步组装上下文动态匹配主模型与当前策略。
  let disposePrompt
  let disposeStuckContext
  let promptOn = false
  const syncPrompt = () => {
    const wanted = live(undefined)
    if (wanted === promptOn && disposePrompt !== undefined) return
    if (wanted && disposePrompt === undefined) {
      // 放到所有内建与部署后缀（DEPLOYMENT_PERSONA_SUFFIX=10200）之后，
      // 这样开关 `/advisor` 只会改动系统提示尾部，不击穿前缀缓存。
      disposePrompt = ctx.systemPrompt.section({
        name: 'consult-advisor',
        order: 10300,
        text: context => {
          if (!activeForStep(context?.agent, context?.modelSelection)) return ''
          const config = current().config
          return mainModelSection(config.strategy, config.reviewEverySteps)
        },
      })
      if (typeof ctx.systemPrompt?.context === 'function') {
        disposeStuckContext = ctx.systemPrompt.context({
          name: 'consult-advisor-stuck-nudge',
          order: 10300,
          interpolate: false,
          text: context => {
            const config = current().config
            if (config.strategy !== 'breakthrough') return ''
            if (!activeForStep(context?.agent, context?.modelSelection)) return ''
            const session = context?.agent?.session
            const sessionId = session?.id
            if (typeof sessionId === 'string') {
              const turn = runtime.observeTurn(session).turn
              const turnKey = `${sessionId}#${turn ?? 'live'}`
              const configuredMax = config.maxConsultationsPerTurn ?? 4
              const baseLimit = Math.min(configuredMax, config.breakthroughMaxPerTurn ?? 2)
              const maxInTurn = baseLimit + (config.refineEnabled ? config.maxRefinements : 0)
              if (runtime.requestCountOf(turnKey) >= maxInTurn) return ''
            }
            const stuck = runtime.stuckStateOf(session, config)
            return stuck ? stuckNudge(stuck) : ''
          },
        })
      }
      promptOn = true
    } else if (!wanted && disposePrompt !== undefined) {
      disposePrompt()
      disposePrompt = undefined
      disposeStuckContext?.()
      disposeStuckContext = undefined
      promptOn = false
    }
  }
  syncPrompt()

  // `/advisor`：与设置页同一个全局开关（对齐 MiniMax），另支持会话级换模型与 `/advisor test` 测活。
  const disposeCommand = ctx.commands.register(
    createAdvisorCommand({
      readConfig: () => current().config,
      readSession: sessionId => advisorState.get(sessionId),
      readStats: sessionId => runtime.statsOf(sessionId),
      writeSession: (sessionId, patch) => advisorState.set(sessionId, patch),
      resetSession: sessionId => advisorState.reset(sessionId),
      probeRoute: params => {
        const config = current().config
        return probeAdvisorRoute(ctx, {
          provider: params.provider,
          model: params.model,
          reasoningEffort: params.reasoningEffort,
          routeContract: config.routeContract,
          routeTransport: config.routeTransport,
          routeSandbox: config.routeSandbox,
        })
      },
      writeGlobal: async patch => {
        const settings = typeof ctx.get === 'function' ? ctx.get('settings') : undefined
        if (typeof settings?.update !== 'function') return false
        try {
          await settings.update(CONFIG_NAMESPACE, patch)
          return true
        } catch (error) {
          ctx.logger?.warn?.('consult-advisor: 写设置失败：%s', String(error))
          return false
        }
      },
    }),
  )

  // 设置页「测试应答」按钮与「本次运行统计」走的宿主 HTTP 端点（仅在有 webServer 时挂载）。
  const disposeProbeRoute = registerProbeRoute(ctx, () => current().config)
  const disposeStatsRoute = registerStatsRoute(ctx, runtime)

  // 配置改动后同步提示词：设置页保存会触发 loader/volatile-update，
  // 没触发时（例如直接改 patch）也不影响工具可见性——那个是每步现算的。
  const disposeVolatile = ctx.on?.('loader/volatile-update', () => {
    const next = current()
    if (next.problems.length > 0) {
      ctx.logger?.warn?.('consult-advisor: 配置有问题，顾问保持不可用：%s', next.problems.join('；'))
    }
    syncPrompt()
  })

  const initial = current()
  ctx.logger?.info?.(
    'consult-advisor: 已加载，全局开关 %s，顾问路由 %s/%s，试点 preset %s',
    initial.config.enabled ? 'on' : 'off',
    initial.config.provider || '(未设置)',
    initial.config.model || '(未设置)',
    initial.config.pilotPreset || '(不限)',
  )

  return () => {
    disposeTool()
    disposeProactive?.()
    disposeCommand?.()
    disposePrompt?.()
    disposeStuckContext?.()
    disposeProbeRoute?.()
    disposeStatsRoute?.()
    disposeVolatile?.()
    disposeInbox()
    disposeEvents()
    advisorState.dispose()
    runtime.dispose()
  }
}
