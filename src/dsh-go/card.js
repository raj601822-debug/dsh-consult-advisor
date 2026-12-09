/**
 * DSH Go 原生工具卡支持（`output.presentationMeta` → `{"dsh-go/view": …}`）。
 *
 * 对齐 DSH Go 的原生插件协议（`docs/plugins/quickstart.md`）：
 * - 工具卡写进对话记录，所以必须小：≤ 8 KiB；
 * - `presentationMeta` 抛错会让**整次工具调用失败**，所以这里永不抛：
 *   构建器出错、结果不是无损 JSON、超预算都返回 `{}`（不出卡片，App 画通用工具行）。
 *
 * 这一层零依赖：协议里的 `toolCard()` 只有十几行，自己实现一份，
 * 避免为了一个包装函数引入 DSH Go 的 SDK（它未发布到 npm）。
 */

/** App 读取工具卡视图的键。 */
export const VIEW_KEY = 'dsh-go/view'

/** 工具卡视图的字节上限。 */
export const CARD_MAX_BYTES = 8 * 1024

/**
 * 把值过一遍 JSON：丢 `undefined` 字段，非有限数变 `null`。
 * 返回 `undefined` 表示这个值没有无损 JSON 形式。
 * @param {unknown} value 原值。
 * @returns {unknown} 可安全 JSON 化的值。
 */
export function toLosslessJson(value) {
  let text
  try {
    text = JSON.stringify(value)
  } catch {
    return undefined
  }
  return text === undefined ? undefined : JSON.parse(text)
}

/**
 * 一个值的 JSON 字节数。
 * @param {unknown} value 原值。
 * @returns {number} UTF-8 字节数。
 */
export function jsonBytes(value) {
  const text = JSON.stringify(value)
  return text === undefined ? 0 : Buffer.byteLength(text, 'utf8')
}

/**
 * 包住一个视图构建器，作为工具的 `output.presentationMeta`。
 *
 * 与 DSH Go SDK 的 `toolCard()` 语义一致：永不抛错，超预算或出错就返回 `{}`。
 * @template A, V
 * @param {(args: A, value: V) => object|null|undefined} build 视图构建器。
 * @param {{maxBytes?: number, onError?: (error: unknown) => void}} [options] 选项。
 * @returns {(args: A, value: V) => Record<string, unknown>} `presentationMeta` 实现。
 */
export function toolCard(build, options = {}) {
  const maxBytes = options.maxBytes ?? CARD_MAX_BYTES
  return (args, value) => {
    try {
      const view = toLosslessJson(build(args, value))
      if (view === undefined || view === null) return {}
      if (jsonBytes(view) > maxBytes) {
        options.onError?.(new RangeError(`tool card is ${jsonBytes(view)} bytes, over ${maxBytes}`))
        return {}
      }
      return { [VIEW_KEY]: view }
    } catch (error) {
      options.onError?.(error)
      return {}
    }
  }
}
