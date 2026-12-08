import test from 'node:test'
import assert from 'node:assert/strict'
import { enqueue, snapshot, chargedTotal, reset } from '../src/queue.js'

const sleep = ms => new Promise(r => setTimeout(r, ms))

test('最简单路径：入队一次，超时后结算一次', async () => {
  reset()
  enqueue(5)
  await sleep(40)
  assert.equal(chargedTotal(), 1)
  assert.equal(snapshot()[0].state, 'done')
})
