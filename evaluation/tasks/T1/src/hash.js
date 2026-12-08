/**
 * 内容哈希工具（任务给定，不要改对外行为）。
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

/**
 * 计算一段内容的十六进制哈希。
 * @param {string|Buffer} content 内容。
 * @returns {string} 哈希。
 */
export function hashContent(content) {
  return createHash('sha256').update(content).digest('hex').slice(0, 16)
}

/**
 * 计算文件的哈希。
 * @param {string} path 文件路径。
 * @returns {string} 哈希。
 */
export function hashFile(path) {
  return hashContent(readFileSync(path))
}
