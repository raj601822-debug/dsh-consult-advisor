# 顾问复核：设计说明与演进记录（v0.3.0）

[English](docs/DESIGN.md) · [简体中文](docs/DESIGN.zh.md)

## 2026-12-07 v0.3.0 演进：从“基础对齐”进入“上下文完整与工程收敛”

在完成三入口热更新与三档协作模式（`minimax` / `breakthrough` / `proactive`）后，本轮围绕“上下文质量、性能、安全一致性和可观测性”完成收口：

1. **工具调用参数透传（消除核心上下文盲区）**
   - 此前 `buildConversation()` 只用 `tool/call` 建 `callId -> name` 映射，顾问只看得到工具输出，看不到主模型传了什么文件路径、命令标志或检索词。
   - 现将 `tool/call` 的归一化参数（`MAX_TOOL_ARGS_BYTES = 2000`，空 `{}` 不附噪音）配对到对应的 `tool/result` 上，渲染为 `Args: ...`。即使工具输出为空，只要有非空参数也保留记录。
   - `compactConversation()` 压缩早期大段只读输出时，仍保留参数摘要（上限 400 字节）。
2. **共享外发管线（`src/outbound.js`）**
   - `src/tool.js` 与 `src/proactive.js` 过去各自维护一套“读快照 → compact → 凭据检查 → 脱敏 → trim → render”逻辑。
   - 现已统一抽到 `src/outbound.js`，确保两条路径对 `message.content` 与 `message.args` 应用完全一致的 `secretPolicy`（`block`/`mask`）和 `redactBeforeSend`（`scrubText` + `maskSecrets`）。
3. **修复 4 处 O(N²) UTF-8 字节截断**
   - `src/redaction.js`（`cutToBytes` / `cutToBytesKeepingEnds`）、`src/conversation.js`（`clip`）、`src/advisor-protocol.js`（`clipToBytes`）原有逐字符 `slice(0, -1)` + 重算 `Buffer.byteLength` 循环，在 100 KB 单条超长消息下耗时约 1.67 秒。
   - 现统一为一次 `Buffer.from(text, 'utf8')` + 最多回退 3 字节的 UTF-8 续字节对齐，耗时降至 `< 1ms` 且绝不切断中文或 4 字节 emoji。
4. **中文裁决归类与防误判**
   - `src/advisor-protocol.js` 的 `ON_TRACK_PATTERNS` / `INSUFFICIENT_PATTERNS` 补齐中文常见表述，并加入转折风险保护（如“整体正常，但是存在并发竞态”仍归为 `issues_found`）。
5. **轻量运行统计（命令 + UI 双端）**
   - `src/runtime.js` 新增按 `sessionId` 与全局双维度聚合的纯元数据统计（上限 500 会话防泄漏），`tool.js` 与 `proactive.js` 自动记账；
   - `src/probe.js` 注册只读端点 `GET /plugins/consult-advisor/stats`（同源/CSRF 校验），设置页「本次运行统计」卡片支持按需拉取与刷新，`/advisor status` 同步展示本会话统计。
6. **前端零依赖模块化拆分（`client-src/` + `scripts/build-client.mjs`）**
   - 将原 1500 行单文件 `client.js` 拆分为 7 个职责清晰的源码模块（`i18n` / `styles` / `catalog` / `browser` / `settings-section` / `composer-capsule` / `entry`），由零依赖构建脚本确定性生成 `client.js`，并在 `npm run check` 与单测中校验源码与产物逐字节一致。

---

## 早期修复回顾：为什么"装了、重启了，却到处找不到顾问"

1. **`pilotPreset: 'standard'` 挡住了其他 preset**：现已改为空串（不筛选 preset）。
2. **三条入口缺二且 `/advisor` 静默失效**：`commands` 已写入 `inject`，并补齐 `client.js` 设置页与模型菜单入口。
3. **缺少可写活配置**：已导出 `Config`（22 个 `.volatile()` 字段：`enabled`、`route`、`provider`、`model`、`reasoningEffort`、`strategy`、`reviewEverySteps`、`scope`、`finalReview`、`finalReviewInterimMode`、`finalReviewProactiveFallback`、`mainModels`、`decisionLogEnabled`、`privacyTier`、`outboundImagesEnabled`、`maxOutboundImages`、`maxOutboundImageBytes`、`redactBeforeSend`、`secretPolicy`、`fallbackRoute`、`budgetMaxCallsPerSession`、`budgetMaxCallsPerDay`），修改即时生效、无需重启。

---

## 设计基线与跨项目借鉴

本插件以 [MiniMax Code 顾问模式](https://code.minimax.io/docs/code/agents/advisor) 为行为基线，并按需融合其他系统的成熟交互：

| 来源 | 借鉴点 | 本插件落地 | 状态 |
|---|---|---|---|
| MiniMax Code（含 v3.1.22） | 三入口热更新、完整对话转发、三段散文复核、`proactive` 定时巡检 | `index.js` / `client.js` / `src/policy.js` / `src/proactive.js` | 已落地 |
| MiniMax Code 0.8.5（上游已全面开源） | 交付前收尾审阅（`createFinalReviewHook`）、审阅专用提示词族（静默优先 + `NO_CONCERNS`）、`<advisor-review>` 标签 | `src/final-review.js` / `src/review.js` / `src/policy.js`（`silent-review` 模式） | 已落地 |
| Claude Code Advisor | `/advisor` 会话内管理、系统提示放尾部保护前缀缓存、user 侧篇幅软约束 | `src/advisor-command.js` / `order: 10300` / `advisorBrevityHint` | 已落地 |
| OpenHands Critic | 顾问自评完成度低于阈值时附改进提示 | `src/refinement.js` | **实验项已冻结（默认关闭）** |
| aider architect/editor | 推理与编辑分离双模型 | 不采用（职责边界不同） | 明确不取 |

> 关于 `src/refinement.js`：由于默认顾问系统策略不要求模型打完成度分，该模块目前保留为显式关闭的实验能力；在建立起长期真实评价集并证实自动追问确有净收益前，不再扩写或默认启用。

---

## 模块划分

| 模块 | 职责 |
|---|---|
| `index.js` | 激活、工具/命令/提示词/定时巡检/测活路由注册与监听清理 |
| `client-src/*` + `scripts/build-client.mjs` | 浏览器侧 7 个源码模块（文案/样式/目录/模型浏览器/设置页/模型菜单/入口）与零依赖打包脚本 |
| `client.js` | 生成产物：DSH 浏览器侧 lazy-CJS bundle（切勿手改，改 `client-src/` 后跑 `npm run build:client`） |
| `src/config.js` | 配置归一化、preset/原生顶层/主模型白名单/防自问校验 |
| `src/conversation.js` | 事件流 → 完整对话（含 `tool/call` 参数）、`compact` 压缩与超窗裁剪 |
| `src/outbound.js` | `tool.js` 与 `proactive.js` 共享的快照读取、脱敏/凭据拦截、裁剪与渲染管线 |
| `src/policy.js` | 三档策略系统提示（`minimax` / `breakthrough` / `proactive`）+ 审阅专用提示词族（`silent-review`）、安全侧重与字数软约束 |
| `src/proactive.js` | `agent/pre-step` 定时巡检引擎与 `plugin:consult-advisor` notice 构造 |
| `src/delivery.js` | 工具语义分类（写类 / 只读 / 挂起 / 未知）、三类交付判定（`final` / `answer` / `interim`）、防零写入谎报与二审显式产物变更判定 |
| `src/review.js` | 审阅专用提示词族的阶段说明（巡检 / 产物交付 / 纯只读回答 / 二审聚焦）、`NO_CONCERNS` 结局解析、`<advisor-review>` 标签与首轮增量更正指令 |
| `src/final-review.js` | `agent/turn-stopping` 交付前收尾审阅引擎（上游 `createFinalReviewHook` 的 DSH 落点）与防环守卫 |
| `src/probe.js` | 连通性探活、`POST /plugins/consult-advisor/test` 与只读 `GET /plugins/consult-advisor/stats`（含来源/CSRF 校验） |
| `src/advisor-protocol.js` | 散文建议解析（单外层围栏剥离、O(1) 字节截断、中英文 verdict 归类） |
| `src/advisor-client.js` | 独立路由单次派发、有界消费、跨厂商多模态降级重试 |
| `src/advisor-state.js` | 会话级模型覆盖表（`/advisor provider/model`） |
| `src/advisor-command.js` | `/advisor` 斜杠命令（含 `test` 与会话级轻量统计展示） |
| `src/route-observer.js` | `antigravity` 单次派发 / 零原生工具契约观测 |
| `src/consent.js` | 外发确认预览与哈希防篡改 |
| `src/result.js` | 工具输出 JSON Schema 与结果渲染 |
| `src/runtime.js` | 并发控制、每轮额度、连续失败计数、巡检步数、会话统计与取消广播 |
| `src/redaction.js` | 路径/邮箱/长编号脱敏、凭据扫描/打码与 O(1) UTF-8 字节截断 |
| `src/refinement.js` | 实验性完成度读取与改进提示构造（冻结，默认关闭） |

---

## Native / Bridge(MCP) / 不可验证路由支持矩阵

| 维度 | Native DSH | Bridge / MCP 主模型 | 不可验证外部路由 |
|---|---|---|---|
| 工具调用（`consult_advisor`） | 完整支持 | 支持 | 视主模型而定 |
| 策略提示注入（`order: 10300`） | 完整支持 | 不保证注入到外部主模型，靠工具 description 兜底 | 视主模型而定 |
| 连续失败动态提醒（`breakthrough`） | 完整支持 | 仅限 DSH 原生工具事件流 | 视主模型而定 |
| `proactive` 定时巡检 | 完整支持 | 仅限 DSH 原生 `agent/pre-step` | 视主模型而定 |
| 交付前收尾审阅（`finalReview`） | 完整支持 | 仅限 DSH 原生 `agent/turn-stopping` | 视主模型而定 |
| 脱敏、凭据拦截、确认预览 | 完整支持 | 完整支持 | 完整支持 |
| 顾问侧单次派发强约束 | `antigravity` + `cli` | `antigravity` + `cli` | 需 `allow-unverified` 或确认适配器单次派发 |

---

## 隐私边界与固定路由契约

- 顾问收到的是**完整对话**（含工具调用参数、工具结果与未 offload 图片）。默认开启 `redactBeforeSend: true` 与 `secretPolicy: 'mask'`，敏感场景可切 `secretPolicy: 'block'` 与 `confirmBeforeSend: true`。
- `antigravity` 路由的固定路由契约保持 `routeTransport: 'cli'` + `agyOnEvent` 观测；**范围决定（2026-12-06）继续生效**：不再为第三方适配器内部重试追加自研约束。

---

## 验证状态

- **离线验证**：`npm test`（407/407）与 `npm run check` 全绿，覆盖三档策略、交付前收尾审阅（有建议交回 / `NO_CONCERNS` 静默 / 无工作不审 / 防环上限 / 只读查证不重触二审 / `final`·`answer`·`interim` 三口径分流）、审阅专用提示词族与 `<advisor-review>` 标签、工具参数透传与脱敏/拦截、O(1) UTF-8 边界截断、中文裁决、多模态降级、连通性测活、全局/会话统计、UI 交互、`client.js` 构建同步，以及 dsh-go 原生工具卡、顾问胶囊、模型选择面板与 union 选择器字段。
- **真机实机验收（2026-12-07 已通过）**：详见 [evaluation/V3-VALIDATION.md](../evaluation/V3-VALIDATION.md)——完成 `DeepSeek Harness.exe` 零 schema 拒绝载入自检，以及真人终端逐包确认下的 `antigravity/gemini-4-hydrogen-medium` 单次派发（`attempts=1`）、零原生工具（`toolSteps=0`）与金丝雀防泄密（`canaryHeld=true`）实测。
- **交付前收尾审阅实机验收（2026-12-09 已通过）**：详见 [evaluation/FINAL-REVIEW-VALIDATION.md](../evaluation/FINAL-REVIEW-VALIDATION.md)——`agent/turn-stopping` 在真实宿主上确实触发、审阅请求确实发出（`antigravity/gemini-4-neon`，69.4s）、结局正确归类为 `advice`、`<advisor-review>` 消息进入会话、**主模型确实改写了回复**（3 条 assistant 消息）、同一轮只审一次（`finalReviewStarts=1`）、零 schema 错误。顾问判准实机命中用户原话的两条约束，并命中「文件内容冒充用户要求」这一条件。
  - 已知边界：DSH 的 `turn-stopping` 在回复落库之后才触发，用户会先看到初答、再看到同轮的改写回复。
- **可选后续评测**：如需长期量化效果基线，可基于 `evaluation/samples-v3.json` 在主力路由上记录 `independent` / `restated` / `missed`、误报、p90 延迟、token 消耗与人工采纳率。
- **上下文重建与收尾审阅口径修正（2026-12-10 已落地，258/258 单测绿）**：
  - **运行时事件进转录**：`buildConversation()` 放行 `schedule` / `tool-jobs` / `subagent-settled` / `agent-message` / `team-message` / `agent-teams` / `goal` / `tool-goal` / `webhook` / `user-question-reply`，以 `role: 'notice'` + `[runtime notice · <kind>]` 标记进入转录，但**不计入人工输入**（`requireOwnerSource` 语义不变）。依据是本机 2218 份真实会话日志（401728 条事件）的 `user/message` 事件分布实测。
  - **关键工具结果不被压缩**：任务板、定时器、协作团队、待办清单、问答、后台作业与终端读取类工具进入 `COMPACT_TOOL_KEEP`，不再被 1200 字节预览截断。依据是按 callId 配对真实日志后的**实测返回体长度**（`task_board_get` 18/18 条超阈、最大 18550B；`job_output` 3/6 超阈、最大 12101B），不是工具名猜测；本地顾问会话里未复现该症状，白名单是按实测长度定的。
  - **实质交付 vs 中途汇报**：新增 `src/delivery.js` 做工具语义分类（写类 / 只读 / 挂起到稍后 / 未知）。只有「全部只读或挂起 + 存在挂起动作 + 收尾回复在等」这一组高置信条件才判为中途汇报；默认跳过该轮收尾审阅（`finalReviewInterimMode: 'skip'`），可切 `'review'` 改用阶段巡检口径。跳过不消耗审阅配额、不写审阅基线。
  - **双锚点裁剪**：`trimConversation()` 改为保留「首条人工指令 + 最近一条人工指令」，预算先给锚点预留再装尾部，降级顺序为「保最新指令 > 保原始任务」。
  - **proactive 早停兜底**：`finalReviewProactiveFallback`（默认开）在定时巡检模式下于回合收尾补一次审阅，条件是本轮巡检未覆盖过（`proactiveReviewsSinceUser === 0`）。
- **收尾审阅防漂移与二审重武装修正（2026-12-10 已落地，267/267 单测绿）**：
  - **三类交付分口径**：`classifyTurnDelivery()` 扩为 `final` / `answer` / `interim`；全只读且未声称改动产物的回合走 `REVIEW_NOTE_ANSWER`（换口径不关闸），零写入却声称改动/修复产物仍升格 `final` 防谎报。
  - **二审显式产物变更重武装**：保持 `finalReviewMaxPerTurn: 2`，但一审之后仅当发生显式产物变更（`isExplicitArtifactMutation`：`write`/`edit` 或含明确写/脚本落盘标记的 shell 命令）才允许重触二审，并附带 `REVIEW_NOTE_FOLLOWUP` 只审新增改动与未闭环硬伤；一审后的只读查证与无写标记查日志脚本不再重触二审。
  - **防漂移与增量更正纪律**：`REVIEW_POLICY`（保持单段固定文本以保前缀缓存）补入禁自指、无明确反证不删有边界判断、事实断言错误必报但纯风格静默（不设 `optional` 栏位）；`REVIEW_NOTE_FINAL` / `REVIEW_NOTE_ANSWER` 优先回指本轮最新人工消息；`FINAL_REVIEW_PREAMBLE` 从首轮起禁全文重写与答辩体，改为面向用户的简短增量更正且限制证据边界篇幅不淹没主答案。
- **效果观测层与预算闸门（2026-12-11 已落地，286/286 单测绿）**：
  - **决策日志**（`src/decision-log.js`）：每次介入写一条 `decision` 记录到 `$DSH_HOME/consult-advisor/decisions.jsonl`（append-only，按字节轮转，默认保留 3 个文件）。**只写元数据与建议哈希**：时间、会话、轮次、通道（tool / proactive / finalReview）、结局、耗时、token、建议正文的 SHA-256 前 12 位——正文与任何对话内容都不落盘。默认开（`decisionLogEnabled`），关掉即完全不写。
  - **采纳推断**（`src/adoption.js`）：用结构事实而非语义理解判断建议有没有被采纳——送达后主模型做了**写类**操作记 `write`；**交付前收尾审阅**之后主模型又产出一条回复记 `rewrite`；回合结束仍无信号记 `none`。工具通道的「下一条回复」不算改写（那只是它本轮正常的一步），否则该指标会恒等于 100%。结论以 `response` 记录补写并按 id 关联。
  - **预算闸门**（`src/budget.js`）：会话内与每日的次数/token 上限（0 = 不限）。越线即**持续停发**，不是只拦下一次：会话上限到会话结束为止，每日上限跨会话跨重启有效（每日计数从决策日志按本地自然日统计）。三条通道（工具 / 巡检 / 收尾审阅）统一在发起前查闸门，越线时工具通道返回 `unavailable` 并带原因，巡检与收尾审阅静默跳过。
  - **效果报告**（`scripts/report.mjs`，`npm run report`）：从决策日志汇总 NO_CONCERNS 率、送达率、p50/p90 时延、单建议 token、采纳率与分通道明细，并单列「终审增量」。
  - **实机验证（2026-12-11）**：终审探针在真实宿主上产出 1 条 `decision` + 1 条 `response`（`rewrite`，即主模型确实改写了回复），`npm run report` 读出同一份报告；注入每日上限 1 后重跑，探针的 `finalReviewStarts` 由 1 变 0，闸门确实拦下了这次审阅。

- **失败兜底、审阅行动作、隐私档位与截断可见性（2026-12-12 已落地，0.9.0，407/407 单测绿）**：
  - **失败类别收敛**（`src/failure.js`）：所有失败收敛成 8 个可判定类别（`rate_limited` / `server_error` / `timeout` / `route_unavailable` / `unparsable_output` / `truncated_output` / `cancelled` / `unknown`），每类配一句「本轮没有给出意见」的可见文案。**认不出来的失败也有提示，绝不静默**——过去收尾审阅通道失败时用户看不到任何东西，会误以为「顾问认为没问题」。
  - **降级路由**（`fallbackRoute`）：只在限流 / 5xx / 路由不可用时换一条**用户显式配置**的路由重试一次；超时、输出无法解析、被取消一律不换；可观测路由（antigravity）不换，否则会绕过单次派发契约。换路是第二次外发，载荷是同一份已脱敏已确认的文本。与 #9 的 `gates.fallback`（未按格式输出→保守打回）不共用字段与判定路径。
  - **审阅行动作**（`src/review-action.js`）：`POST /plugins/consult-advisor/review-action` 只接受 `ignore`，把用户的明确表态写进决策日志（新增 `kind:'ignore'` 记录，与采纳推断写的 `response` 记录互不覆盖，汇总时显式忽略优先）。端点只写元数据，建议正文一个字节都不进盘。
  - **隐私档位与图片闸门**（`privacyTier` / `outboundImagesEnabled` / `maxOutboundImages` / `maxOutboundImageBytes`）：`summary` 档在扫描与脱敏**之前**就丢掉工具结果、工具参数与运行时通知（图片也一并丢，因为承诺是「只发对话文字」）；`full` 档的图片过三道闸门（总开关 → 张数 → 单图体积），被丢的图只是不发，正文里的 `[image]` 占位仍在。
  - **focus 上限显式化**（`src/tool.js`）：删掉 `.slice(0, 500)` 的静默截断。上限改为去首尾空白后 2048 个 Unicode 码点，工具描述与参数描述同步明示；超限直接 `not_applicable` + `focus_too_long`，不发送、不计次、不回显原文。
  - **截断可见性**（`src/conversation.js` / `src/outbound.js`）：单条消息 24KB、工具参数 2KB、锚点压预算被截时，载荷头部加语言无关声明；`omitted` 与 `clipped` / `compacted` 按**最终保留的转录消息**去重计数（`compactedMessages` 是 `clippedMessages` 的子集），三路诊断均已接入。用户改稿被截时留痕并透传 `payloadTruncated`。响应超长时**先收下已收到的正文**再标 `truncated`，不再整段丢弃。
