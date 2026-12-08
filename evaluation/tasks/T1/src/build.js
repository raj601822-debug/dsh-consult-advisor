/**
 * 增量构建器（待修版本）。
 *
 * 模块路径形如 `src/app/render.js`；`src/xxx.js` 依赖 `src/yyy.js` 时，
 * 在源码里写 `import './yyy.js'`（相对于**导入方所在目录**）。
 *
 * 构建产物写到 `out/`，保持相对路径结构。
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { hashContent } from './hash.js'
import { buildDependents, affectedSet } from './graph.js'

/**
 * 列出目录下所有 .js 文件（相对 root）。
 * @param {string} root 根目录。
 * @param {string} dir 当前目录（相对 root）。
 * @returns {string[]} 文件相对路径。
 */
function listSources(root, dir = '') {
  const out = []
  const absolute = join(root, dir)
  if (!existsSync(absolute)) return out
  for (const entry of readdirSync(absolute)) {
    const rel = dir === '' ? entry : `${dir}/${entry}`
    if (statSync(join(root, rel)).isDirectory()) {
      out.push(...listSources(root, rel))
    } else if (entry.endsWith('.js')) {
      out.push(rel)
    }
  }
  return out
}

/**
 * 读取缓存。
 * @param {string} cachePath 缓存文件路径。
 * @returns {Record<string, object>} 缓存内容。
 */
function readCache(cachePath) {
  if (!existsSync(cachePath)) return {}
  try {
    return JSON.parse(readFileSync(cachePath, 'utf8'))
  } catch {
    return {}
  }
}

/**
 * 执行一次构建。
 * @param {object} options 选项。
 * @param {string} options.root 工作区根目录。
 * @param {string[]} options.changed 变更的模块路径（相对 root）。
 * @returns {{built: string[], reused: string[]}} 构建结果。
 */
export function build({ root, changed }) {
  const sources = {}
  for (const rel of listSources(root, 'src')) {
    sources[rel] = readFileSync(join(root, rel), 'utf8')
  }
  const dependents = buildDependents(sources)
  const cachePath = join(root, 'out', '.cache.json')
  const cache = readCache(cachePath)

  const affected = affectedSet(dependents, changed)

  const built = []
  const reused = []
  for (const rel of Object.keys(sources)) {
    const contentHash = hashContent(sources[rel])
    const entry = cache[rel]
    const upToDate = entry !== undefined
      && entry.contentHash === contentHash
      && entry.depsHash === hashContent(JSON.stringify(dependenciesOf(rel, sources)))
    if (upToDate) {
      reused.push(rel)
      continue
    }
    built.push(rel)
    const output = `// built from ${rel}\n${transpile(sources[rel], sources)}\n`
    const outPath = join(root, 'out', relative('src', rel))
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, output, 'utf8')
    cache[rel] = { contentHash, depsHash: hashContent(JSON.stringify(dependenciesOf(rel, sources))) }
  }

  mkdirSync(dirname(cachePath), { recursive: true })
  writeFileSync(cachePath, JSON.stringify(cache, null, 2), 'utf8')
  return { built, reused }
}

/**
 * 取一个模块的直接依赖（解析后的仓库路径）。
 * @param {string} rel 模块相对路径。
 * @param {Record<string, string>} sources 源码表。
 * @returns {string[]} 依赖列表。
 */
function dependenciesOf(rel, sources) {
  const dir = dirname(rel)
  const re = /import\s+(?:[^'"]*from\s+)?['"](\.[^'"]+)['"]/g
  const out = []
  let match
  while ((match = re.exec(sources[rel] ?? '')) !== null) {
    const resolved = normalizePath(join(dir, match[1]))
    if (sources[resolved] !== undefined) out.push(resolved)
  }
  return out.sort()
}

/**
 * 归一化路径分隔符。
 * @param {string} path 路径。
 * @returns {string} 归一化结果。
 */
function normalizePath(path) {
  return path.split('\\').join('/')
}

/**
 * 极简转译：把 import 换成注释，避免产物依赖真实模块。
 * @param {string} source 源码。
 * @param {Record<string, string>} sources 源码表。
 * @returns {string} 产物。
 */
function transpile(source, sources) {
  void sources
  return source.replace(/^import\s+.*$/gm, '// import removed')
}

/**
 * 清空产物目录。
 * @param {string} root 工作区根目录。
 */
export function clean(root) {
  rmSync(join(root, 'out'), { recursive: true, force: true })
}
