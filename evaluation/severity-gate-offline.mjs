#!/usr/bin/env node
/**
 * 严重度门限的**离线**验证脚本（竞品清单 #9）。
 *
 * 它做两件事：
 * 1. 用 `tests/fixtures/severity-corpus.mjs` 里的语料逐条跑一遍「旧口径 vs 门限口径」，
 *    断言**只有 blocker / concern 触发注入**，其余不触发；
 * 2. 打印**打回率的前后对比数字**。
 *
 * 口径说明（重要）：这里的数字是**语料上的机制验证数**，不是生产打回率。
 * 生产口径需要同一批真实顾问输出的前后对照，那属于竞品清单 #12（三臂重复评测），
 * 本轮不做——决策日志只存哈希不存正文，历史输出无法回放。
 *
 * 用法：node evaluation/severity-gate-offline.mjs [--json]
 */

import { fileURLToPath } from 'node:url'

import { gateReviewFindings, parseReviewFindings, parseReviewOutcome } from '../src/review.js'
import { SEVERITY_CORPUS } from '../tests/fixtures/severity-corpus.mjs'

const asJson = process.argv.includes('--json')

const rows = []
for (const fixture of SEVERITY_CORPUS) {
  const parsed = parseReviewFindings(fixture.text)
  const gate = gateReviewFindings(parsed)
  // 旧口径：任何非 NO_CONCERNS 的内容都会打回主模型。
  const before = parsed.ok && parseReviewOutcome(fixture.text).outcome === 'advice'
  const after = gate.inject
  rows.push({
    id: fixture.id,
    label: fixture.label,
    expect: fixture.expect,
    before,
    after,
    gate: gate.gate,
    counts: gate.counts,
    dropped: gate.dropped,
    ok: fixture.expect === 'invalid' ? parsed.ok === false : after === (fixture.expect === 'silent' || fixture.expect === 'drop' ? false : true),
  })
}

const valid = rows.filter(row => row.expect !== 'invalid')
const beforeCount = valid.filter(row => row.before).length
const afterCount = valid.filter(row => row.after).length
const droppedFindings = valid.reduce((sum, row) => sum + row.dropped, 0)
const summary = {
  fixtures: valid.length,
  beforeInject: beforeCount,
  afterInject: afterCount,
  beforeRate: beforeCount / valid.length,
  afterRate: afterCount / valid.length,
  deltaPoints: ((afterCount - beforeCount) / valid.length) * 100,
  droppedFindings,
  mismatches: rows.filter(row => !row.ok).map(row => row.id),
}

if (asJson) {
  console.log(JSON.stringify({ summary, rows }, null, 2))
} else {
  const pct = value => `${(value * 100).toFixed(1)}%`
  console.log('# 严重度门限 · 离线验证')
  console.log('')
  console.log('语料：`tests/fixtures/severity-corpus.mjs`（机制验证语料，**不是**生产打回率）')
  console.log('')
  console.log('| 语料 | 期望 | 旧口径打回 | 门限口径打回 | 门限 | 丢弃 |')
  console.log('|---|---|---|---|---|---|')
  for (const row of rows) {
    console.log(`| ${row.label} | ${row.expect} | ${row.before ? '打回' : '静默'} | ${row.after ? '打回' : '静默'} | ${row.gate} | ${row.dropped} |`)
  }
  console.log('')
  console.log('## 打回率前后对比')
  console.log('')
  console.log(`- 语料条数：${summary.fixtures}`)
  console.log(`- 旧口径（任何非 NO_CONCERNS 都打回）：${summary.beforeInject}/${summary.fixtures} = ${pct(summary.beforeRate)}`)
  console.log(`- 门限口径（只 blocker / concern 打回）：${summary.afterInject}/${summary.fixtures} = ${pct(summary.afterRate)}`)
  console.log(`- 打扰减少：${summary.beforeInject - summary.afterInject} 次（${summary.deltaPoints.toFixed(1)} 个百分点）`)
  console.log(`- 因低严重度被丢弃的 findings：${summary.droppedFindings} 条`)
  console.log('')
  console.log('> 降级口径：顾问没按格式输出（老模型 / 截断 / 畸形）时走 `fallback`，**仍然整段打回**——')
  console.log('> 静默优先是上游机制，插件不替顾问做「没问题」的判断。')
}

if (summary.mismatches.length > 0) {
  console.error(`consult-advisor: 严重度门限断言失败：${summary.mismatches.join(', ')}`)
  process.exit(1)
}
