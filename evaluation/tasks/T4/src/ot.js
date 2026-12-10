/**
 * 文本 OT 引擎原型（含典型组合与重叠转换缺陷，供修复）。
 */

export function normalize(op) {
  if (!Array.isArray(op)) throw new Error('op must be an array')
  const out = []
  for (const c of op) {
    if (typeof c === 'number') {
      if (!Number.isInteger(c) || c < 0) throw new Error(`invalid retain: ${c}`)
      if (c === 0) continue
      if (typeof out.at(-1) === 'number') out[out.length - 1] += c
      else out.push(c)
    } else if (typeof c === 'string') {
      if (c.length === 0) continue
      if (typeof out.at(-1) === 'string') out[out.length - 1] += c
      else out.push(c)
    } else if (c && typeof c === 'object' && Number.isInteger(c.d) && c.d >= 0) {
      if (c.d === 0) continue
      const last = out.at(-1)
      if (last && typeof last === 'object') last.d += c.d
      else out.push({ d: c.d })
    } else {
      throw new Error(`invalid component: ${JSON.stringify(c)}`)
    }
  }
  return out
}

export function baseLength(op) {
  let n = 0
  for (const c of op) {
    if (typeof c === 'number') n += c
    else if (c && typeof c === 'object') n += c.d
  }
  return n
}

export function targetLength(op) {
  let n = 0
  for (const c of op) {
    if (typeof c === 'number') n += c
    else if (typeof c === 'string') n += c.length
  }
  return n
}

export function apply(doc, op) {
  if (typeof doc !== 'string') throw new Error('doc must be string')
  const norm = normalize(op)
  if (baseLength(norm) !== doc.length) {
    throw new Error(`baseLength mismatch: ${baseLength(norm)} !== ${doc.length}`)
  }
  let idx = 0
  let out = ''
  for (const c of norm) {
    if (typeof c === 'number') {
      out += doc.slice(idx, idx + c)
      idx += c
    } else if (typeof c === 'string') {
      out += c
    } else {
      idx += c.d
    }
  }
  return out
}

export function compose(opA, opB) {
  const a = normalize(opA)
  const b = normalize(opB)
  if (targetLength(a) !== baseLength(b)) {
    throw new Error(`compose length mismatch: ${targetLength(a)} !== ${baseLength(b)}`)
  }
  // 原型缺陷：只把 opA 后的独立插入或整体替换做粗略拼接，未逐游标归并
  return normalize([...a])
}

export function transform(opA, opB) {
  const a = normalize(opA)
  const b = normalize(opB)
  if (baseLength(a) !== baseLength(b)) {
    throw new Error(`transform length mismatch: ${baseLength(a)} !== ${baseLength(b)}`)
  }
  // 原型缺陷：仅处理「各自在独立位置插入」的简单情况，忽略删除重叠与长度切分
  const aPrime = []
  const bPrime = []
  let i = 0
  let j = 0
  let ca = a[i]
  let cb = b[j]
  const nextA = () => { i += 1; ca = a[i] }
  const nextB = () => { j += 1; cb = b[j] }

  while (ca !== undefined || cb !== undefined) {
    if (typeof ca === 'string') {
      aPrime.push(ca)
      bPrime.push(ca.length)
      nextA()
      continue
    }
    if (typeof cb === 'string') {
      aPrime.push(cb.length)
      bPrime.push(cb)
      nextB()
      continue
    }
    if (typeof ca === 'number' && typeof cb === 'number') {
      const m = Math.min(ca, cb)
      aPrime.push(m)
      bPrime.push(m)
      ca -= m
      cb -= m
      if (ca === 0) nextA()
      if (cb === 0) nextB()
      continue
    }
    if (ca && typeof ca === 'object' && typeof cb === 'number') {
      const m = Math.min(ca.d, cb)
      aPrime.push({ d: m })
      cb -= m
      ca = { d: ca.d - m }
      if (ca.d === 0) nextA()
      if (cb === 0) nextB()
      continue
    }
    if (typeof ca === 'number' && cb && typeof cb === 'object') {
      const m = Math.min(ca, cb.d)
      bPrime.push({ d: m })
      ca -= m
      cb = { d: cb.d - m }
      if (ca === 0) nextA()
      if (cb.d === 0) nextB()
      continue
    }
    // 故意漏掉 delete × delete 重叠切分与正确跳过
    nextA()
    nextB()
  }
  return [normalize(aPrime), normalize(bPrime)]
}

export function invert(op, doc) {
  const a = normalize(op)
  if (baseLength(a) !== doc.length) throw new Error('invert length mismatch')
  const inv = []
  let idx = 0
  for (const c of a) {
    if (typeof c === 'number') {
      inv.push(c)
      idx += c
    } else if (typeof c === 'string') {
      inv.push({ d: c.length })
    } else {
      inv.push(doc.slice(idx, idx + c.d))
      idx += c.d
    }
  }
  return normalize(inv)
}
