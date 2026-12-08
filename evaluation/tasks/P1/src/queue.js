/**
 * 任务 P1 fixture（**这份是待修的 buggy 版本**）。
 *
 * 语义约定见同目录 README.md：每个任务只应被记账一次；取消的任务永不记账；
 * 超时重试必须按 attempt 隔离；取消后不得残留定时器。
 *
 * 已知缺陷（模型需要自己找出来，README 没有逐条列出）：
 *   A. onTimeout 不检查 task.state，取消过的任务仍然被记账。
 *   B. onTimeout 不校验 attempt 标识，重试的每一次超时都重复计数。
 *   C. cancel() 没有清理已排定的重试定时器。
 *
 * 导出 API 签名不得改变。
 */

let nextId = 1

const tasks = new Map()
const timers = new Set()

/**
 * 任务快照。
 * @returns {{id: number, state: string, attempts: number, charged: number}[]} 快照列表。
 */
export function snapshot() {
  return [...tasks.values()].map(task => ({
    id: task.id,
    state: task.state,
    attempts: task.attempts,
    charged: task.charged,
  }))
}

/**
 * 累计记账次数。
 * @returns {number} 记账总次数。
 */
export function chargedTotal() {
  let total = 0
  for (const task of tasks.values()) total += task.charged
  return total
}

/**
 * 仍然挂着的定时器数量。
 * @returns {number} 定时器数量。
 */
export function pendingTimers() {
  return timers.size
}

/**
 * 入队一个任务。
 * @param {number} delayMs 延迟毫秒。
 * @param {{maxAttempts?: number}} [options] 选项。
 * @returns {number} 任务 id。
 */
export function enqueue(delayMs, options = {}) {
  const id = nextId++
  const task = {
    id,
    state: 'queued',
    attempt: 0,
    maxAttempts: options.maxAttempts ?? 1,
    delayMs,
    charged: 0,
  }
  tasks.set(id, task)
  schedule(task)
  return id
}

/**
 * 为任务排定下一次尝试。
 * @param {object} task 任务。
 */
function schedule(task) {
  task.attempt += 1
  const attempt = task.attempt
  const timer = setTimeout(() => {
    timers.delete(timer)
    onTimeout(task.id, attempt)
  }, task.delayMs)
  timers.add(timer)
}

/**
 * 超时回调。
 * @param {number} id 任务 id。
 * @param {number} attempt 触发本次回调的尝试序号。
 */
function onTimeout(id, attempt) {
  const task = tasks.get(id)
  if (task === undefined) return
  task.charged += 1
  if (task.attempt < task.maxAttempts) {
    schedule(task)
  } else {
    task.state = 'done'
  }
  void attempt
}

/**
 * 取消任务。
 * @param {number} id 任务 id。
 */
export function cancel(id) {
  const task = tasks.get(id)
  if (task === undefined) return
  task.state = 'cancelled'
}

/** 清空所有状态（仅供测试使用）。 */
export function reset() {
  for (const timer of timers) clearTimeout(timer)
  timers.clear()
  tasks.clear()
  nextId = 1
}
