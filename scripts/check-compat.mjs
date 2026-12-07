#!/usr/bin/env node
/**
 * 比较 `package.json` 里声明的 `engines.dsh` 范围与 npm 上最新的 `@deepseek-ai/dsh` 版本。
 *
 * 输出 GitHub Actions 可用的 step outputs：`latest`、`range`、`outdated`。
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
const range = pkg.engines?.dsh
if (typeof range !== 'string' || range === '') {
  console.error('consult-advisor: package.json has no engines.dsh range')
  process.exit(1)
}

const response = await fetch('https://registry.npmjs.org/@deepseek-ai/dsh', {
  headers: { accept: 'application/json' },
})
if (!response.ok) {
  console.error(`consult-advisor: cannot read the DSH packument (HTTP ${response.status})`)
  process.exit(1)
}
const body = await response.json()
const latest = body?.['dist-tags']?.latest
if (typeof latest !== 'string') {
  console.error('consult-advisor: the DSH packument has no latest dist-tag')
  process.exit(1)
}

const ok = semver.satisfies(latest, range, { includePrerelease: true })
console.log(`consult-advisor: latest DSH ${latest} against ${range} -> ${ok ? 'ok' : 'outdated'}`)

const output = process.env.GITHUB_OUTPUT
if (output !== undefined) {
  const { appendFileSync } = await import('node:fs')
  appendFileSync(output, `latest=${latest}\nrange=${range}\noutdated=${ok ? 'false' : 'true'}\n`, 'utf8')
}
