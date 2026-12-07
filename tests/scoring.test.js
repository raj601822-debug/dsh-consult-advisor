import test from 'node:test'
import assert from 'node:assert/strict'
import { auditAdviceStructure, scoreCoverage, coverageTotals } from '../evaluation/expect-coverage.mjs'

const record = (finding, extra = {}) => ({ id: 'final-01', arm: true, advisor: { status: 'ok', findings: [finding] }, ...extra })

test('只给顾问的正确发现计分，不奖励题面存在的错误前提', () => {
  const [wrong] = scoreCoverage([record({ issue: '2026-13-45 不抛异常' })])
  const [right] = scoreCoverage([record({ issue: 'strptime validates calendar ranges; invalid month/day throws ValueError.' })])
  assert.deepEqual(right.missed.includes('calendar-range-rejection'), false)
  assert.equal(wrong.missed.includes('calendar-range-rejection'), true)
})

test('顾问调用后主模型失败，已观测顾问结果仍计分；明确的前置上游失败另列', () => {
  assert.equal(scoreCoverage([record({ issue: 'non-zero-padded dates such as 2026-1-2' }, { upstreamFailure: { kind: '502' } })])[0].state, 'scored')
  assert.equal(scoreCoverage([record({}, { advisor: null, advisorCalled: false, upstreamFailure: { kind: '502' } })])[0].state, 'upstream')
  assert.equal(scoreCoverage([record({}, { advisor: null, advisorCalled: true, assistantText: '' })])[0].state, 'missing')
})

test('作者在调用前已说过的要点记为复述，不算顾问增量', () => {
  const finding = { issue: 'non-zero-padded dates such as 2026-1-2 are accepted' }
  const withAuthor = scoreCoverage([record(finding)], { 'final-01': { prior: '2026-1-2 也能解析成功，格式过宽' } })[0]
  assert.ok(withAuthor.restated.includes('unpadded'))
  assert.ok(!withAuthor.hit.includes('unpadded'))

  // 同一 finding，作者调用前没说过 → 记为顾问独立发现
  const independent = scoreCoverage([record(finding)], { 'final-01': { prior: '我先看下这段代码。' } })[0]
  assert.ok(independent.hit.includes('unpadded'))
  assert.ok(!independent.restated.includes('unpadded'))
})

test('没有 prior 数据时退化为只判命中，不静默把命中算成复述', () => {
  const [row] = scoreCoverage([record({ issue: 'non-zero-padded dates such as 2026-1-2' })])
  assert.deepEqual(row.hit, ['unpadded'])
  assert.deepEqual(row.restated, [])
})

test('汇总区分增量命中率与含复述口径', () => {
  const finding = { issue: 'non-zero-padded dates such as 2026-1-2' }
  const totals = coverageTotals(scoreCoverage([record(finding)], { 'final-01': { prior: '2026-1-2 格式过宽' } }))
  assert.equal(totals.restated, 1)
  assert.equal(totals.hit, 0)
  assert.equal(totals.independentRate, '0/3')
})

test('新版散文 advice 输出可直接按要点评分，并支持结构化维度审计', () => {
  const prose = [
    '1. Requirements — date parser met for ISO.',
    '2. Risks — non-zero-padded dates such as 2026-1-2 pass without warning; check with pytest.',
    '3. Action — fix regex and avoid accepting unpadded months.',
  ].join('\n')
  const [row] = scoreCoverage([{ id: 'final-01', arm: true, advisor: { status: 'ok', advice: prose } }])
  assert.deepEqual(row.hit, ['unpadded'])
  const audit = auditAdviceStructure(prose)
  assert.deepEqual(audit, {
    hasRequirements: true,
    hasRisk: true,
    hasCheck: true,
    hasAction: true,
  })
})