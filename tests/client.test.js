import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

import { buildClientSource } from '../scripts/build-client.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = path.resolve(HERE, '../client.js')

/**
 * 加载 client.js 并注入假 React 与假 window.__ModuleLoader__。
 * @param {object} react 假 React 实现。
 * @returns {object} client 模块导出。
 */
function loadClientModule(react, extraGlobals = {}) {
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
    setTimeout,
    window: {
      __ModuleLoader__: {
        load(entry) { loaded = entry },
      },
      location: { origin: 'http://127.0.0.1:3000' },
    },
    ...extraGlobals,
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

  // 设置页同样能读到配置与模型列表（点击「更换模型」展开统一搜索分组选择器）。
  harness.unmount()
  const sectionReg = registrations.find(r => r.meta.name === 'settings.section')
  assert.ok(sectionReg, 'should register settings.section')
  let sectionTree = harness.render(sectionReg.component, {})
  await flush()
  sectionTree = harness.rerender()
  const pickBtn = findNodes(sectionTree, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor')[0]
  assert.ok(pickBtn, 'settings should expose pick-advisor button')
  pickBtn.props.onClick()
  sectionTree = harness.rerender()
  const sectionTexts = collectText(sectionTree)
  assert.ok(sectionTexts.includes('Gemini 4 Hydrogen'), `expected default provider model in settings picker, got ${JSON.stringify(sectionTexts)}`)
  assert.ok(!sectionTexts.includes('没有可用的模型目录。'))
  const sectionTabs = findNodes(sectionTree, n => n.type === 'button' && n.props?.className === 'ca-menuTab')
  const sectionDeepseekTab = sectionTabs.find(b => collectText(b).includes('DeepSeek'))
  sectionDeepseekTab.props.onClick()
  sectionTree = harness.rerender()
  assert.ok(collectText(sectionTree).includes('DeepSeek V4.1'))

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
  assert.ok(collectText(tree).some(t => t.includes('工具结果')))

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

  // 1. 关闭状态下进入设置页，摘要卡应明确显示“已关闭（记住上次：...）”，且推理强度胶囊禁用。
  const sectionReg = registrations.find(r => r.meta.name === 'settings.section')
  let sectionTree = harness.render(sectionReg.component, {})
  await flush()
  sectionTree = harness.rerender()
  assert.ok(collectText(sectionTree).some(t => t.includes('已关闭（记住上次：WorkBuddy Global · Hy4 flash）')))
  const effortOffPills = findNodes(sectionTree, n => n.type === 'button' && n.props?.className === 'ca-menuEffortPill')
  assert.ok(effortOffPills.length >= 2)
  assert.equal(effortOffPills[0].props.disabled, true)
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

  // 思考深度胶囊只列出 Hy4 flash 支持的默认/Low/High（排除策略胶囊）。
  const effortPills = findNodes(menuTree, n => n.type === 'button' && n.props?.className === 'ca-menuEffortPill' && !n.props?.['data-menu-strategy'])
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

test('设置页支持测活按钮、三档策略切换与指定主模型多选', async () => {
  const harness = createReactHarness()
  const probeCalls = []
  let nextProbeResponse = { ok: true, status: 'ok', route: 'custom-gpt/gpt-6.2-sol', durationMs: 1250, replyPreview: 'OK' }
  const fakeFetch = async (url, init) => {
    probeCalls.push({ url, body: JSON.parse(init.body) })
    return {
      ok: true,
      status: 200,
      async json() { return nextProbeResponse },
    }
  }
  const mod = loadClientModule(harness.react, { fetch: fakeFetch })
  const ctx = createCordisLikeCtx()
  const registrations = []
  const formState = {
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    reasoningEffort: 'high',
    strategy: 'minimax',
    scope: 'all',
    mainModels: [],
  }
  const listeners = new Set()
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: { ...formState } }),
      subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
      async mutate(ops) {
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
              { id: 'custom-gpt', name: 'GPT', models: [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }] },
              { id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }] },
            ],
          },
        }
      },
    },
  })
  ctx.provide('remote.session', {})
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  mod.apply(ctx)

  const sectionReg = registrations.find(r => r.meta.name === 'settings.section')
  let tree = harness.render(sectionReg.component, {})
  await flush()
  tree = harness.rerender()

  // 1. 点击「测试应答」成功回显
  const testBtn = findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'test-advisor')[0]
  assert.ok(testBtn)
  testBtn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(probeCalls.length, 1)
  assert.deepEqual(probeCalls[0].body, { provider: 'custom-gpt', model: 'gpt-6.2-sol', reasoningEffort: 'high' })
  const statusNode = findNodes(tree, n => n.props?.['data-probe-status'] === 'ok')[0]
  assert.ok(statusNode)
  assert.ok(collectText(statusNode).join(' ').includes('应答正常'))

  // 2. 测活失败时展示精确报错
  nextProbeResponse = { ok: false, status: 'unavailable', route: 'custom-gpt/gpt-6.2-sol', durationMs: 300, reason: 'provider_error', httpStatus: 401 }
  findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'test-advisor')[0].props.onClick()
  await flush()
  tree = harness.rerender()
  const failNode = findNodes(tree, n => n.props?.['data-probe-status'] === 'fail')[0]
  assert.ok(failNode)
  assert.ok(collectText(failNode).join(' ').includes('401'))

  // 3. 切换策略为「疑难会诊」，再切到「定时巡检」并调整巡检步数
  const brkBtn = findNodes(tree, n => n.type === 'button' && n.props?.['data-strategy'] === 'breakthrough')[0]
  brkBtn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(formState.strategy, 'breakthrough')
  assert.equal(findNodes(tree, n => n.props?.['data-proactive-steps'] === 'true').length, 0)

  const proBtn = findNodes(tree, n => n.type === 'button' && n.props?.['data-strategy'] === 'proactive')[0]
  assert.ok(proBtn, '应有定时巡检按钮')
  proBtn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(formState.strategy, 'proactive')
  assert.equal(findNodes(tree, n => n.props?.['data-proactive-steps'] === 'true').length, 1)

  const step5Btn = findNodes(tree, n => n.type === 'button' && n.props?.['data-step-preset'] === '5')[0]
  step5Btn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(formState.reviewEverySteps, 5)

  // 4. 切换生效范围为「仅指定主模型」并勾选 Gemini 4 Neon
  const selBtn = findNodes(tree, n => n.type === 'button' && n.props?.['data-scope'] === 'selected')[0]
  selBtn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(formState.scope, 'selected')
  const mainPicker = findNodes(tree, n => n.props?.['data-picker'] === 'main-models')[0]
  assert.ok(mainPicker, '首次切到仅指定主模型且列表为空时自动展开主模型选择器')
  const agyTab = findNodes(mainPicker, n => n.type === 'button' && n.props?.className === 'ca-menuTab')
    .find(b => collectText(b).includes('Antigravity'))
  agyTab.props.onClick()
  tree = harness.rerender()
  const neonItem = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuItem')
    .find(b => collectText(b).includes('Gemini 4 Neon'))
  neonItem.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.deepEqual(JSON.parse(JSON.stringify(formState.mainModels)), ['antigravity/gemini-4-neon'])

  // 5. 点击 chip 上的 × 移除已选主模型
  const removeBtn = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-chipRemove')[0]
  removeBtn.props.onClick()
  await flush()
  assert.deepEqual(JSON.parse(JSON.stringify(formState.mainModels)), [])

  harness.unmount()
  ctx.dispose()
})

test('设置页本次运行统计面板支持按需加载、刷新与降级，巡检步数输入钳位正确，且 client.js 与 client-src 同步', async () => {
  // 1. 校验 client.js 与 client-src/ 构建产物逐字节一致
  const diskClient = fs.readFileSync(CLIENT_PATH, 'utf8').replace(/\r\n/g, '\n')
  assert.equal(diskClient, buildClientSource(), 'client.js 必须与 client-src/ 保持同步')

  const harness = createReactHarness()
  const statsCalls = []
  let nextStats = {
    status: 200,
    body: { ok: true, global: { totalCalls: 0, okCalls: 0, failedCalls: 0, proactiveCalls: 0, totalDurationMs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, hasUsage: false, lastRoute: '', lastStatus: '', sessionCount: 0 } },
  }
  const fakeFetch = async (url, init) => {
    statsCalls.push({ url, method: init?.method })
    return {
      ok: nextStats.status >= 200 && nextStats.status < 300,
      status: nextStats.status,
      async json() { return nextStats.body },
    }
  }
  const mod = loadClientModule(harness.react, { fetch: fakeFetch })
  const ctx = createCordisLikeCtx()
  const registrations = []
  const formState = {
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    reasoningEffort: '',
    strategy: 'proactive',
    reviewEverySteps: 10,
    scope: 'all',
    mainModels: [],
  }
  const formListeners = new Set()
  const form = {
    getSnapshot: () => ({ status: 'ready', writable: true, value: { ...formState } }),
    subscribe: fn => { formListeners.add(fn); return () => formListeners.delete(fn) },
    mutate: async ops => {
      for (const op of ops) {
        if (op.op === 'set' && Array.isArray(op.path) && op.path.length === 1) formState[op.path[0]] = op.value
      }
      for (const fn of formListeners) fn()
      return true
    },
  }
  mod.apply(ctx)
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', { get: () => form })
  ctx.provide('remote', { session: { modelCatalog: async () => ({ ok: true, value: { groups: [] } }) } })
  ctx.provide('remote.session', {})
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })

  const sectionReg = registrations.find(r => r.meta.name === 'settings.section')
  let tree = harness.render(sectionReg.component, {})
  await flush()
  tree = harness.rerender()

  // 挂载时不自动发 GET 请求
  assert.equal(statsCalls.length, 0)

  // 点击「查看统计」→ 返回 0 次调用展示空态
  const loadBtn = findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'refresh-stats')[0]
  assert.ok(loadBtn)
  loadBtn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(statsCalls.length, 1)
  assert.ok(statsCalls[0].url.endsWith('/plugins/consult-advisor/stats'))
  assert.ok(findNodes(tree, n => n.props?.['data-stats-status'] === 'empty')[0])

  // 有数据时点击刷新 → 展示 4 格统计卡
  nextStats = {
    status: 200,
    body: {
      ok: true,
      global: {
        totalCalls: 3,
        okCalls: 2,
        failedCalls: 1,
        proactiveCalls: 1,
        totalDurationMs: 45000,
        inputTokens: 4200,
        outputTokens: 680,
        totalTokens: 4880,
        hasUsage: true,
        lastRoute: 'custom-gpt/gpt-6.2-sol',
        lastStatus: 'ok',
        lastVerdict: 'issues_found',
        lastDurationMs: 14200,
        sessionCount: 2,
      },
    },
  }
  findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'refresh-stats')[0].props.onClick()
  await flush()
  tree = harness.rerender()
  const readyGrid = findNodes(tree, n => n.props?.['data-stats-status'] === 'ready')[0]
  assert.ok(readyGrid)
  const gridText = collectText(readyGrid).join(' ')
  assert.ok(gridText.includes('3'))
  assert.ok(gridText.includes('15.0s'))
  assert.ok(gridText.includes('4200 / 680'))
  assert.ok(gridText.includes('custom-gpt/gpt-6.2-sol'))

  // 端点 404 时温和降级
  nextStats = { status: 404, body: {} }
  findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'refresh-stats')[0].props.onClick()
  await flush()
  tree = harness.rerender()
  assert.ok(findNodes(tree, n => n.props?.['data-stats-status'] === 'unavailable')[0])

  // 巡检步数输入边界：0/非法值忽略，150 钳位到 100；切回 minimax 后隐藏步数行
  const stepsInput = findNodes(tree, n => n.type === 'input' && n.props?.className === 'ca-stepsInput')[0]
  assert.ok(stepsInput)
  stepsInput.props.onChange({ target: { value: '0' } })
  stepsInput.props.onChange({ target: { value: 'abc' } })
  await flush()
  assert.equal(formState.reviewEverySteps, 10)
  stepsInput.props.onChange({ target: { value: '150' } })
  await flush()
  tree = harness.rerender()
  assert.equal(formState.reviewEverySteps, 100)

  const minimaxBtn = findNodes(tree, n => n.type === 'button' && n.props?.['data-strategy'] === 'minimax')[0]
  minimaxBtn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(findNodes(tree, n => n.props?.['data-proactive-steps'] === 'true').length, 0)

  harness.unmount()
  ctx.dispose()
})
