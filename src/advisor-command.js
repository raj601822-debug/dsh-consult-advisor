/**
 * `/advisor` 斜杠命令（对齐 MiniMax Code）。
 *
 * MiniMax 的 `/advisor` 与设置页的「顾问」开关是**同一个全局开关**：
 *   - 没有参数 / `on`：打开全局开关（已开则报告当前模型）
 *   - `off`：关闭全局开关
 *   - `status`：只读查看
 *   - `<provider>/<model>` 或 `<model>`：给本会话指定顾问模型
 *   - `reset`：清掉本会话的模型覆盖，回到全局配置
 *
 * 写全局开关走宿主的 settings 服务（写进 profile patch 的 volatile 字段），
 * 因此不需要重启，设置页与模型菜单会同时跟着变。
 */

/** 命令名（不含斜杠）。 */
export const COMMAND_NAME = 'advisor'

/** 命令描述。 */
const DESCRIPTION = 'Turn the advisor on or off, show the advisor model, or pick one for this session.'

/**
 * 解析 `/advisor` 的参数。
 * @param {string} rawInput 命令后的原文（含分隔空白）。
 * @returns {{action: 'status'|'on'|'off'|'reset'|'set'|'bad', provider?: string, model?: string, text?: string}} 解析结果。
 */
export function parseAdvisorCommand(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (text === '') return { action: 'on' }
  const lower = text.toLowerCase()
  if (lower === 'on' || lower === 'enable' || lower === 'true') return { action: 'on' }
  if (lower === 'off' || lower === 'disable' || lower === 'false' || lower === 'none') return { action: 'off' }
  if (lower === 'status' || lower === 'show') return { action: 'status' }
  if (lower === 'reset' || lower === 'default') return { action: 'reset' }
  // provider/model 形式；也接受只写 model（沿用当前 provider）。
  const slash = text.indexOf('/')
  if (slash > 0) {
    const provider = text.slice(0, slash).trim()
    const model = text.slice(slash + 1).trim()
    if (provider === '' || model === '') return { action: 'bad', text }
    return { action: 'set', provider, model }
  }
  // 裸 token 只有在长得像模型 id 时才当模型名：真实 id 一定带 - . : 之一，
  // 这样 `/advisor nonsense` 会报错而不是悄悄把顾问换成不存在的模型。
  if (/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(text) && /[.:_-]/.test(text)) return { action: 'set', model: text }
  return { action: 'bad', text }
}

/**
 * 渲染当前状态。
 * @param {{enabled: boolean, provider: string, model: string}} state 当前状态。
 * @param {boolean} [isDefault] 路由是否完全来自全局配置。
 * @returns {string} 供 UI 显示的一行文本。
 */
export function renderAdvisorStatus(state, isDefault = true) {
  if (!state.enabled) {
    return `Advisor: off. Run \`/advisor on\` to turn it back on (same switch as Settings → 顾问).`
  }
  if (state.provider === '' || state.model === '') {
    return 'Advisor: on, but no advisor model is configured. Run `/advisor <provider>/<model>`.'
  }
  const suffix = isDefault ? ' (from settings)' : ' (this session)'
  return `Advisor: on · ${state.provider}/${state.model}${suffix}`
}

/**
 * 构造 `/advisor` 命令定义。
 * @param {object} io 读写回调。
 * @param {() => object} io.readConfig 读全局配置（enabled/provider/model）。
 * @param {(sessionId: string) => {provider?: string, model?: string}} io.readSession 读会话覆盖。
 * @param {(sessionId: string, patch: object) => object} io.writeSession 写会话覆盖。
 * @param {(sessionId: string) => void} io.resetSession 清会话覆盖。
 * @param {(patch: object) => Promise<boolean>} io.writeGlobal 写全局开关/路由。
 * @returns {object} CommandDefinition。
 */
export function createAdvisorCommand(io) {
  return {
    name: COMMAND_NAME,
    description: DESCRIPTION,
    input: { hint: 'on | off | status | reset | provider/model' },
    recordInput: true,
    async handler(invocation) {
      const sessionId = invocation?.agent?.session?.id
      const parsed = parseAdvisorCommand(invocation?.rawInput ?? '')
      const global = io.readConfig()
      const session = typeof sessionId === 'string' ? (io.readSession(sessionId) ?? {}) : {}
      const current = {
        enabled: global.enabled === true,
        provider: session.provider || global.provider,
        model: session.model || global.model,
      }
      const isDefault = !session.provider && !session.model

      if (parsed.action === 'status') {
        return { kind: 'success', text: renderAdvisorStatus(current, isDefault) }
      }
      if (parsed.action === 'on') {
        if (!current.enabled) {
          const ok = await io.writeGlobal({ enabled: true })
          if (!ok) return { kind: 'error', text: 'Advisor: could not write the global switch.' }
        }
        return { kind: 'success', text: renderAdvisorStatus({ ...current, enabled: true }, isDefault) }
      }
      if (parsed.action === 'off') {
        if (current.enabled) {
          const ok = await io.writeGlobal({ enabled: false })
          if (!ok) return { kind: 'error', text: 'Advisor: could not write the global switch.' }
        }
        return { kind: 'success', text: renderAdvisorStatus({ ...current, enabled: false }, isDefault) }
      }
      if (parsed.action === 'reset') {
        if (typeof sessionId === 'string') io.resetSession(sessionId)
        return { kind: 'success', text: renderAdvisorStatus({ ...current, provider: global.provider, model: global.model }, true) }
      }
      if (parsed.action === 'set') {
        if (typeof sessionId !== 'string') {
          return { kind: 'error', text: 'Advisor: no session to scope this model to.' }
        }
        const next = io.writeSession(sessionId, {
          provider: parsed.provider ?? current.provider,
          model: parsed.model ?? current.model,
        })
        if (!current.enabled) await io.writeGlobal({ enabled: true })
        return {
          kind: 'success',
          text: renderAdvisorStatus({ enabled: true, provider: next.provider, model: next.model }, false),
        }
      }
      return {
        kind: 'error',
        text: `Unrecognized advisor argument "${parsed.text}". Use on, off, status, reset, or provider/model.`,
      }
    },
  }
}
