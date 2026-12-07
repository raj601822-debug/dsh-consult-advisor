// consult-advisor Cordis 浏览器侧入口装配（由 scripts/build-client.mjs 拼入 client.js）。

function register(ctx) {
  if (typeof ctx.inject !== 'function') return
  ensureCss()

  var handles = { locale: null, form: null, remote: null }
  var localeListeners = new Set()
  var formListeners = new Set()
  var remoteListeners = new Set()
  var unsubLocale = null
  var unsubForm = null

  function notify(listeners) {
    listeners.forEach(function (fn) {
      try { fn() } catch (_error) {}
    })
  }

  function setLocale(next) {
    if (unsubLocale !== null) { unsubLocale(); unsubLocale = null }
    handles.locale = next
    if (next !== null && next !== undefined && typeof next.subscribe === 'function') {
      unsubLocale = next.subscribe(function () { notify(localeListeners) })
    }
    notify(localeListeners)
  }

  function setForm(next) {
    if (unsubForm !== null) { unsubForm(); unsubForm = null }
    handles.form = next
    if (next !== null && next !== undefined && typeof next.subscribe === 'function') {
      unsubForm = next.subscribe(function () { notify(formListeners) })
    }
    notify(formListeners)
  }

  function setRemote(next) {
    handles.remote = next
    notify(remoteListeners)
  }

  function subscribeLocale(onChange) {
    localeListeners.add(onChange)
    return function () { localeListeners.delete(onChange) }
  }

  function subscribeForm(onChange) {
    formListeners.add(onChange)
    return function () { formListeners.delete(onChange) }
  }

  function subscribeRemote(onChange) {
    remoteListeners.add(onChange)
    return function () { remoteListeners.delete(onChange) }
  }

  ctx.inject(['locale'], function (scope) {
    setLocale(scope.locale)
    scope.effect(function () {
      return function () { setLocale(null) }
    }, 'consult-advisor: locale handle')
  })
  ctx.inject(['configForms'], function (scope) {
    setForm(scope.configForms.get(NS))
    scope.effect(function () {
      return function () { setForm(null) }
    }, 'consult-advisor: config form handle')
  })
  ctx.inject(['remote', 'remote.session'], function (scope) {
    setRemote(scope.remote)
    scope.effect(function () {
      return function () { setRemote(null) }
    }, 'consult-advisor: remote handle')
  })

  ctx.inject(['slots'], function (scope) {
    var slots = scope.slots
    var react
    try {
      react = require('react')
    } catch (error) {
      console.error('[consult-advisor] settings card skipped:', error)
      return
    }
    if (react === undefined || react === null || typeof react.createElement !== 'function') return
    var h = react.createElement
    var useSyncExternalStore = react.useSyncExternalStore
    var useState = react.useState
    var useEffect = react.useEffect

    function loadCatalog() {
      return loadCatalogFromRemote(handles.remote)
    }

    function readLang() {
      var locale = handles.locale
      if (locale === undefined || locale === null) return 'zh'
      try {
        return pickLang(locale.getSnapshot().active)
      } catch (_error) {
        return 'zh'
      }
    }

    function useLang() {
      return TEXT[typeof useSyncExternalStore === 'function' ? useSyncExternalStore(subscribeLocale, readLang) : readLang()]
    }

    function readForm() {
      var form = handles.form
      return form !== undefined && form !== null ? form.getSnapshot() : null
    }

    function useForm() {
      return typeof useSyncExternalStore === 'function' ? useSyncExternalStore(subscribeForm, readForm) : readForm()
    }

    function readRemote() {
      return handles.remote !== null && handles.remote !== undefined
    }

    function useRemoteReady() {
      return typeof useSyncExternalStore === 'function' ? useSyncExternalStore(subscribeRemote, readRemote) : readRemote()
    }

    function valueOf(snapshot) {
      return snapshot !== undefined && snapshot !== null && typeof snapshot.value === 'object' && snapshot.value !== null
        ? snapshot.value
        : {}
    }

    function mutateOps(form, ops) {
      if (form === undefined || form === null || typeof form.mutate !== 'function') return Promise.resolve(false)
      return form.mutate(ops).catch(function () { return false })
    }

    function write(form, field, value) {
      return mutateOps(form, [{ op: 'set', path: [field], value: value }])
    }

    var browserHelpers = createCatalogBrowserHelpers(h)
    var sharedDeps = {
      h: h,
      useState: useState,
      useEffect: useEffect,
      useLang: useLang,
      useForm: useForm,
      useRemoteReady: useRemoteReady,
      getForm: function () { return handles.form },
      loadCatalog: loadCatalog,
      valueOf: valueOf,
      mutateOps: mutateOps,
      write: write,
      renderCatalogBrowser: browserHelpers.renderCatalogBrowser,
      renderEffortStrip: browserHelpers.renderEffortStrip,
    }

    var AdvisorSection = createAdvisorSection(sharedDeps)
    var AdvisorMenuRow = createAdvisorMenuRow(sharedDeps)

    slots.inject('settings.section', function () {
      return slots.register({
        name: 'settings.section',
        id: 'consult-advisor',
        order: 30,
        label: function () { return TEXT[pickLang((function () {
          try { return handles.locale.getSnapshot().active } catch (_error) { return 'zh' }
        })())].nav },
      }, AdvisorSection)
    })

    slots.inject('conversation.input.model.options', function () {
      return slots.register({
        name: 'conversation.input.model.options',
        id: 'consult-advisor',
        order: 20,
      }, AdvisorMenuRow)
    })
  })
}

function apply(ctx) {
  try {
    register(ctx)
  } catch (error) {
    console.error('[consult-advisor] client half skipped:', error)
  }
}

exports.apply = apply
exports.inject = []
exports.__text = TEXT
