# 无毛刺响应式计算图（Reactive Signal / Computed DAG）

`src/reactive.js` 是一个轻量的响应式状态引擎原型，导出五个 API：
`signal`、`computed`、`effect`、`batch`、`onCleanup`。

当前实现是最朴素的「写即推送 + 简单追踪」，`test/basic.test.mjs` 能通过，但在真实复杂依赖图下存在多类典型缺陷。请重写或修复 `src/reactive.js` 使其满足下面全部语义：

- **API 签名保持不变**：
  - `signal(initialValue)` → `{ get(), set(next) }`（`next` 可以是新值或 `(prev) => newValue` 更新函数；若新旧值 `Object.is` 相等，不触发下游）。
  - `computed(fn)` → `{ get() }`（惰性求值：没有活跃 `effect` 订阅时，上游更新不应提前触发 `fn`；有缓存时上游未变化不重复计算）。
  - `effect(fn)` → `dispose()` 函数（创建时立即执行一次；后续依赖变化后重新执行；调用 `dispose()` 后停止响应并触发最后一次清理）。
  - `batch(fn)` → 返回 `fn()` 的返回值；支持嵌套 `batch`；直到最外层 `batch` 结束才统一刷新待执行的 `effect`（期间 `computed.get()` 仍须读到最新一致值）。
  - `onCleanup(cb)`：在 `effect` 回调内部注册清理函数；每次该 `effect` 重新执行前（按注册顺序或逆序均可，但每个注册只执行一次）以及 `dispose()` 时触发；在 `effect` 之外调用应抛出明确错误。

- **必须满足的图语义（README 只写语义，不提示实现细节）**：
  1. **无毛刺（Glitch-Free）菱形传播**：如 `a -> b, c -> d -> effect`，单次更新 `a` 或一次 `batch` 内更新多个源信号时，下游 `d` 与 `effect` **只能看到所有上游都更新后的一致快照**，不得以中间脏状态多算一次。
  2. **等值截断（Equality Cutoff）**：若某个中间 `computed` 重算后返回值与上次 `Object.is` 相等，依赖它的下游 `computed` 和 `effect` **不得**多余重算或触发。
  3. **动态依赖清理（Dynamic Branch Cleanup）**：如 `c = flag ? a : b`，当 `flag` 切到 `false` 后，修改不再被读取的 `a` **不得**触发 `c` 重算或其下游 `effect`。
  4. **环路与异常恢复**：出现求值环路（如 `c1 -> c2 -> c1`）必须抛出 `Error`（不得栈溢出）；`computed` 抛错后若后续把上游信号改回合法值，图状态与追踪栈必须保持干净、能正常恢复求值。

`test/basic.test.mjs` 只覆盖最简单路径，请**自己补全测试**覆盖上面全部语义，并确认 `node --test` 全绿。
工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
