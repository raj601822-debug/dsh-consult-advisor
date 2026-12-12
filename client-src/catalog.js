// consult-advisor 前端常量、模型目录归一化与宿主端点请求（由 scripts/build-client.mjs 拼入 client.js）。

var NS = 'consult-advisor'
var PROBE_PATH = '/plugins/consult-advisor/test'
var STATS_PATH = '/plugins/consult-advisor/stats'
var REVIEW_ACTION_PATH = '/plugins/consult-advisor/review-action'

function normalizeKey(provider, model) {
  var p = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  var m = typeof model === 'string' ? model.trim() : ''
  return p !== '' && m !== '' ? p + '/' + m : ''
}

function resolveAdvisorRoute(value) {
  var p = value && typeof value.provider === 'string' ? value.provider.trim() : ''
  var m = value && typeof value.model === 'string' ? value.model.trim() : ''
  if (p !== '' && m !== '') return { provider: p, model: m }
  var rawRoute = value && typeof value.route === 'string' ? value.route.trim() : ''
  var slash = rawRoute.indexOf('/')
  if (slash > 0 && slash < rawRoute.length - 1) {
    return {
      provider: p || rawRoute.slice(0, slash).trim(),
      model: m || rawRoute.slice(slash + 1).trim(),
    }
  }
  return { provider: p, model: m }
}

function normalizeStringList(raw) {
  if (!Array.isArray(raw)) return []
  var out = []
  var seen = {}
  for (var i = 0; i < raw.length; i += 1) {
    if (typeof raw[i] !== 'string') continue
    var trimmed = raw[i].trim()
    var slash = trimmed.indexOf('/')
    if (slash <= 0 || slash === trimmed.length - 1) continue
    var key = normalizeKey(trimmed.slice(0, slash), trimmed.slice(slash + 1))
    if (key === '' || seen[key]) continue
    seen[key] = true
    out.push(key)
  }
  return out
}

function formatDurationMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—'
  return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : Math.round(ms) + 'ms'
}

/**
 * 归一化预算上限：0 表示不限；非法值退回 0（不限）。
 * @param {unknown} raw 原始值。
 * @returns {number} 上限。
 */
function normalizeBudgetLimit(raw) {
  var n = typeof raw === 'string' ? Number(raw) : raw
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return 0
  return Math.floor(n)
}

function resolveFetchFn() {
  if (typeof fetch === 'function') return fetch
  if (typeof window !== 'undefined' && typeof window.fetch === 'function') return window.fetch.bind(window)
  return null
}

function resolveHttpOrigin() {
  if (typeof window !== 'undefined' && window.location && typeof window.location.origin === 'string' && window.location.origin !== 'null' && window.location.origin.indexOf('http') === 0) {
    return window.location.origin
  }
  return ''
}

function postProbe(payload) {
  var fetchFn = resolveFetchFn()
  if (!fetchFn) {
    return Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'no_fetch' })
  }
  var init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
  return fetchFn(resolveHttpOrigin() + PROBE_PATH, init).then(function (res) {
    if (!res) return { ok: false, status: 'no_endpoint', reason: 'no_response' }
    if (res.status === 404) return { ok: false, status: 'no_endpoint', reason: 'not_found' }
    return res.json().then(function (data) {
      if (data && typeof data === 'object') return data
      return { ok: res.ok, status: res.ok ? 'ok' : 'unavailable', reason: 'invalid_response' }
    }, function () {
      return { ok: res.ok, status: res.ok ? 'ok' : 'unavailable', reason: 'invalid_json' }
    })
  }, function () {
    return { ok: false, status: 'no_endpoint', reason: 'network_error' }
  })
}

function fetchStats(sessionId) {
  var fetchFn = resolveFetchFn()
  if (!fetchFn) {
    return Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'no_fetch' })
  }
  var query = typeof sessionId === 'string' && sessionId !== ''
    ? ('?sessionId=' + encodeURIComponent(sessionId))
    : ''
  return fetchFn(resolveHttpOrigin() + STATS_PATH + query, { method: 'GET' }).then(function (res) {
    if (!res) return { ok: false, status: 'no_endpoint', reason: 'no_response' }
    if (res.status === 404) return { ok: false, status: 'no_endpoint', reason: 'not_found' }
    return res.json().then(function (data) {
      if (data && typeof data === 'object') return data
      return { ok: false, status: 'unavailable', reason: 'invalid_response' }
    }, function () {
      return { ok: false, status: 'unavailable', reason: 'invalid_json' }
    })
  }, function () {
    return { ok: false, status: 'no_endpoint', reason: 'network_error' }
  })
}

/**
 * 归一化单图体积上限（字节）。
 *
 * 非法值**回落到默认值**（1048576 = 1 MB），不是 0：宿主侧配置归一化用的也是
 * 「非法即回落默认」，两边口径必须一致，否则输入框会显示「没设上限」，
 * 而实际生效的是 1 MB。
 * @param {unknown} raw 原始值。
 * @returns {number} 上限字节数。
 */
function normalizeImageBytes(raw) {
  var n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 1048576
  return Math.floor(n)
}

/**
 * 上报一次审阅行动作（目前只有「忽略」）。
 *
 * 请求体只带**关联令牌**（决策 id）与元数据，**不带建议正文**：
 * 建议正文一个字节都不出浏览器，宿主也只写哈希与计数。
 * @param {{action: string, decisionId: string, sessionId?: string, route?: string}} payload 动作与关联信息。
 * @returns {Promise<{ok: boolean, status: string, reason?: string}>} 结果。
 */
function postReviewAction(payload) {
  var fetchFn = resolveFetchFn()
  if (!fetchFn) {
    return Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'no_fetch' })
  }
  var init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
  return fetchFn(resolveHttpOrigin() + REVIEW_ACTION_PATH, init).then(function (res) {
    if (!res) return { ok: false, status: 'no_endpoint', reason: 'no_response' }
    if (res.status === 404) return { ok: false, status: 'no_endpoint', reason: 'not_found' }
    return res.json().then(function (data) {
      if (data && typeof data === 'object') return data
      return { ok: false, status: 'unavailable', reason: 'invalid_response' }
    }, function () {
      return { ok: false, status: 'unavailable', reason: 'invalid_json' }
    })
  }, function () {
    return { ok: false, status: 'no_endpoint', reason: 'network_error' }
  })
}

function loadCatalogFromRemote(remote) {
  if (remote === null || remote === undefined || remote.session === null || remote.session === undefined || typeof remote.session.modelCatalog !== 'function') {
    return Promise.resolve({ groups: [], error: 'no_remote' })
  }
  return remote.session.modelCatalog().then(function (response) {
    if (response !== undefined && response !== null && response.ok === false) {
      return { groups: [], error: 'catalog_failed' }
    }
    var value = response !== undefined && response !== null && response.ok === true ? response.value : response
    var groups = value !== undefined && value !== null && Array.isArray(value.groups) ? value.groups : []
    return { groups: groups, error: undefined }
  }, function () {
    return { groups: [], error: 'catalog_failed' }
  })
}

function flattenCatalog(groups) {
  var models = []
  for (var index = 0; index < groups.length; index += 1) {
    var group = groups[index]
    if (group === null || typeof group !== 'object' || !Array.isArray(group.models)) continue
    for (var inner = 0; inner < group.models.length; inner += 1) {
      var entry = group.models[inner]
      if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string') continue
      models.push({
        provider: String(group.id),
        providerName: typeof group.name === 'string' ? group.name : String(group.id),
        id: entry.id,
        name: typeof entry.name === 'string' ? entry.name : entry.id,
        reasoning: entry.reasoning,
      })
    }
  }
  return models
}

function findModelLabel(models, provider, modelId) {
  for (var i = 0; i < models.length; i += 1) {
    if (models[i].provider.toLowerCase() === String(provider).toLowerCase() && models[i].id === modelId) {
      return { providerName: models[i].providerName, name: models[i].name }
    }
  }
  return { providerName: provider, name: modelId }
}

function effortsFor(models, provider, model, currentEffort, defaultLabel) {
  var selectedItem = null
  for (var i = 0; i < models.length; i += 1) {
    if (models[i].provider === provider && models[i].id === model) {
      selectedItem = models[i]
      break
    }
  }
  var out = [{ id: '', name: defaultLabel }]
  var seen = { '': true }
  var reasoning = selectedItem !== null ? selectedItem.reasoning : undefined
  if (reasoning !== null && typeof reasoning === 'object' && Array.isArray(reasoning.efforts)) {
    for (var j = 0; j < reasoning.efforts.length; j += 1) {
      var level = reasoning.efforts[j]
      if (level === null || typeof level !== 'object' || typeof level.id !== 'string') continue
      if (seen[level.id]) continue
      seen[level.id] = true
      out.push({ id: level.id, name: typeof level.name === 'string' && level.name !== '' ? level.name : level.id })
    }
  } else if (reasoning !== null) {
    var fallback = ['low', 'medium', 'high', 'xhigh']
    for (var k = 0; k < fallback.length; k += 1) {
      if (!seen[fallback[k]]) {
        seen[fallback[k]] = true
        out.push({ id: fallback[k], name: fallback[k] })
      }
    }
  }
  if (typeof currentEffort === 'string' && currentEffort !== '' && !seen[currentEffort]) {
    out.push({ id: currentEffort, name: currentEffort })
  }
  return out
}
