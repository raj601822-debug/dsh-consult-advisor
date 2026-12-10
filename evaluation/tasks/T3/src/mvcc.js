/**
 * 朴素内存事务存储原型（含并发一致性与回滚缺陷，供修复）。
 */

export function createStore() {
  const data = new Map()

  return {
    snapshotRead(key) {
      return data.get(key)
    },

    begin() {
      const writes = new Map()
      let closed = false

      return {
        get(key) {
          if (writes.has(key)) return writes.get(key)
          return data.get(key)
        },

        set(key, value) {
          writes.set(key, value)
        },

        del(key) {
          writes.set(key, undefined)
        },

        commit() {
          if (closed) return false
          closed = true
          for (const [k, v] of writes) {
            if (v === undefined) data.delete(k)
            else data.set(k, v)
          }
          return true
        },

        abort() {
          closed = true
          writes.clear()
        },
      }
    },
  }
}
