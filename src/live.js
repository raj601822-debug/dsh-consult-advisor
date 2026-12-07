/**
 * 活配置读取（volatile 引用）。
 *
 * DSH 的 settings 表单只投影 `.volatile()` 字段；这类字段在插件里拿到的是
 * `{ get() }` 引用而不是字面值，改设置时宿主把新值写进引用并发出
 * `loader/volatile-update`，插件不需要重载。这里统一把「引用或字面值」读成值。
 */

/**
 * 取出一个 volatile 引用（不是引用时返回 undefined）。
 * @param {unknown} value 配置字段。
 * @returns {{get: () => unknown}|undefined} 引用。
 */
export function toRef(value) {
  return typeof value === 'object' && value !== null && typeof value.get === 'function' ? value : undefined
}

/**
 * 读配置字段的当前值。
 * @param {unknown} value 引用或字面值。
 * @param {unknown} fallback 缺省值（引用返回 undefined 时使用）。
 * @returns {unknown} 当前值。
 */
export function readValue(value, fallback) {
  const ref = toRef(value)
  if (ref !== undefined) {
    const current = ref.get()
    return current === undefined ? fallback : current
  }
  return value === undefined ? fallback : value
}
