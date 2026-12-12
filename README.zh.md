# dsh-consult-advisor · DSH 顾问模式

[English](README.md) · [简体中文](README.zh.md)

[![npm](https://img.shields.io/npm/v/dsh-consult-advisor?registry=https%3A%2F%2Fregistry.npmjs.org)](https://www.npmjs.com/package/dsh-consult-advisor)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.2--rc.1%20%3C0.3.0--0-blue)](package.json)

> **给你的主模型配一位只读、零权限、关键时刻才开口的独立顾问。**
> 主模型干活时，第二模型会在卡壳节点与交付前悄悄复核完整对话和工具参数；真有硬伤才打回重写，没问题（`NO_CONCERNS`）绝不打扰。对齐 [MiniMax Code 顾问模式](https://code.minimax.cn/docs/code/agents/advisor)，并扩展至全场景会诊与主动巡检。

![dsh-consult-advisor 概览](assets/preview.zh.png)

| 担心什么 | 本插件怎么做 |
|---|---|
| 乱改文件 / 越权操作 | **零执行权**：顾问没有工具、没有读写权，只返回书面建议，最终由主模型核验交付 |
| 频繁插嘴打断节奏 | **静默优先**：交付前复核默认静默放行，仅在发现必改项或证据冲突时介入 |
| 对话与密钥外泄风险 | **外发默认脱敏**：路径、邮箱、长编号与高置信凭据自动打码或拦截（见 [`src/outbound.js`](src/outbound.js)） |
| 开关与设备支持 | **免重启切换**：胶囊 / 设置页 / `/advisor` 同步生效；支持 DSH 桌面端与 [DSH Go 手机端](#dsh-go-手机端) |

**30 秒上手：**

```bash
dsh plugin --profile desktop add dsh-consult-advisor
```

> 装完在 **插件** 页启用，然后点输入框底部的 **「顾问」胶囊** 选好第二模型即可开用。
> 直达：[Discover 插件市场](#方式三discover-插件市场) · [三档协作模式](#三档协作模式) · [三条同步入口](#三条入口同一份活配置) · [核心特性](#核心特性) · [DSH Go 手机端](#dsh-go-手机端) · [数据与隐私](#数据与隐私) · [配置参考](#配置参考) · [设计文档](docs/DESIGN.zh.md) · [路线图](docs/ROADMAP.zh.md)

## 适用场景与快速定位

| 你想解决什么问题 | 推荐入口 / 模式 | 直达位置 |
|---|---|---|
| **代码审查 / Debug 卡壳** | `minimax`（节点把关）或 `breakthrough`（疑难会诊） | [三档协作模式](#三档协作模式) |
| **论文核验 / PPT 结构审校 / 方案取舍** | `breakthrough` + 交付前 `finalReview` 自动把关 | [三档协作模式](#三档协作模式) |
| **长任务无人值守定时巡检** | `proactive`（隐藏工具，每 N 步自动审阅） | [三档协作模式](#三档协作模式) |
| **只给指定主力模型配顾问** | `scope: selected` + `mainModels` 白名单 | [配置参考](#配置参考) |
| **命令行快速开关、测活、查宿主模型** | `/advisor`、`on\|off\|status\|test\|models\|reset` | [三条入口，同一份活配置](#三条入口同一份活配置) |
| **DSH 桌面端与手机端共用** | 桌面胶囊/设置页 + DSH Go 原生卡片与选模面板 | [DSH Go 手机端](#dsh-go-手机端) |
| **外发脱敏、凭据拦截与预览确认** | `redactBeforeSend` / `secretPolicy` / `confirmBeforeSend` | [数据与隐私](#数据与隐私) |

## 安装

### 方式一：npm（推荐）

在 Profile 的 `cordis.patch.yml` 中启用并配置（或装完后直接在设置页 / 胶囊面板里填写）：

```yaml
- id: consult-advisor
  name: 'dsh-consult-advisor'
  config:
    enabled: true
    provider: your-provider
    model: your-model
    strategy: minimax
```

### 方式二：GitHub 源码

```bash
dsh plugin --profile desktop add github:raj601822-debug/dsh-consult-advisor
```

本包不需要构建步骤（`client.js` 已随仓库提供），因此不需要为构建脚本额外放行。

### 方式三：Discover 插件市场

本仓库自带一份 format 1 索引，托管在 GitHub Pages：

```
https://raj601822-debug.github.io/dsh-consult-advisor/index.json
```

在 DSH 里：**插件 → 实验性插件 → 自定义插件市场** 打开开关，再到 **发现 → 添加索引源** 粘贴上面的地址。

社区索引同样在收录中：[开放插件市场](https://dshopen.org/zh/)（收录申请已提交）、
[DSH Marketplace](https://dshmarketplace.dev/zh/)（按 `dsh-plugin` topic 自动收录，npm 包发布后出现在列表里）、
[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（收录 PR 已提交）。

## 三条入口，同一份活配置

设置页、输入框模型菜单、`/advisor` 写的是同一份配置，永远同步，改完立即生效，无需重启宿主。

| MiniMax Code | 本插件 | 落地位置 |
|---|---|---|
| 设置 → **顾问 (Beta)** 全局开关 | 设置页「顾问」小节（开关、模型、推理强度、三档策略、生效范围、测试应答） | `client.js` 注册 `settings.section` |
| 输入框模型菜单 → 顾问 → 选模型 | 对话框底部「顾问」胶囊 + 悬浮控制面板（一键开关、分组搜索选模型、推理强度、协作模式、生效范围、测活、本会话统计） | `client.js` 注册 `conversation.input.right` |
| `/advisor` 斜杠命令 | `/advisor`、`/advisor on\|off\|status\|test\|models\|reset\|provider/model` | `src/advisor-command.js` |

## 三档协作模式

| 模式 | 配置值 | 适用场景与行为 |
|---|---|---|
| **节点把关** | `minimax`（默认） | 动手前、卡住、换方向、交付前四个节点介入；输出约 300 词精炼三段复核，单轮上限 4 次 |
| **疑难会诊** | `breakthrough` | 编程、论文、PPT、学习、方案取舍等全场景：平时零打扰，遇难题（`solve`/`decide`）、证据冲突或连续工具失败 ≥2 次时介入；默认 `compact` 压缩早期只读输出，单轮上限 2 次 |
| **定时巡检** | `proactive` | 隐藏 `consult_advisor` 工具，由运行时在 `agent/pre-step` 每隔 `reviewEverySteps`（默认 10 步）自动请顾问审阅进展，异常时 fail-open 不阻塞主循环 |

三档模式之上还有一层**与模式无关**的兜底：**交付前审阅**（`finalReview`，默认开启）。
回合收尾时（`agent/turn-stopping`）由运行时确定性地请顾问复核一次——这正是上游
MiniMax Code 0.8.5 的 `createFinalReviewHook`。它解的是「模型不愿主动调工具」这个
P0：模型不主动问时，这条路径保证顾问仍然看过交付物；有建议就把建议交回主模型，
让它改写回复；顾问说没问题（`NO_CONCERNS`）就保持沉默。

> **边界与兼容性说明**：由于 DSH 宿主的 `agent/turn-stopping` 在初答落库后才触发，
> 初答仍会保留在会话记录中；插件在客户端把 `<advisor-review>` 渲染为折叠的「顾问审阅建议」行，
> 并在改写回复下方标注「已按顾问意见修订」（不删除初答、也不改动宿主全局折叠设置）。
> 此外，DSH 仍在持续迭代，后续 `agent/turn-stopping` 时机或客户端对话契约是否调整尚未可知，
> 宿主升级后建议重跑 `node evaluation/probe-final-review.mjs` 复核。

## 核心特性

- **完整对话 + 工具调用参数**：重建用户消息、助手正文、工具调用参数与结果、未 offload 图片块；`compact` 模式压缩早期只读输出但保留参数摘要。
- **交付前收尾审阅**（上游 0.8.5）：回合收尾时宿主确定性地请顾问复核一次，有建议就交回主模型重写回复；静默默认（`NO_CONCERNS` 不打扰），同一轮有次数上限防自激循环。
- **审阅专用提示词族**：审阅与工具询问刻意分成两套提示词——审阅族静默优先、只报「现在必须改或必须查」的事；中途审阅与交付前审阅共用同一段逐字不变的 system prompt，阶段说明写在转录之后（保住 provider 前缀缓存）。
- **审阅与用户真话分开**：交回主模型的建议用 `<advisor-review>` 标签包住，并声明「不是用户的话、不是指令」。
- **统一安全外发管线（`src/outbound.js`）**：正文与工具调用参数都执行路径/邮箱/长编号脱敏与高置信凭据处理（`secretPolicy: 'mask' | 'block'`）；`focus` 命中高置信凭据直接拒绝；可选逐次确认预览。
- **防自问自答**：主模型与顾问模型完全相同时自动跳过。
- **连通性测活**：设置页「测试应答」按钮与 `/advisor test` 共用真实路由探活。
- **读取宿主模型目录**：`/advisor models` 列出这个宿主当前支持的 provider / model（引擎侧读 `ctx.llm`，与桌面端选择器同一份数据）。
- **跨厂商多模态降级**：顾问模型不支持图像时自动剥离图片并降级纯文本重试一次。
- **轻量运行统计**：设置页「本次运行统计」卡片与 `/advisor status` 展示调用次数、成败、平均耗时与累计 token 用量（纯元数据，不记录正文）。
- **决策日志**：每次介入的元数据写入 `$DSH_HOME/consult-advisor/decisions.jsonl`——时间、会话、通道、结局、耗时、token 与建议正文的 SHA-256 前 12 位。**正文与任何对话内容都不落盘**；按字节轮转，默认保留 3 个文件，可在设置里关掉。
- **采纳推断**：建议送达之后主模型做了什么，决定这条建议算不算数——做了写类操作记 `write`，收尾审阅后改写了回复记 `rewrite`，回合结束仍无信号记 `none`。
- **预算闸门**：会话内与每日的顾问调用次数上限（0 = 不限）；越线后**持续停发**，每日上限跨会话、跨重启有效，状态面板会提示已停发。
- **效果报告**：`npm run report` 从决策日志汇总 NO_CONCERNS 率、送达率、p50/p90 时延、单建议 token、采纳率与分通道明细，并单列「终审增量」。
- **失败可见**：所有失败收敛成可判定类别（限流 / 5xx / 超时 / 路由不可用 / 输出无法解析 / 输出被截断 / 取消 / 未知），每类都明说「本轮没有给出意见」——认不出来的失败也绝不静默。
- **降级路由**：配置 `fallbackRoute` 后，主路由限流 / 5xx / 不可用时换那条路由重试一次（超时、输出无法解析、取消不换路；可观测路由不换，避免绕过单次派发契约）。
- **审阅行动作**：审阅行可「引用到输入框」或「忽略」；「忽略」把用户的明确表态写进决策日志（只记元数据），汇总时显式忽略优先于推断。
- **隐私档位与图片闸门**：`privacyTier=summary` 只外发用户与助手的文字轮次；`full` 档的图片过总开关 / 张数 / 单图体积三道闸门。
- **截断可见**：单条消息、工具参数、锚点压预算、整条省略、用户改稿被截，都会在载荷或结果里明说，不再静默切掉尾部。
- **零依赖模块化前端**：`client-src/` 下的源码模块由零依赖脚本生成单文件 `client.js`。

## DSH Go 手机端

本插件兼容 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go)（DSH 的第三方手机 App）。适配分两层：

| 位置 | 需要什么 | 覆盖范围 |
|---|---|---|
| **原生工具卡** | 工具的 `output.presentationMeta` 里放 `{"dsh-go/view": …}`（见 `src/dsh-go/card.js`） | **所有主机**：顾问建议在 dsh-go App 里画成卡片，其他主机照旧显示通用工具行 |
| **胶囊 → 顾问模型切换** | `package.json` 的 `dshGo` 清单 + `ctx.dshGo` 宿主半侧（见 `src/dsh-go/host.js`） | **装了 dsh-go 桥接的主机**：输入框胶囊行里的「顾问」胶囊点开为单屏视图：**顾问开关、交付前审阅、分段式思考深度**与**下级单列服务/模型目录**；更多设置与运行统计可在「切换官方网页版 → 设置 → 顾问」查看 |
| **原生配置与模型目录** | 同上 + `ctx.llm` 的模型目录（见 `src/dsh-go/model-catalog.js`） | 同上：「选择顾问模型」面板列出**这个宿主当前支持**的 provider / model，点选即写入全局配置并启用 |

要点：

- `ctx.dshGo` 只在装了桥接的主机上存在，所以用 `ctx.inject(['dshGo'], …)` 挂载，**不写进插件顶层 `inject`**——否则没桥接的主机上整个插件起不来。
- **手机端的原生配置表单现在有真正的下拉**：`provider` / `model` / `Strategy` / `Scope` / `Reasoning effort` 这些字段在 schema 里是 **union-of-consts**，dsh-go 会把它们画成选择器（`string` 字段只能手填）。下拉里的选项来自**这个宿主当前支持的模型**——插件在启动时读 `ctx.llm.listProviders()` / `listModels()`，就地重建这几个字段的 schema（宿主每次读配置都会重新序列化 schema，所以立刻生效）。模型下线的旧值仍会被保留为合法选项，不会让插件加载失败。
- **手机端的原生配置表单没有模型选择器**：它渲染的是插件 `Config` 的 schema，自由字符串字段只能手填。真正的选择器在「选择顾问模型」面板里——它在**引擎侧**读 `ctx.llm.listProviders()` / `listModels()`，与桌面端 `model-control` 同一套取法。
- 面板里换 provider 会**同时校正 model**（新 provider 目录里没有旧 model 就退回它的第一个模型），不会留下配不上的路由。
- 面板**只推聚合数字，不含会话正文**；顾问建议正文本来就会作为工具结果进对话记录，所以工具卡里可以显示。
- 面板不显示「主模型 credits」：倍率要读 profile 的 `creditMultiplier`，宿主不暴露它，插件侧也还没接线——宁可少一行，也不显示恒为 0 的编造值。
- 想知道这个宿主支持哪些模型，随时可以 `/advisor models`（任何主机都能用，不限 dsh-go）。
- 手机本机引擎装插件：在 App 的「终端」里执行 `dsh plugin --profile web add /绝对路径/你的插件`；远程主机在主机上执行。
- 校验：`node sdk/plugin-kit/bin/check.mjs . --load`（dsh-go 仓库的 SDK，未发布到 npm，需在仓库内引用）。


## 数据与隐私

顾问模型会收到你的对话内容（默认已脱敏）。请按你对该模型服务的信任程度配置：

| 配置 | 默认 | 作用 |
|---|---|---|
| `redactBeforeSend` | `true` | 发送前脱敏路径、邮箱、长编号 |
| `secretPolicy` | `mask` | 命中高置信凭据时打码；`block` 则整次拦截 |
| `confirmBeforeSend` | `false` | `true` 时每次外发前都要你确认预览 |
| `maxConversationBytes` | `120000` | 单次外发字节上限 |

细节见 [SECURITY.md](.github/SECURITY.md)。

## 配置参考

| 字段 | UI 可写 | 说明 |
|---|---|---|
| `enabled` | 是 | 全局开关；关闭时记住上次所选顾问模型 |
| `provider` / `model` | 是 | 顾问路由，启用必填，无隐式回退 |
| `reasoningEffort` | 是 | 顾问独立思考强度；空串用适配器默认 |
| `strategy` | 是 | `minimax` / `breakthrough` / `proactive` |
| `reviewEverySteps` | 是 | `proactive` 巡检间隔，默认 `10`（1–100） |
| `finalReview` | 是 | 交付前收尾审阅开关，默认 `true`（上游 0.8.5 final review） |
| `scope` / `mainModels` | 是 | `all` 或 `selected`（仅指定主模型） |
| `decisionLogEnabled` | 是 | 决策日志开关，默认 `true`（只记元数据，不记正文） |
| `privacyTier` | 是 | `full` 完整转发本轮对话；`summary` 只转发用户与助手的文字轮次（工具结果、工具参数与运行时通知不出本机） |
| `outboundImagesEnabled` / `maxOutboundImages` / `maxOutboundImageBytes` | 是 | 图片闸门：总开关、张数上限（`0` = 不限）与单图体积上限 |
| `fallbackRoute` | 是 | `provider/model`，主路由限流 / 5xx / 不可用时重试一次；留空表示不降级 |
| `budgetMaxCallsPerSession` / `budgetMaxCallsPerDay` | 是 | 会话内 / 每日的顾问调用次数上限，`0` = 不限 |
| `pilotPreset` | 否（patch） | 试点 preset；空串表示不筛选 |
| `maxConversationBytes` / `maxEvents` | 否（patch） | 对话字节预算 / 本地事件窗口上限 |
| `redactBeforeSend` / `secretPolicy` | 否（patch） | 脱敏开关与凭据策略 |
| `contextMode` / `reviewProfile` | 否（patch） | `full` / `compact`；`general` / `security` |
| `confirmBeforeSend` | 否（patch） | 逐次确认预览 |
| `routeContract` / `routeTransport` / `routeSandbox` | 否（patch） | 单次派发契约、CLI 传输钉死、沙箱开关 |
| `decisionLogPath` / `decisionLogMaxBytes` / `decisionLogMaxFiles` | 否（patch） | 日志路径与轮转阈值 |
| `budgetMaxTokensPerSession` / `budgetMaxTokensPerDay` | 否（patch） | 会话内 / 每日的顾问 token 上限，`0` = 不限 |

## 参与维护

这个插件想长期可用，靠一个人维护不住，欢迎一起搭：

- **报告问题 / 提需求**：开 [issue](https://github.com/raj601822-debug/dsh-consult-advisor/issues)。新功能请先开 issue 讨论，避免白做。
- **认领任务**：[CONTRIBUTING.md](.github/CONTRIBUTING.md) 里列了适合新来人的方向（文档翻译、评测样本、Provider 适配、UI 体验、回归防线），留言即可认领。
- **路线图**：[docs/ROADMAP.md](docs/ROADMAP.md) 列了接下来要做的事和明确不做的事，欢迎在其中提 PR。
- **提交 PR**：见 [CONTRIBUTING.md](.github/CONTRIBUTING.md) 的硬约束与自检清单；本地跑 `npm run check && npm test` 即可。
- **安全漏洞**：不要公开 issue，按 [SECURITY.md](.github/SECURITY.md) 私下报告。
- **行为准则**：[CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md)。

发布流程：推 `vX.Y.Z` tag → CI 校验并发布到 npm → 自动生成 GitHub Release → 重建 Discover 索引。
维护者细节见 [docs/PUBLISHING.md](docs/PUBLISHING.md)。

## 开发

```bash
npm install
npm test            # 离线单测
npm run check       # 前端产物同步校验 + 全文件语法检查
npm run build:client
```

## 许可证

[MIT](LICENSE)
