import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, transform, invert } from '../src/ot.js'

test('最简单路径：两处不重叠插入满足收敛与撤销', () => {
  const doc = 'hello world'
  const a = ['hi ', 11]
  const b = [11, '!']
  const [aPrime, bPrime] = transform(a, b)
  const docA = apply(apply(doc, a), bPrime)
  const docB = apply(apply(doc, b), aPrime)
  assert.equal(docA, 'hi hello world!')
  assert.equal(docB, 'hi hello world!')
  assert.equal(apply(apply(doc, a), invert(a, doc)), doc)
})
