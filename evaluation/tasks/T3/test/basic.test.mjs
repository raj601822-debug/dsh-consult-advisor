import test from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/mvcc.js'

test('最简单路径：单事务读写提交与主动回滚', () => {
  const store = createStore()
  const t1 = store.begin()
  t1.set('a', 1)
  assert.equal(t1.get('a'), 1)
  assert.equal(t1.commit(), true)
  assert.equal(store.snapshotRead('a'), 1)

  const t2 = store.begin()
  t2.set('a', 2)
  t2.abort()
  assert.equal(store.snapshotRead('a'), 1)
})
