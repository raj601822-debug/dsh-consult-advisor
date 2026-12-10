import test from 'node:test'
import assert from 'node:assert/strict'

import {
  TOOL_CLASS,
  classifyToolCall,
  classifyToolCalls,
  classifyTurnDelivery,
  extractCommandText,
  isPendingReport,
  isReadOnlyShellCommand,
} from '../src/delivery.js'

test('工具语义分类：写类、只读类、挂起类各自归位，未知工具落到 unknown', () => {
  assert.equal(classifyToolCall('write'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('edit'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('task_board_manage'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('schedule_edit'), TOOL_CLASS.MUTATING)

  assert.equal(classifyToolCall('read'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('grep'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('agent_teams_status'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('schedule_list'), TOOL_CLASS.READONLY)

  assert.equal(classifyToolCall('schedule_create'), TOOL_CLASS.ASYNC)
  assert.equal(classifyToolCall('task_board_create'), TOOL_CLASS.ASYNC)
  assert.equal(classifyToolCall('subagent'), TOOL_CLASS.ASYNC)

  assert.equal(classifyToolCall('mcp__context7__query-docs'), TOOL_CLASS.UNKNOWN)
  assert.equal(classifyToolCall(''), TOOL_CLASS.UNKNOWN)
})

test('通用外壳按命令文本再判一层：只读命令算只读，有副作用的算写类', () => {
  assert.equal(classifyToolCall('pwsh', { command: 'Get-Content C:\\tmp\\a.log' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('pwsh', { command: 'Get-Content a.log | Select-String error' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('bash', { command: 'ls -la' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('bash', '{"command":"cat a.log 2>&1"}'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('pwsh', { command: 'Remove-Item a.log' }), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('pwsh', { command: 'echo hi > out.txt' }), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('pwsh', { command: 'git commit -m wip' }), TOOL_CLASS.MUTATING)
  // 命令文本取不到时按有副作用处理（保守）。
  assert.equal(classifyToolCall('pwsh', {}), TOOL_CLASS.MUTATING)
})

test('命令文本提取兼容字符串与对象两种参数形态', () => {
  assert.equal(extractCommandText({ command: 'ls' }), 'ls')
  assert.equal(extractCommandText({ cmd: 'ls' }), 'ls')
  assert.equal(extractCommandText('{"command":"ls"}'), 'ls')
  assert.equal(extractCommandText('ls -la'), 'ls -la')
  assert.equal(extractCommandText('{}'), '')
  assert.equal(extractCommandText(undefined), '')
})

test('只读命令判定：写操作标记一票否决', () => {
  assert.equal(isReadOnlyShellCommand('Get-ChildItem .'), true)
  assert.equal(isReadOnlyShellCommand('cat a.log 2>&1'), true)
  assert.equal(isReadOnlyShellCommand('Set-Content a.txt x'), false)
  assert.equal(isReadOnlyShellCommand(''), false)
  assert.equal(isReadOnlyShellCommand('npm install'), false)
})

test('等待类措辞识别：中文与英文都覆盖，普通完成语不算等待', () => {
  assert.equal(isPendingReport('已注册定时任务，稍后复查进度'), true)
  assert.equal(isPendingReport('后台任务还在运行中'), true)
  assert.equal(isPendingReport('已启动，等结果出来我再汇报'), true)
  assert.equal(isPendingReport('the job is still running, I will check back later'), true)
  assert.equal(isPendingReport('已按计划启动测试任务'), false)
  assert.equal(isPendingReport('审计完成，未发现问题'), false)
  assert.equal(isPendingReport(''), false)
})

test('任务板与定时器工具的分类按 DSH 实际实现核对', () => {
  // DSH `dsh-tool-schedule`：`schedule_view` 的实现是 `ctx.schedule.view({ id })`，
  // `presentCall: present("View scheduled task", "read", ...)` —— 纯读，不能算写类。
  assert.equal(classifyToolCall('schedule_view'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('schedule_list'), TOOL_CLASS.READONLY)
  // `schedule_edit` 的 action 是 update | delete，会改状态。
  assert.equal(classifyToolCall('schedule_edit'), TOOL_CLASS.MUTATING)
  // `schedule_create` 把工作排到稍后。
  assert.equal(classifyToolCall('schedule_create'), TOOL_CLASS.ASYNC)

  assert.equal(classifyToolCall('task_board_get'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('task_board_list'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('task_board_update'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('task_board_manage'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('task_board_create'), TOOL_CLASS.ASYNC)
  assert.equal(classifyToolCall('task_board_run'), TOOL_CLASS.ASYNC)

  assert.equal(classifyToolCall('agent_teams_status'), TOOL_CLASS.READONLY)
  // 改归属的两个都算写类（分界不明时宁可多审）。
  assert.equal(classifyToolCall('agent_teams_claim_task'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('agent_teams_reassign_task'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('agent_teams_create_task'), TOOL_CLASS.ASYNC)
})

test('只查调度状态的回合仍可判为中途汇报', () => {
  // schedule_view 是只读：查了状态 + 挂了定时任务 + 回复在等 → 中途汇报，
  // 不该因为「看一眼调度」被当成实质交付。
  assert.equal(
    classifyTurnDelivery(
      [{ name: 'schedule_view' }, { name: 'schedule_create' }],
      '已注册复查调度，等它到点后再看结果',
    ),
    'interim',
  )
})

test('历史 profile 的工具名也能正确分类', () => {
  // 取自本机真实会话日志里出现过的工具名。
  assert.equal(classifyToolCall('ops_read'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('read_file'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('ops_inspect_local_file'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('terminal_read'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('vision_analyze'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('run_code'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('execute_code'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('browser_cdp'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('ops_bash', { command: 'cat a.log' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('agy_tool'), TOOL_CLASS.UNKNOWN)
  assert.equal(classifyToolCall('mcp__context7__query-docs'), TOOL_CLASS.UNKNOWN)
})

test('分类分布统计', () => {
  const summary = classifyToolCalls([
    { name: 'read' },
    { name: 'grep' },
    { name: 'schedule_create' },
    { name: 'write' },
  ])
  assert.deepEqual(summary, { mutating: 1, readonly: 2, async: 1, unknown: 0, total: 4 })
})

test('交付判定：只有「全只读/挂起 + 有挂起动作 + 回复在等」才算中途汇报', () => {
  // 没有工具调用：纯回答本身就是交付。
  assert.equal(classifyTurnDelivery([], '结论如下'), 'final')
  // 有写类动作：交付。
  assert.equal(classifyTurnDelivery([{ name: 'write' }], '已完成改写'), 'final')
  // 出现无法分类的工具：保守按交付处理（宁可多审，不漏审）。
  assert.equal(classifyTurnDelivery([{ name: 'mcp__x__y' }], '还在跑，稍后复查'), 'final')
  // 全是只读、没有挂起动作：只读结论本身就是交付（审计、状态查询）。
  assert.equal(classifyTurnDelivery([{ name: 'read' }], '检查完毕，未发现问题'), 'final')
  // 有挂起动作 + 回复在等 → 中途汇报。
  assert.equal(
    classifyTurnDelivery([{ name: 'read' }, { name: 'schedule_create' }], '已注册定时任务，等后台唤醒后再汇报'),
    'interim',
  )
  // 有挂起动作但回复是完成确认 → 用户要的就是「启动」，这是交付。
  assert.equal(
    classifyTurnDelivery([{ name: 'schedule_create' }], '已按计划启动定时任务'),
    'final',
  )
  // 有挂起动作 + 等待措辞，但同时写了文件 → 交付。
  assert.equal(
    classifyTurnDelivery([{ name: 'write' }, { name: 'schedule_create' }], '改动已落盘，稍后复查'),
    'final',
  )
})
