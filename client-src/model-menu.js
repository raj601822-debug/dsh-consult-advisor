// consult-advisor 输入框模型菜单「顾问」入口与子面板（由 scripts/build-client.mjs 拼入 client.js）。

function createAdvisorMenuRow(deps) {
  var h = deps.h
  var useState = deps.useState
  var useEffect = deps.useEffect
  var useLang = deps.useLang
  var useForm = deps.useForm
  var useRemoteReady = deps.useRemoteReady
  var getForm = deps.getForm
  var loadCatalog = deps.loadCatalog
  var valueOf = deps.valueOf
  var mutateOps = deps.mutateOps
  var write = deps.write
  var renderCatalogBrowser = deps.renderCatalogBrowser
  var renderEffortStrip = deps.renderEffortStrip

  return function AdvisorMenuRow(props) {
    var isSubagent = false
    if (props !== undefined && props !== null && typeof props.useSession === 'function') {
      try {
        isSubagent = props.useSession(function (s) { return s !== null && s !== undefined && s.subagent !== null && s.subagent !== undefined }) === true
      } catch (_error) {}
    }
    var t = useLang()
    var snapshot = useForm()
    var remoteReady = useRemoteReady()
    var value = valueOf(snapshot)
    var form = getForm()
    var enabled = value.enabled === true
    var provider = typeof value.provider === 'string' ? value.provider : ''
    var model = typeof value.model === 'string' ? value.model : ''
    var effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort : ''
    var strategy = value.strategy === 'breakthrough' || value.strategy === 'proactive' ? value.strategy : 'minimax'
    var reviewEverySteps = typeof value.reviewEverySteps === 'number' && Number.isFinite(value.reviewEverySteps) && value.reviewEverySteps >= 1
      ? Math.min(100, Math.round(value.reviewEverySteps))
      : 10

    var openState = useState(false)
    var open = openState[0]
    var setOpen = openState[1]
    var queryState = useState('')
    var query = queryState[0]
    var setQuery = queryState[1]
    var tabState = useState(null)
    var selectedTab = tabState[0]
    var setSelectedTab = tabState[1]
    var catalogState = useState({ status: 'idle', groups: [], error: undefined })
    var catalog = catalogState[0]
    var setCatalog = catalogState[1]
    var locked = props !== undefined && props !== null && props.locked === true
    var dismiss = props !== undefined && props !== null && typeof props.dismiss === 'function' ? props.dismiss : function () {}
    var reportFailure = props !== undefined && props !== null && typeof props.reportFailure === 'function'
      ? props.reportFailure
      : function () {}

    useEffect(function () {
      if (!open || !remoteReady) return
      if (catalog.status === 'ready' && catalog.groups.length > 0) return
      var live = true
      setCatalog(function (prev) {
        return { status: 'loading', groups: prev.groups, error: undefined }
      })
      loadCatalog().then(function (next) {
        if (!live) return
        setCatalog({
          status: next.error !== undefined ? 'error' : 'ready',
          groups: next.groups,
          error: next.error,
        })
      })
      return function () { live = false }
    }, [open, remoteReady])

    var models = flattenCatalog(catalog.groups)
    var displayName = findModelLabel(models, provider, model).name
    var effortChoices = effortsFor(models, provider, model, effort, t.effortDefault)
    var effortLabel = ''
    if (effort !== '') {
      effortLabel = effort
      for (var e = 0; e < effortChoices.length; e += 1) {
        if (effortChoices[e].id === effort) {
          effortLabel = effortChoices[e].name
          break
        }
      }
    }

    var strategyTag = strategy === 'proactive'
      ? (' · ' + t.strategyProactiveShort + '/' + reviewEverySteps + t.stepsUnit)
      : (strategy === 'breakthrough' ? (' · ' + t.strategyBreakthroughShort) : '')
    var caption = !enabled
      ? t.menuOff
      : (model === '' ? t.menuNone : (effortLabel !== '' ? displayName + ' · ' + effortLabel : displayName) + strategyTag)

    var toggle = function () {
      if (locked) return
      if (!enabled && (provider === '' || model === '')) {
        setOpen(true)
        return
      }
      var run = write(form, 'enabled', !enabled)
      run.then(function (ok) { if (!ok) reportFailure(t.failed) })
    }

    var choose = function (item) {
      if (locked) return
      var ops = [
        { op: 'set', path: ['provider'], value: item.provider },
        { op: 'set', path: ['model'], value: item.id },
        { op: 'set', path: ['enabled'], value: true },
      ]
      if (effort !== '' && item.reasoning !== null && typeof item.reasoning === 'object' && Array.isArray(item.reasoning.efforts)) {
        var supported = item.reasoning.efforts.some(function (lvl) { return lvl && lvl.id === effort })
        if (!supported) ops.push({ op: 'set', path: ['reasoningEffort'], value: '' })
      }
      mutateOps(form, ops).then(function (ok) { if (!ok) reportFailure(t.failed) })
      setOpen(false)
      dismiss()
    }

    var chooseEffort = function (nextEffort) {
      if (locked) return
      var ops = [{ op: 'set', path: ['reasoningEffort'], value: nextEffort }]
      if (!enabled && provider !== '' && model !== '') ops.push({ op: 'set', path: ['enabled'], value: true })
      mutateOps(form, ops).then(function (ok) { if (!ok) reportFailure(t.failed) })
    }

    var chooseStrategy = function (nextStrategy) {
      if (locked || nextStrategy === strategy) return
      write(form, 'strategy', nextStrategy).then(function (ok) { if (!ok) reportFailure(t.failed) })
    }

    var panel = null
    if (open) {
      var extraSticky = []
      // 策略快捷切换行
      extraSticky.push(h('div', { key: '__strategy_wrap__', className: 'ca-hStrip' },
        h('span', { key: '__st_label__', className: 'ca-menuEffortLabel' }, t.strategy + ':'),
        h('div', { key: '__st_pills__', className: 'ca-menuEffortBar', role: 'group', 'aria-label': t.strategy },
          h('button', {
            key: 'minimax',
            type: 'button',
            className: 'ca-menuEffortPill',
            'data-menu-strategy': 'minimax',
            'data-selected': strategy === 'minimax' ? 'true' : 'false',
            disabled: locked,
            onClick: function () { chooseStrategy('minimax') },
          }, t.strategyMinimaxShort),
          h('button', {
            key: 'breakthrough',
            type: 'button',
            className: 'ca-menuEffortPill',
            'data-menu-strategy': 'breakthrough',
            'data-selected': strategy === 'breakthrough' ? 'true' : 'false',
            disabled: locked,
            onClick: function () { chooseStrategy('breakthrough') },
          }, t.strategyBreakthroughShort),
          h('button', {
            key: 'proactive',
            type: 'button',
            className: 'ca-menuEffortPill',
            'data-menu-strategy': 'proactive',
            'data-selected': strategy === 'proactive' ? 'true' : 'false',
            disabled: locked,
            onClick: function () { chooseStrategy('proactive') },
          }, t.strategyProactiveShort))))

      if (provider !== '' && model !== '' && effortChoices.length > 1) {
        extraSticky.push(renderEffortStrip(t, effortChoices, effort, locked, chooseEffort))
      }

      var built = renderCatalogBrowser({
        t: t,
        models: models,
        catalog: catalog,
        remoteReady: remoteReady,
        query: query,
        setQuery: setQuery,
        selectedTab: selectedTab,
        setSelectedTab: setSelectedTab,
        defaultProvider: provider,
        searchPlaceholder: t.searchPlaceholder,
        extraSticky: extraSticky,
        isSelected: function (entry) { return enabled && entry.provider === provider && entry.id === model },
        onSelect: choose,
        onEscapeClose: function () {
          setSelectedTab(null)
          setOpen(false)
        },
      })

      panel = h('div', { className: 'ca-menuPanel', role: 'group', 'aria-label': t.menuPick },
        built.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, built.sticky) : null,
        h('div', { className: 'ca-menuList' }, built.listItems),
        !enabled ? h('div', { key: '__notice__', className: 'ca-menuNotice' }, t.menuNotice) : null)
    }

    if (isSubagent) return null

    return h('div', { className: 'ca-menuWrap', 'data-advisor-open': open ? 'true' : 'false' },
      h('div', { className: 'ca-menuTopBar' },
        h('button', {
          type: 'button',
          className: 'ca-menuRow',
          role: 'menuitem',
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          disabled: locked,
          onClick: function () {
            if (open) {
              setQuery('')
              setSelectedTab(null)
            }
            setOpen(!open)
          },
        },
        open
          ? [
            h('span', { key: '__back__', className: 'ca-menuChevron', 'aria-hidden': 'true' }, '‹'),
            h('span', { key: '__title__', className: 'ca-menuRowLabel' }, t.menuPanelTitle),
          ]
          : [
            h('span', { key: '__label__', className: 'ca-menuRowLabel' }, t.menuLabel),
            h('span', { key: '__val__', className: 'ca-menuRowValue' }, caption),
            h('span', { key: '__chev__', className: 'ca-menuChevron', 'aria-hidden': 'true' }, '›'),
          ]),
        h('div', { className: 'ca-menuTopToggle' },
          open ? h('span', { className: 'ca-menuTopStatus' }, enabled ? t.menuOn : t.menuOff) : null,
          h('button', {
            type: 'button',
            className: 'ca-switch',
            role: 'switch',
            'aria-checked': enabled,
            'aria-label': enabled ? t.menuOffItem : t.menuOnItem,
            'data-on': enabled ? 'true' : 'false',
            disabled: locked,
            onClick: toggle,
          }, h('span', { className: 'ca-knob' })))),
      panel)
  }
}
