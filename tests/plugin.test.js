import test from 'node:test'
import assert from 'node:assert/strict'

import { Config, apply, inject, name } from '../index.js'
import { isPilotPreset, normalizeConfig } from '../src/config.js'
import { advisorBrevityHint, buildAdvisorPolicy } from '../src/policy.js'

/**
 * 造一个假宿主上下文：记录注册了什么，并支持可选的 settings / commands。
 * @param {{settings?: object, commands?: boolean}} [options] 开关。
 * @returns {object} 假上下文。
 */
function fakeCtx(options = {}) {
  const registered = { tools: [], sections: [], listeners: [], commands: [], effects: [] }
  const services = {}
  if (options.commands !== false) {
    services.commands = {
      register(definition) {
        registered.commands.push(definition)
        return () => {}
      },
    }
  }
  if (options.settings !== undefined) services.settings = options.settings
  return {
    registered,
    get: serviceName => services[serviceName],
    tools: {
      register(definition, opts) {
        registered.tools.push({ definition, options: opts })
        return () => {}
      },
    },
    commands: services.commands,
    systemPrompt: {
      section(section) {
        registered.sections.push(section)
        return () => {}
      },
    },
    on(event, listener) {
      registered.listeners.push({ event, listener })
      return () => {}
    },
    logger: { info() {}, warn() {}, error() {} },
  }
}

const ENABLED = {
  enabled: true,
  pilotPreset: 'pilot',
  provider: 'antigravity',
  model: 'gemini-4-hydrogen-medium',
  routeTransport: 'cli',
}

test('插件导出名字与依赖', () => {
  assert.equal(name, 'consult-advisor')
  assert.deepEqual([...inject], ['tools', 'llm', 'userQuestions', 'systemPrompt', 'commands'])
})

test('设置表单只暴露四个活配置字段', () => {
  const json = JSON.stringify(Config.toJSON())
  for (const field of ['enabled', 'provider', 'model', 'reasoningEffort']) {
    assert.ok(json.includes(`"${field}"`), `缺少字段 ${field}`)
  }
  // 运行限额不进表单：它们由 profile patch 调，不走 UI 保存路径。
  assert.ok(!json.includes('maxEvents'))
  assert.ok(!json.includes('confirmBeforeSend'))
})

test('关闭时不注册提示词，工具仍注册但 when 拒绝', () => {
  const ctx = fakeCtx()
  apply(ctx, { enabled: false, provider: 'p', model: 'm' })
  assert.equal(ctx.registered.sections.length, 0, '关掉后提示词整段消失')
  assert.equal(ctx.registered.tools.length, 1, '工具要注册，开关一开立刻可用')
  const { options } = ctx.registered.tools[0]
  const agent = { session: { header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } }
  assert.equal(options.when({ agent }), false, '关闭时不可见')
})

test('启用后注册工具、提示词与 /advisor 命令', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  assert.equal(ctx.registered.tools.length, 1)
  assert.equal(ctx.registered.sections.length, 1)
  assert.equal(ctx.registered.sections[0].name, 'consult-advisor')
  assert.equal(ctx.registered.commands.length, 1)
  assert.equal(ctx.registered.commands[0].name, 'advisor')
})

test('工具可见性：preset、原生顶层、开关三者都要满足', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const { definition, options } = ctx.registered.tools[0]
  assert.equal(definition.name, 'consult_advisor')
  const pilot = { session: { header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } }
  const other = { session: { header: { agentPreset: 'other' } } }
  const sub = { session: { header: { agentPreset: 'pilot', origin: 'subagent' } } }
  assert.equal(options.when({ agent: pilot }), true)
  assert.equal(options.when({ agent: other }), false)
  assert.equal(options.when({ agent: sub }), false)
})

test('pilotPreset 为空串表示不按 preset 筛选', () => {
  const { config } = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: '' })
  assert.equal(isPilotPreset('standard', config), true)
  assert.equal(isPilotPreset(undefined, config), true)
})

test('pilotPreset 非空时只匹配该 preset', () => {
  const { config } = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: 'standard' })
  assert.equal(isPilotPreset('standard', config), true)
  assert.equal(isPilotPreset('other', config), false)
  assert.equal(isPilotPreset(undefined, config), false)
})

test('提示词说明何时咨询，且没有触发词', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const text = ctx.registered.sections[0].text
  assert.ok(text.includes('Before acting'))
  assert.ok(text.includes('When stuck'))
  assert.ok(text.includes('Before changing approach'))
  assert.ok(text.includes('believe the task is done'))
  assert.ok(!text.includes('【请顾问】'))
  assert.ok(!text.includes('trigger marker'))
  assert.ok(!text.includes('MUST call the tool'))
})

test('工具参数 schema 是可直接投影的 JSON Schema', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const { definition } = ctx.registered.tools[0]
  assert.equal(definition.parameters.type, 'object')
  assert.deepEqual(definition.parameters.properties.phase.enum, ['plan', 'stuck', 'pivot', 'final'])
  assert.equal(definition.parameters.required, undefined)
  assert.equal(definition.output.schema.type, 'object')
  assert.deepEqual(definition.output.schema.additionalProperties, false)
})

test('volatile 引用配置也能读（设置页写进来的形态）', () => {
  const ref = value => ({ get: () => value })
  const { config, ok } = normalizeConfig({
    enabled: ref(true),
    provider: ref('antigravity'),
    model: ref('gemini-4-hydrogen-medium'),
    pilotPreset: ref('standard'),
    confirmBeforeSend: ref(false),
  })
  assert.equal(ok, true)
  assert.equal(config.enabled, true)
  assert.equal(config.provider, 'antigravity')
  assert.equal(config.confirmBeforeSend, false)
})

test('设置页关掉开关后，下一步就不可见（不必重载插件）', () => {
  const enabled = { value: true }
  const agent = { session: { id: 's1', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } }
  const ctx = fakeCtx()
  // volatile 引用的真实形态：宿主把新值写进引用，插件读的时候才取。
  apply(ctx, {
    enabled: { get: () => enabled.value },
    pilotPreset: 'pilot',
    provider: 'antigravity',
    model: 'gemini-4-hydrogen-medium',
    routeTransport: 'cli',
  })
  const when = ctx.registered.tools[0].options.when
  assert.equal(when({ agent }), true)
  assert.equal(ctx.registered.sections.length, 1, '开启时提示词在')
  enabled.value = false
  assert.equal(when({ agent }), false, '关掉后立刻拒绝')
})

test('commands 是硬依赖：声明在 inject 里，不再靠探测', () => {
  // cordis 里 inject 缺服务会拒绝激活，所以这里只断言声明：
  // MiniMax 的 `/advisor` 是三条入口之一，缺它就不算对齐。
  assert.ok([...inject].includes('commands'))
})
test('/advisor 的全局开关写进 settings', async () => {
  const writes = []
  const ctx = fakeCtx({
    settings: {
      async update(ns, patch) {
        writes.push([ns, patch])
      },
    },
  })
  apply(ctx, ENABLED)
  const command = ctx.registered.commands[0]
  const result = await command.handler({ agent: { session: { id: 's1' } }, rawInput: ' off' })
  assert.equal(result.kind, 'success')
  assert.deepEqual(writes, [['consult-advisor', { enabled: false }]])
})

test('设置写失败时 /advisor 报错', async () => {
  const ctx = fakeCtx({ settings: { async update() { throw new Error('read only') } } })
  apply(ctx, ENABLED)
  const command = ctx.registered.commands[0]
  const result = await command.handler({ agent: { session: { id: 's1' } }, rawInput: ' off' })
  assert.equal(result.kind, 'error')
})

test('提示词排在系统尾部以保护前缀缓存，并包含三项行为微调与安全策略预设', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const section = ctx.registered.sections[0]
  assert.ok(section.order >= 10300, '应排在部署后缀之后，开关时不击穿前缀缓存')
  assert.ok(section.text.includes('Simply reading files'))
  assert.ok(section.text.includes('passing your own checks'))
  assert.ok(section.text.includes('reconcile'))
  assert.ok(buildAdvisorPolicy('security').includes('Trust boundaries'))
  assert.ok(advisorBrevityHint(768).includes('under 246 words'))
})

