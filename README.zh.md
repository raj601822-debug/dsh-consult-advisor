# dsh-consult-advisor · DSH 顾问模式

[English](README.md) · [简体中文](README.zh.md)

> 把任意两个模型组成「主力 + 顾问」搭档。顾问只读完整对话、只给书面建议，**没有工具、没有读取权、没有执行权**；主模型自行核验并完成最终交付。

对齐 [MiniMax Code 顾问模式](https://code.minimax.cn/docs/code/agents/advisor)，并扩展到全场景会诊与主动巡检。

[![npm](https://img.shields.io/npm/v/dsh-consult-advisor?registry=https%3A%2F%2Fregistry.npmjs.org)](https://www.npmjs.com/package/dsh-consult-advisor)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.2--rc.1%20%3C0.3.0--0-blue)](package.json)

## 三条入口，同一份活配置

设置页、输入框模型菜单、`/advisor` 写的是同一份配置，永远同步，改完立即生效，无需重启宿主。

| MiniMax Code | 本插件 | 落地位置 |
|---|---|---|
| 设置 → **顾问 (Beta)** 全局开关 | 设置页「顾问」小节（开关、模型、推理强度、三档策略、生效范围、测试应答） | `client.js` 注册 `settings.section` |
| 输入框模型菜单 → 顾问 → 选模型 | 输入框模型菜单里的「顾问」子面板（分组、搜索、思考深度、开关） | `client.js` 注册 `conversation.input.model.options` |
| `/advisor` 斜杠命令 | `/advisor`、`/advisor on\|off\|status\|test\|reset\|provider/model` | `src/advisor-command.js` |

## 安装

### 方式一：npm（推荐）

```bash
dsh plugin --profile desktop add dsh-consult-advisor
```

装完在 **插件** 页里启用，配置项写在 profile 的 `cordis.patch.yml` 里：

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

## 三档协作模式

| 模式 | 配置值 | 适用场景与行为 |
|---|---|---|
| **节点把关** | `minimax`（默认） | 动手前、卡住、换方向、交付前四个节点介入；输出约 300 词精炼三段复核，单轮上限 4 次 |
| **疑难会诊** | `breakthrough` | 编程、论文、PPT、学习、方案取舍等全场景：平时零打扰，遇难题（`solve`/`decide`）、证据冲突或连续工具失败 ≥2 次时介入；默认 `compact` 压缩早期只读输出，单轮上限 2 次 |
| **定时巡检** | `proactive` | 隐藏 `consult_advisor` 工具，由运行时在 `agent/pre-step` 每隔 `reviewEverySteps`（默认 10 步）自动请顾问审阅进展，异常时 fail-open 不阻塞主循环 |

## 核心特性

- **完整对话 + 工具调用参数**：重建用户消息、助手正文、工具调用参数与结果、未 offload 图片块；`compact` 模式压缩早期只读输出但保留参数摘要。
- **统一安全外发管线（`src/outbound.js`）**：正文与工具调用参数都执行路径/邮箱/长编号脱敏与高置信凭据处理（`secretPolicy: 'mask' | 'block'`）；`focus` 命中高置信凭据直接拒绝；可选逐次确认预览。
- **防自问自答**：主模型与顾问模型完全相同时自动跳过。
- **连通性测活**：设置页「测试应答」按钮与 `/advisor test` 共用真实路由探活。
- **跨厂商多模态降级**：顾问模型不支持图像时自动剥离图片并降级纯文本重试一次。
- **轻量运行统计**：设置页「本次运行统计」卡片与 `/advisor status` 展示调用次数、成败、平均耗时与累计 token 用量（纯元数据，不记录正文）。
- **零依赖模块化前端**：`client-src/` 下的源码模块由零依赖脚本生成单文件 `client.js`。

## 数据与隐私

顾问模型会收到你的对话内容（默认已脱敏）。请按你对该模型服务的信任程度配置：

| 配置 | 默认 | 作用 |
|---|---|---|
| `redactBeforeSend` | `true` | 发送前脱敏路径、邮箱、长编号 |
| `secretPolicy` | `mask` | 命中高置信凭据时打码；`block` 则整次拦截 |
| `confirmBeforeSend` | `false` | `true` 时每次外发前都要你确认预览 |
| `maxConversationBytes` | `120000` | 单次外发字节上限 |

细节见 [SECURITY.md](SECURITY.md)。

## 配置参考

| 字段 | UI 可写 | 说明 |
|---|---|---|
| `enabled` | 是 | 全局开关；关闭时记住上次所选顾问模型 |
| `provider` / `model` | 是 | 顾问路由，启用必填，无隐式回退 |
| `reasoningEffort` | 是 | 顾问独立思考强度；空串用适配器默认 |
| `strategy` | 是 | `minimax` / `breakthrough` / `proactive` |
| `reviewEverySteps` | 是 | `proactive` 巡检间隔，默认 `10`（1–100） |
| `scope` / `mainModels` | 是 | `all` 或 `selected`（仅指定主模型） |
| `pilotPreset` | 否（patch） | 试点 preset；空串表示不筛选 |
| `maxConversationBytes` / `maxEvents` | 否（patch） | 对话字节预算 / 本地事件窗口上限 |
| `redactBeforeSend` / `secretPolicy` | 否（patch） | 脱敏开关与凭据策略 |
| `contextMode` / `reviewProfile` | 否（patch） | `full` / `compact`；`general` / `security` |
| `confirmBeforeSend` | 否（patch） | 逐次确认预览 |
| `routeContract` / `routeTransport` / `routeSandbox` | 否（patch） | 单次派发契约、CLI 传输钉死、沙箱开关 |

## 参与维护

这个插件想长期可用，靠一个人维护不住，欢迎一起搭：

- **报告问题 / 提需求**：开 [issue](https://github.com/raj601822-debug/dsh-consult-advisor/issues)。新功能请先开 issue 讨论，避免白做。
- **认领任务**：[CONTRIBUTING.md](CONTRIBUTING.md) 里列了适合新来人的方向（文档翻译、评测样本、Provider 适配、UI 体验、回归防线），留言即可认领。
- **路线图**：[docs/ROADMAP.md](docs/ROADMAP.md) 列了接下来要做的事和明确不做的事，欢迎在其中提 PR。
- **提交 PR**：见 [CONTRIBUTING.md](CONTRIBUTING.md) 的硬约束与自检清单；本地跑 `npm run check && npm test` 即可。
- **安全漏洞**：不要公开 issue，按 [SECURITY.md](SECURITY.md) 私下报告。
- **行为准则**：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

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
