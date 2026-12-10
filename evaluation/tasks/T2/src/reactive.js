/**
 * 朴素响应式原型（含已知图语义缺陷，供修复）。
 */

let currentObserver = null

export function signal(initialValue) {
  let value = initialValue
  const subscribers = new Set()

  return {
    get() {
      if (currentObserver !== null) {
        subscribers.add(currentObserver)
      }
      return value
    },
    set(next) {
      const nextValue = typeof next === 'function' ? next(value) : next
      if (Object.is(value, nextValue)) return
      value = nextValue
      for (const sub of [...subscribers]) {
        sub()
      }
    },
  }
}

export function computed(fn) {
  let cached
  let hasValue = false
  const subscribers = new Set()

  const notify = () => {
    hasValue = false
    for (const sub of [...subscribers]) {
      sub()
    }
  }

  return {
    get() {
      if (currentObserver !== null) {
        subscribers.add(currentObserver)
      }
      if (!hasValue) {
        const prev = currentObserver
        currentObserver = notify
        try {
          cached = fn()
          hasValue = true
        } finally {
          currentObserver = prev
        }
      }
      return cached
    },
  }
}

export function onCleanup(_cb) {
  // 原型未实现清理回调
}

export function effect(fn) {
  let disposed = false
  const run = () => {
    if (disposed) return
    const prev = currentObserver
    currentObserver = run
    try {
      fn()
    } finally {
      currentObserver = prev
    }
  }
  run()
  return () => {
    disposed = true
  }
}

export function batch(fn) {
  return fn()
}
