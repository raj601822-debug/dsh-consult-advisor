/**
 * 依赖图（任务给定，对外行为不要改）。
 *
 * 模块之间用 `import './x.js'` 的形式声明依赖，图的方向是「被依赖者 → 依赖者」。
 */

/**
 * 解析一个模块的依赖列表。
 * @param {string} source 源码。
 * @returns {string[]} 依赖的相对路径。
 */
export function parseImports(source) {
  const out = []
  const re = /import\s+(?:[^'"]*from\s+)?['"](\.[^'"]+)['"]/g
  let match
  while ((match = re.exec(source)) !== null) out.push(match[1])
  return out
}

/**
 * 构建反向依赖图：key 是模块路径，value 是「依赖它的模块」列表。
 * @param {Record<string, string>} sources 模块路径 → 源码。
 * @returns {Record<string, string[]>} 反向依赖图。
 */
export function buildDependents(sources) {
  /** @type {Record<string, string[]>} */
  const dependents = {}
  for (const path of Object.keys(sources)) dependents[path] = []
  for (const [path, source] of Object.entries(sources)) {
    for (const dep of parseImports(source)) {
      if (dependents[dep] === undefined) dependents[dep] = []
      dependents[dep].push(path)
    }
  }
  return dependents
}

/**
 * 从某个模块出发，找出所有（直接或间接）依赖它的模块。
 * @param {Record<string, string[]>} dependents 反向依赖图。
 * @param {string} changed 变更的模块路径。
 * @returns {string[]} 受影响模块集合。
 */
export function affectedSet(dependents, changed) {
  const seen = new Set()
  const stack = [changed]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const dependent of dependents[current] ?? []) {
      if (seen.has(dependent)) continue
      seen.add(dependent)
      stack.push(dependent)
    }
  }
  return [...seen]
}
