import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = path.resolve(HERE, '../client.js')

/**
 * 加载 client.js 并注入假 React 与假 window.__ModuleLoader__。
 * @param {object} react 假 React 实现。
 * @returns {object} client 模块导出。
 */
function loadClientModule(react) {
  let loaded
  const sandbox = {
    console,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    JSON,
    window: {
      __ModuleLoader__: {
        load(entry) { loaded = entry },
      },
    },
  }
  const source = fs.readFileSync(CLIENT_PATH, 'utf8')
  vm.runInNewContext(source, sandbox, { filename: CLIENT_PATH })
  assert.ok(loaded && typeof loaded.factory === 'function', 'client.js should call __ModuleLoader__.load')
  return loaded.factory(specifier => {
    if (specifier === 'react') return react
    throw new Error(`unexpected require: ${specifier}`)
  })
}

/**
 * 忠实模拟 Cordis 的 inject + effect 语义：
 * `effect(fn)` 会立即执行 `fn`，仅把返回值注册为清理闭包。
 * @returns {object} 假 Cordis 上下文与服务注入工具。
 */
function createCordisLikeCtx() {
  const services = new Map()
  const waiters = []
  const disposers = []

  const trySatisfy = waiter => {
    if (waiter.active) return
    if (!waiter.deps.every(dep => services.has(dep))) return
    waiter.active = true
    const scope = {
      effect(fn) {
        const cleanup = fn()
        if (typeof cleanup === 'function') disposers.push(cleanup)
        return cleanup ?? (() => {})
      },
    }
    for (const dep of waiter.deps) {
      const rootKey = dep.split('.')[0]
      if (!(rootKey in scope)) scope[rootKey] = services.get(rootKey) ?? services.get(dep)
    }
    waiter.cb(scope)
  }

  return {
    provide(name, value) {
      services.set(name, value)
      for (const waiter of waiters) trySatisfy(waiter)
    },
    inject(deps, cb) {
      const waiter = { deps, cb, active: false }
      waiters.push(waiter)
      trySatisfy(waiter)
    },
    dispose() {
      for (const cleanup of disposers.splice(0)) cleanup()
    },
  }
}

/**
 * 极简 React hook 驱动器，支持多次 render、useState、useEffect、useSyncExternalStore。
 * @returns {object} React API + 渲染辅助。
 */
function createReactHarness() {
  let currentStates = []
  let currentEffects = []
  let stateCursor = 0
  let effectCursor = 0
  let pendingEffects = []
  let activeSubs = []
  let activeComponent = null
  let activeProps = null

  const createElement = (type, props, ...children) => ({ type, props, children })

  const useState = initial => {
    const idx = stateCursor++
    if (!(idx in currentStates)) currentStates[idx] = initial
    const setState = updater => {
      const prev = currentStates[idx]
      const next = typeof updater === 'function' ? updater(prev) : updater
      if (!Object.is(prev, next)) {
        currentStates[idx] = next
      }
    }
    return [currentStates[idx], setState]
  }

  const useEffect = (fn, deps) => {
    const idx = effectCursor++
    const prev = currentEffects[idx]
    const changed = prev === undefined
      || deps === undefined
      || deps.length !== prev.deps.length
      || deps.some((d, i) => !Object.is(d, prev.deps[i]))
    if (changed) {
      pendingEffects.push(() => {
        prev?.cleanup?.()
        const cleanup = fn()
        currentEffects[idx] = { deps: deps ? [...deps] : undefined, cleanup }
      })
    }
  }

  const useSyncExternalStore = (subscribe, getSnapshot) => {
    const unsub = subscribe(() => {})
    if (typeof unsub === 'function') activeSubs.push(unsub)
    return getSnapshot()
  }

  const render = (Component, props = {}) => {
    activeComponent = Component
    activeProps = props
    for (const unsub of activeSubs.splice(0)) unsub()
    stateCursor = 0
    effectCursor = 0
    pendingEffects = []
    const tree = activeComponent(activeProps)
    for (const run of pendingEffects.splice(0)) run()
    return tree
  }

  return {
    react: { createElement, useState, useEffect, useSyncExternalStore },
    render,
    rerender: () => render(activeComponent, activeProps),
    unmount() {
      for (const unsub of activeSubs.splice(0)) unsub()
      for (const eff of currentEffects) eff?.cleanup?.()
      currentStates = []
      currentEffects = []
      stateCursor = 0
      effectCursor = 0
      activeComponent = null
      activeProps = null
    },
  }
}

function collectText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(collectText)
  return collectText(node.children)
}

function findNodes(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  findNodes(node.children, predicate, out)
  return out
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

test('scope.effect 不会把刚拿到的 form/remote/locale 句柄立即清成 null', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []
  const mutates = []

  ctx.provide('locale', {
    getSnapshot: () => ({ active: 'zh-CN' }),
    subscribe: () => () => {},
  })
  ctx.provide('configForms', {
    get: ns => {
      assert.equal(ns, 'consult-advisor')
      return {
        getSnapshot: () => ({
          status: 'ready',
          writable: true,
          value: {
            enabled: true,
            provider: 'antigravity',
            model: 'gemini-4-hydrogen-medium',
            reasoningEffort: '',
          },
        }),
        subscribe: () => () => {},
        async mutate(ops) {
          mutates.push(ops)
          return true
        },
      }
    },
  })
  ctx.provide('remote', {
    session: {
      async modelCatalog() {
        return {
          ok: true,
          value: {
            groups: [
              {
                id: 'antigravity',
                name: 'Antigravity',
                models: [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }],
              },
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek V4.1' }],
              },
            ],
          },
        }
      },
    },
  })
  ctx.provide('remote.session', {})
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })

  mod.apply(ctx)

  const menuReg = registrations.find(r => r.meta.name === 'conversation.input.model.options')
  assert.ok(menuReg, 'should register conversation.input.model.options')

  let dismissed = 0
  let tree = harness.render(menuReg.component, { locked: false, dismiss: () => { dismissed += 1 } })
  const rowTexts = collectText(tree)
  assert.ok(rowTexts.includes('gemini-4-hydrogen-medium'), `expected current model in caption, got ${JSON.stringify(rowTexts)}`)
  assert.ok(!rowTexts.includes('未开启'), 'should not show 未开启 when enabled=true')

  // 点击展开顾问模型列表。
  const toggleBtn = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuRow')[0]
  toggleBtn.props.onClick()
  tree = harness.rerender()
  await flush()
  tree = harness.rerender()

  const panelTexts = collectText(tree)
  assert.equal(tree.props['data-advisor-open'], 'true', '展开时应打上 data-advisor-open 标记以隐藏上级菜单项')
  assert.ok(panelTexts.includes('顾问设置'))
  assert.ok(panelTexts.includes('Gemini 4 Hydrogen'), `expected default provider model in panel, got ${JSON.stringify(panelTexts)}`)
  assert.ok(!panelTexts.includes('DeepSeek V4.1'), 'other provider models stay hidden until tab switched or searched')
  assert.ok(!panelTexts.includes('没有可用的模型目录。'), 'should not show empty catalog message when catalog has models')
  const switchBtns = findNodes(tree, n => n.type === 'button' && n.props?.role === 'switch')
  assert.equal(switchBtns.length, 1, 'open panel should expose a single switch in header')
  assert.equal(switchBtns[0].props['aria-label'], '关闭顾问')

  // 点击横向来源标签切到 DeepSeek。
  const tabs = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuTab')
  const deepseekTab = tabs.find(b => collectText(b).includes('DeepSeek'))
  assert.ok(deepseekTab, 'DeepSeek horizontal tab should exist')
  deepseekTab.props.onClick()
  tree = harness.rerender()
  assert.ok(collectText(tree).includes('DeepSeek V4.1'))

  // 点击选择第二个模型。
  const modelBtns = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuItem')
  const deepseekBtn = modelBtns.find(b => collectText(b).includes('DeepSeek V4.1'))
  assert.ok(deepseekBtn, 'DeepSeek V4.1 button should exist')
  deepseekBtn.props.onClick()
  await flush()

  assert.equal(mutates.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(mutates[0])), [
    { op: 'set', path: ['provider'], value: 'deepseek' },
    { op: 'set', path: ['model'], value: 'deepseek-chat' },
    { op: 'set', path: ['enabled'], value: true },
  ])
  assert.equal(dismissed, 1)

  // 设置页同样能读到配置与模型列表（先卸载前一个组件槽位，复用同一个 React 运行时）。
  harness.unmount()
  const sectionReg = registrations.find(r => r.meta.name === 'settings.section')
  assert.ok(sectionReg, 'should register settings.section')
  let sectionTree = harness.render(sectionReg.component, {})
  await flush()
  sectionTree = harness.rerender()
  const sectionTexts = collectText(sectionTree)
  assert.ok(sectionTexts.includes('Antigravity · Gemini 4 Hydrogen'), `expected model option in settings, got ${JSON.stringify(sectionTexts)}`)
  assert.ok(sectionTexts.includes('DeepSeek · DeepSeek V4.1'), `expected second model option in settings, got ${JSON.stringify(sectionTexts)}`)
  assert.ok(!sectionTexts.includes('没有可用的模型目录。'))

  harness.unmount()
  ctx.dispose()
})

test('slots 先于 configForms/remote 就绪时，晚到服务仍能驱动模型目录与配置显示', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []

  // 先只提供 slots，其余服务稍后才就绪。
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })

  mod.apply(ctx)

  const menuReg = registrations.find(r => r.meta.name === 'conversation.input.model.options')
  let tree = harness.render(menuReg.component, { locked: false, dismiss: () => {} })

  // 先点开面板（此时 remote 还没就绪）。
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuRow')[0].props.onClick()
  tree = harness.rerender()
  assert.ok(collectText(tree).includes('读取中…'))

  // 随后 configForms 和 remote 就绪。
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({
        status: 'ready',
        writable: true,
        value: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', reasoningEffort: '' },
      }),
      subscribe: () => () => {},
    }),
  })
  ctx.provide('remote', {
    session: {
      async modelCatalog() {
        return {
          ok: true,
          value: {
            groups: [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }] }],
          },
        }
      },
    },
  })
  ctx.provide('remote.session', {})

  tree = harness.rerender()
  await flush()
  tree = harness.rerender()

  const texts = collectText(tree)
  assert.ok(texts.includes('Gemini 4 Hydrogen'), `expected model after late remote arrival, got ${JSON.stringify(texts)}`)
  assert.ok(!texts.includes('没有可用的模型目录。'))
  harness.unmount()
  ctx.dispose()
})

test('modelCatalog 返回错误时显示读取失败而非空目录', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []

  ctx.provide('remote', {
    session: {
      async modelCatalog() {
        return { ok: false, error: { code: 'INTERNAL', message: 'boom' } }
      },
    },
  })
  ctx.provide('remote.session', {})
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })

  mod.apply(ctx)

  const menuReg = registrations.find(r => r.meta.name === 'conversation.input.model.options')
  let tree = harness.render(menuReg.component, { locked: false, dismiss: () => {} })
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuRow')[0].props.onClick()
  tree = harness.rerender()
  await flush()
  tree = harness.rerender()

  const texts = collectText(tree)
  assert.ok(texts.includes('读取模型目录失败。'), `expected failure message, got ${JSON.stringify(texts)}`)
  assert.ok(!texts.includes('没有可用的模型目录。'))
  harness.unmount()
  ctx.dispose()
})

test('模型菜单在未开启时展开展示一次性提示，子代理会话中隐藏', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []

  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({
        status: 'ready',
        writable: true,
        value: { enabled: false, provider: '', model: '', reasoningEffort: '' },
      }),
      subscribe: () => () => {},
    }),
  })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })

  mod.apply(ctx)
  const menuReg = registrations.find(r => r.meta.name === 'conversation.input.model.options')

  // 子代理会话返回 null。
  const subTree = harness.render(menuReg.component, {
    locked: false,
    dismiss: () => {},
    useSession: sel => sel({ subagent: { id: 'child-1' } }),
  })
  assert.equal(subTree, null)
  harness.unmount()

  // 顶层会话未开启时展开应看到提示文字。
  let tree = harness.render(menuReg.component, {
    locked: false,
    dismiss: () => {},
    useSession: sel => sel({ subagent: null }),
  })
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuRow')[0].props.onClick()
  tree = harness.rerender()
  assert.ok(collectText(tree).some(t => t.includes('完整对话')))

  harness.unmount()
  ctx.dispose()
})

test('模型菜单支持按提供方分组、搜索过滤、选择思考深度，且关闭态与设置页同步', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []
  const mutates = []

  const formState = {
    enabled: false,
    provider: 'workbuddy',
    model: 'hy4flash-free',
    reasoningEffort: 'high',
  }
  const listeners = new Set()
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: { ...formState } }),
      subscribe: fn => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      async mutate(ops) {
        mutates.push(ops)
        for (const op of ops) formState[op.path[0]] = op.value
        listeners.forEach(fn => fn())
        return true
      },
    }),
  })
  ctx.provide('remote', {
    session: {
      async modelCatalog() {
        return {
          ok: true,
          value: {
            groups: [
              {
                id: 'workbuddy',
                name: 'WorkBuddy Global',
                models: [
                  {
                    id: 'hy4flash-free',
                    name: 'Hy4 flash',
                    reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] },
                  },
                  { id: 'minimax-m4', name: 'MiniMax-M4' },
                  { id: 'glm-5.4', name: 'GLM-5.4' },
                ],
              },
              {
                id: 'antigravity',
                name: 'Antigravity',
                models: [
                  { id: 'gemini-4-hydrogen', name: 'Gemini-4-Hydrogen' },
                  { id: 'gemini-4-argon', name: 'Gemini-4-Argon' },
                ],
              },
            ],
          },
        }
      },
    },
  })
  ctx.provide('remote.session', {})
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })

  mod.apply(ctx)

  // 1. 关闭状态下进入设置页，下拉框应明确显示“未开启（上次：...）”，且推理强度禁用。
  const sectionReg = registrations.find(r => r.meta.name === 'settings.section')
  let sectionTree = harness.render(sectionReg.component, {})
  await flush()
  sectionTree = harness.rerender()
  const selectsOff = findNodes(sectionTree, n => n.type === 'select')
  assert.equal(selectsOff[0].props.value, '__off__')
  assert.ok(collectText(selectsOff[0]).some(t => t.includes('未开启（WorkBuddy Global · Hy4 flash）')))
  assert.equal(selectsOff[1].props.value, '__off__')
  assert.equal(selectsOff[1].props.disabled, true)
  harness.unmount()

  // 2. 在模型菜单开启并选择思考深度、搜索模型。
  formState.enabled = true
  const menuReg = registrations.find(r => r.meta.name === 'conversation.input.model.options')
  let menuTree = harness.render(menuReg.component, { locked: false, dismiss: () => {} })
  await flush()
  findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuRow')[0].props.onClick()
  menuTree = harness.rerender()
  await flush()
  menuTree = harness.rerender()

  // 展开后顶部显示“顾问设置”，且默认只展开当前来源（WorkBuddy Global）的模型，横向标签含 Antigravity 与全部。
  assert.ok(collectText(menuTree).includes('顾问设置'))
  assert.equal(findNodes(menuTree, n => n.props?.className === 'ca-menuList').length, 1)
  const tabs = findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuTab')
  assert.deepEqual(tabs.map(tab => collectText(tab)[0]), ['WorkBuddy Global', 'Antigravity', '全部'])
  assert.ok(collectText(menuTree).includes('MiniMax-M4'))
  assert.ok(!collectText(menuTree).includes('Gemini-4-Argon'), '未切标签前不把其他来源铺开拉长列表')

  // 点击 Antigravity 横向标签，切到 Antigravity 模型列表。
  tabs[1].props.onClick()
  menuTree = harness.rerender()
  assert.ok(collectText(menuTree).includes('Gemini-4-Argon'))
  assert.ok(!collectText(menuTree).includes('MiniMax-M4'))

  // 横向标签条通过原生非被动 wheel 监听与左右步进按钮横向滑动。
  const tabBar = findNodes(menuTree, n => n.props?.className === 'ca-menuTabs')[0]
  const domListeners = new Map()
  const fakeScrollEl = {
    scrollWidth: 400,
    clientWidth: 200,
    scrollLeft: 10,
    addEventListener(type, fn, opts) {
      domListeners.set(type, { fn, opts })
    },
  }
  tabBar.props.ref(fakeScrollEl)
  assert.equal(domListeners.get('wheel').opts.passive, false)
  let prevented = false
  let stopped = false
  domListeners.get('wheel').fn({
    deltaX: 0,
    deltaY: 45,
    preventDefault: () => { prevented = true },
    stopPropagation: () => { stopped = true },
  })
  assert.equal(fakeScrollEl.scrollLeft, 55)
  assert.equal(prevented, true)
  assert.equal(stopped, true)

  const scrollBtns = findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-scrollBtn')
  assert.ok(scrollBtns.length >= 2)
  const stepTarget = { scrollLeft: 10 }
  scrollBtns.at(-1).props.onClick({
    currentTarget: { parentElement: { querySelector: () => stepTarget } },
  })
  assert.equal(stepTarget.scrollLeft, 130)

  // 切回 WorkBuddy Global 或直接搜全局。
  tabs[0].props.onClick()
  menuTree = harness.rerender()

  // 思考深度胶囊只列出 Hy4 flash 支持的默认/Low/High。
  const effortPills = findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuEffortPill')
  assert.deepEqual(effortPills.map(p => collectText(p)[0]), ['默认', 'Low', 'High'])
  effortPills[1].props.onClick()
  await flush()
  menuTree = harness.rerender()
  assert.equal(formState.reasoningEffort, 'low')

  // 搜索框过滤模型。
  const searchInput = findNodes(menuTree, n => n.type === 'input' && n.props?.className === 'ca-menuSearch')[0]
  assert.ok(searchInput, '超过 4 个模型时应渲染搜索框')
  searchInput.props.onChange({ target: { value: 'argon' } })
  menuTree = harness.rerender()
  const filteredBtns = findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuItem')
  assert.ok(filteredBtns.some(b => collectText(b).includes('Gemini-4-Argon')))
  assert.ok(!filteredBtns.some(b => collectText(b).includes('MiniMax-M4')))

  // 面板顶部开关切换关闭，只写 enabled=false，保留上次模型供后续恢复。
  const headerSwitch = findNodes(menuTree, n => n.type === 'button' && n.props?.role === 'switch')[0]
  assert.equal(headerSwitch.props['aria-checked'], true)
  headerSwitch.props.onClick()
  await flush()
  assert.equal(formState.enabled, false)
  assert.equal(formState.model, 'hy4flash-free')

  // 搜索清除按钮也能清回空串。
  const clearBtn = findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuSearchClear')[0]
  assert.ok(clearBtn)
  clearBtn.props.onClick()
  menuTree = harness.rerender()
  assert.equal(findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuSearchClear').length, 0)

  // 收起回到主菜单一级行后，右侧开关仍可直接一键开启，不需再点进二级面板。
  findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuRow')[0].props.onClick()
  menuTree = harness.rerender()
  assert.equal(menuTree.props['data-advisor-open'], 'false')
  const rootSwitch = findNodes(menuTree, n => n.type === 'button' && n.props?.role === 'switch')[0]
  assert.ok(rootSwitch)
  assert.equal(rootSwitch.props['aria-checked'], false)
  rootSwitch.props.onClick()
  await flush()
  assert.equal(formState.enabled, true)

  harness.unmount()
  ctx.dispose()
})
