import test from 'node:test'
import assert from 'node:assert/strict'

import {
  applyDynamicChoiceFields,
  applyStaticChoiceFields,
  buildChoiceField,
  formatRouteLabel,
  joinRoute,
  splitRoute,
} from '../src/dsh-go/choice-fields.js'
import { CARD_MAX_BYTES, VIEW_KEY, jsonBytes, toolCard } from '../src/dsh-go/card.js'
import {
  findCatalogLabel,
  flattenCatalogKeys,
  readModelCatalog,
  renderCatalogLines,
} from '../src/dsh-go/model-catalog.js'
import {
  advisorCardView,
  advisorModelPickerData,
  advisorModelPickerView,
  advisorPanelData,
  advisorPanelView,
  advisorStripText,
  advisorStripTone,
  resolveModelForProvider,
} from '../src/dsh-go/views.js'

const CONFIG = { enabled: true, strategy: 'breakthrough', provider: 'qoder', model: 'mmodel_latest' }

test('工具卡：ok 时把建议正文与耗时渲染成视图', () => {
  const view = advisorCardView({}, {
    status: 'ok',
    verdict: 'issues_found',
    advice: '1. Requirements — the merge keeps order.\n2. Risks — check the null input.',
    route: 'qoder/mmodel_latest',
    durationMs: 12300,
    usage: { inputTokens: 22565, outputTokens: 2329 },
  })
  assert.equal(view.type, 'stack')
  assert.ok(view.title.includes('顾问复核'))
  assert.ok(view.title.includes('qoder/mmodel_latest'))
  const texts = view.children.filter(c => c.type === 'text').map(c => c.text)
  assert.ok(texts.some(t => t.includes('Requirements')))
  const row = view.children.find(c => c.type === 'row')
  assert.ok(row)
  const labels = row.children.map(c => c.label)
  assert.deepEqual(labels, ['耗时', '顾问 tokens'])
})

test('工具卡：非 ok 状态给一句原因与底层错误码，AUX_DISABLED 给操作提示', () => {
  const view = advisorCardView({}, { status: 'turn_limit', reason: 'turn_limit', route: 'qoder/mmodel_latest' })
  const texts = view.children.map(c => c.text).join('\n')
  assert.ok(texts.includes('本轮'))
  assert.ok(!texts.includes('Requirements'))
  assert.ok(view.title.includes('本轮限额'))

  const auxView = advisorCardView({}, {
    status: 'unavailable',
    reason: 'provider_error',
    code: 'AUX_DISABLED',
    route: 'antigravity/gemini-4-hydrogen',
  })
  const auxTexts = auxView.children.map(c => c.text).join('\n')
  assert.ok(auxTexts.includes('provider_error (AUX_DISABLED)'))
  assert.ok(auxTexts.includes('allowAuxiliary'))
})

test('工具卡：未知状态不崩，退回通用标题', () => {
  const view = advisorCardView({}, { status: 'weird_status' })
  assert.equal(view.type, 'stack')
  assert.ok(view.children.length > 0)
})

test('工具卡：超长建议被裁剪且标注', () => {
  const long = 'x'.repeat(5000)
  const view = advisorCardView({}, { status: 'ok', advice: long, route: 'qoder/mmodel_latest' })
  const text = view.children.find(c => c.type === 'text').text
  assert.ok(text.length < 5000)
  assert.ok(text.includes('卡片里只显示开头'))
})

test('toolCard：永不抛错，出错与超预算都返回空', () => {
  const throwing = toolCard(() => { throw new Error('boom') })
  assert.deepEqual(throwing({}, {}), {})
  const huge = toolCard(() => ({ type: 'stack', children: [{ type: 'text', text: 'y'.repeat(20000) }] }))
  assert.deepEqual(huge({}, {}), {})
  const ok = toolCard(() => ({ type: 'stack', title: 'x' }))
  assert.equal(ok({}, {})[VIEW_KEY].type, 'stack')
})

test('toolCard：非无损 JSON 被清洗后仍可用', () => {
  const card = toolCard(() => ({ type: 'stack', title: undefined, n: Number.NaN }))({}, {})
  assert.deepEqual(card[VIEW_KEY], { type: 'stack', n: null })
})

test('工具卡：JSON 字节数不超过 8 KiB 预算', () => {
  const card = toolCard(advisorCardView)({}, {
    status: 'ok',
    advice: '建议'.repeat(3000),
    route: 'qoder/mmodel_latest',
    durationMs: 1000,
  })
  assert.ok(jsonBytes(card) <= CARD_MAX_BYTES)
})

test('面板视图：只含聚合数字，不含会话正文', () => {
  const view = advisorPanelView(CONFIG, {
    totalCalls: 3, okCalls: 2, failedCalls: 1, proactiveCalls: 1,
    totalTokens: 22565, mainTotalTokens: 492000, mainCacheReadTokens: 12000,
    mainCredits: 42, totalDurationMs: 33000,
  }, { sessionCount: 2 })
  const kv = view.children.find(c => c.type === 'keyValue')
  assert.ok(kv)
  const flat = JSON.stringify(view)
  assert.ok(!flat.includes('Requirements'))
  assert.ok(flat.includes('qoder/mmodel_latest'))
  assert.ok(flat.includes('疑难会诊'))
})

test('面板数据：字段齐全且不含正文', () => {
  const data = advisorPanelData(CONFIG, { totalCalls: 3, totalTokens: 10 }, { sessionCount: 1 })
  assert.equal(data.enabled, true)
  assert.equal(data.strategy, 'breakthrough')
  assert.equal(data.route, 'qoder/mmodel_latest')
  assert.equal(data.totalCalls, 3)
  assert.equal(data.sessionCount, 1)
  assert.equal(typeof data.mainTokens, 'number')
})

test('面板数据：credits 不出现（宿主不暴露倍率，插件侧也未接线）', () => {
  const data = advisorPanelData(CONFIG, { totalCalls: 1, mainCredits: 42 }, { sessionCount: 1 })
  assert.equal(data.mainCredits, undefined)
  assert.equal('mainCredits' in data, false)
})

test('面板视图：缺数据的数字显示「—」而不是 0', () => {
  const view = advisorPanelView({ enabled: false, strategy: 'minimax', provider: '', model: '' }, undefined, undefined)
  const kv = view.children.find(c => c.type === 'keyValue')
  const flat = JSON.stringify(kv.items)
  assert.ok(flat.includes('—'))
  assert.ok(flat.includes('（未设置）'))
})

test('状态条：开关状态、模型名与调用次数都在 24 字内，未选模型给出 warn', () => {
  const on = advisorStripText(CONFIG, { totalCalls: 3 })
  assert.ok(on.includes('顾问'))
  assert.ok(on.includes('3次'))
  assert.ok([...on].length <= 24)
  const onNoCalls = advisorStripText(CONFIG, undefined)
  assert.ok(onNoCalls.includes('mmodel_latest'))
  assert.ok(onNoCalls.includes('会诊'))
  assert.ok([...onNoCalls].length <= 24)
  const missingModel = advisorStripText({ enabled: true, strategy: 'minimax', provider: '', model: '' }, undefined)
  assert.equal(missingModel, '顾问 未选模型')
  const off = advisorStripText({ enabled: false, strategy: 'minimax' }, undefined)
  assert.ok(off.includes('关'))
  assert.equal(off.length, off.trim().length)
  assert.equal([...off].length <= 24, true)
  assert.equal(advisorStripTone(CONFIG), 'info')
  assert.equal(advisorStripTone({ enabled: true, provider: '', model: '' }), 'warn')
  assert.equal(advisorStripTone({ enabled: false }), 'muted')
})

// ── 宿主模型目录 ──────────────────────────────────────────────────────────

function fakeLlm({ providers, models, failProviders = [] }) {
  return {
    listProviders: () => providers,
    async listModels(provider) {
      if (failProviders.includes(provider)) throw new Error(`no catalog for ${provider}`)
      return models[provider] ?? []
    },
  }
}

const CATALOG_PROVIDERS = [
  { id: 'qoder', name: 'Qoder' },
  { id: 'antigravity', name: 'Antigravity' },
]
const CATALOG_MODELS = {
  qoder: [
    { provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' },
    { provider: 'qoder', id: 'qoder_pro', name: 'Qoder Pro' },
  ],
  antigravity: [
    { provider: 'antigravity', id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
  ],
}

test('模型目录：一个 provider 读失败不影响其余', async () => {
  const ctx = { llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS, failProviders: ['antigravity'] }) }
  const { groups, error } = await readModelCatalog(ctx)
  assert.equal(error, undefined)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].id, 'qoder')
  assert.equal(groups[0].models.length, 2)
  assert.equal(groups[1].id, 'antigravity')
  assert.equal(groups[1].models.length, 0)
})

test('模型目录：没有 llm 服务时返回空目录而不是抛错', async () => {
  const { groups, error } = await readModelCatalog({})
  assert.deepEqual(groups, [])
  assert.equal(error, 'no_llm_service')
})

test('模型目录：ctx.llm getter 抛错（inactive context）时降级而不是崩掉', async () => {
  const ctx = {
    get llm() {
      throw new Error('cannot get required service "llm" in inactive context')
    },
  }
  const { groups, error } = await readModelCatalog(ctx)
  assert.deepEqual(groups, [])
  assert.equal(error, 'llm_service_unavailable')
})

test('模型目录：压平清单与显示名', async () => {
  const { groups } = await readModelCatalog({ llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS }) })
  assert.deepEqual(flattenCatalogKeys(groups), [
    'qoder/mmodel_latest',
    'qoder/qoder_pro',
    'antigravity/gemini-4-neon',
  ])
  assert.deepEqual(findCatalogLabel(groups, 'qoder', 'mmodel_latest'), {
    providerName: 'Qoder',
    name: 'MMODEL Latest',
  })
  assert.equal(findCatalogLabel(groups, 'qoder', 'nope'), undefined)
  const lines = renderCatalogLines(groups)
  assert.ok(lines.some(line => line.includes('Qoder (qoder)')))
  assert.ok(lines.some(line => line.includes('mmodel_latest')))
})

test('模型目录：空目录时给出可读的一行', () => {
  assert.deepEqual(renderCatalogLines([]), ['No advisor model catalog is available in this host.'])
})

// ── 模型选择面板 ──────────────────────────────────────────────────────────

const PICKER_CONFIG = { enabled: true, strategy: 'breakthrough', provider: 'qoder', model: 'mmodel_latest' }

test('模型选择面板：列出 provider 与当前 provider 的模型', () => {
  const groups = [
    { id: 'qoder', name: 'Qoder', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] },
    { id: 'antigravity', name: 'Antigravity', models: [{ provider: 'antigravity', id: 'gemini-4-neon', name: 'Gemini 4 Neon' }] },
  ]
  const view = advisorModelPickerView(PICKER_CONFIG, groups)
  const providerOptions = view.children.find(c => c.id === 'advisor-provider')
  const modelOptions = view.children.find(c => c.id === 'advisor-model')
  assert.ok(providerOptions)
  assert.ok(modelOptions)
  assert.equal(providerOptions.options.length, 2)
  assert.equal(providerOptions.selected, 'qoder')
  // 模型只列当前 provider 的：antigravity 的模型不该出现。
  assert.equal(modelOptions.options.length, 1)
  assert.equal(modelOptions.options[0].value, 'mmodel_latest')
})

test('模型选择面板：provider 未选时只列 provider，不列模型', () => {
  const groups = [
    { id: 'qoder', name: 'Qoder', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] },
  ]
  const view = advisorModelPickerView({ ...PICKER_CONFIG, provider: '', model: '' }, groups)
  assert.ok(view.children.find(c => c.id === 'advisor-provider'))
  assert.equal(view.children.find(c => c.id === 'advisor-model'), undefined)
})

test('模型选择面板：没有目录时给可读的提示', () => {
  const view = advisorModelPickerView(PICKER_CONFIG, [])
  const text = view.children.find(c => c.type === 'text')
  assert.ok(text)
  assert.ok(text.text.includes('模型目录'))
})

test('模型选择面板：数据只带当前路由', () => {
  assert.deepEqual(advisorModelPickerData(PICKER_CONFIG), { provider: 'qoder', model: 'mmodel_latest' })
})

test('换 provider 时 model 必须跟着校正', () => {
  const groups = [
    { id: 'qoder', name: 'Qoder', models: [{ id: 'mmodel_latest' }, { id: 'qoder_pro' }] },
    { id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon' }] },
  ]
  // 同 provider 且 model 仍在目录里 → 保持。
  assert.equal(resolveModelForProvider(groups, 'qoder', 'qoder_pro'), 'qoder_pro')
  // 换 provider → 旧 model 不属于新 provider，退回新 provider 的第一个。
  assert.equal(resolveModelForProvider(groups, 'antigravity', 'qoder_pro'), 'gemini-4-neon')
  // 新 provider 没有模型 → 清空，不留下悬空 model。
  assert.equal(resolveModelForProvider(groups, 'empty', 'qoder_pro'), '')
  assert.equal(resolveModelForProvider(groups, 'qoder', 'unknown'), 'mmodel_latest')
})

const SCHEMASTERY = await import('@deepseek-ai/schemastery')
const Z = SCHEMASTERY.default?.z ?? SCHEMASTERY.z ?? SCHEMASTERY.default

const CHOICE_GROUPS = [
  { id: 'qoder', name: 'Qoder', models: [{ id: 'mmodel_latest' }, { id: 'qoder_pro' }] },
  { id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon' }] },
]

function routeSchema() {
  return Z.object({
    route: Z.string().default('').volatile(),
    provider: Z.string().default('').volatile().hidden(),
    model: Z.string().default('').volatile().hidden(),
  })
}

// volatile 字段在 schema 输出里是引用对象（{ get }），值要从 get() 读。
function valueOf(field) {
  if (field !== null && typeof field === 'object' && typeof field.get === 'function') return field.get()
  return field
}

test('union 字段：当前配置值必须仍然合法（模型下线也不会让插件加载失败）', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'mmodel_latest' }, CHOICE_GROUPS)
  const out = schema({ route: 'qoder/mmodel_latest', provider: 'qoder', model: 'mmodel_latest' })
  assert.equal(valueOf(out.route), 'qoder/mmodel_latest')
  assert.equal(valueOf(out.provider), 'qoder')
  assert.equal(valueOf(out.model), 'mmodel_latest')
})

test('union 字段：空串（未设置）是合法成员', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: '', model: '' }, CHOICE_GROUPS)
  const out = schema({})
  assert.equal(valueOf(out.route), '')
  assert.equal(valueOf(out.provider), '')
  assert.equal(valueOf(out.model), '')
})

test('union 字段：宿主没有模型目录时，当前值依然合法', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'mmodel_latest' }, [])
  const out = schema({ route: 'qoder/mmodel_latest', provider: 'qoder', model: 'mmodel_latest' })
  assert.equal(valueOf(out.route), 'qoder/mmodel_latest')
  assert.equal(valueOf(out.provider), 'qoder')
  assert.equal(valueOf(out.model), 'mmodel_latest')
})

test('union 字段：模型已下线（当前值不在目录里）也仍然合法', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'retired_model' }, CHOICE_GROUPS)
  const out = schema({ route: 'qoder/retired_model', provider: 'qoder', model: 'retired_model' })
  assert.equal(valueOf(out.route), 'qoder/retired_model')
  assert.equal(valueOf(out.model), 'retired_model')
})

test('union 字段：序列化后 route 是 union + const 成员，App 侧才能画成单选择器', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'mmodel_latest' }, CHOICE_GROUPS)
  const graph = schema.toJSON()
  const routeId = graph.refs[graph.uid].dict.route
  const routeNode = graph.refs[routeId]
  assert.equal(routeNode.type, 'union', 'route 该是 union')
  const values = routeNode.list.map(id => graph.refs[id].value)
  assert.deepEqual(values, ['', 'qoder/mmodel_latest', 'qoder/qoder_pro', 'antigravity/gemini-4-neon'])
})

test('静态枚举字段：strategy / scope / reasoningEffort 是 union', () => {
  const schema = Z.object({
    strategy: Z.string().default('minimax').volatile(),
    scope: Z.string().default('all').volatile(),
    reasoningEffort: Z.string().default('').volatile(),
  })
  applyStaticChoiceFields(Z, schema)
  assert.equal(valueOf(schema({ strategy: 'breakthrough' }).strategy), 'breakthrough')
  assert.equal(valueOf(schema({ scope: 'selected' }).scope), 'selected')
  assert.equal(valueOf(schema({ reasoningEffort: '' }).reasoningEffort), '')
  const graph = schema.toJSON()
  const unions = Object.values(graph.refs).filter(node => node.type === 'union')
  assert.ok(unions.length >= 3, '三个枚举字段都该是 union')
  const valuesFor = key => {
    const fieldId = graph.refs[graph.uid].dict[key]
    return graph.refs[fieldId].list.map(id => graph.refs[id].value)
  }
  assert.deepEqual(valuesFor('strategy'), ['minimax', 'breakthrough', 'proactive'])
  assert.deepEqual(valuesFor('scope'), ['all', 'selected'])
  assert.ok(valuesFor('reasoningEffort').includes(''), '推理强度留空有含义，需保留空串默认值')
  const effortField = graph.refs[graph.refs[graph.uid].dict.reasoningEffort]
  const effortEmpty = effortField.list.map(id => graph.refs[id]).find(node => node.value === '')
  assert.equal(effortEmpty.meta.description.zh, '默认')
  assert.equal(effortEmpty.meta.description.en, 'Default')
})

test('组合路由工具：joinRoute / splitRoute / formatRouteLabel 避免 DSH Go 18 字截断陷阱', () => {
  assert.equal(joinRoute('qoder', 'mmodel_latest'), 'qoder/mmodel_latest')
  assert.equal(joinRoute('', 'mmodel_latest'), '')
  assert.deepEqual(splitRoute('openrouter/org/model-v1'), { provider: 'openrouter', model: 'org/model-v1' })
  assert.deepEqual(splitRoute(''), { provider: '', model: '' })

  assert.equal(formatRouteLabel('国模', 'GLM-5.3'), '国模/GLM-5.3')
  assert.equal(formatRouteLabel('Claude（原生）', 'Claude Opus 5'), 'Claude 原生/Opus 5')
  assert.equal(formatRouteLabel('Antigravity', 'Gemini 4 Neon'), undefined, '不把英文 provider 名生硬截断成 Anti/')
  assert.equal(formatRouteLabel('VeryLongProvider', 'DeepSeek-V4.1-Flash-LongName'), undefined)
})

test('apply：原生设置页单字段 route 切换与 provider/model 双向同步，零重扫零冲突', async () => {
  const { apply, Config } = await import('../index.js')
  const listeners = new Map()
  const raw = {
    enabled: { get: () => true },
    route: { get: () => '' },
    provider: { get: () => 'antigravity' },
    model: { get: () => 'gemini-4-neon' },
    reasoningEffort: { get: () => 'high' },
    strategy: { get: () => 'breakthrough' },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }
  let state = { route: '', provider: 'antigravity', model: 'gemini-4-neon' }
  const setVal = (key, val) => {
    state[key] = val
    raw[key] = { get: () => val }
  }
  const calls = []
  let inVolatile = false
  let syncReentrancy = false

  const emitVolatile = paths => {
    inVolatile = true
    try {
      for (const fn of listeners.get('loader/volatile-update') ?? []) fn(paths)
    } finally {
      inVolatile = false
    }
  }

  const settings = {
    invalidate() {},
    async update(ns, patch) {
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      if (inVolatile) syncReentrancy = true
      calls.push({ kind: 'update', ns, patch })
      for (const [k, v] of Object.entries(patch)) setVal(k, v)
      emitVolatile(Object.keys(patch).map(k => [k]))
    },
    async mutate(ns, ops) {
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      if (inVolatile) syncReentrancy = true
      calls.push({ kind: 'mutate', ns, ops })
      for (const op of ops) {
        if (op.op === 'unset' && op.path.length === 1) setVal(op.path[0], '')
        if (op.op === 'set' && op.path.length === 1) setVal(op.path[0], op.value)
      }
      emitVolatile(ops.map(op => op.path))
    },
  }

  let listModelsCalls = 0
  const llm = fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS })
  const countedLlm = {
    listProviders: llm.listProviders,
    async listModels(provider) {
      listModelsCalls += 1
      return llm.listModels(provider)
    },
  }

  const ctx = {
    llm: countedLlm,
    loader: { locate: () => 'include:consult-advisor' },
    fiber: { entry: { id: 'include:consult-advisor', options: { id: 'consult-advisor' } } },
    tools: { register: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' ? settings : undefined),
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    const callsAfterBoot = listModelsCalls
    const g0 = Config.toJSON()
    const rootDict = g0.refs[g0.uid].dict
    assert.equal(g0.refs[rootDict.provider].meta.hidden, true, 'provider 在 DSH Go 表单中应隐藏')
    assert.equal(g0.refs[rootDict.model].meta.hidden, true, 'model 在 DSH Go 表单中应隐藏')
    const routeValues = g0.refs[rootDict.route].list.map(id => g0.refs[id].value)
    assert.deepEqual(routeValues, ['', 'antigravity/gemini-4-neon', 'qoder/mmodel_latest', 'qoder/qoder_pro'])
    assert.equal(state.route, 'antigravity/gemini-4-neon', '启动时已有 provider/model 应同步补齐 route')

    // 1. 模拟用户在 DSH Go 原生页直接点选 route -> qoder/mmodel_latest。
    setVal('route', 'qoder/mmodel_latest')
    emitVolatile([['route']])
    await new Promise(r => setTimeout(r, 20))

    assert.equal(syncReentrancy, false, '不能在 volatile-update 持锁期间同步调用 settings')
    assert.equal(listModelsCalls, callsAfterBoot, '切换 route 不应重扫任何 listModels')
    assert.equal(state.provider, 'qoder')
    assert.equal(state.model, 'mmodel_latest')

    // 2. 模拟从网页端或面板改写 provider/model -> antigravity/gemini-4-neon。
    setVal('provider', 'antigravity')
    setVal('model', 'gemini-4-neon')
    emitVolatile([['provider'], ['model']])
    await new Promise(r => setTimeout(r, 20))

    assert.equal(state.route, 'antigravity/gemini-4-neon', '外部改 provider/model 应反向同步 route')

    // 3. 模拟用户在 DSH Go 把 route 清空成未设置。
    setVal('route', '')
    emitVolatile([['route']])
    await new Promise(r => setTimeout(r, 20))

    assert.equal(state.provider, '')
    assert.equal(state.model, '')
    assert.ok(calls.some(c => c.kind === 'mutate' && c.ops.some(o => o.op === 'unset' && o.path[0] === 'provider')))
  } finally {
    dispose()
  }
})

test('apply：后续注册的 LLM 适配器与凭据就绪后自动刷新 route 目录，且自身 settings 事件不循环', async () => {
  const { apply, Config } = await import('../index.js')
  const listeners = new Map()
  const injectWaiters = new Map()
  const raw = {
    enabled: { get: () => true },
    route: { get: () => '' },
    provider: { get: () => '' },
    model: { get: () => '' },
    reasoningEffort: { get: () => '' },
    strategy: { get: () => 'minimax' },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }

  let providers = [{ id: 'antigravity', name: 'Antigravity' }]
  let credentialsReady = false
  let listModelsCalls = 0
  let invalidateCount = 0

  const emit = (event, ...args) => {
    for (const fn of listeners.get(event) ?? []) fn(...args)
  }

  const settings = {
    invalidate() {
      invalidateCount += 1
      emit('settings/document-updated', 'consult-advisor', invalidateCount)
    },
  }

  const ctx = {
    llm: {
      listProviders: () => providers,
      async listModels(provider) {
        listModelsCalls += 1
        if (provider === 'antigravity') return [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }]
        if (provider === 'custom-sssai') {
          return credentialsReady ? [{ id: 'glm-5.3', name: 'GLM-5.3' }] : []
        }
        if (provider === 'deepseek-official') {
          return [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }]
        }
        return []
      },
    },
    tools: { register: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' ? settings : undefined),
    inject(deps, fn) {
      const key = Array.isArray(deps) ? deps.join(',') : String(deps)
      if (!injectWaiters.has(key)) injectWaiters.set(key, [])
      injectWaiters.get(key).push(fn)
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const routeValuesOf = () => {
    const g = Config.toJSON()
    const routeNode = g.refs[g.refs[g.uid].dict.route]
    return routeNode.list.map(id => g.refs[id].value)
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    assert.deepEqual(routeValuesOf(), ['', 'antigravity/gemini-4-neon'])
    const callsAfterBoot = listModelsCalls

    // 自身 settings/document-updated 不应再次触发重读。
    await new Promise(r => setTimeout(r, 120))
    assert.equal(listModelsCalls, callsAfterBoot, '自身 settings/document-updated 不应触发自激重读')

    // 后续 llm-pi-ai 与 deepseek 注册适配器并发出 llm/adapters-updated（此时凭据尚未就绪）。
    providers = [
      { id: 'antigravity', name: 'Antigravity' },
      { id: 'custom-sssai', name: '国模' },
      { id: 'deepseek-official', name: 'DeepSeek' },
    ]
    emit('llm/adapters-updated')
    await new Promise(r => setTimeout(r, 100))
    assert.deepEqual(routeValuesOf(), ['', 'antigravity/gemini-4-neon', 'deepseek-official/deepseek-chat'])

    // 凭据服务就绪（或凭据更新）后，custom-sssai 露出模型并刷新到 route 下拉。
    credentialsReady = true
    for (const fn of injectWaiters.get('credentials') ?? []) fn(ctx)
    await new Promise(r => setTimeout(r, 80))
    assert.deepEqual(routeValuesOf(), [
      '',
      'antigravity/gemini-4-neon',
      'custom-sssai/glm-5.3',
      'deepseek-official/deepseek-chat',
    ])
  } finally {
    dispose()
  }
})

test('buildChoiceField：候选去重且保序，空串是合法成员', () => {
  const field = buildChoiceField(Z, ['b', 'a', 'b'], 'current', '')
  const graph = field.toJSON()
  const unionNode = Object.values(graph.refs).find(node => node.type === 'union')
  const values = unionNode.list.map(id => graph.refs[id].value)
  assert.deepEqual(values, ['', 'current', 'b', 'a'])
})

test('选项标签：每个 const 成员自带双语 description（App 靠它显示中文）', () => {
  // App 的 `commonValueLabels` 只认识 low/medium/high 等少数值，
  // minimax / breakthrough / minimal / xhigh 都不在里面 → 必须自己给标签。
  const field = buildChoiceField(Z, [
    { value: 'minimax', zh: '节点把关', en: 'Checkpoint review' },
    { value: 'breakthrough', zh: '疑难会诊', en: 'Hard-case consultation' },
  ], '', 'minimax')
  const graph = field.toJSON()
  const unionNode = Object.values(graph.refs).find(node => node.type === 'union')
  const members = unionNode.list.map(id => graph.refs[id])
  const byValue = new Map(members.map(node => [node.value, node]))
  assert.equal(byValue.get('minimax').meta.description.zh, '节点把关')
  assert.equal(byValue.get('minimax').meta.description.en, 'Checkpoint review')
  assert.equal(byValue.get('breakthrough').meta.description.zh, '疑难会诊')
  // 空串没有标签：App 自己会显示「未设置」。
  assert.equal(byValue.get('').meta.description, undefined)
})

test('选项顺序：空串（「未设置」）排第一，当前值次之', () => {
  const field = buildChoiceField(Z, ['b', 'a'], 'b', 'minimax')
  const graph = field.toJSON()
  const unionNode = Object.values(graph.refs).find(node => node.type === 'union')
  const values = unionNode.list.map(id => graph.refs[id].value)
  assert.equal(values[0], '', '空串必须是第一个')
  assert.deepEqual(values, ['', 'b', 'minimax', 'a'])
})

test('apply：loader.locate 返回 include:consult-advisor 时仍按 consult-advisor 写入，且启动能从 route 回填 provider/model', async () => {
  const { apply } = await import('../index.js')
  const listeners = new Map()
  let state = { route: 'qoder/qoder_pro', provider: '', model: '' }
  const raw = {
    enabled: { get: () => true },
    route: { get: () => state.route },
    provider: { get: () => state.provider },
    model: { get: () => state.model },
    reasoningEffort: { get: () => 'high' },
    strategy: { get: () => 'minimax' },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }

  let settingsReady = false
  const mutatedNamespaces = []
  const settings = {
    invalidate() {},
    async mutate(ns, ops) {
      mutatedNamespaces.push(ns)
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      for (const op of ops) {
        if (op.op === 'set' && op.path.length === 1) state[op.path[0]] = op.value
        if (op.op === 'unset' && op.path.length === 1) state[op.path[0]] = ''
      }
      for (const fn of listeners.get('loader/volatile-update') ?? []) fn(ops.map(op => op.path))
    },
  }

  const injectWaiters = new Map()
  const ctx = {
    llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS }),
    // 只有 loader.locate 返回带前缀 id，且无 fiber.entry，验证剥前缀回退。
    loader: { locate: () => 'include:consult-advisor' },
    tools: { register: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' && settingsReady ? settings : undefined),
    inject(deps, fn) {
      const key = Array.isArray(deps) ? deps.join(',') : String(deps)
      if (!injectWaiters.has(key)) injectWaiters.set(key, [])
      injectWaiters.get(key).push(fn)
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    // settings 尚未挂载时无法写回；挂载后应按 'consult-advisor' 成功回填 provider/model。
    assert.equal(state.provider, '')
    settingsReady = true
    for (const fn of injectWaiters.get('settings') ?? []) fn(ctx)
    await new Promise(r => setTimeout(r, 30))

    assert.deepEqual(mutatedNamespaces, ['consult-advisor'])
    assert.equal(state.provider, 'qoder')
    assert.equal(state.model, 'qoder_pro')
  } finally {
    dispose()
  }
})

test('apply：raw provider/model 为空时在 DSH Go 选 route 必须真正回写 provider/model 并实时推送状态条', async () => {
  const { apply } = await import('../index.js')
  const listeners = new Map()
  let state = { enabled: true, route: '', provider: '', model: '', reasoningEffort: '', strategy: 'minimax' }
  const raw = {
    enabled: { get: () => state.enabled },
    route: { get: () => state.route },
    provider: { get: () => state.provider },
    model: { get: () => state.model },
    reasoningEffort: { get: () => state.reasoningEffort },
    strategy: { get: () => state.strategy },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }

  const emittedStrips = []
  const refreshedPanels = []
  const panels = new Map()
  const dshGo = {
    strip(_id, fn) {
      fn({ sessionId: 's1' }, payload => emittedStrips.push(payload))
    },
    panel(id, def) {
      panels.set(id, def)
    },
    refresh(id) {
      refreshedPanels.push(id)
    },
  }

  const mutateCalls = []
  const settings = {
    invalidate() {},
    async mutate(ns, ops) {
      mutateCalls.push({ ns, ops })
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      for (const op of ops) {
        if (op.op === 'set' && op.path.length === 1) state[op.path[0]] = op.value
        if (op.op === 'unset' && op.path.length === 1) state[op.path[0]] = ''
      }
      for (const fn of listeners.get('loader/volatile-update') ?? []) fn(ops.map(op => op.path))
    },
  }

  const ctx = {
    llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS }),
    loader: { locate: () => 'include:consult-advisor' },
    fiber: { entry: { id: 'include:consult-advisor', options: { id: 'consult-advisor' } } },
    tools: { register: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' ? settings : undefined),
    inject(deps, fn) {
      if (Array.isArray(deps) && deps.includes('dshGo')) fn({ ...ctx, dshGo })
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    assert.equal(emittedStrips.at(-1)?.text, '顾问 未选模型')
    assert.equal(emittedStrips.at(-1)?.tone, 'warn')

    // 模拟用户在 DSH Go 原生设置页从空值首次选择 route -> qoder/qoder_pro。
    state.route = 'qoder/qoder_pro'
    for (const fn of listeners.get('loader/volatile-update') ?? []) fn([['route']])
    await new Promise(r => setTimeout(r, 30))

    assert.equal(state.provider, 'qoder', '必须真正把 provider 落盘写入，不能被 normalizeConfig 派生值掩盖')
    assert.equal(state.model, 'qoder_pro', '必须真正把 model 落盘写入')
    assert.ok(mutateCalls.length >= 1)
    assert.ok(emittedStrips.at(-1)?.text.includes('qoder_pro'), '状态条应立即刷新显示所选模型')
    assert.equal(emittedStrips.at(-1)?.tone, 'info')

    // 模拟用户在顾问控制面板切换协作模式与推理强度，验证 await 写入并返回 refresh。
    const statsPanel = panels.get('advisor-stats')
    const stRes = await statsPanel.actions['advisor-strategy']({ sessionId: 's1' }, { value: { value: 'breakthrough' } })
    assert.equal(state.strategy, 'breakthrough')
    assert.ok(Array.isArray(stRes) && stRes.some(e => e.type === 'refresh'))
    assert.ok(emittedStrips.at(-1)?.text.includes('会诊'))

    const efRes = await statsPanel.actions['advisor-effort']({ sessionId: 's1' }, { value: { value: 'high' } })
    assert.equal(state.reasoningEffort, 'high')
    assert.ok(Array.isArray(efRes) && efRes.some(e => e.type === 'refresh'))

    const efReset = await statsPanel.actions['advisor-effort']({ sessionId: 's1' }, { value: { value: '__default__' } })
    assert.equal(state.reasoningEffort, '')
    assert.ok(Array.isArray(efReset) && efReset.some(e => e.type === 'refresh'))
    assert.ok(refreshedPanels.includes('advisor-stats'))
  } finally {
    dispose()
  }
})
