import test from 'node:test'
import assert from 'node:assert/strict'
import { signal, computed, effect } from '../src/reactive.js'

test('最简单路径：signal 驱动 computed 与 effect', () => {
  const count = signal(1)
  const doubled = computed(() => count.get() * 2)
  const seen = []
  const dispose = effect(() => {
    seen.push(doubled.get())
  })
  assert.deepEqual(seen, [2])
  count.set(3)
  assert.deepEqual(seen, [2, 6])
  dispose()
  count.set(4)
  assert.deepEqual(seen, [2, 6])
})
