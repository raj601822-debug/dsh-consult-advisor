#!/usr/bin/env node
/**
 * 用 DSH 官方的索引校验器检查 `market/index.json` 是否符合 format 1。
 *
 * 校验器来自 `@deepseek-ai/dsh-plugin-market-index`（DSH 自己用来读索引的同一份规则），
 * 所以这里能过，DSH 的 Discover 页就能读。
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INDEX_URL = process.argv[2] ?? 'https://example.invalid/market/index.json'

const raw = readFileSync(resolve(ROOT, 'market/index.json'), 'utf8')

let parsed
try {
  parsed = parseMarketIndex(JSON.parse(raw), INDEX_URL)
} catch (error) {
  console.error(`consult-advisor: market/index.json is invalid: ${error?.message ?? error}`)
  if (error?.path !== undefined) console.error(`consult-advisor: offending path: ${error.path}`)
  process.exit(1)
}

for (const plugin of parsed.plugins) {
  for (const version of plugin.versions) {
    const target = marketInstallTarget(plugin.name, version)
    console.log(
      `consult-advisor: ${plugin.name}@${version.version} -> ${target.spec}${
        target.registry ? ` (registry ${target.registry})` : ''
      }`,
    )
  }
}

// 防止索引过期：索引里该插件的最新版本必须等于 package.json 的 version。
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
const own = parsed.plugins.find((plugin) => plugin.name === pkg.name)
const latest = own?.versions.map((v) => v.version).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
if (latest !== pkg.version) {
  console.error(`consult-advisor: market/index.json is stale: latest ${latest ?? '(none)'} != package.json ${pkg.version}`)
  console.error('consult-advisor: run `npm run build:index` and commit market/index.json.')
  process.exit(1)
}

console.log(`consult-advisor: market/index.json is valid (${parsed.plugins.length} plugin(s)).`)
