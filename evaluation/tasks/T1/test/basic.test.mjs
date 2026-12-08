import test from 'node:test'
import assert from 'node:assert/strict'
import { build, clean } from '../src/build.js'

test('首次构建：所有模块都构建一次', () => {
  const root = process.cwd()
  clean(root)
  const result = build({ root, changed: ['src/lib/date.js'] })
  assert.ok(result.built.includes('src/lib/date.js'))
  assert.ok(result.built.length >= 5)
})
