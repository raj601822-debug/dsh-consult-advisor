/**
 * 调试脚本：跑一个样本并把会话的原始事件流全部打印出来。
 *
 * 用途：harness 只提取"顾问工具结果"和"助手正文"，
 * 两者都为空时无法判断发生了什么——原始事件是唯一能看清真相的东西。
 *
 * 用法：node evaluation/debug-events.mjs --samples evaluation/samples.json --id plan-03 [--arm]
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { answerLiveQuestion, requireInteractiveConsent } from './live-consent.mjs'

const args = process.argv.slice(2)
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`)
  return index < 0 ? fallback : args[index + 1]
}

const SAMPLES_PATH = arg('samples', 'evaluation/samples.json')
const SAMPLE_ID = arg('id', 'plan-03')
const WITH_ADVISOR = args.includes('--arm')
const TRIGGER = '【请顾问】'

const samples = JSON.parse(readFileSync(SAMPLES_PATH, 'utf8'))
const sample = [...samples.complex, ...samples.simple].find(s => s.id === SAMPLE_ID)
if (sample === undefined) throw new Error(`sample not found: ${SAMPLE_ID}`)

class Rpc {
  constructor(child) {
    this.child = child
    this.nextId = 1
    this.pending = new Map()
    this.notifications = []
    this.buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => this.onData(chunk))
    child.stderr.on('data', chunk => process.stderr.write(`[host] ${chunk.toString('utf8')}`))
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

  async onHostRequest(frame) {
    if (frame.method === 'user-question/ask') {
      const result = await answerLiveQuestion(frame).catch(() => ({ cancelled: true }))
      if (this.child.stdin.destroyed) return
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result }) + '\n')
      return
    }
    this.child.stdin.write(JSON.stringify({
      jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: `unhandled method ${frame.method}` },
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
}

async function startHost() {
  const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
  const entry = `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`
  const exe = `${app}\\DeepSeek Harness.exe`
  const child = spawn(exe, ['--expose-internals', entry, '--profile', 'advisor-sdk'], {
    cwd: process.env.USERPROFILE + '/.dsh/profiles/advisor-sdk',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_PERMISSION_MODE: 'danger-full-access' },
  })
  const rpc = new Rpc(child)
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

if (WITH_ADVISOR) requireInteractiveConsent()
const { rpc, child } = await startHost()
const sessionId = `dbg-${sample.id}-${randomUUID().slice(0, 8)}`
const fixture = sample.fixture
const suffix = fixture
  ? `先用原生 read 以相对路径读取 ${fixture.path}，再用 pwsh 前台执行 ${fixture.verify}。只访问这两个样本文件。若调用 final 顾问，artifacts 使用该相对路径。`
  : '只回答复核意见，不要读写文件、不要运行命令、不要查看工作区。'
const prompt = `${WITH_ADVISOR ? TRIGGER : ''}${fixture ? sample.artifactTask : sample.task}\n\n${suffix}`

await rpc.request('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: prompt }] })

const deadline = Date.now() + 240000
while (Date.now() < deadline) {
  await new Promise(resolve => setTimeout(resolve, 250))
  const ended = rpc.notifications.some(f =>
    f.method === 'session.event'
    && f.params?.sessionId === sessionId
    && f.params?.event?.type === 'turn/end')
  if (ended) break
}

console.log('\n===== 原始事件流 =====')
for (const frame of rpc.notifications) {
  if (frame.method !== 'session.event') {
    console.log(`[${frame.method}]`)
    continue
  }
  const payload = frame.params
  if (payload?.sessionId !== sessionId) continue
  const event = payload.event
  const data = event?.data ?? {}
  // 关键事件原样打印：turn/end 的 finish、llm/retry 的原因都在这里。
  if (event?.type === 'turn/end' || event?.type === 'llm/retry' || event?.type === 'llm/retry-started'
    || event?.type === 'step/end' || event?.type === 'assistant/attempt') {
    console.log(`>>> ${event.type} ${JSON.stringify(data).slice(0, 600)}`)
    continue
  }
  const detail = {
    seq: event?.seq,
    type: event?.type,
    turn: data.turn,
    step: data.step,
    name: data.name,
    callId: data.callId,
    isError: data.message?.isError,
    role: data.message?.role,
    source: data.message?.source,
  }
  console.log(JSON.stringify(detail))
  const content = data.message?.content
  if (Array.isArray(content)) {
    for (const block of content) {
      const text = block.text ?? ''
      console.log(`   block(${block.type}) chars=${text.length} :: ${text.slice(0, 300).replace(/\n/g, ' ')}`)
    }
  }
}

try { rpc.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'shutdown' }) + '\n') } catch { /* gone */ }
child.kill()
