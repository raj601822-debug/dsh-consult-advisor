import test from 'node:test'
import assert from 'node:assert/strict'

import { requestAdvisor } from '../src/advisor-client.js'

const GOOD = JSON.stringify({
  verdict: 'on_track',
  findings: [],
})

/**
 * 构造一个可控的假 llm 运行时。
 * @param {string[]} outcomes 每次调用的结果序列。
 * @returns {{ctx: object, calls: number}} 假运行时与调用次数。
 */
function makeCtx(outcomes) {
  let calls = 0
  let prepares = 0
  const ctx = {
    llm: {
      async prepareCall(config) {
        prepares += 1
        return {
          config: { ...config },
          async *stream() {
            const outcome = outcomes[Math.min(calls, outcomes.length - 1)]
            calls += 1
            if (outcome === 'rate_limited') {
              yield {
                type: 'finish',
                reason: {
                  kind: 'error',
                  failure: { code: 'TRANSPORT', message: 'Anthropic stream ended without a stop reason' },
                },
              }
              return
            }
            yield { type: 'text-delta', index: 0, text: outcome }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  return { ctx, calls: () => calls, prepares: () => prepares }
}

const REQUEST = {
  provider: 'p',
  model: 'm',
  maxTokens: 768,
  payloadText: 'U1: hi',
  signal: new AbortController().signal,
}

test('上游故障即使可重试也只派发一次', async () => {
  const { ctx, calls, prepares } = makeCtx(['rate_limited', GOOD])
  const result = await requestAdvisor(ctx, REQUEST)
  assert.equal(result.status, 'unavailable')
  assert.equal(result.reason, 'provider_error')
  assert.equal(calls(), 1)
  assert.equal(prepares(), 1)
})

test('持续限流时放弃，返回 provider_error', async () => {
  const { ctx, calls } = makeCtx(['rate_limited'])
  const result = await requestAdvisor(ctx, REQUEST)
  assert.equal(result.status, 'unavailable')
  assert.equal(result.reason, 'provider_error')
  assert.equal(calls(), 1)
})

test('顾问流里出现工具调用直接 invalid_output，未配置也不执行任何工具', async () => {
  let calls = 0
  const result = await requestAdvisor({ llm: { async prepareCall(config) {
    return { config, async *stream(input) {
      calls += 1
      assert.deepEqual(input.tools, [])
      assert.match(input.system, /You cannot read files, run commands, or change anything/)
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', name: 'read' } }
      assert.fail('should stop consuming after the tool call')
    } }
  } } }, REQUEST)
  assert.equal(result.status, 'invalid_output')
  assert.equal(result.reason, 'advisor_emitted_tool_call')
  assert.equal(calls, 1)
})

test('非限流类失败不重试', async () => {
  const { ctx, calls } = makeCtx(['{"verdict":"x"}'])
  const result = await requestAdvisor(ctx, REQUEST)
  assert.equal(result.status, 'ok')
  assert.equal(calls(), 1)
})
