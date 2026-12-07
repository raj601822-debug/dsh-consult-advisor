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
  var id = '@local/consult-advisor/ui.css'
  if (document.querySelector('style[data-plugin-css=' + JSON.stringify(id) + ']') !== null) return
  var tag = document.createElement('style')
  tag.dataset.plugin = '@local/consult-advisor'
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
