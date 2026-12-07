/**
 * 从会话日志还原每条 arm 记录"顾问调用前"的作者文本。
 *
 * 为什么必须这样做：harness 的 assistantText 是整轮拼接，包含顾问返回后主模型的
 * 复述。用整轮文本判定"作者是否已说"，会把顾问自己的发现误算成作者原创，从而
 * 低估顾问贡献。这里按事件顺序取当前 consult_advisor 调用之前的 assistant/message。
 *
 * 用法：node evaluation/extract-prior-claims.mjs evaluation/results-v2.jsonl evaluation/prior-claims.json
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { join } from 'node:path'
import { homedir } from 'node:os'

const resultsPath = process.argv[2] ?? 'evaluation/results-v2.jsonl'
const outPath = process.argv[3] ?? 'evaluation/prior-claims.json'
const records = readFileSync(resultsPath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))

const SESSIONS_ROOT = join(homedir(), '.dsh', 'sessions')
const WORKSPACE_DIR = '--C-Users-Z-Documents-dsh~987E~95EE-consult-advisor--'

/** 找到某会话的文件并解码为事件数组。 */
function loadSession(sessionId) {
  const dir = join(SESSIONS_ROOT, WORKSPACE_DIR, sessionId)
  if (!existsSync(dir)) return null
  const file = join(dir, 'session.v4.jsonl.zstd')
  if (!existsSync(file)) return null
  const raw = readFileSync(file)
  // The session log is an append-only concatenation of independent zstd frames;
  // one decompress call only returns the first frame, so split on the magic.
  const magic = Buffer.from('28b52ffd', 'hex')
  const offsets = []
  for (let at = raw.indexOf(magic); at !== -1; at = raw.indexOf(magic, at + 1)) offsets.push(at)
  const events = []
  for (let index = 0; index < offsets.length; index += 1) {
    const frame = raw.subarray(offsets[index], offsets[index + 1] ?? raw.length)
    try {
      for (const line of zstdDecompressSync(frame).toString('utf8').split('\n')) {
        if (!line.trim()) continue
        try { events.push(JSON.parse(line)) } catch { /* skip torn tail */ }
      }
    } catch { /* incomplete trailing frame */ }
  }
  return events
}

const textual = blocks => (Array.isArray(blocks) ? blocks : [])
  .filter(b => b?.type === 'text' && typeof b.text === 'string')
  .map(b => b.text).join('\n')

const out = {}
let extracted = 0
const failures = []

for (const record of records) {
  if (!record.arm) continue
  const events = loadSession(record.sessionId)
  if (events === null) { failures.push(`${record.id}: session log absent`); continue }

  const flat = events.flatMap(frame => {
    if (frame.method === 'session.event' && frame.params?.event) return [frame.params.event]
    if (frame.type && frame.seq !== undefined) return [frame]
    return []
  }).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))

  const call = flat.find(e => e.type === 'tool/call' && e.data?.name === 'consult_advisor')
  if (call === undefined) { failures.push(`${record.id}: no consult_advisor call`); continue }

  const prior = flat
    .filter(e => e.type === 'assistant/message' && (e.seq ?? 0) < (call.seq ?? 0))
    .map(e => textual(e.data?.message?.content))
    .filter(Boolean)
    .join('\n\n')

  const after = flat
    .filter(e => e.type === 'assistant/message' && (e.seq ?? 0) > (call.seq ?? 0))
    .map(e => textual(e.data?.message?.content))
    .filter(Boolean)
    .join('\n\n')

  out[record.id] = { prior, after, priorChars: prior.length, afterChars: after.length }
  extracted += 1
}

writeFileSync(outPath, JSON.stringify(out, null, 2))
console.log(`extracted ${extracted} arm records -> ${outPath}`)
for (const failure of failures) console.log(`  [miss] ${failure}`)