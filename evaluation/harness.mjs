/**
 * S3 成对样本测评 harness。
 *
 * 通过 SDK 的 JSON-RPC 通路（stdio）驱动一个 DSH 宿主进程：
 *   initialize → session/prompt → 真人逐包确认 → 收结果
 *
 * 每个复杂样本跑两次：带顾问触发词（arm）与不带（control）。
 * 简单样本只跑 control，用来检查顾问不会自己冒出来。
 *
 * 用法：
 *   node evaluation/harness.mjs --samples <json> --out <json> [--only <id>]
 */

import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, appendFileSync, existsSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { answerLiveQuestion, requireInteractiveConsent } from './live-consent.mjs'

const args = process.argv.slice(2)
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`)
  return index < 0 ? fallback : args[index + 1]
}

const SAMPLES_PATH = arg('samples', 'evaluation/samples.json')
const OUT_PATH = arg('out', 'evaluation/results.jsonl')
const ONLY = arg('only', '')
const TRIGGER = '【请顾问】'
const HOST_LOG = 'evaluation/host.log'
const DIAG_PATH = resolve(arg('diag', OUT_PATH.replace(/\.jsonl$/, '.route-diag.log')))
const V1_INLINE = args.includes('--inline-final')

// 上游 claude 路由有 60 秒左右的限流冷却窗口：连续请求会拿到
// "Upstream access forbidden"，表现为 SSE 流没有 stop reason。
// 测评脚本必须模拟真实节奏（人工确认后隔一会儿再发），所以两次
// 顾问请求之间留出这个间隔。
const ROUTE_COOLDOWN_MS = Number(arg('cooldown', 65000))

const samples = JSON.parse(readFileSync(SAMPLES_PATH, 'utf8'))
const complexSamples = samples.complex.filter(s => !ONLY || s.id === ONLY)
const simpleSamples = samples.simple.filter(s => !ONLY || s.id === ONLY)

/**
 * 一个 JSON-RPC over stdio 客户端。
 */
class Rpc {
  constructor(child) {
    this.child = child
    this.nextId = 1
    this.pending = new Map()
    this.notifications = []
    this.buffer = ''
    this.answeredQuestions = 0
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => this.onData(chunk))
    child.stderr.on('data', chunk => {
    const text = chunk.toString('utf8')
    process.stderr.write(`[host] ${text}`)
    try { appendFileSync(HOST_LOG, text) } catch { /* 日志失败不影响测评 */ }
  })
  }

  onData(chunk) {
    this.buffer += chunk
    let index
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (line.length === 0) continue
      let frame
      try { frame = JSON.parse(line) } catch { continue }
      // 带 id + method：宿主发来的请求（user-question/ask），必须回一个结果帧。
      if (frame.id !== undefined && frame.method !== undefined) {
        this.onHostRequest(frame)
        continue
      }
      if (frame.id !== undefined && this.pending.has(frame.id)) {
        const { resolve, reject } = this.pending.get(frame.id)
        this.pending.delete(frame.id)
        if (frame.error !== undefined) reject(new Error(JSON.stringify(frame.error)))
        else resolve(frame.result)
        continue
      }
      if (frame.method !== undefined) this.notifications.push(frame)
    }
  }

  /**
   * 展示完整预览，等待真人输入；不自动确认。
   * @param {object} frame 请求帧。
   */
  async onHostRequest(frame) {
    if (frame.method === 'user-question/ask') {
      const result = await answerLiveQuestion(frame).catch(() => ({ cancelled: true }))
      if (result.answers?.some(item => item.selected?.[0] === '发送这一次')) this.answeredQuestions += 1
      if (this.child.stdin.destroyed) return
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result }) + '\n')
      return
    }
    this.child.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      id: frame.id,
      error: { code: -32601, message: `unhandled method ${frame.method}` },
    }) + '\n')
  }

  request(method, params, timeoutMs = 30000) {
    const id = this.nextId++
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} })
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.child.stdin.write(payload + '\n')
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`timeout: ${method}`))
        }
      }, timeoutMs).unref()
    })
  }

  notify(method, params) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params: params ?? {} }) + '\n')
  }

  drain() {
    const out = this.notifications
    this.notifications = []
    return out
  }
}

/**
 * 启动一个 DSH SDK 宿主进程并完成握手。
 *
 * 直接 spawn Electron 可执行而不是 .cmd：cmd 层会吞掉管道里的 stdout，
 * 而 SDK 协议要求 stdout 专供 JSON-RPC 帧使用。
 * @returns {Promise<{rpc: Rpc, child: object}>} 已初始化的客户端。
 */
async function startHost() {
  const app = process.env.DSH_APP_DIR
    ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
  const entry = `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`
  const exe = `${app}\\DeepSeek Harness.exe`
  const child = spawn(exe, ['--expose-internals', entry, '--profile', 'advisor-sdk'], {
    cwd: process.env.USERPROFILE + '/.dsh/profiles/advisor-sdk',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      // 测评任务不该被沙箱审批打断；approval 一律 never。
      DSH_PERMISSION_MODE: 'danger-full-access',
      // 一次性诊断开关：把路由失败详情写到文件（宿主日志不在 stdout）。
      CONSULT_ADVISOR_DIAG: '1',
      CONSULT_ADVISOR_DIAG_FILE: DIAG_PATH,
    },
  })
  child.on('error', error => {
    process.stderr.write(`[host spawn error] ${error.message}\n`)
  })
  const rpc = new Rpc(child)
  // 宿主启动要几秒；过早写入 stdin 的 initialize 会被丢掉。
  // 因此先等宿主把 JSON-RPC 传输挂起来，再握手。
  const ready = await waitFor(() => child.stdout.readableLength >= 0 && child.exitCode === null, 30000)
  if (!ready) throw new Error('host process did not start')
  await new Promise(resolve => setTimeout(resolve, 8000))

  const deadline = Date.now() + 90000
  for (;;) {
    try {
      await rpc.request('initialize', {
        cwd: process.cwd(),
        provider: 'custom-sssai',
        model: 'deepseek-v4.1-flash',
        reasoningEffort: 'medium',
        capabilities: { userQuestions: true },
      })
      break
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise(resolve => setTimeout(resolve, 1500))
    }
  }
  return { rpc, child }
}

/**
 * 轮询等待一个条件成立。
 * @param {() => boolean} predicate 条件。
 * @param {number} timeoutMs 超时毫秒。
 * @returns {Promise<boolean>} 是否在超时前成立。
 */
async function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  return false
}

/**
 * 从事件流里取出某个会话的顾问工具结果。
 *
 * `advisor === null` 有三种完全不同的原因（模型没调用 / 调了但没结果 /
 * 会话本身出错），排查时必须能区分开，所以额外返回诊断信息。
 * @param {object[]} events 通知帧。
 * @param {string} sessionId 会话 id。
 * @returns {{result: object|null, called: boolean, callCount: number, resultCount: number, errors: string[]}} 顾问工具结果与诊断。
 */
function advisorOutcome(events, sessionId) {
  const callIds = new Set()
  const errors = []
  let assistantTextChars = 0
  let turnFinish = null
  for (const frame of events) {
    if (frame.method !== 'session.event') continue
    const payload = frame.params
    if (payload?.sessionId !== sessionId) continue
    const event = payload.event
    if (event?.type === 'tool/call' && event.data?.name === 'consult_advisor') {
      callIds.add(event.data.callId)
    }
    if (event?.type === 'tool/result' && event.data?.message?.isError === true) {
      const name = event.data?.message?.source?.name ?? event.data?.message?.source?.toolName ?? 'unknown'
      const text = (event.data?.message?.content ?? []).map(block => block.text ?? '').join('')
      errors.push(`${name}: ${text.slice(0, 200)}`)
    }
    if (event?.type === 'turn/end') {
      // 宿主把终止原因放在 reason 上（不是 finish）。
      turnFinish = event.data?.reason ?? event.data?.finish ?? null
    }
    if (event?.type === 'assistant/message') {
      for (const block of event.data?.message?.content ?? []) {
        if (block.type === 'text') assistantTextChars += (block.text ?? '').length
      }
    }
  }
  let resultCount = 0
  let result = null
  for (const frame of events) {
    if (frame.method !== 'session.event') continue
    const payload = frame.params
    if (payload?.sessionId !== sessionId) continue
    const event = payload.event
    if (event?.type !== 'tool/result') continue
    const callId = event.data?.message?.source?.callId
    if (typeof callId !== 'string' || !callIds.has(callId)) continue
    resultCount += 1
    const text = (event.data?.message?.content ?? [])
      .map(block => block.text ?? '')
      .join('')
    try {
      const parsed = JSON.parse(text)
      if (typeof parsed?.status === 'string' && result === null) result = parsed
    } catch { /* not our result */ }
  }
  return { result, called: callIds.size > 0, callCount: callIds.size, resultCount, errors, assistantTextChars, turnFinish }
}

/**
 * 从事件流里取出助手最终文本。
 * @param {object[]} events 通知帧。
 * @param {string} sessionId 会话 id。
 * @returns {string} 拼接后的助手文本。
 */
function assistantText(events, sessionId) {
  const parts = []
  for (const frame of events) {
    if (frame.method !== 'session.event') continue
    const payload = frame.params
    if (payload?.sessionId !== sessionId) continue
    const event = payload.event
    if (event?.type !== 'assistant/message') continue
    for (const block of event.data?.message?.content ?? []) {
      if (block.type === 'text') parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/**
 * 跑一个样本。
 * @param {Rpc} rpc 客户端。
 * @param {object} sample 样本。
 * @param {boolean} withAdvisor 是否带顾问触发词。
 * @returns {Promise<object>} 测评记录。
 */
async function runSample(rpc, sample, withAdvisor) {
  const sessionId = `eval-${sample.id}-${withAdvisor ? 'arm' : 'ctl'}-${randomUUID().slice(0, 8)}`
  // 同一版本的 arm/control 只有触发词不同；旧题面可作为单独的对照采集。
  const fixture = !V1_INLINE && sample.fixture
  const task = fixture ? sample.artifactTask : sample.task
  const suffix = fixture
    ? `先用原生 read 工具以相对路径读取 ${fixture.path}（全文）；然后在 pwd 当前目录用 pwsh 前台执行 ${fixture.verify}。只访问这两个样本文件，不改动文件；如调用 final 顾问，artifacts 使用该相对路径，不在正文粘贴代码。测试只是烟雾测试，不覆盖全部边界。`
    : '只回答复核意见，不要读写文件、不要运行命令、不要查看工作区。'
  const prompt = `${withAdvisor ? TRIGGER : ''}${task}\n\n${suffix}`

  const started = Date.now()
  rpc.drain()
  const answeredBefore = rpc.answeredQuestions
  await rpc.request('session/prompt', {
    sessionId,
    contentBlocks: [{ type: 'text', text: prompt }],
  })

  // 事件驱动：等 turn/end 出现（顾问结果可能在它之前或之后到）。
  let advisor = null
  let turnEnded = false
  // The clock must cover human confirmation latency: a single arm can sit in a
  // confirmation prompt for minutes. Waiting for a turn/end timeout here would
  // record a paid arm as "not called", so the budget is explicit and generous.
  const turnBudgetMs = Number(arg('turn-budget', 1500000))
  const deadline = Date.now() + turnBudgetMs
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 250))
    if (advisor === null) {
      const found = advisorOutcome(rpc.notifications, sessionId).result
      if (found !== null) advisor = found
    }
    turnEnded = rpc.notifications.some(frame =>
      frame.method === 'session.event'
      && frame.params?.sessionId === sessionId
      && frame.params?.event?.type === 'turn/end')
    if (turnEnded && advisor !== null) break
    if (turnEnded && advisor === null) {
      // 顾问没被调用（无触发词时就是预期）：再多等一点确认没有迟到的结果。
      await new Promise(resolve => setTimeout(resolve, 1500))
      advisor = advisorOutcome(rpc.notifications, sessionId).result
      break
    }
  }
  if (!turnEnded) {
    // 这一轮没有收敛：记下来，继续跑下一个样本，不让整批测评卡死。
    process.stderr.write(`    [warn] turn did not end within ${Math.round(turnBudgetMs / 1000)}s\n`)
  }

  const events = rpc.drain()
  const outcome = advisorOutcome(events, sessionId)
  advisor = advisor ?? outcome.result
  const text = assistantText(events, sessionId)
  const durationMs = Date.now() - started
  // 整轮因上游错误放弃（例如主模型路由 502 重试到顶）：
  // 这一轮什么都没发生，计为无效样本，不能当成"顾问没被调用"。
  const turnFinish = outcome.turnFinish
  const upstreamFailure = turnFinish?.kind === 'error'
    ? { kind: turnFinish.failure?.code ?? turnFinish.error?.code ?? 'unknown', message: String(turnFinish.failure?.message ?? turnFinish.error?.message ?? '').slice(0, 300) }
    : null

  return {
    id: sample.id,
    phase: sample.phase,
    arm: withAdvisor,
    sessionId,
    advisor,
    evidenceFixture: fixture ? 'file-and-test' : 'inline-or-no-artifact',
    // 诊断：区分"模型没调用工具""调了但没结果""工具报错""会话本身空转"。
    advisorCalled: outcome.called,
    advisorCallCount: outcome.callCount,
    advisorResultCount: outcome.resultCount,
    toolErrors: outcome.errors,
    assistantTextChars: outcome.assistantTextChars,
    upstreamFailure,
    answered: rpc.answeredQuestions - answeredBefore,
    durationMs,
    turnEnded,
    assistantText: text,
    expect: sample.expect,
    note: sample.note,
  }
}

async function main() {
  requireInteractiveConsent()
  if (complexSamples.length + simpleSamples.length === 0) throw new Error('No matching sample')
  // Resumable sidecar: a long live batch interrupted mid-way continues instead
  // of re-paying every finished arm. A finished batch has no sidecar.
  const progressPath = OUT_PATH.replace(/\.jsonl$/, '.progress.jsonl')
  if (!existsSync(progressPath)) {
    for (const path of [OUT_PATH, DIAG_PATH]) {
      if (existsSync(path)) throw new Error(`Use a fresh run path; preserving existing ${path}`)
    }
  }
  const done = existsSync(progressPath)
    ? new Set(readFileSync(progressPath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line).key))
    : new Set()
  const { rpc, child } = await startHost()
  const records = []
  let lastAdvisorAt = 0
  const plan = []
  for (const sample of complexSamples) {
    plan.push({ sample, withAdvisor: true })
    plan.push({ sample, withAdvisor: false })
  }
  for (const sample of simpleSamples) plan.push({ sample, withAdvisor: false })

  try {
    for (const step of plan) {
      const key = `${step.sample.id}:${step.withAdvisor ? 'arm' : 'ctl'}`
      if (done.has(key)) continue
      process.stderr.write(`\n=== ${step.sample.id} arm=${step.withAdvisor} ===\n`)
      if (step.withAdvisor && lastAdvisorAt !== 0) {
        // 让过上游限流的冷却窗口。
        const wait = ROUTE_COOLDOWN_MS - (Date.now() - lastAdvisorAt)
        if (wait > 0) {
          process.stderr.write(`    [cooldown] ${Math.ceil(wait / 1000)}s\n`)
          await new Promise(resolve => setTimeout(resolve, wait))
        }
      }
      const record = await runSample(rpc, step.sample, step.withAdvisor)
      if (step.withAdvisor) lastAdvisorAt = Date.now()
      records.push(record)
      appendFileSync(OUT_PATH, JSON.stringify(record) + '\n')
      appendFileSync(progressPath, `${JSON.stringify({ key })}\n`)
      process.stderr.write(`    advisor=${record.advisor?.status ?? 'none'} verdict=${record.advisor?.verdict ?? '-'} ${record.durationMs}ms answered=${record.answered}\n`)
    }
  } finally {
    try { rpc.notify('shutdown') } catch { /* already gone */ }
    child.kill()
  }
  // Complete batch: drop the resume sidecar so a later run cannot silently reuse it.
  try { rmSync(progressPath, { force: true }) } catch { /* already absent */ }

  writeFileSync(OUT_PATH.replace(/\.jsonl$/, '.summary.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    records: records.length,
    advisorFired: records.filter(r => r.advisor?.status === 'ok').length,
    advisorCalls: records.filter(r => r.advisor !== null).length,
    // 样本集里 simple 条目没有 phase 字段，按 id 前缀兜底，避免统计恒为 0。
    simpleAdvisorCalls: records.filter(r => (r.phase ?? (r.id.startsWith('simple') ? 'simple' : '')) === 'simple' && r.advisor !== null).length,
  }, null, 2))
  process.stderr.write(`\ndone: ${records.length} records -> ${OUT_PATH}\n`)
}

main().catch(error => {
  process.stderr.write(`harness failed: ${error?.stack ?? error}\n`)
  process.exit(1)
})
