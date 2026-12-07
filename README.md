# consult-advisor（DSH 顾问模式，v0.3.0）

对齐 [MiniMax Code 顾问模式](https://code.minimax.cn/docs/code/agents/advisor)并结合全场景会诊与主动巡检需求：把任意两个模型组成「主力 + 顾问」搭档（可弱+强省额度，也可强+强跨厂商破局）。顾问只读完整对话（含工具调用参数、工具结果与窗口内图片）并给出书面建议，**没有工具、没有读取权、没有执行权**；主模型自行核验建议并完成最终交付。

## 三条入口，同一份活配置

三条入口写的是同一份配置（profile patch 里 `consult-advisor` 行的 volatile 字段），永远同步、改完立即生效、无需重启宿主：

| MiniMax Code | 本插件 | 落地位置 |
|---|---|---|
| 设置 → **顾问 (Beta)** 全局开关 | 设置页「顾问」小节（开关、模型、推理强度、三档策略、生效范围、测试应答） | `client.js` 注册 `settings.section` |
| 输入框模型菜单 → 顾问 → 选模型 | 输入框模型菜单里的「顾问」子面板（分组、搜索、思考深度、开关） | `client.js` 注册 `conversation.input.model.options` |
| `/advisor` 斜杠命令 | `/advisor`、`/advisor on\|off\|status\|test\|reset\|provider/model` | `src/advisor-command.js` |

## 三档协作模式

| 模式 | 配置值 | 适用场景与行为 |
|---|---|---|
| **节点把关** | `minimax`（默认） | 对齐 MiniMax 经典节奏：动手前、卡住、换方向、交付前四个节点介入；输出约 300 词精炼三段复核，单轮上限 4 次 |
| **疑难会诊** | `breakthrough` | 面向编程、论文、PPT、学习、方案取舍等全场景：平时零打扰，遇难题（`solve`/`decide`）、证据冲突或连续工具失败 ≥2 次时介入；默认 `compact` 压缩早期只读输出，允许公式/结构/短代码块，单轮上限 2 次 |
| **定时巡检** | `proactive` | 对齐 MiniMax Code v3.1.22：隐藏 `consult_advisor` 工具，由运行时在 `agent/pre-step` 每隔 `reviewEverySteps`（默认 10 步）自动请顾问审阅进展并注入 `plugin:consult-advisor` notice，异常时 fail-open 不阻塞主循环 |

## 核心特性（v0.3.0）

- **完整对话 + 工具调用参数**：重建用户消息、助手正文、**工具调用参数（`tool/call`）**与工具结果、以及未 offload 图片块；`compact` 模式下压缩早期大段只读输出但保留调用参数摘要（路径/命令/关键词），超窗时保留首条原始需求 + 最近消息。
- **统一安全外发管线（`src/outbound.js`）**：`tool.js` 与 `proactive.js` 共用同一套外发管线，正文与工具调用参数均执行路径/邮箱/长编号脱敏（`redactBeforeSend: true`）与高置信凭据处理（`secretPolicy: 'mask' | 'block'`）；`focus` 命中高置信凭据直接拒绝；可选逐次确认预览（`confirmBeforeSend`）。
- **主模型生效范围与防自问自答**：支持 `scope: 'all' | 'selected'` + `mainModels` 白名单；当主模型与顾问模型完全相同时自动跳过。
- **连通性测活**：设置页「测试应答」按钮（`POST /plugins/consult-advisor/test`，带来源校验）与 `/advisor test` 共用真实路由探活。
- **跨厂商多模态降级**：非强单次派发约束路由遇到不支持图像的顾问模型时，自动剥离图片并附加说明降级纯文本重试一次。
- **轻量运行统计**：设置页提供「本次运行统计」卡片（按需拉取 `GET /plugins/consult-advisor/stats`，带来源校验），`/advisor status` 同步展示本会话调用次数、成败、平均耗时、最近状态/裁决与累计 token 用量（纯元数据，不记录正文）。
- **零依赖模块化前端**：浏览器侧源码拆分为 `client-src/` 下 7 个小模块，通过 `npm run build:client` 零依赖构建为单文件 `client.js`，`npm run check` 自动校验同步一致性。
- **前缀缓存保护与中文裁决**：系统提示挂在 `order: 10300` 尾部保护主模型前缀缓存；`parseAdvisorOutput` 支持中英文 `on_track` / `issues_found` / `insufficient_evidence` 归类，所有 UTF-8 字节截断均为 O(1) 多字节安全切片。

## 能力支持矩阵（Native / Bridge / 不可验证路由）

| 能力维度 | Native DSH 主模型 | Bridge / MCP 主模型（如外部 CLI 桥接） | 不可验证/跨厂商外部路由 |
|---|---|---|---|
| `consult_advisor` 工具调用 | 完整支持 | 支持（受桥接工具声明与参数透传约束） | 取决于主模型侧 |
| 系统提示注入（`order: 10300`）与失败提醒 | 完整支持 | **不保证触达**（依赖 tool description 引导） | 取决于主模型侧 |
| `proactive` 定时巡检（`agent/pre-step`） | 完整支持 | **仅限 DSH 原生 step 循环** | 取决于主模型侧 |
| 工具参数/结果脱敏、凭据拦截、确认闸门 | 完整支持 | 完整支持（在 DSH 插件侧执行） | 完整支持 |
| 顾问侧单次派发 + 零原生工具强验证 | 适用 `antigravity` + `routeTransport: 'cli'` | 同左 | 需设 `routeContract: 'allow-unverified'` 或确认适配器单次派发 |

## 安装与启用

```powershell
dsh plugin --profile desktop add "link:PATH/TO/consult-advisor"
```

在 profile 的 `cordis.patch.yml` 里确认存在插件行（`pilotPreset` 留空表示不按 preset 筛选）：

```yaml
- id: consult-advisor
  name: '@local/consult-advisor'
  config:
    enabled: true
    pilotPreset: ''
    provider: custom-gpt010
    model: gpt-6.2-sol
    strategy: minimax
```

之后开关、模型、推理强度、协作模式、巡检步数与主模型范围均可在 UI 里即时修改，无需重启。

## 斜杠命令用法

```text
/advisor                              # 打开全局开关（与设置页同一个）
/advisor off                          # 关闭全局开关
/advisor status                       # 只读查看状态 + 本会话轻量耗时/用量统计
/advisor test                         # 发一条极短探活请求，验证顾问路由连通性
/advisor custom-gpt010/gpt-6.2-sol    # 仅为当前会话切换顾问模型（同时开启开关）
/advisor reset                        # 清除当前会话覆盖，回到设置页默认
```

## 配置说明

| 字段 | 是否活配置（UI 可写） | 说明 |
|---|---|---|
| `enabled` | 是 | 全局开关；关闭时记住上次所选顾问模型 |
| `provider` / `model` | 是 | 固定顾问路由，启用必填，无隐式回退 |
| `reasoningEffort` | 是 | 顾问独立思考强度；空串使用适配器默认 |
| `strategy` | 是 | `minimax`（节点把关）/ `breakthrough`（疑难会诊）/ `proactive`（定时巡检） |
| `reviewEverySteps` | 是 | `proactive` 巡检步数间隔，默认 `10`（1–100） |
| `scope` / `mainModels` | 是 | `all` 或 `selected`（仅指定主模型列表） |
| `pilotPreset` | 否（patch） | 试点 preset；空串表示不筛选（默认） |
| `maxConversationBytes` / `maxEvents` | 否（patch） | 发送对话字节预算（120000）/ 本地事件窗口上限（2000） |
| `redactBeforeSend` / `secretPolicy` | 否（patch） | 默认脱敏（`true`）；正文或工具参数命中高置信凭据时 `mask` 或 `block` |
| `contextMode` / `reviewProfile` | 否（patch） | `full` / `compact`；`general` / `security` |
| `confirmBeforeSend` | 否（patch） | `true` 逐次确认预览；`false` 直接发送 |
| `routeContract` / `routeTransport` / `routeSandbox` | 否（patch） | `antigravity` 单次派发契约与 `cli` 传输钉死 |
| `refineEnabled` / `refineThreshold` / `maxRefinements` | 否（patch） | **实验能力（已冻结，默认关闭）**：OpenHands Critic 风格迭代改进 |

## 固定路由契约（antigravity）

`antigravity` 适配器在 `prepared.stream` 之下可能换账号重派发或启用自带工具。本插件做两层强制：

1. `routeTransport: 'cli'` → 按调用传 `agyTransport: 'cli'`，去掉 ACP→CLI 换路；
2. 按调用传 `agyOnEvent`，只读事件形状计数：`init` = 一次真实 spawn，`step`+`stepKind:'tool'` = 原生工具步骤。越界即**整份建议作废**（`advisor_used_native_tool` / `route_redispatched` / `route_unobserved`）。

`routeContract: 'allow-unverified'` 是显式逃生口：照常观测但不据此丢弃。

## 测试与评测

```powershell
npm run build:client                      # 从 client-src/ 重新生成 client.js（零依赖）
npm test                                  # 全套单元测试
npm run check                             # 前端同步校验 + 全文件语法检查
node evaluation/harness-loadcheck.mjs     # 宿主加载冒烟检查
```

- 路由契约实机探测（需真人终端）：`evaluation/probe-route-contract.mjs`（健康路径）与 `evaluation/probe-route-failover.mjs`（强制路径）。
- **最新 v0.3.0 实机验收记录**：见 [evaluation/V3-VALIDATION.md](./evaluation/V3-VALIDATION.md)（149/149 离线单测 + 真机宿主零 schema 拒绝加载 + 真人终端逐包确认 `antigravity` 单次派发/零原生工具/金丝雀防泄密全通过）。
- 历史 v2 评估记录见 [evaluation/V2-VALIDATION.md](./evaluation/V2-VALIDATION.md)（基于旧证据包设计与 `allow-unverified`，与当前 v0.3.0 完整对话 + 工具参数不可直接比较）。
- 新版扩展评测样本见 [evaluation/samples-v3.json](./evaluation/samples-v3.json)（新增“仅工具参数可见的缺陷”与跨场景非代码样本）。
