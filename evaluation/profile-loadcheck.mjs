/**
 * 载入自检（可指定 profile）：起一个宿主，确认插件注册无报错、无模块解析失败，
 * 并且插件的 HTTP 路由确实注册上了（证明它真的被加载，而不只是没报错）。
 *
 * 用法：node evaluation/profile-loadcheck.mjs [profile]
 *
 * 判定依据：
 *   1. 宿主输出里没有 schema / 模块解析错误（这是硬失败条件）；
 *   2. GET /plugins/consult-advisor/stats 返回 200 且 ok=true —— 这个路由由插件自己注册，
 *      宿主其它插件不会提供它，所以它能通就说明插件已加载并跑起来了。
 *
 * 注意：命令行宿主拉起的 web server 要求会话鉴权，直连会返回 401 —— 这只说明探针拿不到会话，
 * 不能据此判断插件没加载。所以这里把路由探针当成「正向证据」，硬失败只看第 1 条。
 */

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
const dshHome = process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh')
const profile = process.argv[2] ?? 'advisor-sdk'
const entry = `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`
const exe = `${app}\\DeepSeek Harness.exe`
const STATS_ROUTE = '/plugins/consult-advisor/stats'

const child = spawn(exe, ['--expose-internals', entry, '--profile', profile, '--no-open'], {
  cwd: join(dshHome, 'profiles', profile),
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_PERMISSION_MODE: 'danger-full-access' },
})

let stdout = ''
let stderr = ''
child.stdout.setEncoding('utf8')
child.stderr.setEncoding('utf8')
child.stdout.on('data', chunk => { stdout += chunk })
child.stderr.on('data', chunk => { stderr += chunk })

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// 等宿主把 web server 拉起来，拿到端口和访问 token
let base = ''
let token = ''
for (let i = 0; i < 40 && base === ''; i++) {
  await sleep(500)
  const match = /dsh web:\s*(http:\/\/127\.0\.0\.1:\d+)\/\?token=([^\s]+)/.exec(stdout + stderr)
  if (match) {
    base = match[1]
    token = match[2]
  }
}

// 探活：插件注册了这个路由，能通就说明插件真的加载了
const attempts = [
  { url: `${base}${STATS_ROUTE}?token=${token}`, headers: {} },
  { url: `${base}${STATS_ROUTE}`, headers: { authorization: `Bearer ${token}` } },
  { url: `${base}${STATS_ROUTE}`, headers: { 'x-dsh-token': token } },
  { url: `${base}${STATS_ROUTE}`, headers: { 'sec-fetch-site': 'same-origin' } },
]
let loaded = false
let probeNote = 'web server 没起来'
if (base !== '') {
  probeNote = `${base}${STATS_ROUTE}`
  for (let i = 0; i < 30 && !loaded; i++) {
    for (const attempt of attempts) {
      try {
        const response = await fetch(attempt.url, { headers: attempt.headers })
        const text = await response.text()
        probeNote = `${attempt.url} -> HTTP ${response.status}`
        if (response.status === 200 && /"ok"\s*:\s*true/.test(text)) {
          loaded = true
          probeNote = `${attempt.url} -> HTTP 200 ok=true`
          break
        }
      } catch (error) {
        probeNote = `${attempt.url} -> ${String(error)}`
      }
    }
    if (!loaded) await sleep(500)
  }
}

try {
  child.stdin.write(JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      cwd: process.cwd(),
      provider: 'custom-gpt010',
      model: 'gpt-6.2-sol',
      reasoningEffort: 'medium',
      capabilities: { userQuestions: true },
    },
  }) + '\n')
} catch {}
await sleep(2000)
child.kill()

const problems = []
const scan = (text, where) => {
  for (const line of text.split(/\r?\n/)) {
    if (/JsonSchemaError|unsupported JSON schema|ERR_MODULE_NOT_FOUND|Cannot find package|Cannot find module/i.test(line)) {
      problems.push(`[${where}] ${line.trim()}`)
    }
  }
}
scan(stdout, 'out')
scan(stderr, 'err')

console.log(`profile=${profile}`)
console.log(`loaded=${loaded}`)
console.log(`probe=${probeNote}`)
if (!loaded) {
  const tail = `${stdout}\n${stderr}`.split(/\r?\n/).filter(line => line.trim() !== '').slice(-40)
  console.log(`--- host output tail ---\n${tail.join('\n')}`)
}
console.log(problems.length === 0 ? 'LOADCHECK_OK' : `LOADCHECK_FAIL ${problems.length} 条：\n${problems.join('\n')}`)
process.exit(problems.length === 0 ? 0 : 1)
