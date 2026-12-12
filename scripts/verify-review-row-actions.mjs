#!/usr/bin/env node
/**
 * #13 审阅行两个动作（忽略 / 引用到输入框）的**冒烟验证**（不是评测）。
 *
 * 它不调真实模型、不需要真人确认、不产生任何评测数据；它只把这两个动作的每一环
 * 用假宿主跑一遍，让人能当场看到「忽略有没有真的挂到正确的那条建议上、
 * 引用有没有真的进了输入框、有没有自动发出去」。
 *
 * 验证的六件事：
 *   1. 审阅行渲染出「忽略」与「引用到输入框」两个动作；
 *   2. 「忽略」把**关联令牌**（决策 id）回传宿主——请求里**不含建议正文**；
 *   3. 宿主把「用户明说不采纳」写成一条独立的 `kind:'ignore'` 记录（只追加，
 *      不改写推断写出的 `response` 记录）；
 *   4. 「引用到输入框」把建议正文插进输入框，**不自动发送**；
 *   5. 没有决策 id 的行**不显示**「忽略」（不让用户点一个注定挂不上的动作）；
 *   6. 报告口径：用户显式忽略算作未采纳，且与「没观察到信号」分开统计。
 *
 * 用法：node scripts/verify-review-row-actions.mjs
 * 退出码 0 = 全部通过；非 0 = 有环节不符。
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { createInsights } from '../src/insights.js'
import { handleReviewAction, normalizeDecisionId } from '../src/review-action.js'
import { buildFinalReviewMessage } from '../src/final-review.js'
import { createRuntime } from '../src/runtime.js'
import { buildClientSource } from './build-client.mjs'

const results = []

/**
 * 记一条验证结论。
 * @param {string} name 检查项名称。
 * @param {boolean} ok 是否通过。
 * @param {string} detail 细节。
 */
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`)
}

// --- 1：宿主注入的审阅消息带关联令牌（只有 id，没有正文） ---

const adviceText = '请按 report.md 里的数值重写，并压成一句话。'
const message = buildFinalReviewMessage({
  advice: adviceText,
  route: 'antigravity/gemini-4-neon',
  decisionId: 'd-verify01-1',
})

check(
  '关联令牌：注入的审阅消息带 source.decisionId',
  message.source.decisionId === 'd-verify01-1',
  `decisionId=${message.source.decisionId}`,
)
check(
  '关联令牌：令牌本身不含建议正文',
  !JSON.stringify(message.source).includes(adviceText)
    && !message.source.decisionId.includes(adviceText),
)
check(
  '关联令牌：没有决策 id 时不带这个字段',
  buildFinalReviewMessage({ advice: adviceText, route: 'x/y' }).source.decisionId === undefined,
)

// --- 2：决策 id 校验 ---

check(
  '关联令牌校验：只认 d-<base36>-<base36> 形状',
  normalizeDecisionId('d-verify01-1') === 'd-verify01-1'
    && normalizeDecisionId('d-BAD-1') === ''
    && normalizeDecisionId('rm -rf /') === ''
    && normalizeDecisionId('') === '',
)

// --- 3：宿主把「忽略」写成独立的 kind:ignore 记录 ---

const dir = mkdtempSync(join(tmpdir(), 'advisor-verify-review-row-'))
try {
  const file = join(dir, 'decisions.jsonl')
  const insights = createInsights({
    readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
    now: () => 1_700_000_000_000,
  })

  // 先模拟一次已送达的建议（推断会为它登记待确认记录）。
  insights.record({
    sessionId: 'verify-session',
    channel: 'finalReview',
    status: 'ok',
    outcome: 'advice',
    advice: adviceText,
    route: 'antigravity/gemini-4-neon',
  })
  const runtime = createRuntime({ insights })

  const result = handleReviewAction(
    { insights },
    {
      action: 'ignore',
      decisionId: 'd-verify01-1',
      sessionId: 'verify-session',
      route: 'antigravity/gemini-4-neon',
    },
  )
  check('忽略动作：宿主返回 ok', result.ok === true && result.status === 'ok', JSON.stringify(result))

  const raw = readFileSync(file, 'utf8')
  const records = raw.split(/\r?\n/).filter(line => line.trim() !== '').map(line => JSON.parse(line))
  const ignoreRecord = records.find(record => record.kind === 'ignore')
  check(
    '忽略动作：写了一条 kind:ignore 记录（独立于 response）',
    ignoreRecord !== undefined
      && ignoreRecord.decisionId === 'd-verify01-1'
      && ignoreRecord.response === 'none'
      && ignoreRecord.sessionId === 'verify-session',
    JSON.stringify(ignoreRecord),
  )
  check(
    '忽略动作：记录里没有建议正文',
    !raw.includes(adviceText) && !raw.includes('report.md'),
  )
  check(
    '忽略动作：只追加，不改写推断的 response 记录',
    records.filter(record => record.kind === 'response').length === 0,
    `response 记录数=${records.filter(record => record.kind === 'response').length}`,
  )

  // 不支持的 action 必须被拒。
  const bad = handleReviewAction({ insights }, { action: 'delete-everything', decisionId: 'd-verify01-1' })
  check('忽略动作：不支持的动作被拒', bad.ok === false && bad.status === 'unsupported_action')

  // 缺决策 id 必须被拒（不能凭空挂一条）。
  const missing = handleReviewAction({ insights }, { action: 'ignore' })
  check('忽略动作：缺决策 id 被拒', missing.ok === false && missing.status === 'bad_request')

  // 决策日志关着：动作本身仍然成功，但如实回报「没有落盘」。
  const offInsights = createInsights({
    readConfig: () => ({ decisionLogEnabled: false, decisionLogPath: file }),
    now: () => 1_700_000_000_000,
  })
  const off = handleReviewAction(
    { insights: offInsights },
    { action: 'ignore', decisionId: 'd-verify01-1' },
  )
  check(
    '忽略动作：决策日志关着时如实回报未落盘',
    off.ok === true && off.status === 'not_recorded',
    JSON.stringify(off),
  )

  // runtime 转发路径。
  const viaRuntime = runtime.recordAdvisorIgnore({
    sessionId: 'verify-session',
    decisionId: 'd-verify01-1',
    route: 'antigravity/gemini-4-neon',
  })
  check(
    '忽略动作：runtime 转发到观测层并落盘',
    viaRuntime.recorded === true && typeof viaRuntime.id === 'string',
    JSON.stringify(viaRuntime),
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// --- 4：客户端审阅行的两个动作 ---

const clientSource = buildClientSource()

/**
 * 在拼好的客户端源码里跑一段脚本，返回它的返回值。
 * @param {string} body 脚本正文（可访问 clientSrc 与注入的变量）。
 * @param {object} scope 额外注入的作用域变量。
 * @returns {unknown} 脚本返回值。
 */
function runInClient(body, scope = {}) {
  const names = Object.keys(scope)
  const values = names.map(name => scope[name])
  const factory = new Function(
    'clientSrc',
    ...names,
    `${clientSource}\n;return (${body});`,
  )
  return factory(clientSource, ...values)
}

check(
  '客户端：审阅行源码里有「忽略」与「引用到输入框」两个动作',
  clientSource.includes("'data-advisor-review-action': 'ignore'")
    && clientSource.includes("'data-advisor-review-action': 'quote'"),
)
check(
  '客户端：忽略请求只带关联令牌，不带建议正文',
  clientSource.includes("action: 'ignore'")
    && clientSource.includes('decisionId: decisionId')
    && !/action:\s*'ignore'[\s\S]{0,200}advice:/.test(clientSource),
)
check(
  '客户端：引用走宿主 inputActions.insertQuote（不会自动发送）',
  clientSource.includes('inputActions.insertQuote(bodyText)')
    && !clientSource.includes('inputActions.submit('),
)

// --- 5：客户端渲染层面的行为（用真实的客户端源码跑 React 渲染） ---

const harness = await import('../tests/client-harness.mjs').catch(() => null)
if (harness === null) {
  check('客户端：审阅行渲染出两个动作按钮', false, '找不到 tests/client-harness.mjs')
} else {
  const { createReactHarness, loadClientModule, createCordisLikeCtx, findNodes, collectText, flush } = harness

  const rh = createReactHarness()
  const mod = loadClientModule(rh.react)
  const ctx = createCordisLikeCtx()
  const registrations = []
  ctx.provide('locale', {
    getSnapshot: () => ({ active: 'zh-CN' }),
    subscribe: () => () => {},
  })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  ctx.provide('uiConversation', {
    events: { register: () => () => {} },
  })
  mod.apply(ctx)
  const nodeReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  check('客户端：审阅行渲染器已注册', nodeReg !== undefined)

  const reviewNode = {
    key: 'node-rev-1',
    kind: 'advisor-review',
    anchorSeq: 12,
    data: {
      id: 'rev-1',
      seq: 12,
      time: 1_700_000_000_000,
      route: 'antigravity/gemini-4-neon',
      outcome: 'advice',
      summary: 'Advisor final review (route=antigravity/gemini-4-neon, outcome=advice)',
      advice: adviceText,
      decisionId: 'd-verify01-1',
    },
  }

  const quoted = []
  const sent = []
  const inputActions = {
    insertQuote: (text) => { quoted.push(text); return true },
    submit: () => { sent.push('submit'); return true },
  }

  let tree = rh.render(nodeReg.component, { node: reviewNode, inputActions, sessionId: 'verify-session' })
  // 先展开，正文与动作按钮才出现。
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
  tree = rh.rerender()
  const actions = findNodes(tree, n => n.props?.['data-advisor-review-action'] !== undefined)
  check(
    '客户端：展开后出现「忽略」与「引用到输入框」两个按钮',
    actions.length === 2
      && actions.some(n => n.props['data-advisor-review-action'] === 'ignore')
      && actions.some(n => n.props['data-advisor-review-action'] === 'quote'),
    `按钮数=${actions.length}`,
  )

  // 引用：正文进了输入框，且没有发送。
  actions.find(n => n.props['data-advisor-review-action'] === 'quote').props.onClick()
  check(
    '客户端：「引用到输入框」把建议正文插进输入框',
    quoted.length === 1 && quoted[0] === adviceText,
    `quoted=${JSON.stringify(quoted)}`,
  )
  check('客户端：「引用到输入框」不会自动发送', sent.length === 0, `sent=${JSON.stringify(sent)}`)

  // 忽略：请求体只带关联令牌。
  // 单独起一个 harness：上一个用例把「展开」状态留在了 true，
  // 再点一次折叠按钮会把动作区收起来。
  const ih = createReactHarness()
  const posted = []
  const fakeFetch = (url, init) => {
    posted.push({ url: String(url), body: init?.body })
    return Promise.resolve({
      status: 200,
      json: () => Promise.resolve({ ok: true, status: 'ok', id: 'i-1' }),
    })
  }
  const imod = loadClientModule(ih.react, { fetch: fakeFetch })
  const ictx = createCordisLikeCtx()
  const iregistrations = []
  ictx.provide('locale', {
    getSnapshot: () => ({ active: 'zh-CN' }),
    subscribe: () => () => {},
  })
  ictx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { iregistrations.push({ meta, component }); return () => {} },
  })
  ictx.provide('uiConversation', { events: { register: () => () => {} } })
  imod.apply(ictx)
  const inodeReg = iregistrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')

  let itree = ih.render(inodeReg.component, { node: reviewNode, inputActions, sessionId: 'verify-session' })
  findNodes(itree, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
  itree = ih.rerender()
  findNodes(itree, n => n.props?.['data-advisor-review-action'] === 'ignore')[0].props.onClick()
  await flush()
  await flush()
  ih.unmount()
  ictx.dispose()

  const parsed = posted.length === 1 ? JSON.parse(posted[0].body) : null
  check(
    '客户端：「忽略」回传关联令牌（决策 id）',
    parsed !== null && parsed.action === 'ignore' && parsed.decisionId === 'd-verify01-1',
    JSON.stringify(parsed),
  )
  check(
    '客户端：「忽略」请求体不含建议正文',
    parsed !== null && !posted[0].body.includes('report.md'),
  )
  check(
    '客户端：「忽略」打到宿主审阅动作端点',
    posted.length === 1 && posted[0].url.endsWith('/plugins/consult-advisor/review-action'),
    posted[0]?.url,
  )

  // 没有决策 id 的行不显示「忽略」。
  // 同样另起一个 harness：上一个用例的「展开」状态还留在 true。
  const nh = createReactHarness()
  const nmod = loadClientModule(nh.react, { fetch: () => Promise.reject(new Error('not used')) })
  const nctx = createCordisLikeCtx()
  const nregistrations = []
  nctx.provide('locale', {
    getSnapshot: () => ({ active: 'zh-CN' }),
    subscribe: () => () => {},
  })
  nctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { nregistrations.push({ meta, component }); return () => {} },
  })
  nctx.provide('uiConversation', { events: { register: () => () => {} } })
  nmod.apply(nctx)
  const nnodeReg = nregistrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')

  const noToken = { ...reviewNode, data: { ...reviewNode.data, decisionId: '' } }
  let tree4 = nh.render(nnodeReg.component, { node: noToken, inputActions, sessionId: 'verify-session' })
  findNodes(tree4, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
  tree4 = nh.rerender()
  const noTokenActions = findNodes(tree4, n => n.props?.['data-advisor-review-action'] !== undefined)
  check(
    '客户端：没有决策 id 时不显示「忽略」',
    noTokenActions.length === 1
      && noTokenActions[0].props['data-advisor-review-action'] === 'quote',
    `按钮数=${noTokenActions.length}`,
  )
  nh.unmount()
  nctx.dispose()

  rh.unmount()
  ctx.dispose()
}

// --- 6：报告口径 ---

const reportSource = readFileSync(new URL('./report.mjs', import.meta.url), 'utf8')
check(
  '报告：用户显式忽略算作未采纳，并单独统计',
  reportSource.includes("r?.kind === 'ignore'")
    && reportSource.includes('ignoredDecisionIds.has(decision.id)')
    && reportSource.includes('userIgnored'),
)

// --- 汇总 ---

const failedCount = results.filter(item => !item.ok).length
console.log('')
console.log(`#13 冒烟验证：${results.length - failedCount}/${results.length} 项通过`)
if (failedCount > 0) {
  console.log(`未通过 ${failedCount} 项：`)
  for (const item of results.filter(entry => !entry.ok)) console.log(`  - ${item.name}${item.detail ? `（${item.detail}）` : ''}`)
  process.exit(1)
}
