/**
 * 载入自检（可指定 profile）：起一个宿主，确认插件注册无报错、无模块解析失败。
 *
 * 用法：node evaluation/profile-loadcheck.mjs [profile]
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

const child = spawn(exe, ['--expose-internals', entry, '--profile', profile], {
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

await new Promise(resolve => setTimeout(resolve, 15000))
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
await new Promise(resolve => setTimeout(resolve, 8000))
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

const loaded = /consult-advisor: 已加载/.test(stdout + stderr)
console.log(`profile=${profile}`)
console.log(`loaded=${loaded}`)
if (!loaded) {
  const tail = `${stdout}\n${stderr}`.split(/\r?\n/).filter(line => line.trim() !== '').slice(-40)
  console.log(`--- host output tail ---\n${tail.join('\n')}`)
}
console.log(problems.length === 0 ? 'LOADCHECK_OK' : `LOADCHECK_FAIL ${problems.length} 条：\n${problems.join('\n')}`)
process.exit(problems.length === 0 && loaded ? 0 : 1)
