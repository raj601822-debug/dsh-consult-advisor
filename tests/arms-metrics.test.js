import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { writeDiag } from '../src/diag.js'
import { advisorOutcome, classifyFailure, parseDiagLines, summarize } from '../evaluation/arms-metrics.mjs'

function frame(sessionId, event) {
  return { method: 'session.event', params: { sessionId, event } }
}

test('advisorOutcome 识别散文 tool/result 为成功送达，并拆出契约丢弃与闸门拦截', () => {
  const sid = 's-tool'
  const notifications = [
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c1' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c1' },
          content: [{ type: 'text', text: '[advisor — antigravity/gemini-4-neon · 12s]\n\n1. Check cache key.' }],
        },
      },
    }),
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c2' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c2' },
          content: [{ type: 'text', text: JSON.stringify({ status: 'unavailable', reason: 'route_redispatched' }) }],
        },
      },
    }),
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c3' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c3' },
          content: [{ type: 'text', text: JSON.stringify({ status: 'blocked_content', reason: 'conversation_contains_sensitive_content' }) }],
        },
      },
    }),
  ]
  const diag = [
    '2026-12-09T10:00:00Z usage {"route":"antigravity/gemini-4-neon","verdict":"issues_found","usage":{"inputTokens":100,"outputTokens":20,"totalTokens":120}}',
  ].join('\n')

  const out = advisorOutcome(notifications, sid, diag)
  assert.equal(out.initiated, 3)
  assert.equal(out.delivered, 1)
  assert.equal(out.contractDropped, 1)
  assert.equal(out.gateBlocked, 1)
  assert.equal(out.failed, 0)
  assert.equal(out.byChannel.tool.delivered, 1)
  assert.equal(out.usage.totalTokens, 120)
  assert.equal(out.verdict, 'issues_found')
})

test('advisorOutcome 在 proactive 与 finalReview 通道下正确统计（0 工具调用也不再恒为 0）', () => {
  const sid = 's-proactive'
  const notifications = [
    frame(sid, {
      type: 'user/message',
      data: {
        source: { kind: 'plugin:consult-advisor', form: 'notice' },
        content: [{ type: 'text', text: '[Advisor reviewed · proactive check (step 5, antigravity/gemini-4-neon)]\n\nCheck diamond.' }],
      },
    }),
    frame(sid, {
      type: 'user/message',
      data: {
        source: { kind: 'plugin:consult-advisor', form: 'notice' },
        content: [{ type: 'text', text: '<advisor-review>\n<advice>Fix cycle</advice>\n</advisor-review>' }],
      },
    }),
  ]
  const diag = [
    `2026-12-09T10:00:00Z proactive:start {"sessionId":"${sid}","step":5}`,
    `2026-12-09T10:00:01Z proactive:outcome {"sessionId":"${sid}","step":5,"outcome":"advice","usage":{"inputTokens":200,"outputTokens":50,"totalTokens":250}}`,
    `2026-12-09T10:01:00Z proactive:start {"sessionId":"${sid}","step":10}`,
    `2026-12-09T10:01:01Z proactive:outcome {"sessionId":"${sid}","step":10,"outcome":"no_concerns","usage":{"inputTokens":180,"outputTokens":10,"totalTokens":190}}`,
    `2026-12-09T10:02:00Z proactive:start {"sessionId":"${sid}","step":15}`,
    `2026-12-09T10:02:01Z proactive:failed {"sessionId":"${sid}","step":15,"status":"invalid_output","reason":"advisor_used_native_tool"}`,
    `2026-12-09T10:03:00Z final-review:start {"sessionId":"${sid}","turn":1}`,
    `2026-12-09T10:03:01Z final-review:outcome {"sessionId":"${sid}","turn":1,"outcome":"advice","usage":{"inputTokens":300,"outputTokens":40,"totalTokens":340}}`,
    `2026-12-09T10:04:00Z proactive:start {"sessionId":"other-session","step":5}`,
  ].join('\n')

  const out = advisorOutcome(notifications, sid, diag)
  assert.equal(out.byChannel.tool.initiated, 0)
  assert.equal(out.byChannel.proactive.initiated, 3)
  assert.equal(out.byChannel.proactive.delivered, 1)
  assert.equal(out.byChannel.proactive.noConcerns, 1)
  assert.equal(out.byChannel.proactive.contractDropped, 1)
  assert.equal(out.byChannel.finalReview.initiated, 1)
  assert.equal(out.byChannel.finalReview.delivered, 1)
  assert.equal(out.initiated, 4)
  assert.equal(out.delivered, 2)
  assert.equal(out.noConcerns, 1)
  assert.equal(out.contractDropped, 1)
  assert.equal(out.usage.totalTokens, 780)
})

test('classifyFailure 与 parseDiagLines 边界正确，且 summarize 涵盖四臂口径', () => {
  assert.equal(classifyFailure('unavailable', 'route_unobserved'), 'contractDropped')
  assert.equal(classifyFailure('invalid_output', 'advisor_emitted_tool_call'), 'contractDropped')
  assert.equal(classifyFailure('turn_limit', undefined), 'gateBlocked')
  assert.equal(classifyFailure('timeout', 'request_timeout'), 'failed')
  assert.equal(parseDiagLines('bad line\n2026-12-09T00:00:00Z tag {"ok":true}\n').length, 1)

  const summary = summarize([
    {
      task: 'T2',
      arm: 'flash-proactive',
      rep: 1,
      model: 'deepseek-v4.1-flash',
      durationMs: 12000,
      usage: { uncachedInputTokens: 1000, cacheReadTokens: 2000, outputTokens: 500, totalTokens: 3500, calls: 6 },
      costCny: 0.01,
      advisor: { initiated: 2, contractDropped: 0, gateBlocked: 0, failed: 0, delivered: 1, noConcerns: 1 },
      grade: { passed: true, truncated: false },
    },
  ])
  assert.equal(summary.verdict.passRate.flashProactive, 1)
  assert.equal(summary.verdict.advisorCalls.flashProactive, 2)
  assert.equal(summary.verdict.advisorBreakdown.flashProactive.delivered, 1)
  assert.equal(summary.verdict.advisorBreakdown.flashProactive.noConcerns, 1)
  assert.equal(summary.byTask.T2['flash-proactive'].advisor.noConcerns, 1)
})

test('writeDiag 同步落盘：紧接在调用之后立即读取文件即可读到 final-review:outcome', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diag-sync-'))
  const file = join(dir, 'run.diag.log')
  const prevEnabled = process.env.CONSULT_ADVISOR_DIAG
  const prevFile = process.env.CONSULT_ADVISOR_DIAG_FILE
  process.env.CONSULT_ADVISOR_DIAG = '1'
  process.env.CONSULT_ADVISOR_DIAG_FILE = file
  try {
    const sid = 's-sync'
    void writeDiag('final-review:start', { sessionId: sid, turn: 1 })
    void writeDiag('final-review:outcome', {
      sessionId: sid,
      turn: 1,
      outcome: 'no_concerns',
      durationMs: 1200,
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
    })
    // 不 await、不 sleep，直接同步读盘（模拟 turn/end 后立刻采样）
    const diagText = readFileSync(file, 'utf8')
    const out = advisorOutcome([], sid, diagText)
    assert.equal(out.initiated, 1)
    assert.equal(out.noConcerns, 1)
    assert.equal(out.byChannel.finalReview.noConcerns, 1)
    assert.equal(out.usage.totalTokens, 120)
  } finally {
    if (prevEnabled === undefined) delete process.env.CONSULT_ADVISOR_DIAG
    else process.env.CONSULT_ADVISOR_DIAG = prevEnabled
    if (prevFile === undefined) delete process.env.CONSULT_ADVISOR_DIAG_FILE
    else process.env.CONSULT_ADVISOR_DIAG_FILE = prevFile
    rmSync(dir, { recursive: true, force: true })
  }
})
