/**
 * 归因分析：未命中的要点，是否已经由主模型自己在顾问调用之前说过。
 *
 * 关键点：必须用"顾问调用前"的作者文本，不能用整轮文本。整轮文本包含顾问返回
 * 后的复述，用它判定会把顾问自己的发现误算成作者原创，从而低估顾问贡献。
 *
 * 用法：node evaluation/attribute-gaps.mjs evaluation/results-v2.jsonl [evaluation/prior-claims.json]
 */
import { readFileSync, existsSync } from 'node:fs'
import { RUBRIC } from './expect-coverage.mjs'

const path = process.argv[2] ?? 'evaluation/results-v2.jsonl'
const priorPath = process.argv[3] ?? 'evaluation/prior-claims.json'
const records = readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
const prior = existsSync(priorPath) ? JSON.parse(readFileSync(priorPath, 'utf8')) : {}

const rows = records.filter(r => r.arm && Object.hasOwn(RUBRIC, r.id))
let covered = 0
let authorSaidIt = 0
let trulyMissed = 0
const missed = []

for (const record of rows) {
  const rubric = RUBRIC[record.id]
  const findings = record.advisor?.status === 'ok' ? record.advisor.findings ?? [] : []
  const findingText = findings.map(f => [f.issue, f.reason, f.check].filter(Boolean).join('\n'))
  const author = prior[record.id]?.prior ?? ''
  for (const [key, terms] of Object.entries(rubric)) {
    const inFinding = findingText.some(text => terms.every(term => term.test(text)))
    if (inFinding) { covered += 1; continue }
    const authorSaid = terms.every(term => term.test(author))
    if (authorSaid) {
      authorSaidIt += 1
      missed.push(`${record.id}/${key}：作者在调用前已说明，顾问未复述`)
    } else {
      trulyMissed += 1
      missed.push(`${record.id}/${key}：顾问与作者都未覆盖（顾问真实盲区）`)
    }
  }
}

const total = covered + authorSaidIt + trulyMissed
console.log(`arm ${rows.length} 个，要点 ${total} 条`)
console.log(`顾问命中 ${covered}；作者先说了故顾问未复述 ${authorSaidIt}；双方都漏 ${trulyMissed}`)
console.log(`顾问增量命中率：${covered}/${covered + trulyMissed}（排除作者已说部分）`)
console.log(`含复述口径：${covered + authorSaidIt}/${total}`)
console.log('\n明细：')
for (const line of missed) console.log(`  ${line}`)
