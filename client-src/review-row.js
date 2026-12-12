// consult-advisor 交付前审阅消息折叠行与回合修订尾注（由 scripts/build-client.mjs 拼入 client.js）。

var ADVISOR_REVIEW_SOURCE_KIND = 'plugin:consult-advisor'
var ADVISOR_REVIEW_OPENING_TAG = '<advisor-review>'
var ADVISOR_REVIEW_CLOSING_TAG = '</advisor-review>'
var ADVISOR_REVIEW_DEF_KIND = 'advisor-review'
var ADVISOR_REVIEW_NODE_KIND = 'advisor-review'
var ADVISOR_REVIEW_TAIL_ID = 'consult-advisor'
function extractMessageText(content) {
  if (!Array.isArray(content)) return ''
  var out = ''
  for (var i = 0; i < content.length; i++) {
    var block = content[i]
    if (block && block.type === 'text' && typeof block.text === 'string') {
      out += block.text
    }
  }
  return out
}

function isAdvisorReviewMessageEvent(event) {
  if (!event || typeof event !== 'object') return false
  if (event.type !== 'user/message') return false
  if (event.surfaceOp !== 'append') return false
  var data = event.data
  if (!data || typeof data !== 'object') return false
  var source = data.source
  if (!source || typeof source !== 'object' || source.kind !== ADVISOR_REVIEW_SOURCE_KIND) return false
  var text = extractMessageText(data.content)
  return text.trimStart().indexOf(ADVISOR_REVIEW_OPENING_TAG) === 0
}

function extractAdviceBody(text) {
  if (typeof text !== 'string') return ''
  var openAdvice = text.indexOf('<advice>')
  var closeAdvice = text.lastIndexOf('</advice>')
  if (openAdvice !== -1 && closeAdvice > openAdvice) {
    return text.slice(openAdvice + 8, closeAdvice).trim()
  }
  var trimmed = text.trim()
  if (trimmed.indexOf(ADVISOR_REVIEW_OPENING_TAG) === 0) {
    trimmed = trimmed.slice(ADVISOR_REVIEW_OPENING_TAG.length)
  }
  var closeReview = trimmed.lastIndexOf(ADVISOR_REVIEW_CLOSING_TAG)
  if (closeReview !== -1) {
    trimmed = trimmed.slice(0, closeReview)
  }
  return trimmed.trim()
}

function parseReviewSummaryMeta(summary) {
  if (typeof summary !== 'string') return { route: '', outcome: 'advice' }
  var routeMatch = summary.match(/route=([^,)\s]+)/)
  var outcomeMatch = summary.match(/outcome=([^,)\s]+)/)
  return {
    route: routeMatch ? routeMatch[1] : '',
    outcome: outcomeMatch ? outcomeMatch[1] : 'advice',
  }
}

/**
 * 取出这条建议的**决策 id**（关联令牌）。
 *
 * 令牌由宿主在注入审阅消息时写进 `source.decisionId`：它是决策日志里那条
 * `decision` 记录的 id。客户端点「忽略」时把它原样回传，宿主就能把
 * 「用户明说不采纳」挂到**正确的**那条建议上。
 *
 * 令牌里只有 id，**没有建议正文**。
 * @param {unknown} source 消息的 source 对象。
 * @returns {string} 决策 id；没有则是空串。
 */
function extractDecisionId(source) {
  if (!source || typeof source !== 'object') return ''
  var value = source.decisionId
  return typeof value === 'string' ? value.trim() : ''
}

function firstLinePreview(text, maxChars) {
  var limit = typeof maxChars === 'number' && maxChars > 0 ? maxChars : 88
  if (typeof text !== 'string') return ''
  var lines = text.split(/\r?\n/)
  var picked = ''
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim()
    if (line.length > 0) {
      picked = line
      break
    }
  }
  if (!picked) return ''
  return picked.length <= limit ? picked : picked.slice(0, limit - 1) + '…'
}

function createAdvisorReviewDefinition() {
  return {
    kind: ADVISOR_REVIEW_DEF_KIND,
    target: 'chat',
    match: function (event) {
      if (!isAdvisorReviewMessageEvent(event)) return null
      var id = event.data && event.data.id !== undefined && event.data.id !== null
        ? String(event.data.id)
        : ''
      if (!id) return null
      return { id: id, role: 'start', exclusive: true }
    },
    start: function (_context, match) {
      var event = match && match.event
      if (!event || event.type !== 'user/message') {
        throw new Error('advisor-review start requires user/message')
      }
      var data = event.data
      var source = data.source || {}
      var text = extractMessageText(data.content)
      var meta = parseReviewSummaryMeta(source.summary)
      return {
        id: String(data.id),
        seq: event.seq,
        time: event.time,
        route: meta.route,
        outcome: meta.outcome,
        summary: typeof source.summary === 'string' ? source.summary : '',
        advice: extractAdviceBody(text),
        decisionId: extractDecisionId(source),
      }
    },
    update: function (context) {
      return context.state
    },
    buildViewNode: function (context) {
      if (!context || !context.state) return null
      var location = (context.start && context.start.location)
        || (context.matches && context.matches[0] && context.matches[0].location)
        || { kind: 'unresolved' }
      return {
        key: context.key,
        id: context.id,
        kind: ADVISOR_REVIEW_NODE_KIND,
        target: 'chat',
        anchorSeq: context.state.seq,
        location: location,
        // groupTree 'turn'：这一行留在本回合内、但站在回合过程折叠区之外。
        // 不给 groupTree 的话，宿主会把它并进「已调用工具」那一组过程折叠里，
        // 折叠状态下整行看不见（真机验收实测：尾注在、折叠行不在）。
        groupTree: 'turn',
        visibility: 'visible',
        data: context.state,
      }
    },
  }
}

function selectAdvisorReviewKeys(snapshot, turnNumber) {
  if (!snapshot || !snapshot.locations || typeof snapshot.locations.getTurn !== 'function' || !snapshot.nodes) {
    return ''
  }
  var keys = snapshot.locations.getTurn(turnNumber)
  if (!keys || typeof keys.length !== 'number') return ''
  var matched = []
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i]
    var node = snapshot.nodes.get(key)
    if (node && node.kind === ADVISOR_REVIEW_NODE_KIND && node.data) {
      matched.push(key)
    }
  }
  return matched.join('\n')
}

function hasAssistantReplyBlocks(blocks) {
  if (!Array.isArray(blocks)) return false
  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i]
    if (!block) continue
    if (block.kind === 'text' && typeof block.text === 'string' && block.text.trim() !== '') return true
    if (block.kind !== 'text' && block.kind !== 'reasoning') return true
  }
  return false
}

function hasPostReviewAssistant(snapshot, turnNumber) {
  if (!snapshot || !snapshot.locations || typeof snapshot.locations.getTurn !== 'function' || !snapshot.nodes) {
    return false
  }
  var keys = snapshot.locations.getTurn(turnNumber)
  if (!keys || typeof keys.length !== 'number') return false
  var lastReviewSeq = -1
  var nodes = []
  for (var i = 0; i < keys.length; i++) {
    var node = snapshot.nodes.get(keys[i])
    if (!node) continue
    nodes.push(node)
    if (node.kind === ADVISOR_REVIEW_NODE_KIND && typeof node.anchorSeq === 'number' && node.anchorSeq > lastReviewSeq) {
      lastReviewSeq = node.anchorSeq
    }
  }
  if (lastReviewSeq < 0) return false
  for (var j = 0; j < nodes.length; j++) {
    var item = nodes[j]
    if (item.kind === 'assistant-step'
      && typeof item.anchorSeq === 'number'
      && item.anchorSeq > lastReviewSeq
      && item.data
      && hasAssistantReplyBlocks(item.data.blocks)) {
      return true
    }
  }
  return false
}

function createAdvisorReviewComponents(deps) {
  var h = deps.h
  var useState = deps.useState
  var useLang = deps.useLang

  function renderReviewIcon(size) {
    var px = size || 13
    return h('svg', {
      viewBox: '0 0 16 16',
      width: px,
      height: px,
      fill: 'none',
      'aria-hidden': 'true',
      className: 'ca-reviewIcon',
    },
    h('rect', { x: 2.5, y: 4.5, width: 11, height: 8.5, rx: 2.5, stroke: 'currentColor', strokeWidth: 1.5 }),
    h('path', { d: 'M8 2v2.5M6 8.5h.01M10 8.5h.01M6.2 10.7h3.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
  }

  function renderChevron(open) {
    return h('svg', {
      viewBox: '0 0 16 16',
      width: 12,
      height: 12,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.75,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      className: 'ca-reviewChevron',
      style: { transform: open ? 'rotate(90deg)' : 'rotate(0deg)' },
    },
    h('path', { d: 'M6 4l4 4-4 4' }))
  }

  function AdvisorReviewRow(props) {
    var openState = useState(false)
    var open = openState[0]
    var setOpen = openState[1]
    var noticeState = useState('')
    var notice = noticeState[0]
    var setNotice = noticeState[1]
    var lang = useLang()
    var data = props && props.node && props.node.data ? props.node.data : null
    if (!data) return null
    var bodyText = data.advice || data.summary || ''
    var preview = firstLinePreview(bodyText, 88)
    // 「忽略」需要关联令牌（决策 id）；没有令牌就不显示这个按钮——
    // 不能让用户点一个注定挂不上的动作。
    var decisionId = typeof data.decisionId === 'string' ? data.decisionId : ''
    var inputActions = props && props.inputActions ? props.inputActions : null
    var sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''

    /**
     * 「忽略」：把「用户明说不采纳这条建议」写回决策日志。
     *
     * 请求只带决策 id（关联令牌）与元数据，**不带建议正文**。
     */
    function onIgnore() {
      if (decisionId === '') return
      setNotice('pending')
      postReviewAction({
        action: 'ignore',
        decisionId: decisionId,
        sessionId: sessionId,
        route: data.route || '',
      }).then(function (result) {
        if (result && result.ok === true) {
          setNotice(result.status === 'not_recorded' ? 'ignored_unlogged' : 'ignored')
          return
        }
        setNotice('failed')
      })
    }

    /**
     * 「引用到输入框」：把这条建议的正文放进输入框（**不自动发送**）。
     *
     * 用的是宿主自己的 `inputActions.insertQuote`：它把文本作为一个原子引用块
     * 插入输入框（Markdown 引用），用户可以接着写自己的话再发出去。
     */
    function onQuote() {
      if (!inputActions || typeof inputActions.insertQuote !== 'function') {
        setNotice('failed')
        return
      }
      if (bodyText === '') {
        setNotice('failed')
        return
      }
      var inserted = inputActions.insertQuote(bodyText)
      setNotice(inserted === true ? 'quoted' : 'failed')
    }

    var noticeText = notice === 'pending' ? lang.reviewActionPending
      : notice === 'ignored' ? lang.reviewActionIgnored
      : notice === 'ignored_unlogged' ? lang.reviewActionIgnoredUnlogged
      : notice === 'quoted' ? lang.reviewActionQuoted
      : notice === 'failed' ? lang.reviewActionFailed
      : ''

    return h('div', {
      className: 'ca-reviewRow',
      'data-advisor-review-row': data.id || 'true',
      'data-open': open ? 'true' : undefined,
    },
    h('button', {
      type: 'button',
      className: 'ca-reviewRowBtn',
      'aria-expanded': open,
      onClick: function () { setOpen(!open) },
    },
    renderReviewIcon(14),
    h('span', { className: 'ca-reviewTitle' }, lang.reviewRowTitle),
    data.route ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
    data.route ? h('span', { className: 'ca-reviewRoute', title: data.route }, data.route) : null,
    !open && preview ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
    !open && preview ? h('span', { className: 'ca-reviewPreview' }, preview) : null,
    renderChevron(open)),
    open ? h('div', {
      className: 'ca-reviewBody',
      'data-advisor-review-body': 'true',
    }, bodyText) : null,
    open && (decisionId !== '' || bodyText !== '') ? h('div', {
      className: 'ca-reviewActions',
      'data-advisor-review-actions': 'true',
    },
    bodyText !== '' ? h('button', {
      type: 'button',
      className: 'ca-reviewActionBtn',
      'data-advisor-review-action': 'quote',
      onClick: onQuote,
    }, lang.reviewActionQuote) : null,
    decisionId !== '' ? h('button', {
      type: 'button',
      className: 'ca-reviewActionBtn',
      'data-advisor-review-action': 'ignore',
      onClick: onIgnore,
    }, lang.reviewActionIgnore) : null,
    noticeText ? h('span', {
      className: 'ca-reviewActionNotice',
      'data-advisor-review-notice': notice,
    }, noticeText) : null) : null)
  }

  function AdvisorRevisionTail(props) {
    var state = useState(false)
    var open = state[0]
    var setOpen = state[1]
    var lang = useLang()
    var hasTurn = props && props.turn && typeof props.turn.turn === 'number' && typeof props.useChat === 'function'
    var turnNumber = hasTurn ? props.turn.turn : -1
    var keysStr = hasTurn
      ? props.useChat(function (snapshot) { return selectAdvisorReviewKeys(snapshot, turnNumber) })
      : ''
    var revised = hasTurn
      ? props.useChat(function (snapshot) { return hasPostReviewAssistant(snapshot, turnNumber) })
      : false
    var parts = keysStr ? keysStr.split('\n') : []
    var lastKey = parts.length > 0 ? parts[parts.length - 1] : ''
    var latestNode = hasTurn
      ? props.useChat(function (snapshot) {
        return lastKey && snapshot && snapshot.nodes ? snapshot.nodes.get(lastKey) : undefined
      })
      : undefined

    if (!hasTurn || !keysStr || !latestNode || !latestNode.data) return null
    var data = latestNode.data
    var adviceText = data.advice || data.summary || ''

    return h('div', {
      className: 'ca-revisionTail',
      'data-advisor-revision-tail': 'true',
      'data-revised': revised ? 'true' : 'false',
    },
    h('div', { className: 'ca-revisionHeader' },
    renderReviewIcon(13),
    h('span', { className: 'ca-revisionLabel' }, revised ? lang.reviewTailRevised : lang.reviewTailReceived),
    data.route ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
    data.route ? h('span', { className: 'ca-revisionRoute', title: data.route }, data.route) : null,
    parts.length > 1 ? h('span', { className: 'ca-revisionCount' }, '×' + parts.length) : null,
    adviceText ? h('button', {
      type: 'button',
      className: 'ca-revisionToggle',
      'aria-expanded': open,
      onClick: function () { setOpen(!open) },
    }, open ? lang.reviewTailHide : lang.reviewTailShow) : null),
    open && adviceText ? h('div', {
      className: 'ca-revisionBody',
      'data-advisor-revision-body': 'true',
    }, adviceText) : null)
  }

  return {
    AdvisorReviewRow: AdvisorReviewRow,
    AdvisorRevisionTail: AdvisorRevisionTail,
  }
}
