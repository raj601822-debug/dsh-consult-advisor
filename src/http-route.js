/**
 * 宿主 HTTP 端点的共用小工具（来源校验、请求体读取、JSON 响应）。
 *
 * 单独成文件是因为插件有两个端点（测活 / 统计 / 审阅动作）都要用同一套
 * 「只信本机、只信自家客户端」的规则——写成两份迟早会漂移。
 */

/** 请求体上限（字节）。 */
export const MAX_BODY_BYTES = 8192

/**
 * 读一个请求头。
 * @param {object} headers 请求头对象。
 * @param {string} name 头名。
 * @returns {string} 头的值（取不到是空串）。
 */
export function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return ''
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target || value === undefined) continue
    const first = Array.isArray(value) ? value[0] : value
    return typeof first === 'string' ? first.trim() : ''
  }
  return ''
}

/**
 * 判断一个 host 是不是回环地址。
 * @param {string} host 主机名（可带端口）。
 * @returns {boolean} 是否回环地址。
 */
export function isLoopbackHost(host) {
  const bare = host.toLowerCase().replace(/:\d+$/, '')
  return bare === 'localhost' || bare === '127.0.0.1' || bare === '[::1]' || bare === '::1'
}

/**
 * 来源校验：只接受宿主自己的连接与自家客户端。
 *
 * 有连接服务时以它的判定为准；没有时退回到「同源 + 非跨站」的保守判断。
 * @param {object} ctx 宿主上下文。
 * @param {object} req 请求。
 * @returns {number|undefined} 需要拒绝时的 HTTP 状态码；通过时是 undefined。
 */
export function rejectIfUntrusted(ctx, req) {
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

/**
 * 读一个 JSON 请求体。
 * @param {object} req 请求。
 * @returns {Promise<object>} 解析后的对象（空体是空对象）。
 */
export function readJsonBody(req) {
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

/**
 * 回一个 JSON 响应。
 * @param {object} res 响应对象。
 * @param {number} statusCode HTTP 状态码。
 * @param {object} payload 响应体。
 */
export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}
