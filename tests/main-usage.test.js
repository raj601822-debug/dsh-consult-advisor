import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffMainUsage, estimateCredits, normalizeMainUsage, readMainUsage } from '../src/main-usage.js'

test('normalizeMainUsage sums the disjoint buckets into a billed input total', () => {
  const u = normalizeMainUsage({
    uncachedInputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 900,
    cacheWriteTokens: 5,
  })
  assert.equal(u.billedInputTokens, 100 + 900 + 5)
  assert.equal(u.totalTokens, 100 + 900 + 5 + 20)
})

test('normalizeMainUsage treats missing buckets as zero and rejects non-objects', () => {
  const u = normalizeMainUsage({ outputTokens: 7 })
  assert.equal(u.uncachedInputTokens, 0)
  assert.equal(u.outputTokens, 7)
  assert.equal(u.billedInputTokens, 0)
  assert.equal(u.totalTokens, 7)
  assert.equal(normalizeMainUsage(undefined), undefined)
  assert.equal(normalizeMainUsage(null), undefined)
  assert.equal(normalizeMainUsage('nope'), undefined)
})

test('normalizeMainUsage returns undefined when every bucket is zero', () => {
  // 0 与「没数据」是两回事：空投影不该被当成一次零消耗的调用。
  assert.equal(normalizeMainUsage({}), undefined)
  assert.equal(normalizeMainUsage({ uncachedInputTokens: 0, outputTokens: 0 }), undefined)
})

test('normalizeMainUsage ignores negative and non-finite values', () => {
  const u = normalizeMainUsage({ uncachedInputTokens: -5, outputTokens: Number.NaN, cacheReadTokens: 10 })
  assert.equal(u.uncachedInputTokens, 0)
  assert.equal(u.outputTokens, 0)
  assert.equal(u.cacheReadTokens, 10)
})

test('diffMainUsage returns the increase between two readings', () => {
  const before = normalizeMainUsage({ uncachedInputTokens: 1000, outputTokens: 100 })
  const after = normalizeMainUsage({ uncachedInputTokens: 1500, outputTokens: 180 })
  const d = diffMainUsage(before, after)
  assert.equal(d.reliable, true)
  assert.equal(d.delta.uncachedInputTokens, 500)
  assert.equal(d.delta.outputTokens, 80)
  assert.equal(d.delta.totalTokens, 580)
})

test('diffMainUsage without a baseline reports the total and marks it unreliable', () => {
  const d = diffMainUsage(undefined, normalizeMainUsage({ uncachedInputTokens: 42 }))
  assert.equal(d.reliable, false)
  assert.equal(d.delta.uncachedInputTokens, 42)
})

test('diffMainUsage clamps a negative delta and marks it unreliable', () => {
  const before = normalizeMainUsage({ uncachedInputTokens: 100 })
  const after = normalizeMainUsage({ uncachedInputTokens: 40 })
  const d = diffMainUsage(before, after)
  assert.equal(d.reliable, false)
  assert.equal(d.delta.uncachedInputTokens, 0)
})

test('diffMainUsage without an after-reading yields nothing', () => {
  assert.equal(diffMainUsage(normalizeMainUsage({ outputTokens: 1 }), undefined), undefined)
})

test('readMainUsage reads the host tokenUsage projection', () => {
  const ctx = {
    get: (key) => (key === 'sessionProjections'
      ? { snapshot: () => ({ values: { tokenUsage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 0 } } }) }
      : undefined),
  }
  const u = readMainUsage(ctx, { id: 's1' })
  assert.equal(u.uncachedInputTokens, 5)
  assert.equal(u.outputTokens, 2)
  assert.equal(u.cacheReadTokens, 1)
  assert.equal(u.totalTokens, 8)
})

test('readMainUsage yields undefined when the host has no projection', () => {
  assert.equal(readMainUsage({}, { id: 's1' }), undefined)
  assert.equal(readMainUsage({ get: () => undefined }, { id: 's1' }), undefined)
  assert.equal(readMainUsage({ get: () => ({}) }, { id: 's1' }), undefined)
  assert.equal(readMainUsage({}, undefined), undefined)
})

test('readMainUsage survives a throwing projection', () => {
  const ctx = { get: () => ({ snapshot: () => { throw new Error('boom') } }) }
  assert.equal(readMainUsage(ctx, { id: 's1' }), undefined)
})

test('estimateCredits multiplies billed input and output by the multiplier', () => {
  const u = normalizeMainUsage({ uncachedInputTokens: 100, outputTokens: 50, cacheReadTokens: 200, cacheWriteTokens: 0 })
  // (100 + 200 + 0) + 50 = 350 tokens -> x0.11 = 38.5
  assert.equal(estimateCredits(u, 0.11), 38.5)
  assert.equal(estimateCredits(u, 0), 0)
})

test('estimateCredits refuses to guess a price', () => {
  const u = normalizeMainUsage({ uncachedInputTokens: 100 })
  assert.equal(estimateCredits(u, undefined), undefined)
  assert.equal(estimateCredits(u, Number.NaN), undefined)
  assert.equal(estimateCredits(u, -1), undefined)
  assert.equal(estimateCredits(undefined, 0.11), undefined)
})
