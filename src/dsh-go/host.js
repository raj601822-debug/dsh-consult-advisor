/**
 * DSH Go 宿主半侧：把插件的顾问能力接到 dsh-go 的原生插槽上。
 *
 * 关键约束（来自 dsh-go 的原生插件协议，`docs/plugins/`）：
 * - `ctx.dshGo` 只在**装了 dsh-go 桥接**的主机上存在（本机引擎自带，SSH / 中转远程主机一般没有）；
 * - 所以必须用 `ctx.inject(['dshGo'], …)` 挂载，**不能**把 `dshGo` 写进插件顶层 `inject`
 *   （否则没桥接的主机上整个插件起不来），也不能写 `['dshGo?']`（cordis 没有可选依赖语法，
 *   那个回调永远不执行）。
 * - 每个回调有 3 秒窗口；连续 5 次违规整个插件降级成网页版。所以回调里必须自己兜住异常。
 * - 状态条 `emit` 的数据要**每次给全量**，限 4 Hz、限 32 KiB。
 *
 * 隐私边界：这里只推聚合数字，不推会话正文。
 */

import { joinRoute } from './choice-fields.js'
import { readModelCatalog } from './model-catalog.js'
import {
  advisorModelPickerData,
  advisorModelPickerView,
  advisorPanelData,
  advisorPanelView,
  advisorStripText,
  advisorStripTone,
  resolveModelForProvider,
} from './views.js'

/** 状态条轮询间隔（毫秒）。桥接限 4 Hz，这里取 2 秒一次。 */
const STRIP_INTERVAL_MS = 2000

const VALID_STRATEGIES = new Set(['minimax', 'breakthrough', 'proactive'])
const VALID_EFFORTS = new Set(['', 'minimal', 'low', 'medium', 'high', 'xhigh'])
const STRATEGY_NAMES = Object.freeze({
  minimax: '节点把关',
  breakthrough: '疑难会诊',
  proactive: '定时巡检',
})

/**
 * 注册 DSH Go 原生插槽。
 *
 * @param {object} deps 依赖。
 * @param {() => object} deps.readConfig 现读配置（返回归一化配置）。
 * @param {(sessionId: string|undefined) => object|undefined} deps.readStats 读会话统计快照。
 * @param {() => object} deps.readGlobalStats 读全局统计快照。
 * @param {(scope: object) => string} deps.buildStatsText 生成可复制的统计文本。
 * @param {(patch: object) => Promise<boolean>} deps.writeGlobal 写全局配置（volatile 字段）。
 * @param {() => Promise<Array<object>>} deps.readCatalog 读宿主模型目录。
 * @returns {{register: (ctx: object) => () => void, notifyConfigChanged: () => void}} 注册器与即时刷新通知器。
 */
export function createDshGoHost(deps) {
  const { readConfig, readStats, readGlobalStats, buildStatsText, writeGlobal, readCatalog } = deps
  const timers = new Set()
  const stripPushers = new Set()
  const pagingByScope = new Map()
  let activeDshGo = null

  /**
   * 安全地跑一个桥接回调：出错、超时、返回不合格都自己兜住。
   * @param {string} label 回调名（用于日志）。
   * @param {() => unknown} fn 回调体。
   * @returns {unknown} 回调结果；出错时返回 undefined。
   */
  const guard = (label, fn) => {
    try {
      return fn()
    } catch (error) {
      // 桥接对连续违规有降级策略，这里把异常吃掉，只记一次日志。
      // eslint-disable-next-line no-console
      console.warn(`[consult-advisor] dsh-go ${label} failed:`, error)
      return undefined
    }
  }

  /**
   * 把一个定时器登记起来，插件卸载时统一清掉。
   * @param {ReturnType<typeof setInterval>} timer 定时器。
   */
  const track = timer => {
    timers.add(timer)
    return timer
  }

  const scopeKeyOf = scope => (typeof scope?.sessionId === 'string' ? scope.sessionId : '')
  const pagingOf = scope => {
    const key = scopeKeyOf(scope)
    let entry = pagingByScope.get(key)
    if (!entry) {
      entry = { providerPage: 0, modelPage: 0 }
      pagingByScope.set(key, entry)
    }
    return entry
  }

  /** 配置或目录变动后，立即推送全部活跃状态条并通知已打开的面板刷新。 */
  const notifyConfigChanged = () => {
    for (const push of stripPushers) {
      try {
        push()
      } catch {
        // 单个订阅器异常不影响其余订阅。
      }
    }
    try {
      activeDshGo?.refresh?.('advisor-stats')
      activeDshGo?.refresh?.('advisor-model')
    } catch {
      // 桥接未就绪或已释放时忽略。
    }
  }

  const register = function register(ctx) {
    const dshGo = ctx.dshGo
    if (dshGo === undefined || dshGo === null) return () => {}
    activeDshGo = dshGo

    // 模型目录：宿主 ctx.llm 当前支持的 provider/model。
    let catalogSnapshot = []
    let catalogLoaded = false
    const refreshCatalog = async () => {
      if (typeof readCatalog !== 'function') return
      try {
        const result = await readCatalog()
        catalogSnapshot = Array.isArray(result?.groups) ? result.groups : []
        catalogLoaded = true
      } catch (error) {
        console.warn('[consult-advisor] dsh-go model catalog read failed:', error)
      }
    }
    void refreshCatalog()
    const disposeCatalogEvents = [
      ctx.on?.('llm/adapters-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
      ctx.on?.('credentials/reference-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
    ]

    // 状态条：输入框上方一行，对齐桌面端（显示开/关、当前顾问模型、策略或调用次数）；点开进控制面板。
    if (typeof dshGo.strip === 'function') {
      guard('strip', () => {
        dshGo.strip('advisor-status', (scope, emit) => {
          const push = () => {
            const config = readConfig()
            const stats = readStats(scope?.sessionId)
            try {
              emit({ text: advisorStripText(config, stats), tone: advisorStripTone(config) })
            } catch (error) {
              console.warn('[consult-advisor] dsh-go strip emit failed:', error)
            }
          }
          stripPushers.add(push)
          push()
          const timer = track(setInterval(push, STRIP_INTERVAL_MS))
          return () => {
            stripPushers.delete(push)
            clearInterval(timer)
            timers.delete(timer)
          }
        })
      })
    }

    // 面板：顾问控制与统计（开/关、协作模式、推理强度、跳转选模型 + 聚合统计）。
    if (typeof dshGo.panel === 'function') {
      guard('panel', () => {
        dshGo.panel('advisor-stats', {
          view: scope => {
            const config = readConfig()
            const stats = readStats(scope?.sessionId)
            const global = readGlobalStats()
            return advisorPanelView(config, stats, global)
          },
          data: (scope, emit) => {
            const config = readConfig()
            const stats = readStats(scope?.sessionId)
            const global = readGlobalStats()
            try {
              emit(advisorPanelData(config, stats, global))
            } catch (error) {
              console.warn('[consult-advisor] dsh-go panel emit failed:', error)
            }
          },
          actions: {
            'toggle-enabled': async () => {
              const config = readConfig()
              if (!config.enabled && (config.provider === '' || config.model === '')) {
                return [{ type: 'open', page: 'panel:advisor-model' }, { type: 'toast', text: '请先选择顾问模型' }]
              }
              const nextEnabled = !config.enabled
              const ok = await writeGlobal({ enabled: nextEnabled })
              notifyConfigChanged()
              return [
                { type: 'refresh' },
                { type: 'toast', text: ok ? (nextEnabled ? '已开启顾问' : '已关闭顾问') : '保存失败，请重试' },
              ]
            },
            'advisor-strategy': async (_scope, event) => {
              const value = event?.value?.value
              if (typeof value !== 'string' || !VALID_STRATEGIES.has(value)) return undefined
              const ok = await writeGlobal({ strategy: value })
              notifyConfigChanged()
              return [
                { type: 'refresh' },
                { type: 'toast', text: ok ? `协作模式：${STRATEGY_NAMES[value] ?? value}` : '保存失败，请重试' },
              ]
            },
            'advisor-effort': async (_scope, event) => {
              const raw = event?.value?.value
              if (typeof raw !== 'string') return undefined
              const next = raw === '__default__' ? '' : raw
              if (!VALID_EFFORTS.has(next)) return undefined
              const ok = await writeGlobal({ reasoningEffort: next })
              notifyConfigChanged()
              return [
                { type: 'refresh' },
                { type: 'toast', text: ok ? `推理强度：${next || '默认'}` : '保存失败，请重试' },
              ]
            },
            'advisor-final-review': async (_scope, event) => {
              const value = event?.value?.value
              if (value !== 'on' && value !== 'off') return undefined
              const ok = await writeGlobal({ finalReview: value === 'on' })
              notifyConfigChanged()
              return [
                { type: 'refresh' },
                { type: 'toast', text: ok ? `交付前审阅：${value === 'on' ? '开启' : '关闭'}` : '保存失败，请重试' },
              ]
            },
            'open-model-picker': () => ({ open: 'panel:advisor-model' }),
            'copy-stats': scope => {
              const config = readConfig()
              const stats = readStats(scope?.sessionId)
              const global = readGlobalStats()
              const text = buildStatsText({ config, stats, global })
              return { copy: text, toast: '已复制统计' }
            },
          },
        })
      })
    }

    // 面板：顾问模型选择器（全量分页，点选后等待落盘并立即刷新面板与状态条）。
    if (typeof dshGo.panel === 'function') {
      guard('panel:model-picker', () => {
        dshGo.panel('advisor-model', {
          view: async scope => {
            if (!catalogLoaded || catalogSnapshot.length === 0) await refreshCatalog()
            return advisorModelPickerView(readConfig(), catalogSnapshot, pagingOf(scope))
          },
          data: (scope, emit) => {
            try {
              emit(advisorModelPickerData(readConfig()))
            } catch (error) {
              console.warn('[consult-advisor] dsh-go model panel emit failed:', error)
            }
          },
          actions: {
            'advisor-provider': async (scope, event) => {
              const value = event?.value?.value
              if (typeof value !== 'string' || value === '') return undefined
              const paging = pagingOf(scope)
              if (value === '__prov_prev__') {
                paging.providerPage = Math.max(0, paging.providerPage - 1)
                return { refresh: true }
              }
              if (value === '__prov_next__') {
                paging.providerPage += 1
                return { refresh: true }
              }
              if (!catalogLoaded || catalogSnapshot.length === 0) await refreshCatalog()
              const config = readConfig()
              // 换 provider 必须同时把 model 校正到该 provider 的目录里，
              // 否则会留下不属于这个 provider 的 model，路由表认不出来。
              const model = resolveModelForProvider(catalogSnapshot, value, config.model)
              paging.modelPage = 0
              const ok = await writeGlobal({ provider: value, model, route: joinRoute(value, model) })
              notifyConfigChanged()
              return [
                { type: 'refresh' },
                { type: 'refresh', id: 'advisor-stats' },
                { type: 'toast', text: ok ? `顾问服务：${value}` : '保存失败，请重试' },
              ]
            },
            'advisor-model': async (scope, event) => {
              const value = event?.value?.value
              if (typeof value !== 'string' || value === '' || value === '__more__') return undefined
              const paging = pagingOf(scope)
              if (value === '__model_prev__') {
                paging.modelPage = Math.max(0, paging.modelPage - 1)
                return { refresh: true }
              }
              if (value === '__model_next__') {
                paging.modelPage += 1
                return { refresh: true }
              }
              const config = readConfig()
              const route = joinRoute(config.provider, value)
              const ok = await writeGlobal({
                provider: config.provider,
                model: value,
                route,
                enabled: true,
              })
              notifyConfigChanged()
              return [
                { type: 'refresh' },
                { type: 'refresh', id: 'advisor-stats' },
                { type: 'toast', text: ok ? `顾问模型：${value}` : '保存失败，请重试' },
              ]
            },
          },
        })
      })
    }

    // 插件卸载时清掉所有轮询定时器、状态条订阅与事件监听。
    return () => {
      if (activeDshGo === dshGo) activeDshGo = null
      stripPushers.clear()
      pagingByScope.clear()
      for (const dispose of disposeCatalogEvents) dispose?.()
      for (const timer of timers) clearInterval(timer)
      timers.clear()
    }
  }

  return { register, notifyConfigChanged }
}

/**
 * 生成可复制的统计文本（面板的「复制统计」动作）。
 * @param {{config: object, stats: object|undefined, global: object|undefined}} input 输入。
 * @returns {string} 文本。
 */
export function buildStatsText({ config, stats, global }) {
  const s = stats ?? {}
  const g = global ?? {}
  const lines = [
    `顾问：${config.enabled ? '开' : '关'} · ${config.strategy} · ${config.provider}/${config.model}`,
    `本会话调用 ${s.totalCalls ?? 0}（成功 ${s.okCalls ?? 0} / 失败 ${s.failedCalls ?? 0}，巡检 ${s.proactiveCalls ?? 0}）`,
    `顾问 tokens ${s.totalTokens ?? 0}；主模型 tokens ${s.mainTotalTokens ?? 0}；缓存读取 ${s.mainCacheReadTokens ?? 0}`,
    `本次运行覆盖会话数 ${g.sessionCount ?? 0}`,
  ]
  return lines.join('\n')
}
