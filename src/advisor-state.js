/**
 * 会话级顾问覆盖（`/advisor <provider>/<model>` 写入）。
 *
 * 对齐 MiniMax：全局开关只有一份（设置页 / `/advisor` 共用），但顾问模型可以
 * 按对话单独指定——MiniMax 的输入框模型菜单里就写着「已有对话的输入框只影响
 * 当前对话」。本表只存覆盖，不存开关：开关永远读全局配置。
 */

/**
 * 创建会话级覆盖表。
 * @returns {object} 覆盖表。
 */
export function createAdvisorState() {
  /** @type {Map<string, {provider?: string, model?: string}>} */
  const perSession = new Map()

  return {
    /**
     * 读某会话的覆盖。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {{provider?: string, model?: string}} 覆盖（可能为空对象）。
     */
    get(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return {}
      return perSession.get(sessionId) ?? {}
    },

    /**
     * 覆盖某会话的顾问模型。
     * @param {string|undefined} sessionId 会话 id。
     * @param {{provider?: string, model?: string}} patch 要改的字段。
     * @returns {{provider?: string, model?: string}} 新覆盖。
     */
    set(sessionId, patch) {
      const current = this.get(sessionId)
      const next = { ...current, ...patch }
      if (typeof sessionId === 'string' && sessionId !== '') perSession.set(sessionId, next)
      return next
    },

    /**
     * 清掉某会话的覆盖，回到全局配置。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {{}} 空覆盖。
     */
    reset(sessionId) {
      if (typeof sessionId === 'string') perSession.delete(sessionId)
      return {}
    },

    /** 已覆盖的会话数（诊断用）。 */
    get size() {
      return perSession.size
    },

    dispose() {
      perSession.clear()
    },
  }
}
