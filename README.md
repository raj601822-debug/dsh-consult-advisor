# consult-advisor（DSH 顾问模式）

对齐 [MiniMax Code 顾问模式](https://code.minimax.cn/docs/code/agents/advisor)：主模型在关键节点把**完整对话**交给一个固定顾问模型复核，顾问只回书面建议，没有工具、没有读取权、没有执行权。主模型自行核验建议，工作与交付仍由它完成。

## 三条入口，同一个开关

MiniMax 的顾问有三个入口，本插件逐个对齐，**写的是同一份配置**（profile patch 里 `consult-advisor` 那一行的 volatile 字段），因此三者永远同步、改完立即生效、不需要重启宿主：

| MiniMax Code | 本插件 | 落地位置 |
|---|---|---|
| 设置 → **顾问 (Beta)** 全局开关 | 设置页「顾问」小节里的开关 | `client.js` 注册 `settings.section`，字段 `enabled` |
| 输入框模型菜单 → 顾问 → 选模型 | 输入框模型菜单里的一行「顾问」 | `client.js` 注册 `conversation.input.model.options`，字段 `provider`/`model` |
| `/advisor` 切换同一个开关 | `/advisor`、`/advisor on\|off\|status\|reset\|provider/model` | `src/advisor-command.js`，写 `settings.update('consult-advisor', …)` |

`pilotPreset` 留空 = 不按 preset 筛选。**这是本轮修复的关键**：它原先写着 `standard`，于是在 `unrestricted` 等其他 preset 的会话里工具被静默隐藏，用户看到的现象就是"装了、重启了、但到处找不到顾问"。

## 与 MiniMax 的对照

| MiniMax Code | 本插件 |
|---|---|
| Settings → Advisor (Beta) 全局开关 | `enabled`（volatile） |
| 模型菜单里选顾问模型 + 独立 effort/context | `provider` / `model` / `reasoningEffort` / `maxConversationBytes` |
| 主模型**自主决定**何时咨询 | 同左，**无触发词** |
| 转发**完整对话**（含工具结果、图片） | 同左；图片以块保留，超窗保留首条需求 + 最近消息 |
| 建议三段式：需求核对 / 风险与检查 / 上次建议 | 同左（`src/policy.js`） |
| 约 300 词、一切正常一句话收尾 | 同左 |
| 5 分钟超时 | `requestTimeoutMs`，默认 600 s |
| 独立计费、不重复占用主上下文 | 同左，单列 `usage` |
| 开启时提示一次，之后不再逐次确认 | `confirmBeforeSend: false` |
| — | 固定路由 + 单次派发观测（`src/route-observer.js`） |

## 从其他 Agent 借鉴的能力

| 来源 | 能力 | 本插件落地 |
|---|---|---|
| [Claude Code advisor](https://code.claude.com/docs/en/advisor)（闭源，官方功能） | `/advisor` 命令：会话内查看、切换、关闭顾问模型 | `src/advisor-command.js` + `src/advisor-state.js`；`/advisor provider/model` 只影响当前会话，开关本身与设置页共用 |
| [OpenHands Critic](https://docs.openhands.dev/sdk/guides/critic)（开源） | 迭代改进：顾问给 0–1 完成度，低于阈值自动追加跟进提示并重试 | `src/refinement.js`；默认关闭（`refineEnabled: false`） |
| [aider architect/editor](https://aider.chat/docs/usage/modes.html)（开源） | 双模型分工：推理与产出分离 | **不采用**——本插件的顾问是审阅者而非产出者 |

## 安装与启用

```powershell
dsh plugin --profile desktop add "link:PATH/TO/dsh-consult-advisor"
```

装完在 profile 的 `cordis.patch.yml` 里确认这一行存在（`pilotPreset` 留空）：

```yaml
- id: consult-advisor
  name: '@local/consult-advisor'
  config:
    enabled: true
    pilotPreset: ''
    provider: antigravity
    model: gemini-4-hydrogen-medium
```

之后开关、模型、推理强度都可以在 UI 里改，不必再动这份文件。

## 用法

主模型会在这些时机自主咨询：**动手前**、**卡住时**、**换方向前**、**认为任务完成时**（先保存交付物再请求复核）。

想让它看特定内容，就在消息里明说——顾问只看得到对话，看不到模型的私有推理。

```
/advisor                              # 打开全局开关（与设置页同一个）
/advisor off                          # 关闭全局开关
/advisor status                       # 只看当前状态
/advisor custom-claude/claude-sonnet-5-5   # 本会话换顾问模型（会同时打开开关）
/advisor reset                        # 清掉本会话的模型覆盖
```

## 配置

| 字段 | 说明 |
|---|---|
| `enabled` | 全局开关；设置页、模型菜单、`/advisor` 都写它 |
| `pilotPreset` | 试点 preset；**空串表示不筛选**（默认） |
| `provider` / `model` | 固定顾问路由，启用必填，无隐式回退 |
| `reasoningEffort` | 顾问独立思考强度 |
| `maxConversationBytes` | 送给顾问的对话字节预算，默认 120000 |
| `maxEvents` | 本地会话事件窗口上限，默认 2000 |
| `confirmBeforeSend` | `true` 逐次确认预览；`false` 直接发送（对齐 MiniMax） |
| `confirmationTimeoutMs` / `requestTimeoutMs` | 900 s / 600 s |
| `maxConcurrentPerProfile` | 同 profile 最多两个并发咨询 |
| `routeContract` / `routeTransport` | 单次派发契约与传输钉死（见下） |

只有 `enabled` / `provider` / `model` / `reasoningEffort` 四个字段是 `.volatile()`，也就是设置页可见、可写的部分；其余限额只能改 profile patch——这是刻意的：那些值有插件自己的上下界保护，不该暴露在保存路径上。

## 固定路由契约

`antigravity` 适配器在 `prepared.stream` 之下可能换账号重派发、也可能让顾问用上自带工具。本插件做两层强制：

1. `routeTransport: 'cli'` → 按调用传 `agyTransport: 'cli'`，去掉 ACP→CLI 换路；
2. 按调用传 `agyOnEvent`，只读事件形状计数：`init` = 一次真实 spawn，`step`+`stepKind:'tool'` = 原生工具步骤。越界即**整份建议作废**（`advisor_used_native_tool` / `route_redispatched` / `route_unobserved`）。

`routeContract: 'allow-unverified'` 是显式逃生口：照常观测但不据此丢弃。

## 测评

```powershell
npm test          # 111 例
npm run check     # 语法检查
node evaluation/harness-loadcheck.mjs
```

路由契约实机探测（需真人终端）：`evaluation/probe-route-contract.mjs`（健康路径）与 `evaluation/probe-route-failover.mjs`（强制路径）。历史 v2 评估记录见 [V2-VALIDATION.md](./evaluation/V2-VALIDATION.md)——那批数据基于旧的"只发本轮证据包"设计，与当前完整对话转发不可直接比较。
