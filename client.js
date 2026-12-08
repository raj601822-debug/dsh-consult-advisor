// GENERATED FILE — DO NOT EDIT DIRECTLY.
// Edit modules in client-src/ and run `npm run build:client`.
//
// consult-advisor 的浏览器半边：设置页「顾问」小节 + 输入框模型菜单里的「顾问」入口。
// 零外部打包依赖，手写 lazy-CJS bundle（window.__ModuleLoader__.load），只 require('react')。
window.__ModuleLoader__.load({
  id: 'dsh-consult-advisor',
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports

    // ---- client-src/i18n.js ----
    // consult-advisor 前端文案字典与语言解析（由 scripts/build-client.mjs 拼入 client.js）。

    var TEXT = {
      zh: {
        nav: '顾问',
        title: '顾问',
        description: '把任意两个模型组成「主力 + 顾问」搭档。支持节点把关、疑难会诊与定时巡检三种模式；顾问只给建议，不改文件、不跑命令。',
        enabled: '启用顾问',
        enabledHint: '关闭后暂停顾问，上次选择的顾问模型与推理强度会自动保留，重新打开即恢复。',
        model: '顾问模型',
        modelHint: '不设默认模型，由你自由选择（可弱+强省额度，也可强+强跨厂商破局），记住上次选择。',
        pickModel: '选择模型',
        changeModel: '更换模型',
        collapsePicker: '收起列表',
        lastRemembered: '已关闭（记住上次：',
        lastRememberedEnd: '）',
        effort: '推理强度',
        effortHint: '仅作用于顾问模型；留空表示用该适配器的默认档位。',
        effortDefault: '默认',
        clearModel: '清除',
        testBtn: '测试应答',
        testingBtn: '测试中…',
        testHint: '发一条极短探活请求，确认该顾问路由当前能正常应答。',
        testOk: '应答正常',
        testFail: '应答失败',
        testNoEndpoint: '当前前端无法直连测试接口，可在对话中运行 /advisor test 测活。',
        strategy: '协作模式',
        strategyMinimax: '节点把关',
        strategyMinimaxShort: '把关',
        strategyMinimaxHint: '对齐 MiniMax Code 经典节奏：动手前、卡住、换方向、交付前四个节点介入，顾问输出约 300 词精炼三段复核。',
        strategyBreakthrough: '疑难会诊',
        strategyBreakthroughShort: '会诊',
        strategyBreakthroughHint: '平时零打扰，遇到难题、关键决策、证据冲突或连续失败时请顾问会诊；覆盖编程、论文、PPT、学习等全场景，允许给出推导、结构与关键改法。',
        strategyProactive: '定时巡检',
        strategyProactiveShort: '巡检',
        strategyProactiveHint: '对齐 MiniMax Code v3.1.22 主动巡检模式：不交由主模型自主调用，由运行时每隔固定步数自动请顾问审阅进展并注入建议。',
        reviewEverySteps: '巡检间隔',
        reviewEveryStepsHint: '每隔多少步自动请顾问巡检一次（默认 10 步，可填 1–100）。',
        stepsUnit: '步',
        scope: '生效范围',
        scopeAll: '所有主模型',
        scopeAllHint: '当前任意主模型均可触发顾问（主模型与顾问完全相同时自动跳过，避免自问自答）。',
        scopeSelected: '仅指定主模型',
        scopeSelectedHint: '只在你勾选的主模型上自动启用（例如 Flash / 轻量模型或指定主力）；未勾选模型零干扰，需要时仍可用 /advisor 临时接管。',
        mainModelsManage: '勾选适用主模型',
        mainModelsClose: '完成勾选',
        mainModelsEmpty: '尚未勾选任何主模型，请点击上方按钮勾选。',
        mainModelsSearch: '搜索主模型…',
        mainModelsRemove: '移除',
        statsTitle: '本次运行统计',
        statsHint: '仅统计本次宿主运行期间的调用元数据（次数、耗时与 Token），不含任何对话正文。',
        statsLoadBtn: '查看统计',
        statsRefreshBtn: '刷新统计',
        statsLoading: '读取统计中…',
        statsEmpty: '本次宿主运行期间尚未发起顾问调用。',
        statsUnavailable: '当前环境无法读取统计接口，可在对话中运行 /advisor status 查看本会话统计。',
        statsCalls: '调用次数',
        statsAvgLatency: '平均耗时',
        statsTokens: '累计 Token',
        statsMainTokens: '主模型 Token',
        statsLast: '最近状态',
        statsOkLabel: '成功',
        statsFailLabel: '失败',
        statsProactiveLabel: '巡检',
        statsSessionsLabel: '会话',
        allProviders: '全部',
        searchPlaceholder: '搜索顾问模型…',
        searchEmpty: '没有匹配的模型。',
        notice: '开启后，顾问会看到当前对话（含工具调用参数、工具结果与窗口内图片）并独立计费。对话含敏感信息时，先确认顾问模型的提供方。',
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
        menuNotice: '开启后每次咨询将把对话上下文（含工具参数、工具结果与图片）发给所选顾问模型。',
        searchClear: '清空搜索',
        save: '保存',
        saving: '保存中…',
        saved: '已保存',
        failed: '保存失败，请重试。',
      },
      en: {
        nav: 'Advisor',
        title: 'Advisor',
        description: 'Pair any main model with any advisor model — lightweight + strong or cross-vendor dual strong models. The advisor only advises; it never edits files or runs commands.',
        enabled: 'Enable advisor',
        enabledHint: 'Turning this off pauses consultations while remembering your last advisor model and effort.',
        model: 'Advisor model',
        modelHint: 'No built-in default — pick any model you want; your last selection is remembered.',
        pickModel: 'Pick model',
        changeModel: 'Change',
        collapsePicker: 'Close',
        lastRemembered: 'Off (last: ',
        lastRememberedEnd: ')',
        effort: 'Reasoning effort',
        effortHint: 'Applies only to the advisor model. Empty uses the adapter default.',
        effortDefault: 'Default',
        clearModel: 'Clear',
        testBtn: 'Test response',
        testingBtn: 'Testing…',
        testHint: 'Send a tiny connectivity probe to verify this advisor model responds.',
        testOk: 'OK',
        testFail: 'Failed',
        testNoEndpoint: 'Probe endpoint unavailable here; run /advisor test in a chat.',
        strategy: 'Collaboration mode',
        strategyMinimax: 'Checkpoint Review',
        strategyMinimaxShort: 'Review',
        strategyMinimaxHint: 'Classic MiniMax Code rhythm: consults before acting, when stuck, before pivoting, and at wrap-up with concise ~300-word 3-part reviews.',
        strategyBreakthrough: 'Hard-Case Consult',
        strategyBreakthroughShort: 'Consult',
        strategyBreakthroughHint: 'Quiet on routine work; steps in for hard problems, critical trade-offs, conflicting evidence, or repeated failures across coding, writing, slides, and study.',
        strategyProactive: 'Periodic Patrol',
        strategyProactiveShort: 'Patrol',
        strategyProactiveHint: 'Matches MiniMax Code v3.1.22 proactive mode: the runtime automatically triggers an advisor review every N steps and injects advice into the conversation.',
        reviewEverySteps: 'Review interval',
        reviewEveryStepsHint: 'Run an automatic advisor review every N steps (default 10, range 1–100).',
        stepsUnit: 'steps',
        scope: 'Active main models',
        scopeAll: 'All main models',
        scopeAllHint: 'Available for any main model (automatically skipped when main and advisor are the exact same model).',
        scopeSelected: 'Selected main models only',
        scopeSelectedHint: 'Auto-enabled only on the main models you check below; other models stay untouched unless you run /advisor in a session.',
        mainModelsManage: 'Choose main models',
        mainModelsClose: 'Done',
        mainModelsEmpty: 'No main models selected yet.',
        mainModelsSearch: 'Search main models…',
        mainModelsRemove: 'Remove',
        statsTitle: 'Runtime stats',
        statsHint: 'Metadata-only counters for this host session (calls, latency, tokens); never stores message text.',
        statsLoadBtn: 'Load stats',
        statsRefreshBtn: 'Refresh',
        statsLoading: 'Loading stats…',
        statsEmpty: 'No advisor consultations recorded in this host run yet.',
        statsUnavailable: 'Stats endpoint unavailable here; run /advisor status in a chat to view session stats.',
        statsCalls: 'Calls',
        statsAvgLatency: 'Avg latency',
        statsTokens: 'Tokens',
        statsMainTokens: 'Main-model tokens',
        statsLast: 'Last call',
        statsOkLabel: 'ok',
        statsFailLabel: 'failed',
        statsProactiveLabel: 'patrol',
        statsSessionsLabel: 'sessions',
        allProviders: 'All',
        searchPlaceholder: 'Search advisor models…',
        searchEmpty: 'No matching models.',
        notice: 'While enabled, consultations send conversation context (including tool arguments, tool results, and images) to the chosen advisor model.',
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
        menuNotice: 'While on, consultations send conversation context (tool arguments, tool results, and images included) to the chosen model.',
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

    // ---- client-src/styles.js ----
    // consult-advisor 前端样式与横向滚动辅助（由 scripts/build-client.mjs 拼入 client.js）。

    var CSS = [
      '.ca-card{display:flex;flex-direction:column;gap:18px;padding:4px 0 8px}',
      '.ca-row{display:flex;justify-content:space-between;align-items:center;gap:24px}',
      '.ca-section{display:flex;flex-direction:column;gap:8px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2))}',
      '.ca-title{font-size:14px;line-height:20px;font-weight:500}',
      '.ca-hint{color:var(--dsw-alias-label-secondary,#777);margin-top:3px;font-size:12px;line-height:18px;max-width:560px}',
      '.ca-notice{color:var(--dsw-alias-label-secondary,#777);font-size:12px;line-height:18px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));padding-top:12px}',
      '.ca-switch{position:relative;display:inline-flex;flex:none;width:36px;height:20px;border-radius:10px;border:0;padding:0;cursor:pointer;background:rgba(127,127,127,.35);transition:background .15s}',
      '.ca-switch[data-on="true"]{background:var(--dsw-alias-state-success-primary,#0a7)}',
      '.ca-switch:disabled{opacity:.5;cursor:default}',
      '.ca-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .15s}',
      '.ca-switch[data-on="true"] .ca-knob{transform:translateX(16px)}',
      '.ca-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.4));background:transparent;color:inherit;font:inherit;font-size:12px;line-height:16px;padding:5px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}',
      '.ca-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.ca-btn:disabled{opacity:.45;cursor:default}',
      '.ca-btnPrimary{border-color:var(--dsw-alias-state-business-primary,#0a7);color:var(--dsw-alias-state-business-primary,#0a7)}',
      '.ca-btnRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.ca-modelSummary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));background:rgba(127,127,127,.04)}',
      '.ca-modelSummaryMain{min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.ca-modelSummaryName{font-size:13px;line-height:18px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-modelSummarySub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#777);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-segGroup{display:inline-flex;flex-wrap:wrap;gap:6px}',
      '.ca-segBtn{border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.35));background:transparent;color:inherit;font:inherit;font-size:12px;line-height:18px;padding:5px 12px;border-radius:6px;cursor:pointer;white-space:nowrap}',
      '.ca-segBtn:hover:not(:disabled){background:rgba(127,127,127,.1)}',
      '.ca-segBtn[data-active="true"]{background:var(--dsw-alias-state-business-primary,#0a7);color:#fff;border-color:transparent;font-weight:600}',
      '.ca-segBtn:disabled{opacity:.45;cursor:default}',
      '.ca-stepsRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:rgba(127,127,127,.03)}',
      '.ca-stepsInputWrap{display:inline-flex;align-items:center;gap:6px}',
      '.ca-stepsInput{width:60px;font:inherit;font-size:12px;line-height:18px;padding:3px 6px;border-radius:5px;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.4));background:transparent;color:inherit;text-align:center}',
      '.ca-probeResult{font-size:12px;line-height:18px;padding:6px 10px;border-radius:6px;border:.5px solid transparent}',
      '.ca-probeOk{color:var(--dsw-alias-state-success-primary,#0a7);background:rgba(10,167,119,.08);border-color:rgba(10,167,119,.25)}',
      '.ca-probeFail{color:var(--dsw-alias-state-error-primary,#c33);background:rgba(204,51,51,.08);border-color:rgba(204,51,51,.25)}',
      '.ca-probePending{color:var(--dsw-alias-label-secondary,#777);background:rgba(127,127,127,.07)}',
      '.ca-statsGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}',
      '.ca-statTile{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:rgba(127,127,127,.03)}',
      '.ca-statLabel{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#777)}',
      '.ca-statValue{font-size:13px;line-height:18px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-statSub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#888);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}',
      '.ca-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:999px;font-size:12px;line-height:16px;background:rgba(127,127,127,.12);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24))}',
      '.ca-chipRemove{border:0;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0 2px;opacity:.7}',
      '.ca-chipRemove:hover{opacity:1}',
      '.ca-inlinePicker{display:flex;flex-direction:column;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:8px;overflow:hidden;max-height:290px;background:rgba(127,127,127,.02)}',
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
      '.ca-menuPanel{display:flex;flex-direction:column;min-height:0;width:min(340px,calc(100vw - 40px));max-width:100%;max-height:min(340px,calc(100dvh - 148px));overflow:hidden;margin-top:2px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2))}',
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
      '.ca-menuEffortPill:disabled{opacity:.45;cursor:default}',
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
      var id = 'dsh-consult-advisor/ui.css'
      if (document.querySelector('style[data-plugin-css=' + JSON.stringify(id) + ']') !== null) return
      var tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-consult-advisor'
      tag.dataset.pluginCss = id
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function attachHScroll(el) {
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

    function stepScroll(event, delta) {
      var btn = event.currentTarget
      var strip = btn && btn.parentElement ? btn.parentElement.querySelector('.ca-menuEffortBar, .ca-menuTabs') : null
      if (strip) strip.scrollLeft += delta
    }

    // ---- client-src/catalog.js ----
    // consult-advisor 前端常量、模型目录归一化与宿主端点请求（由 scripts/build-client.mjs 拼入 client.js）。

    var NS = 'consult-advisor'
    var PROBE_PATH = '/plugins/consult-advisor/test'
    var STATS_PATH = '/plugins/consult-advisor/stats'

    function normalizeKey(provider, model) {
      var p = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
      var m = typeof model === 'string' ? model.trim() : ''
      return p !== '' && m !== '' ? p + '/' + m : ''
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

    // ---- client-src/browser.js ----
    // consult-advisor 共享模型浏览器与推理强度条（由 scripts/build-client.mjs 拼入 client.js）。

    function createCatalogBrowserHelpers(h) {
      /**
       * 共用模型浏览器（支持厂商横向 Tab、实时搜索、单选或多选）。
       */
      function renderCatalogBrowser(opts) {
        var t = opts.t
        var models = opts.models
        var catalog = opts.catalog
        var remoteReady = opts.remoteReady
        var query = opts.query
        var setQuery = opts.setQuery
        var selectedTab = opts.selectedTab
        var setSelectedTab = opts.setSelectedTab
        var defaultProvider = opts.defaultProvider || ''
        var searchPlaceholder = opts.searchPlaceholder || t.searchPlaceholder
        var alwaysShowSearch = opts.alwaysShowSearch === true
        var extraSticky = opts.extraSticky || []
        var isSelected = opts.isSelected
        var onSelect = opts.onSelect
        var onEscapeClose = opts.onEscapeClose

        var sticky = []
        if (alwaysShowSearch || models.length > 4) {
          sticky.push(h('div', { key: '__search_wrap__', className: 'ca-menuSearchWrap' },
            h('input', {
              key: '__search__',
              type: 'text',
              className: 'ca-menuSearch',
              placeholder: searchPlaceholder,
              'aria-label': searchPlaceholder,
              value: query,
              onChange: function (event) { setQuery(event.target.value) },
              onKeyDown: function (event) {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') {
                  event.stopPropagation()
                } else if (event.key === 'Escape') {
                  event.stopPropagation()
                  if (query !== '') setQuery('')
                  else if (typeof onEscapeClose === 'function') onEscapeClose()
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

        for (var es = 0; es < extraSticky.length; es += 1) sticky.push(extraSticky[es])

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
          activeTab = defaultProvider !== '' && Object.prototype.hasOwnProperty.call(grouped, defaultProvider)
            ? defaultProvider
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
              var selected = isSelected(entry)
              renderedCount += 1
              listItems.push(h('button', {
                key: entry.provider + '/' + entry.id,
                type: 'button',
                className: 'ca-menuItem',
                'data-selected': selected ? 'true' : 'false',
                onClick: function (target) { return function () { onSelect(target) } }(entry),
              },
              h('span', { className: 'ca-menuItemName' }, entry.name),
              selected ? h('span', { className: 'ca-menuCheck', 'aria-hidden': 'true' }, '✓') : null))
            }
          }
          if (renderedCount === 0 && models.length > 0) {
            listItems.push(h('div', { key: '__search_empty__', className: 'ca-menuItemProvider', style: { padding: '6px 10px' } }, t.searchEmpty))
          }
        }

        return { sticky: sticky, listItems: listItems }
      }

      function renderEffortStrip(t, effortChoices, effort, disabled, onPick) {
        return h('div', { key: '__effort_wrap__', className: 'ca-hStrip' },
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
              disabled: disabled,
              onClick: function () { onPick(level.id) },
            }, level.name)
          })),
          h('button', {
            key: '__effort_next__',
            type: 'button',
            className: 'ca-scrollBtn',
            'aria-label': 'Scroll right',
            onClick: function (event) { stepScroll(event, 100) },
          }, '›'))
      }

      return {
        renderCatalogBrowser: renderCatalogBrowser,
        renderEffortStrip: renderEffortStrip,
      }
    }

    // ---- client-src/settings-section.js ----
    // consult-advisor 设置页「顾问」小节（由 scripts/build-client.mjs 拼入 client.js）。

    function createAdvisorSection(deps) {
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
      var renderCatalogBrowser = deps.renderCatalogBrowser
      var renderEffortStrip = deps.renderEffortStrip

      function renderStatsBody(t, statsState) {
        if (statsState.status === 'idle') return null
        if (statsState.status === 'loading') {
          return h('div', { className: 'ca-probeResult ca-probePending', role: 'status', 'data-stats-status': 'loading' }, t.statsLoading)
        }
        if (statsState.status === 'unavailable') {
          return h('div', { className: 'ca-probeResult ca-probePending', role: 'status', 'data-stats-status': 'unavailable' }, t.statsUnavailable)
        }
        var g = statsState.data
        if (!g || typeof g.totalCalls !== 'number' || g.totalCalls <= 0) {
          return h('div', { className: 'ca-hint', role: 'status', 'data-stats-status': 'empty' }, t.statsEmpty)
        }
        var avgMs = g.totalCalls > 0 ? (g.totalDurationMs / g.totalCalls) : 0
        var callSubParts = [
          (g.okCalls || 0) + ' ' + t.statsOkLabel,
          (g.failedCalls || 0) + ' ' + t.statsFailLabel,
        ]
        if (g.proactiveCalls > 0) callSubParts.push(g.proactiveCalls + ' ' + t.statsProactiveLabel)
        if (g.sessionCount > 0) callSubParts.push(g.sessionCount + ' ' + t.statsSessionsLabel)
        var tokenValue = g.hasUsage ? (String(g.inputTokens || 0) + ' / ' + String(g.outputTokens || 0)) : '—'
        var tokenSub = g.hasUsage && typeof g.totalTokens === 'number' ? ('total ' + g.totalTokens) : ''
        var lastParts = [g.lastStatus || '—']
        if (g.lastVerdict) lastParts.push(g.lastVerdict)
        var lastSubParts = []
        if (g.lastRoute) lastSubParts.push(g.lastRoute)
        if (typeof g.lastDurationMs === 'number') lastSubParts.push(formatDurationMs(g.lastDurationMs))

        // 主模型侧（按 token 计费）与顾问侧（订阅配额）单位不同，分开显示。
        var mainValue = g.hasMainUsage ? String(g.mainTotalTokens || 0) : '—'
        var mainSubParts = []
        if (g.hasMainUsage) {
          mainSubParts.push('in ' + (g.mainBilledInputTokens || 0))
          mainSubParts.push('out ' + (g.mainOutputTokens || 0))
          if ((g.mainCacheReadTokens || 0) > 0) mainSubParts.push('cache ' + g.mainCacheReadTokens)
        }

        return h('div', { className: 'ca-statsGrid', 'data-stats-status': 'ready' },
          h('div', { className: 'ca-statTile' },
            h('div', { className: 'ca-statLabel' }, t.statsCalls),
            h('div', { className: 'ca-statValue' }, String(g.totalCalls)),
            h('div', { className: 'ca-statSub' }, callSubParts.join(' · '))),
          h('div', { className: 'ca-statTile' },
            h('div', { className: 'ca-statLabel' }, t.statsAvgLatency),
            h('div', { className: 'ca-statValue' }, formatDurationMs(avgMs)),
            h('div', { className: 'ca-statSub' }, formatDurationMs(g.totalDurationMs || 0))),
          h('div', { className: 'ca-statTile' },
            h('div', { className: 'ca-statLabel' }, t.statsTokens),
            h('div', { className: 'ca-statValue' }, tokenValue),
            tokenSub ? h('div', { className: 'ca-statSub' }, tokenSub) : null),
          h('div', { className: 'ca-statTile' },
            h('div', { className: 'ca-statLabel' }, t.statsMainTokens),
            h('div', { className: 'ca-statValue' }, mainValue),
            mainSubParts.length > 0 ? h('div', { className: 'ca-statSub' }, mainSubParts.join(' · ')) : null),
          h('div', { className: 'ca-statTile' },
            h('div', { className: 'ca-statLabel' }, t.statsLast),
            h('div', { className: 'ca-statValue' }, lastParts.join(' · ')),
            lastSubParts.length > 0 ? h('div', { className: 'ca-statSub' }, lastSubParts.join(' · ')) : null))
      }

      return function AdvisorSection() {
        var t = useLang()
        var snapshot = useForm()
        var remoteReady = useRemoteReady()
        var value = valueOf(snapshot)
        var writable = snapshot === undefined || snapshot === null || snapshot.writable !== false
        var form = getForm()
        var enabled = value.enabled === true
        var provider = typeof value.provider === 'string' ? value.provider : ''
        var model = typeof value.model === 'string' ? value.model : ''
        var effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort : ''
        var strategy = value.strategy === 'breakthrough' || value.strategy === 'proactive' ? value.strategy : 'minimax'
        var reviewEverySteps = typeof value.reviewEverySteps === 'number' && Number.isFinite(value.reviewEverySteps) && value.reviewEverySteps >= 1
          ? Math.min(100, Math.round(value.reviewEverySteps))
          : 10
        var scopeMode = value.scope === 'selected' ? 'selected' : 'all'
        var mainModels = normalizeStringList(value.mainModels)

        var catalogState = useState({ status: 'loading', groups: [], error: undefined })
        var catalog = catalogState[0]
        var setCatalog = catalogState[1]
        var busyState = useState(false)
        var busy = busyState[0]
        var setBusy = busyState[1]
        var failState = useState(false)
        var failed = failState[0]
        var setFailed = failState[1]

        // 顾问模型选择器展开/搜索/Tab 状态
        var pickerOpenState = useState(false)
        var pickerOpen = pickerOpenState[0]
        var setPickerOpen = pickerOpenState[1]
        var queryState = useState('')
        var query = queryState[0]
        var setQuery = queryState[1]
        var tabState = useState(null)
        var selectedTab = tabState[0]
        var setSelectedTab = tabState[1]

        // 主模型多选器展开/搜索/Tab 状态
        var mainPickerOpenState = useState(false)
        var mainPickerOpen = mainPickerOpenState[0]
        var setMainPickerOpen = mainPickerOpenState[1]
        var mainQueryState = useState('')
        var mainQuery = mainQueryState[0]
        var setMainQuery = mainQueryState[1]
        var mainTabState = useState(null)
        var mainSelectedTab = mainTabState[0]
        var setMainSelectedTab = mainTabState[1]

        // 测活状态
        var probeState = useState({ status: 'idle', message: '' })
        var probe = probeState[0]
        var setProbe = probeState[1]

        // 本次运行统计状态（按需加载/刷新，避免额外后台请求）
        var statsStateHook = useState({ status: 'idle', data: null })
        var statsState = statsStateHook[0]
        var setStatsState = statsStateHook[1]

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
        var hasModel = provider !== '' && model !== ''
        var labelInfo = hasModel ? findModelLabel(models, provider, model) : { providerName: '', name: '' }
        var currentDisplay = hasModel ? (labelInfo.providerName + ' · ' + labelInfo.name) : t.menuNone
        var effortChoices = effortsFor(models, provider, model, effort, t.effortDefault)

        var unavailable = snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable'
        var disabled = !writable || unavailable || busy || snapshot === undefined || snapshot === null || snapshot.status === 'loading'

        var runOps = function (ops) {
          setFailed(false)
          setBusy(true)
          return mutateOps(form, ops).then(function (ok) {
            setBusy(false)
            if (!ok) setFailed(true)
            return ok
          })
        }

        var onToggle = function () {
          // 关闭时保留上次选择的模型；首次未选模型时点开，顺手展开模型选择器。
          if (!enabled && !hasModel) {
            setPickerOpen(true)
            return
          }
          runOps([{ op: 'set', path: ['enabled'], value: !enabled }])
        }

        var onSelectAdvisorModel = function (entry) {
          var ops = [
            { op: 'set', path: ['provider'], value: entry.provider },
            { op: 'set', path: ['model'], value: entry.id },
          ]
          if (!enabled) ops.push({ op: 'set', path: ['enabled'], value: true })
          if (effort !== '' && entry.reasoning !== null && typeof entry.reasoning === 'object' && Array.isArray(entry.reasoning.efforts)) {
            var supported = entry.reasoning.efforts.some(function (lvl) { return lvl && lvl.id === effort })
            if (!supported) ops.push({ op: 'set', path: ['reasoningEffort'], value: '' })
          }
          setProbe({ status: 'idle', message: '' })
          setPickerOpen(false)
          setQuery('')
          runOps(ops)
        }

        var onClearModel = function () {
          setProbe({ status: 'idle', message: '' })
          runOps([
            { op: 'set', path: ['provider'], value: '' },
            { op: 'set', path: ['model'], value: '' },
            { op: 'set', path: ['reasoningEffort'], value: '' },
            { op: 'set', path: ['enabled'], value: false },
          ])
        }

        var onPickEffort = function (nextEffort) {
          setProbe({ status: 'idle', message: '' })
          runOps([{ op: 'set', path: ['reasoningEffort'], value: nextEffort }])
        }

        var onTestAdvisor = function () {
          if (!hasModel || probe.status === 'pending') return
          setProbe({ status: 'pending', message: t.testingBtn })
          postProbe({
            provider: provider,
            model: model,
            reasoningEffort: effort,
          }).then(function (result) {
            if (result && result.ok === true) {
              var sec = typeof result.durationMs === 'number'
                ? (result.durationMs >= 1000 ? (result.durationMs / 1000).toFixed(1) + 's' : result.durationMs + 'ms')
                : ''
              var parts = [t.testOk]
              if (sec !== '') parts.push(sec)
              if (result.replyPreview) parts.push('"' + result.replyPreview + '"')
              setProbe({ status: 'ok', message: parts.join(' · ') })
              return
            }
            if (result && result.status === 'no_endpoint') {
              setProbe({ status: 'fail', message: t.testNoEndpoint })
              return
            }
            var detail = [result && result.reason, result && result.code, result && result.httpStatus].filter(Boolean).join(' / ')
            var errSec = result && typeof result.durationMs === 'number' && result.durationMs > 0
              ? ' · ' + result.durationMs + 'ms'
              : ''
            setProbe({ status: 'fail', message: t.testFail + errSec + (detail ? ' · ' + detail : '') })
          })
        }

        var onRefreshStats = function () {
          if (statsState.status === 'loading') return
          setStatsState({ status: 'loading', data: statsState.data })
          fetchStats().then(function (result) {
            if (result && result.ok === true && result.global && typeof result.global === 'object') {
              setStatsState({ status: 'ready', data: result.global })
              return
            }
            setStatsState({ status: 'unavailable', data: null })
          })
        }

        var onPickStrategy = function (nextStrategy) {
          if (nextStrategy === strategy) return
          runOps([{ op: 'set', path: ['strategy'], value: nextStrategy }])
        }

        var onPickSteps = function (rawSteps) {
          var n = Math.round(Number(rawSteps))
          if (!Number.isFinite(n) || n < 1) return
          var clamped = Math.max(1, Math.min(100, n))
          if (clamped === reviewEverySteps) return
          runOps([{ op: 'set', path: ['reviewEverySteps'], value: clamped }])
        }

        var onPickScope = function (nextScope) {
          if (nextScope === scopeMode) return
          if (nextScope === 'selected' && mainModels.length === 0) setMainPickerOpen(true)
          runOps([{ op: 'set', path: ['scope'], value: nextScope }])
        }

        var onToggleMainModel = function (entry) {
          var key = normalizeKey(entry.provider, entry.id)
          if (key === '') return
          var exists = mainModels.indexOf(key) !== -1
          var nextList = exists
            ? mainModels.filter(function (item) { return item !== key })
            : mainModels.concat([key])
          runOps([{ op: 'set', path: ['mainModels'], value: nextList }])
        }

        var onRemoveMainModel = function (key) {
          var nextList = mainModels.filter(function (item) { return item !== key })
          runOps([{ op: 'set', path: ['mainModels'], value: nextList }])
        }

        var advisorPickerNode = null
        if (pickerOpen) {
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
            alwaysShowSearch: true,
            isSelected: function (entry) { return entry.provider === provider && entry.id === model },
            onSelect: onSelectAdvisorModel,
            onEscapeClose: function () { setPickerOpen(false) },
          })
          advisorPickerNode = h('div', { className: 'ca-inlinePicker', 'data-picker': 'advisor' },
            built.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, built.sticky) : null,
            h('div', { className: 'ca-menuList' }, built.listItems))
        }

        var mainPickerNode = null
        if (scopeMode === 'selected' && mainPickerOpen) {
          var mainBuilt = renderCatalogBrowser({
            t: t,
            models: models,
            catalog: catalog,
            remoteReady: remoteReady,
            query: mainQuery,
            setQuery: setMainQuery,
            selectedTab: mainSelectedTab,
            setSelectedTab: setMainSelectedTab,
            defaultProvider: '',
            searchPlaceholder: t.mainModelsSearch,
            alwaysShowSearch: true,
            isSelected: function (entry) { return mainModels.indexOf(normalizeKey(entry.provider, entry.id)) !== -1 },
            onSelect: onToggleMainModel,
            onEscapeClose: function () { setMainPickerOpen(false) },
          })
          mainPickerNode = h('div', { className: 'ca-inlinePicker', 'data-picker': 'main-models' },
            mainBuilt.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, mainBuilt.sticky) : null,
            h('div', { className: 'ca-menuList' }, mainBuilt.listItems))
        }

        var summaryTitle = !enabled && hasModel
          ? t.lastRemembered + currentDisplay + t.lastRememberedEnd
          : currentDisplay
        var summarySub = hasModel ? (provider + '/' + model) : t.modelHint

        var probeNode = null
        if (probe.status !== 'idle') {
          var probeClass = probe.status === 'ok'
            ? 'ca-probeResult ca-probeOk'
            : (probe.status === 'fail' ? 'ca-probeResult ca-probeFail' : 'ca-probeResult ca-probePending')
          probeNode = h('div', { className: probeClass, role: 'status', 'data-probe-status': probe.status }, probe.message)
        }

        return h('div', { className: 'ca-card' },
          // 1. 总开关
          h('div', { className: 'ca-row' },
            h('div', null,
              h('div', { className: 'ca-title' }, t.enabled),
              h('div', { className: 'ca-hint' }, unavailable ? t.unavailable : t.enabledHint)),
            h('button', {
              type: 'button',
              className: 'ca-switch',
              role: 'switch',
              'aria-checked': enabled,
              'data-on': enabled ? 'true' : 'false',
              'aria-label': t.enabled,
              disabled: disabled,
              onClick: onToggle,
            }, h('span', { className: 'ca-knob' }))),

          // 2. 顾问模型 + 测活 + 推理强度
          h('div', { className: 'ca-section' },
            h('div', null,
              h('div', { className: 'ca-title' }, t.model),
              h('div', { className: 'ca-hint' }, t.modelHint)),
            h('div', { className: 'ca-modelSummary' },
              h('div', { className: 'ca-modelSummaryMain' },
                h('div', { className: 'ca-modelSummaryName' }, summaryTitle),
                h('div', { className: 'ca-modelSummarySub' }, summarySub)),
              h('div', { className: 'ca-btnRow' },
                h('button', {
                  type: 'button',
                  className: 'ca-btn ca-btnPrimary',
                  'data-action': 'pick-advisor',
                  disabled: disabled,
                  onClick: function () { setPickerOpen(!pickerOpen) },
                }, pickerOpen ? t.collapsePicker : (hasModel ? t.changeModel : t.pickModel)),
                h('button', {
                  type: 'button',
                  className: 'ca-btn',
                  'data-action': 'test-advisor',
                  disabled: !hasModel || probe.status === 'pending',
                  onClick: onTestAdvisor,
                }, probe.status === 'pending' ? t.testingBtn : t.testBtn),
                hasModel
                  ? h('button', {
                    type: 'button',
                    className: 'ca-btn',
                    'data-action': 'clear-advisor',
                    disabled: disabled,
                    onClick: onClearModel,
                  }, t.clearModel)
                  : null)),
            probeNode,
            hasModel && effortChoices.length > 1
              ? renderEffortStrip(t, effortChoices, effort, disabled || !enabled, onPickEffort)
              : null,
            advisorPickerNode),

          // 3. 协作模式三档切换（节点把关 / 疑难会诊 / 定时巡检）
          h('div', { className: 'ca-section' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.strategy),
                h('div', { className: 'ca-hint' },
                  strategy === 'proactive'
                    ? t.strategyProactiveHint
                    : (strategy === 'breakthrough' ? t.strategyBreakthroughHint : t.strategyMinimaxHint))),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.strategy },
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-strategy': 'minimax',
                  'data-active': strategy === 'minimax' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickStrategy('minimax') },
                }, t.strategyMinimax),
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-strategy': 'breakthrough',
                  'data-active': strategy === 'breakthrough' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickStrategy('breakthrough') },
                }, t.strategyBreakthrough),
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-strategy': 'proactive',
                  'data-active': strategy === 'proactive' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickStrategy('proactive') },
                }, t.strategyProactive))),
            strategy === 'proactive'
              ? h('div', { className: 'ca-stepsRow', 'data-proactive-steps': 'true' },
                h('div', null,
                  h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.reviewEverySteps),
                  h('div', { className: 'ca-hint', style: { marginTop: '2px' } }, t.reviewEveryStepsHint)),
                h('div', { className: 'ca-btnRow' },
                  [5, 10, 15, 20].map(function (preset) {
                    return h('button', {
                      key: String(preset),
                      type: 'button',
                      className: 'ca-menuEffortPill',
                      'data-step-preset': String(preset),
                      'data-selected': reviewEverySteps === preset ? 'true' : 'false',
                      disabled: disabled,
                      onClick: function () { onPickSteps(preset) },
                    }, preset + ' ' + t.stepsUnit)
                  }),
                  h('span', { className: 'ca-stepsInputWrap' },
                    h('input', {
                      type: 'number',
                      min: 1,
                      max: 100,
                      className: 'ca-stepsInput',
                      'aria-label': t.reviewEverySteps,
                      value: reviewEverySteps,
                      disabled: disabled,
                      onChange: function (event) { onPickSteps(event.target.value) },
                    }),
                    h('span', { className: 'ca-hint', style: { marginTop: 0 } }, t.stepsUnit))))
              : null),

          // 4. 生效范围 + 指定主模型多选
          h('div', { className: 'ca-section' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.scope),
                h('div', { className: 'ca-hint' }, scopeMode === 'selected' ? t.scopeSelectedHint : t.scopeAllHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.scope },
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-scope': 'all',
                  'data-active': scopeMode === 'all' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickScope('all') },
                }, t.scopeAll),
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-scope': 'selected',
                  'data-active': scopeMode === 'selected' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickScope('selected') },
                }, t.scopeSelected))),
            scopeMode === 'selected'
              ? h('div', { className: 'ca-btnRow' },
                h('button', {
                  type: 'button',
                  className: 'ca-btn',
                  'data-action': 'manage-main-models',
                  disabled: disabled,
                  onClick: function () { setMainPickerOpen(!mainPickerOpen) },
                }, mainPickerOpen ? t.mainModelsClose : t.mainModelsManage))
              : null,
            scopeMode === 'selected'
              ? (mainModels.length > 0
                ? h('div', { className: 'ca-chips' }, mainModels.map(function (key) {
                  var slash = key.indexOf('/')
                  var mp = key.slice(0, slash)
                  var mm = key.slice(slash + 1)
                  var info = findModelLabel(models, mp, mm)
                  return h('span', { key: key, className: 'ca-chip', 'data-main-model': key },
                    h('span', null, info.providerName + ' · ' + info.name),
                    h('button', {
                      type: 'button',
                      className: 'ca-chipRemove',
                      'aria-label': t.mainModelsRemove + ' ' + info.name,
                      disabled: disabled,
                      onClick: function () { onRemoveMainModel(key) },
                    }, '×'))
                }))
                : h('div', { className: 'ca-hint' }, t.mainModelsEmpty))
              : null,
            mainPickerNode),

          // 5. 本次运行轻量统计（按需拉取，纯元数据）
          h('div', { className: 'ca-section', 'data-section': 'stats' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.statsTitle),
                h('div', { className: 'ca-hint' }, t.statsHint)),
              h('button', {
                type: 'button',
                className: 'ca-btn',
                'data-action': 'refresh-stats',
                disabled: statsState.status === 'loading',
                onClick: onRefreshStats,
              }, statsState.status === 'loading'
                ? t.statsLoading
                : (statsState.status === 'idle' ? t.statsLoadBtn : t.statsRefreshBtn))),
            renderStatsBody(t, statsState)),

          failed ? h('div', { className: 'ca-error' }, t.failed) : null,
          h('div', { className: 'ca-notice' }, t.notice))
      }
    }

    // ---- client-src/model-menu.js ----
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

    // ---- client-src/entry.js ----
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

    return module.exports
  },
})
