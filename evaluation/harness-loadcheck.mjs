/**
 * 载入自检：起一个宿主，发一条最小 prompt，确认插件注册无 schema 报错。
 * 用法：node evaluation/harness-loadcheck.mjs
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
const dshHome = process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh')
const entry = `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`
const exe = `${app}\\DeepSeek Harness.exe`

const child = spawn(exe, ['--expose-internals', entry, '--profile', 'advisor-sdk'], {
  cwd: join(dshHome, 'profiles', 'advisor-sdk'),
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_PERMISSION_MODE: 'danger-full-access' },
})

let buffer = ''
const schemaProblems = []
child.stdout.setEncoding('utf8')
child.stderr.setEncoding('utf8')
child.stdout.on('data', chunk => { buffer += chunk })
child.stderr.on('data', chunk => {
  const text = chunk.toString()
  if (/JsonSchemaError|unsupported JSON schema/i.test(text)) schemaProblems.push(text.trim())
})

await new Promise(resolve => setTimeout(resolve, 12000))
try { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
  cwd: process.cwd(), provider: 'custom-sssai', model: 'deepseek-v4.1-flash',
  reasoningEffort: 'medium', capabilities: { userQuestions: true },
} }) + '\n') } catch {}
await new Promise(resolve => setTimeout(resolve, 6000))
try { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'shutdown' }) + '\n') } catch {}
child.kill()

console.log(schemaProblems.length === 0 ? 'LOADCHECK_OK 无 schema 拒绝' : `LOADCHECK_FAIL ${schemaProblems.length} 条：\n${schemaProblems.join('\n')}`)
process.exit(schemaProblems.length === 0 ? 0 : 1)