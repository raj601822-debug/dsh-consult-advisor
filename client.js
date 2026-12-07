// consult-advisor 的浏览器半边：设置页「顾问」小节 + 输入框模型菜单里的「顾问」入口。
//
// 两个入口写的是同一份 Host 配置（profile patch 里 consult-advisor 那一行的
// volatile 字段），所以设置页、模型菜单、`/advisor` 命令三者永远同步，改完
// 立即生效，不需要重启宿主。
//
// 手写 lazy-CJS bundle（window.__ModuleLoader__.load），不依赖任何 dsh client
// 包的具体版本：只 require('react')，其余服务用 ctx.inject 可选注入。
window.__ModuleLoader__.load({
  id: '@local/consult-advisor',
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports

    var NS = 'consult-advisor'
    var SETTINGS_NS = 'consult-advisor:ui'

    var TEXT = {
      zh: {
        nav: '顾问',
        title: '顾问',
        description: '在动手前、卡住时、换方向前和收尾时，把完整对话交给一个独立的顾问模型复核。顾问只给建议，不改文件、不跑命令。',
        enabled: '启用顾问',
        enabledHint: '关闭后所有对话都不使用顾问；各对话已选的顾问模型会保留，重新打开即恢复。',
        model: '顾问模型',
        modelHint: '选一个比主模型更强、或来自不同模型家族的模型。留空表示还没选。',
        effort: '推理强度',
        effortHint: '留空表示用该适配器的默认档位。',
        effortDefault: '默认',
        clearModel: '清除已选模型',
        allProviders: '全部',
        searchPlaceholder: '搜索顾问模型…',
        searchEmpty: '没有匹配的顾问模型。',
        notice: '开启后，每次咨询都会把当前完整对话（含工具结果）发给这个模型。对话里有敏感信息时，先确认顾问模型的提供方。',
        unavailable: '设置暂不可写。',
        loading: '读取中…',
        menuLabel: '顾问',
        menuPanelTitle: '顾问设置',
        menuBack: '返回',
        menuOff: '未开启',
        menuOn: '已开启',
        menuNone: '未选择模型',
        menuOffItem: '关闭顾问',
        menuOnItem: '开启顾问',
        menuPick: '选择顾问模型',
        menuEmpty: '没有可用的模型目录。',
        menuFailed: '读取模型目录失败。',
        menuNotice: '开启后每次咨询将把完整对话（含工具结果、图片）发给所选模型。',
        searchClear: '清空搜索',
        save: '保存',
        saving: '保存中…',
        saved: '已保存',
        failed: '保存失败，请重试。',
      },
      en: {
        nav: 'Advisor',
        title: 'Advisor',
        description: 'Before acting, when stuck, before changing approach, and at wrap-up, the whole conversation goes to an independent advisor model for review. The advisor only advises; it never edits files or runs commands.',
        enabled: 'Enable the advisor',
        enabledHint: 'Off means no conversation uses the advisor. Each conversation keeps its advisor model and gets it back when you turn this on again.',
        model: 'Advisor model',
        modelHint: 'Pick a model stronger than the main one, or from a different family. Empty means none is chosen yet.',
        effort: 'Reasoning effort',
        effortHint: 'Empty uses the adapter default.',
        effortDefault: 'Default',
        clearModel: 'Clear saved model',
        allProviders: 'All',
        searchPlaceholder: 'Search advisor models…',
        searchEmpty: 'No matching advisor models.',
        notice: 'While this is on, each consultation sends the whole conversation, tool results included, to this model. Check who provides it before using it on sensitive conversations.',
        unavailable: 'Settings are read-only here.',
        loading: 'Loading…',
        menuLabel: 'Advisor',
        menuPanelTitle: 'Advisor settings',
        menuBack: 'Back',
        menuOff: 'Off',
        menuOn: 'On',
        menuNone: 'No model',
        menuOffItem: 'Turn the advisor off',
        menuOnItem: 'Turn the advisor on',
        menuPick: 'Select advisor model',
        menuEmpty: 'No model catalog is available.',
        menuFailed: 'Could not read the model catalog.',
        menuNotice: 'While on, each consultation sends the whole conversation (tool results and images included) to the chosen model.',
        searchClear: 'Clear search',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved',
        failed: 'Could not save. Try again.',
      },
    }

    function pickLang(tag) {
      var value = typeof tag === 'string' ? tag.toLowerCase() : ''
      return value.indexOf('zh') === 0 ? 'zh' : 'en'
    }

    // 一份极小的样式表：设置页用卡片式行，模型菜单用一行 menu item。
    var CSS = [
      '.ca-card{display:flex;flex-direction:column;gap:18px;padding:4px 0 8px}',
      '.ca-row{display:flex;justify-content:space-between;align-items:center;gap:24px}',
      '.ca-title{font-size:14px;line-height:20px}',
      '.ca-hint{color:var(--dsw-alias-label-secondary,#777);margin-top:4px;font-size:12px;line-height:18px;max-width:520px}',
      '.ca-notice{color:var(--dsw-alias-label-secondary,#777);font-size:12px;line-height:18px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));padding-top:12px}',
      '.ca-switch{position:relative;display:inline-flex;flex:none;width:36px;height:20px;border-radius:10px;border:0;padding:0;cursor:pointer;background:rgba(127,127,127,.35);transition:background .15s}',
      '.ca-switch[data-on="true"]{background:var(--dsw-alias-state-success-primary,#0a7)}',
      '.ca-switch:disabled{opacity:.5;cursor:default}',
      '.ca-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .15s}',
      '.ca-switch[data-on="true"] .ca-knob{transform:translateX(16px)}',
      '.ca-select,.ca-input{font:inherit;font-size:13px;line-height:18px;padding:5px 8px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.5));background:transparent;color:inherit;min-width:220px;max-width:340px}',
      '.ca-error{color:var(--dsw-alias-state-error-primary,#c33);font-size:12px}',
      '.ca-menuRow{display:flex;width:100%;height:34px;align-items:center;gap:6px;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;line-height:20px;padding:0 8px;border-radius:var(--dsw-radius-md,6px);cursor:pointer;text-align:left}',
      '.ca-menuRow:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.ca-menuRow:disabled{opacity:.5;cursor:default}',
      '.ca-menuRowLabel{flex:none;color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-menuRowValue{flex:1;text-align:right;color:var(--dsw-alias-label-tertiary,#777);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-menuChevron{flex:none;font-size:12px;color:var(--dsw-alias-menu-icon,#888)}',
      '.ca-menuWrap{display:flex;flex-direction:column;min-height:0;flex:1 1 auto;overflow:hidden;max-width:100%}',
      '[role="menu"]:has(.ca-menuWrap[data-advisor-open="true"]) > :not(.ca-menuWrap):not(:has(.ca-menuWrap)):not([aria-hidden="true"]),',
      '[role="menu"]:has(.ca-menuWrap[data-advisor-open="true"]) > :has(> .ca-menuWrap) > :not(.ca-menuWrap):not(:has(.ca-menuWrap)):not([aria-hidden="true"]){display:none!important}',
      '.ca-menuTopBar{flex:none;display:flex;align-items:center;gap:8px}',
      '.ca-menuTopBar .ca-menuRow{flex:1;min-width:0}',
      '.ca-menuTopToggle{flex:none;display:inline-flex;align-items:center;gap:6px;padding-right:6px}',
      '.ca-menuTopStatus{font-size:11px;color:var(--dsw-alias-label-secondary,#777);white-space:nowrap}',
      '.ca-menuPanel{display:flex;flex-direction:column;min-height:0;width:min(340px,calc(100vw - 40px));max-width:100%;max-height:min(308px,calc(100dvh - 148px));overflow:hidden;margin-top:2px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2))}',
      '.ca-menuSticky{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;padding:6px 4px;border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2))}',
      '.ca-menuList{flex:1 1 auto;min-height:40px;overflow-y:auto;padding:4px 0 4px}',
      '.ca-menuSearchWrap{position:relative;display:flex;align-items:center}',
      '.ca-menuSearch{width:100%;box-sizing:border-box;font:inherit;font-size:12px;line-height:18px;padding:5px 26px 5px 8px;border-radius:var(--dsw-radius-md,6px);border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.3));background:transparent;color:inherit;outline:none}',
      '.ca-menuSearch:focus{border-color:var(--dsw-alias-state-business-primary,#0a7)}',
      '.ca-menuSearchClear{position:absolute;right:4px;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary,#777);cursor:pointer;font-size:13px;line-height:1}',
      '.ca-menuSearchClear:hover{background:rgba(127,127,127,.14)}',
      '.ca-menuEffortBar{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
      '.ca-menuEffortLabel{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary,#777);margin-right:2px;white-space:nowrap}',
      '.ca-menuEffortPill{flex:none;white-space:nowrap;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.32));background:transparent;color:inherit;font:inherit;font-size:11px;line-height:16px;padding:2px 7px;border-radius:5px;cursor:pointer}',
      '.ca-menuEffortPill:hover:not(:disabled){background:rgba(127,127,127,.12)}',
      '.ca-menuEffortPill[data-selected="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.18));font-weight:600;border-color:var(--dsw-alias-label-primary,#333)}',
      '.ca-hStrip{display:flex;align-items:center;gap:2px;min-width:0}',
      '.ca-scrollBtn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:22px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary,#777);cursor:pointer;font-size:13px;line-height:1;padding:0}',
      '.ca-scrollBtn:hover{background:rgba(127,127,127,.14);color:inherit}',
      '.ca-menuTabs{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
      '.ca-menuTab{flex:none;white-space:nowrap;border:.5px solid transparent;background:rgba(127,127,127,.08);color:var(--dsw-alias-label-secondary,#777);font:inherit;font-size:11px;line-height:16px;padding:3px 9px;border-radius:5px;cursor:pointer}',
      '.ca-menuTab:hover{background:rgba(127,127,127,.16);color:inherit}',
      '.ca-menuTab[data-active="true"]{background:var(--dsw-alias-state-business-primary,#0a7);color:#fff;font-weight:600;border-color:transparent}',
      '.ca-menuGroupLabel{font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-tertiary,#888);padding:6px 8px 2px 10px}',
      '.ca-menuItem{display:flex;width:100%;min-height:32px;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-md,6px);background:transparent;color:inherit;font:inherit;font-size:13px;line-height:18px;padding:5px 8px;cursor:pointer;text-align:left}',
      '.ca-menuItem:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.ca-menuItem[data-selected="true"]{background:rgba(127,127,127,.08);color:var(--dsw-alias-label-primary,inherit);font-weight:600}',
      '.ca-menuItemProvider{flex:none;color:var(--dsw-alias-label-tertiary,#999);font-size:12px}',
      '.ca-menuItemName{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-menuCheck{flex:none;font-size:12px;color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-menuNotice{flex:none;color:var(--dsw-alias-label-secondary,#777);font-size:11px;line-height:15px;padding:6px 8px 2px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.15))}',
    ].join('')

    function ensureCss() {
      if (typeof document === 'undefined') return
      var id = '@local/consult-advisor/ui.css'
      if (document.querySelector('style[data-plugin-css=' + JSON.stringify(id) + ']') !== null) return
      var tag = document.createElement('style')
      tag.dataset.plugin = '@local/consult-advisor'
      tag.dataset.pluginCss = id
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function register(ctx) {
      if (typeof ctx.inject !== 'function') return
      ensureCss()

      // 三个可选服务各走一条 ctx.inject：缺哪个就少哪个能力，不整体失活。
      // 注意 cordis 的 scope.effect(fn) 会立即执行 fn 并把其返回值作为清理函数，
      // 必须返回清理闭包，否则会当场把刚拿到的句柄清成 null。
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

        /**
         * 读一次模型目录。
         * @returns {Promise<{groups: object[], error: string|undefined}>} 目录。
         */
        function loadCatalog() {
          var remote = handles.remote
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

        /**
         * 写一个字段；返回是否被接受。
         * @param {object} form 配置表单。
         * @param {string} field 字段名。
         * @param {unknown} value 新值。
         * @returns {Promise<boolean>} 是否接受。
         */
        function write(form, field, value) {
          if (form === undefined || form === null || typeof form.mutate !== 'function') return Promise.resolve(false)
          return form.mutate([{ op: 'set', path: [field], value: value }]).catch(function () { return false })
        }

        // ---- 设置页：顾问小节 -------------------------------------------------
        function AdvisorSection() {
          var t = useLang()
          var snapshot = useForm()
          var remoteReady = useRemoteReady()
          var value = valueOf(snapshot)
          var writable = snapshot === undefined || snapshot === null || snapshot.writable !== false
          var form = handles.form
          var enabled = value.enabled === true
          var provider = typeof value.provider === 'string' ? value.provider : ''
          var model = typeof value.model === 'string' ? value.model : ''
          var effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort : ''
          var catalogState = useState({ status: 'loading', groups: [], error: undefined })
          var catalog = catalogState[0]
          var setCatalog = catalogState[1]
          var busyState = useState(false)
          var busy = busyState[0]
          var setBusy = busyState[1]
          var failState = useState(false)
          var failed = failState[0]
          var setFailed = failState[1]

          useEffect(function () {
            if (!remoteReady) return
            var live = true
            setCatalog(function (prev) {
              return prev.status === 'ready' && prev.groups.length > 0
                ? prev
                : { status: 'loading', groups: prev.groups, error: undefined }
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
          }, [remoteReady])

          var models = flattenCatalog(catalog.groups)

          var currentKey = provider + '\u0000' + model
          var currentLabel = provider !== '' && model !== '' ? provider + ' · ' + model : ''
          var seen = false
          var modelOptions = []
          for (var i = 0; i < models.length; i += 1) {
            var item = models[i]
            var key = item.provider + '\u0000' + item.id
            var label = item.providerName + ' · ' + item.name
            if (key === currentKey) {
              seen = true
              currentLabel = label
            }
            modelOptions.push(h('option', { key: key, value: key }, label))
          }
          if (provider !== '' && model !== '' && !seen) {
            modelOptions.push(h('option', { key: currentKey, value: currentKey }, currentLabel))
          }
          var options = !enabled
            ? [h('option', { key: '__off__', value: '__off__' }, currentLabel !== '' ? t.menuOff + '（' + currentLabel + '）' : t.menuOff)]
              .concat(modelOptions)
            : [h('option', { key: '', value: '' }, t.menuNone)].concat(modelOptions)
          if (provider !== '' && model !== '') {
            options.push(h('option', { key: '__clear__', value: '__clear__' }, t.clearModel))
          }

          var effortChoices = effortsFor(models, provider, model, effort, t.effortDefault)

          var onToggle = function () {
            setFailed(false)
            setBusy(true)
            write(form, 'enabled', !enabled).then(function (ok) {
              setBusy(false)
              if (!ok) setFailed(true)
            })
          }

          var onPickModel = function (event) {
            var raw = event.target.value
            if (raw === '__off__') return
            setFailed(false)
            setBusy(true)
            var ops
            if (raw === '' || raw === '__clear__') {
              ops = [
                { op: 'set', path: ['provider'], value: '' },
                { op: 'set', path: ['model'], value: '' },
                { op: 'set', path: ['reasoningEffort'], value: '' },
                { op: 'set', path: ['enabled'], value: false },
              ]
            } else {
              var parts = raw.split('\u0000')
              var nextProvider = parts[0] || ''
              var nextModel = parts[1] || ''
              ops = [
                { op: 'set', path: ['provider'], value: nextProvider },
                { op: 'set', path: ['model'], value: nextModel },
              ]
              if (nextModel !== '' && !enabled) ops.push({ op: 'set', path: ['enabled'], value: true })
            }
            var run = form !== undefined && form !== null && typeof form.mutate === 'function'
              ? form.mutate(ops).catch(function () { return false })
              : Promise.resolve(false)
            run.then(function (ok) {
              setBusy(false)
              if (!ok) setFailed(true)
            })
          }

          var onEffort = function (event) {
            var nextEffort = event.target.value
            if (nextEffort === '__off__') return
            setFailed(false)
            setBusy(true)
            write(form, 'reasoningEffort', nextEffort).then(function (ok) {
              setBusy(false)
              if (!ok) setFailed(true)
            })
          }

          var unavailable = snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable'
          var disabled = !writable || unavailable || busy || snapshot === undefined || snapshot === null || snapshot.status === 'loading'
          var modelHint = catalog.status === 'loading'
            ? t.loading
            : catalog.status === 'error'
              ? t.menuFailed
              : catalog.status === 'ready' && models.length === 0
                ? t.menuEmpty
                : (!enabled && currentLabel !== '' ? t.menuOff + ' · ' + t.enabledHint : t.modelHint)

          var modelSelectValue = !enabled
            ? '__off__'
            : (seen || (provider !== '' && model !== '') ? currentKey : '')

          var effortOptions = !enabled
            ? [h('option', { key: '__off__', value: '__off__' }, t.menuOff)]
            : effortChoices.map(function (level) {
              return h('option', { key: level.id, value: level.id }, level.name)
            })

          return h('div', { className: 'ca-card' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.enabled),
                h('div', { className: 'ca-hint' }, unavailable ? t.unavailable : t.enabledHint)),
              h('button', {
                type: 'button',
                className: 'ca-switch',
                'data-on': enabled ? 'true' : 'false',
                'aria-pressed': enabled,
                'aria-label': t.enabled,
                disabled: disabled,
                onClick: onToggle,
              }, h('span', { className: 'ca-knob' }))),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.model),
                h('div', { className: 'ca-hint' }, modelHint)),
              h('select', {
                className: 'ca-select',
                value: modelSelectValue,
                disabled: disabled,
                onChange: onPickModel,
              }, options)),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.effort),
                h('div', { className: 'ca-hint' }, t.effortHint)),
              h('select', {
                className: 'ca-select',
                value: !enabled ? '__off__' : effort,
                disabled: disabled || !enabled,
                onChange: onEffort,
              }, effortOptions)),
            failed ? h('div', { className: 'ca-error' }, t.failed) : null,
            h('div', { className: 'ca-notice' }, t.notice))
        }

        // ---- 输入框模型菜单：一行「顾问」 -------------------------------------
        function AdvisorMenuRow(props) {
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
          var form = handles.form
          var enabled = value.enabled === true
          var provider = typeof value.provider === 'string' ? value.provider : ''
          var model = typeof value.model === 'string' ? value.model : ''
          var effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort : ''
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
          var displayName = model
          for (var m = 0; m < models.length; m += 1) {
            if (models[m].provider === provider && models[m].id === model) {
              displayName = models[m].name
              break
            }
          }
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

          var caption = !enabled
            ? t.menuOff
            : (model === '' ? t.menuNone : (effortLabel !== '' ? displayName + ' · ' + effortLabel : displayName))

          var toggle = function () {
            if (locked) return
            if (!enabled && (provider === '' || model === '')) {
              setOpen(true)
              return
            }
            var next = !enabled
            var run = write(form, 'enabled', next)
            run.then(function (ok) { if (!ok) reportFailure(t.failed) })
          }

          var choose = function (item) {
            if (locked) return
            if (item === null) {
              var offRun = write(form, 'enabled', false)
              offRun.then(function (ok) { if (!ok) reportFailure(t.failed) })
              setOpen(false)
              dismiss()
              return
            }
            var ops = [
              { op: 'set', path: ['provider'], value: item.provider },
              { op: 'set', path: ['model'], value: item.id },
              { op: 'set', path: ['enabled'], value: true },
            ]
            if (effort !== '' && item.reasoning !== null && typeof item.reasoning === 'object' && Array.isArray(item.reasoning.efforts)) {
              var supported = item.reasoning.efforts.some(function (lvl) { return lvl && lvl.id === effort })
              if (!supported) ops.push({ op: 'set', path: ['reasoningEffort'], value: '' })
            }
            var run = form !== undefined && form !== null && typeof form.mutate === 'function'
              ? form.mutate(ops).catch(function () { return false })
              : Promise.resolve(false)
            run.then(function (ok) { if (!ok) reportFailure(t.failed) })
            setOpen(false)
            dismiss()
          }

          var chooseEffort = function (nextEffort) {
            if (locked) return
            var ops = [{ op: 'set', path: ['reasoningEffort'], value: nextEffort }]
            if (!enabled && provider !== '' && model !== '') ops.push({ op: 'set', path: ['enabled'], value: true })
            var run = form !== undefined && form !== null && typeof form.mutate === 'function'
              ? form.mutate(ops).catch(function () { return false })
              : Promise.resolve(false)
            run.then(function (ok) { if (!ok) reportFailure(t.failed) })
          }

          var attachHScroll = function (el) {
            if (el === null || el === undefined || typeof el.addEventListener !== 'function') return
            if (el.__caHScrollAttached) return
            el.__caHScrollAttached = true

            el.addEventListener('wheel', function (event) {
              if (el.scrollWidth <= el.clientWidth) return
              var delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
              if (delta === 0) return
              el.scrollLeft += delta
              event.preventDefault()
              event.stopPropagation()
            }, { passive: false })

            var moved = false
            el.addEventListener('mousedown', function (event) {
              if (event.button !== 0 || el.scrollWidth <= el.clientWidth) return
              var startX = event.clientX
              var startLeft = el.scrollLeft
              moved = false
              var onMove = function (moveEvent) {
                var dx = moveEvent.clientX - startX
                if (Math.abs(dx) > 4) moved = true
                if (moved) el.scrollLeft = startLeft - dx
              }
              var onUp = function () {
                if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                  window.removeEventListener('mousemove', onMove)
                  window.removeEventListener('mouseup', onUp)
                }
                setTimeout(function () { moved = false }, 0)
              }
              if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('mousemove', onMove)
                window.addEventListener('mouseup', onUp)
              }
            })

            el.addEventListener('click', function (event) {
              if (!moved) return
              moved = false
              event.preventDefault()
              event.stopPropagation()
            }, true)
          }

          var stepScroll = function (event, delta) {
            var btn = event.currentTarget
            var strip = btn && btn.parentElement ? btn.parentElement.querySelector('.ca-menuEffortBar, .ca-menuTabs') : null
            if (strip) strip.scrollLeft += delta
          }

          var panel = null
          if (open) {
            var sticky = []
            if (models.length > 4) {
              sticky.push(h('div', { key: '__search_wrap__', className: 'ca-menuSearchWrap' },
                h('input', {
                  key: '__search__',
                  type: 'text',
                  className: 'ca-menuSearch',
                  placeholder: t.searchPlaceholder,
                  'aria-label': t.searchPlaceholder,
                  value: query,
                  onChange: function (event) { setQuery(event.target.value) },
                  onKeyDown: function (event) {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') {
                      event.stopPropagation()
                    } else if (event.key === 'Escape') {
                      event.stopPropagation()
                      if (query !== '') setQuery('')
                      else {
                        setSelectedTab(null)
                        setOpen(false)
                      }
                    }
                  },
                }),
                query !== ''
                  ? h('button', {
                    key: '__clear__',
                    type: 'button',
                    className: 'ca-menuSearchClear',
                    'aria-label': t.searchClear,
                    onClick: function () { setQuery('') },
                  }, '×')
                  : null))
            }
            if (provider !== '' && model !== '' && effortChoices.length > 1) {
              sticky.push(h('div', { key: '__effort_wrap__', className: 'ca-hStrip' },
                h('span', { key: '__label__', className: 'ca-menuEffortLabel' }, t.effort + ':'),
                h('button', {
                  key: '__effort_prev__',
                  type: 'button',
                  className: 'ca-scrollBtn',
                  'aria-label': 'Scroll left',
                  onClick: function (event) { stepScroll(event, -100) },
                }, '‹'),
                h('div', {
                  key: '__effort__',
                  className: 'ca-menuEffortBar',
                  role: 'group',
                  'aria-label': t.effort,
                  ref: attachHScroll,
                },
                effortChoices.map(function (level) {
                  var active = effort === level.id
                  return h('button', {
                    key: level.id || '__default__',
                    type: 'button',
                    className: 'ca-menuEffortPill',
                    'data-selected': active ? 'true' : 'false',
                    disabled: locked,
                    onClick: function () { chooseEffort(level.id) },
                  }, level.name)
                })),
                h('button', {
                  key: '__effort_next__',
                  type: 'button',
                  className: 'ca-scrollBtn',
                  'aria-label': 'Scroll right',
                  onClick: function (event) { stepScroll(event, 100) },
                }, '›')))
            }
            var grouped = {}
            var groupOrder = []
            for (var i = 0; i < models.length; i += 1) {
              var rawItem = models[i]
              if (!Object.prototype.hasOwnProperty.call(grouped, rawItem.provider)) {
                grouped[rawItem.provider] = { name: rawItem.providerName, items: [] }
                groupOrder.push(rawItem.provider)
              }
              grouped[rawItem.provider].items.push(rawItem)
            }

            var activeTab = selectedTab
            if (activeTab === null || (activeTab !== '__all__' && !Object.prototype.hasOwnProperty.call(grouped, activeTab))) {
              activeTab = provider !== '' && Object.prototype.hasOwnProperty.call(grouped, provider)
                ? provider
                : (groupOrder.length > 0 ? groupOrder[0] : '__all__')
            }

            if (groupOrder.length > 1) {
              sticky.push(h('div', { key: '__tabs_wrap__', className: 'ca-hStrip' },
                h('button', {
                  key: '__tabs_prev__',
                  type: 'button',
                  className: 'ca-scrollBtn',
                  'aria-label': 'Scroll left',
                  onClick: function (event) { stepScroll(event, -120) },
                }, '‹'),
                h('div', {
                  key: '__tabs__',
                  className: 'ca-menuTabs',
                  role: 'tablist',
                  'aria-label': t.menuPick,
                  ref: attachHScroll,
                },
                groupOrder.map(function (gid) {
                  var active = query.trim() === '' && activeTab === gid
                  return h('button', {
                    key: gid,
                    type: 'button',
                    role: 'tab',
                    'aria-selected': active,
                    className: 'ca-menuTab',
                    'data-active': active ? 'true' : 'false',
                    ref: active ? function (el) {
                      if (el && el.dataset && !el.dataset.caScrolled && typeof el.scrollIntoView === 'function') {
                        el.dataset.caScrolled = '1'
                        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                      }
                    } : undefined,
                    onClick: function (targetId) {
                      return function () {
                        setQuery('')
                        setSelectedTab(targetId)
                      }
                    }(gid),
                  }, grouped[gid].name)
                }).concat([
                  h('button', {
                    key: '__all__',
                    type: 'button',
                    role: 'tab',
                    'aria-selected': query.trim() === '' && activeTab === '__all__',
                    className: 'ca-menuTab',
                    'data-active': query.trim() === '' && activeTab === '__all__' ? 'true' : 'false',
                    onClick: function () {
                      setQuery('')
                      setSelectedTab('__all__')
                    },
                  }, t.allProviders),
                ])),
                h('button', {
                  key: '__tabs_next__',
                  type: 'button',
                  className: 'ca-scrollBtn',
                  'aria-label': 'Scroll right',
                  onClick: function (event) { stepScroll(event, 120) },
                }, '›')))
            }

            var listItems = []
            if (catalog.status === 'loading' || (!remoteReady && catalog.status === 'idle')) {
              listItems.push(h('div', { key: '__loading__', className: 'ca-menuItemProvider', style: { padding: '6px 10px' } }, t.loading))
            } else if (catalog.status === 'error') {
              listItems.push(h('div', { key: '__failed__', className: 'ca-menuItemProvider', style: { padding: '6px 10px' } }, t.menuFailed))
            } else if (catalog.status === 'ready' && models.length === 0) {
              listItems.push(h('div', { key: '__empty__', className: 'ca-menuItemProvider', style: { padding: '6px 10px' } }, t.menuEmpty))
            } else {
              var needle = query.trim().toLowerCase()
              var visibleGroups = needle !== '' || activeTab === '__all__'
                ? groupOrder
                : (Object.prototype.hasOwnProperty.call(grouped, activeTab) ? [activeTab] : groupOrder)
              var showGroupHeader = visibleGroups.length > 1
              var renderedCount = 0
              for (var g = 0; g < visibleGroups.length; g += 1) {
                var gid = visibleGroups[g]
                var bucket = grouped[gid]
                var filtered = []
                for (var idx = 0; idx < bucket.items.length; idx += 1) {
                  var candidate = bucket.items[idx]
                  if (needle !== '') {
                    var haystack = (candidate.name + ' ' + candidate.id + ' ' + candidate.providerName + ' ' + candidate.provider).toLowerCase()
                    if (haystack.indexOf(needle) === -1) continue
                  }
                  filtered.push(candidate)
                }
                if (filtered.length === 0) continue
                if (showGroupHeader) {
                  listItems.push(h('div', { key: '__grp_' + gid, className: 'ca-menuGroupLabel' }, bucket.name))
                }
                for (var fi = 0; fi < filtered.length; fi += 1) {
                  var entry = filtered[fi]
                  var selected = enabled && entry.provider === provider && entry.id === model
                  renderedCount += 1
                  listItems.push(h('button', {
                    key: entry.provider + '/' + entry.id,
                    type: 'button',
                    className: 'ca-menuItem',
                    'data-selected': selected ? 'true' : 'false',
                    onClick: function (target) { return function () { choose(target) } }(entry),
                  },
                  h('span', { className: 'ca-menuItemName' }, entry.name),
                  selected ? h('span', { className: 'ca-menuCheck', 'aria-hidden': 'true' }, '✓') : null))
                }
              }
              if (renderedCount === 0 && models.length > 0) {
                listItems.push(h('div', { key: '__search_empty__', className: 'ca-menuItemProvider', style: { padding: '6px 10px' } }, t.searchEmpty))
              }
            }

            panel = h('div', { className: 'ca-menuPanel', role: 'group', 'aria-label': t.menuPick },
              sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, sticky) : null,
              h('div', { className: 'ca-menuList' }, listItems),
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
    return module.exports
  },
})
