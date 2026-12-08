import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsvLine } from '../src/csv.js'

test('普通字段按逗号切分', () => {
  assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c'])
})
