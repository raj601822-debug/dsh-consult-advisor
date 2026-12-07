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

import { isNativeTopLevel, isPilotPreset, normalizeConfig, resolvePresetId } from './src/config.js'
import { createAdvisorCommand } from './src/advisor-command.js'
import { createAdvisorState } from './src/advisor-state.js'
import { mainModelSection } from './src/policy.js'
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
  /** 全局开关；等价于 MiniMax 设置页的 Advisor (Beta)。 */
  enabled: z.boolean().default(false).volatile(),
  /** 顾问路由的 provider。 */
  provider: z.string().default('').volatile(),
  /** 顾问路由的 model。 */
  model: z.string().default('').volatile(),
  /** 顾问自己的推理强度；空串表示用适配器默认。 */
  reasoningEffort: z.string().default('').volatile(),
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

  // 工具只对原生顶层会话可见，并且要求当前确实打开、路由齐全。
  // `when` 每一步都会重算，所以设置页开关一改，下一步就生效。
  const disposeTool = ctx.tools.register(createTool(ctx, () => current().config, runtime, undefined, advisorState, live), {
    when: ({ agent }) => {
      if (!live(agent?.session?.id)) return false
      return isPilotPreset(resolvePresetId(ctx, agent), current().config) && isNativeTopLevel(agent)
    },
  })

  // 提示词跟着开关走：关掉就整段消失，不再出现"提示词说有工具、工具却不在"的错位。
  // 提示词是全局 section，所以按"全局是否开启"决定；会话级只换模型，不影响这里。
  let disposePrompt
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
        text: mainModelSection(),
      })
      promptOn = true
    } else if (!wanted && disposePrompt !== undefined) {
      disposePrompt()
      disposePrompt = undefined
      promptOn = false
    }
  }
  syncPrompt()

  // `/advisor`：与设置页同一个全局开关（对齐 MiniMax），另支持会话级换模型。
  const disposeCommand = ctx.commands.register(
    createAdvisorCommand({
      readConfig: () => current().config,
      readSession: sessionId => advisorState.get(sessionId),
      writeSession: (sessionId, patch) => advisorState.set(sessionId, patch),
      resetSession: sessionId => advisorState.reset(sessionId),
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
    disposeCommand?.()
    disposePrompt?.()
    disposeVolatile?.()
    disposeInbox()
    disposeEvents()
    advisorState.dispose()
    runtime.dispose()
  }
}
