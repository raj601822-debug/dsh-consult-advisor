/**
 * 顾问路由连通性测活（供设置页「测试应答」按钮与 `/advisor test` 共用）。
 *
 * 复用真实 `requestAdvisor` 路由（含 antigravity 单次派发与零工具契约观测），
 * 发一条极短探活提示词，返回通/不通、耗时、简短回显或稳定错误码。
 */

import { requestAdvisor } from './advisor-client.js'
import { makePhaseSignal } from './runtime.js'

/** 测活 HTTP 路由路径。 */
export const PROBE_ROUTE_PATH = '/plugins/consult-advisor/test'

/** 轻量统计 HTTP 路由路径（只读元数据，绝不返回正文）。 */
export const STATS_ROUTE_PATH = '/plugins/consult-advisor/stats'

/** 测活默认超时（毫秒）。 */
export const DEFAULT_PROBE_TIMEOUT_MS = 45_000

/** 测活请求体上限（字节）。 */
const MAX_BODY_BYTES = 8192

/**
 * 发一次真实极短探活请求，验证顾问模型能否正常应答。
 * @param {object} ctx 宿主上下文（需要 ctx.llm）。
 * @param {{
 *   provider: string,
 *   model: string,
 *   reasoningEffort?: string,
 *   routeContract?: string,
 *   routeTransport?: string,
 *   routeSandbox?: boolean,
 *   timeoutMs?: number,
 *   signal?: AbortSignal,
 * }} options 测活参数。
 * @returns {Promise<{
 *   ok: boolean,
 *   status: string,
 *   route: string,
 *   durationMs: number,
 *   replyPreview?: string,
 *   reason?: string,
 *   code?: string,
 *   httpStatus?: number,
 * }>} 测活结果。
 */
export async function probeAdvisorRoute(ctx, options = {}) {
  const provider = typeof options.provider === 'string' ? options.provider.trim() : ''
  const model = typeof options.model === 'string' ? options.model.trim() : ''
  const reasoningEffort = typeof options.reasoningEffort === 'string' ? options.reasoningEffort.trim() : ''
  const route = provider !== '' && model !== '' ? `${provider}/${model}` : ''

  if (provider === '' || model === '') {
    return {
      ok: false,
      status: 'not_configured',
      route,
      durationMs: 0,
      reason: 'advisor_route_not_configured',
    }
  }
  if (typeof ctx?.llm?.prepareCall !== 'function') {
    return {
      ok: false,
      status: 'unavailable',
      route,
      durationMs: 0,
      reason: 'llm_service_unavailable',
    }
  }

  const timeoutMs = Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_PROBE_TIMEOUT_MS
  const window = makePhaseSignal(options.signal ? [options.signal] : [], timeoutMs, 'probe')
  const startedAt = Date.now()
  try {
    const response = await requestAdvisor(ctx, {
      provider,
      model,
      reasoningEffort,
      maxTokens: 64,
      payloadText: 'Connectivity check from DSH advisor settings. Reply with: OK',
      images: [],
      reviewProfile: 'probe',
      advisorMode: 'probe',
      routeContract: options.routeContract,
      routeTransport: options.routeTransport,
      routeSandbox: options.routeSandbox,
      signal: window.signal,
    })
    const durationMs = Date.now() - startedAt
    if (response.status === 'ok') {
      const replyPreview = String(response.text ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)
      return {
        ok: true,
        status: 'ok',
        route,
        durationMs,
        replyPreview: replyPreview || 'OK',
      }
    }
    const rawCode = response.code ?? response.failure?.code
    const code = typeof rawCode === 'string' && /^[A-Z0-9_]{1,64}$/.test(rawCode) ? rawCode : undefined
    const httpStatus = Number.isInteger(response.failure?.status) ? response.failure.status : undefined
    return {
      ok: false,
      status: response.status,
      route,
      durationMs,
      reason: response.reason ?? 'probe_failed',
      ...(code === undefined ? {} : { code }),
      ...(httpStatus === undefined ? {} : { httpStatus }),
    }
  } catch {
    return {
      ok: false,
      status: window.signal.aborted ? 'timeout' : 'unavailable',
      route,
      durationMs: Date.now() - startedAt,
      reason: window.signal.aborted ? 'probe_timeout' : 'probe_error',
    }
  } finally {
    window.dispose()
  }
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return ''
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target || value === undefined) continue
    const first = Array.isArray(value) ? value[0] : value
    return typeof first === 'string' ? first.trim() : ''
  }
  return ''
}

function isLoopbackHost(host) {
  const bare = host.toLowerCase().replace(/:\d+$/, '')
  return bare === 'localhost' || bare === '127.0.0.1' || bare === '[::1]' || bare === '::1'
}

function rejectIfUntrusted(ctx, req) {
  const connection = typeof ctx?.get === 'function' ? ctx.get('connection') : undefined
  if (typeof connection?.requestRejection === 'function') {
    const rejection = connection.requestRejection({ headers: req.headers ?? {} })
    if (typeof rejection === 'number') return rejection
    if (rejection && typeof rejection === 'object' && typeof rejection.status === 'number') return rejection.status
    return undefined
  }
  if (headerValue(req.headers, 'sec-fetch-site').toLowerCase() === 'cross-site') return 403
  const origin = headerValue(req.headers, 'origin')
  if (origin !== '' && !/^(?:dsh-app|app|vscode-webview):\/\//i.test(origin)) {
    try {
      const parsed = new URL(origin)
      if (!isLoopbackHost(parsed.host)) return 403
    } catch {
      return 403
    }
  }
  return undefined
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', chunk => {
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        const error = new Error('body_too_large')
        error.status = 413
        reject(error)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (raw === '') {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(raw)
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
      } catch {
        const error = new Error('invalid_json')
        error.status = 400
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

/**
 * 在宿主 webServer 上注册测活路由（`POST /plugins/consult-advisor/test`）。
 * 若当前环境没有 webServer，则静默跳过并返回空清理函数。
 * @param {object} ctx 宿主上下文。
 * @param {() => object} readConfig 读取当前归一化配置。
 * @returns {() => void} 清理函数。
 */
export function registerProbeRoute(ctx, readConfig) {
  if (typeof ctx?.inject !== 'function') return () => {}
  let disposed = false
  let disposeRoute
  try {
    ctx.inject(['webServer'], scope => {
      if (disposed) return
      const webServer = scope?.webServer ?? (typeof scope?.get === 'function' ? scope.get('webServer') : undefined)
      if (typeof webServer?.register !== 'function') return
      disposeRoute = webServer.register({
        kind: 'exact',
        path: PROBE_ROUTE_PATH,
        handler: async (req, res) => {
          const rejected = rejectIfUntrusted(ctx, req)
          if (rejected !== undefined) {
            sendJson(res, rejected, { ok: false, status: 'forbidden', reason: 'untrusted_request' })
            return
          }
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, status: 'method_not_allowed', reason: 'post_required' })
            return
          }
          let body
          try {
            body = await readJsonBody(req)
          } catch (error) {
            const status = error?.status ?? 400
            sendJson(res, status, { ok: false, status: 'bad_request', reason: error?.message ?? 'invalid_body' })
            return
          }
          const config = readConfig()
          const provider = typeof body.provider === 'string' && body.provider.trim() !== ''
            ? body.provider.trim()
            : config.provider
          const model = typeof body.model === 'string' && body.model.trim() !== ''
            ? body.model.trim()
            : config.model
          const reasoningEffort = typeof body.reasoningEffort === 'string'
            ? body.reasoningEffort.trim()
            : config.reasoningEffort
          const controller = new AbortController()
          const onClose = () => {
            if (!res.writableEnded) controller.abort(new Error('client_disconnected'))
          }
          req.on?.('close', onClose)
          try {
            const result = await probeAdvisorRoute(ctx, {
              provider,
              model,
              reasoningEffort,
              routeContract: config.routeContract,
              routeTransport: config.routeTransport,
              routeSandbox: config.routeSandbox,
              signal: controller.signal,
            })
            if (!res.writableEnded) sendJson(res, 200, result)
          } finally {
            req.off?.('close', onClose)
          }
        },
      })
    })
  } catch (error) {
    ctx.logger?.warn?.('consult-advisor: 注册测活路由失败：%s', String(error))
  }
  return () => {
    disposed = true
    disposeRoute?.()
    disposeRoute = undefined
  }
}

/**
 * 在宿主 webServer 上注册轻量统计只读路由（`GET /plugins/consult-advisor/stats`）。
 * 仅返回元数据（调用次数、成败、耗时、累计 token 与最近状态），绝不返回任何正文。
 * @param {object} ctx 宿主上下文。
 * @param {{globalStats?: () => object, statsOf?: (sessionId: string) => object|undefined}} runtime 运行时对象。
 * @returns {() => void} 清理函数。
 */
export function registerStatsRoute(ctx, runtime) {
  if (typeof ctx?.inject !== 'function') return () => {}
  let disposed = false
  let disposeRoute
  try {
    ctx.inject(['webServer'], scope => {
      if (disposed) return
      const webServer = scope?.webServer ?? (typeof scope?.get === 'function' ? scope.get('webServer') : undefined)
      if (typeof webServer?.register !== 'function') return
      disposeRoute = webServer.register({
        kind: 'exact',
        path: STATS_ROUTE_PATH,
        handler: async (req, res) => {
          const rejected = rejectIfUntrusted(ctx, req)
          if (rejected !== undefined) {
            sendJson(res, rejected, { ok: false, status: 'forbidden', reason: 'untrusted_request' })
            return
          }
          if (req.method !== 'GET') {
            sendJson(res, 405, { ok: false, status: 'method_not_allowed', reason: 'get_required' })
            return
          }
          let sessionId = ''
          try {
            const parsedUrl = new URL(String(req.url ?? STATS_ROUTE_PATH), 'http://127.0.0.1')
            sessionId = (parsedUrl.searchParams.get('sessionId') ?? '').trim()
          } catch {
            sessionId = ''
          }
          const global = typeof runtime?.globalStats === 'function' ? runtime.globalStats() : null
          const session = sessionId !== '' && typeof runtime?.statsOf === 'function'
            ? runtime.statsOf(sessionId)
            : undefined
          sendJson(res, 200, {
            ok: true,
            global,
            ...(session === undefined ? {} : { session }),
          })
        },
      })
    })
  } catch (error) {
    ctx.logger?.warn?.('consult-advisor: 注册统计路由失败：%s', String(error))
  }
  return () => {
    disposed = true
    disposeRoute?.()
    disposeRoute = undefined
  }
}
