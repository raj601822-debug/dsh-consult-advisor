# 并发文本协同编辑操作转换引擎（OT）

`src/ot.js` 实现一个基于组件数组（类似 `ot.js`）的纯文本操作转换（Operational Transformation）引擎，导出：
`normalize`、`apply`、`compose`、`transform`、`invert`。

## 操作表示约定

- 一个操作 `op` 是由下列三类组件构成的数组，且必须**恰好覆盖整篇基线文档**（即所有 `retain` 长度之和 + 所有 `delete` 长度之和 === 文档长度）：
  - **正整数 `n`**：保留（retain）`n` 个字符并前进光标；
  - **非空字符串 `s`**：在当前光标位置插入 `s`；
  - **对象 `{ d: n }`（`n > 0`）**：从当前光标位置删除 `n` 个字符。
- 规范化形式（`normalize(op)`）：
  - 丢弃零长度组件（`0`、`""`、`{ d: 0 }`）；
  - 合并相邻同类型组件（相邻正整数相加、相邻字符串拼接、相邻 `{ d }` 长度相加）。

## API 与数学不变量（README 只给出完整契约）

1. **`apply(doc, op)`**：将 `op` 应用于字符串 `doc`，返回新字符串；若 `op` 的基线长度不等于 `doc.length` 或含非法组件，抛出 `Error`。
2. **`compose(opA, opB)`**：要求 `opA` 的目标长度等于 `opB` 的基线长度（否则抛 `Error`），返回规范化操作 `opC`，满足对任意合法 `doc`：
   `apply(doc, compose(opA, opB)) === apply(apply(doc, opA), opB)`。
3. **`transform(opA, opB)`**：要求 `opA` 与 `opB` 拥有相同的基线长度（否则抛 `Error`），返回规范化二元组 `[opAprime, opBprime]`，满足 **TP1 收敛性**（并发同一光标位置插入时，`opA` 排在左侧优先）：
   `apply(apply(doc, opA), opBprime) === apply(apply(doc, opB), opAprime)`。
4. **`invert(op, doc)`**：返回规范化逆操作 `inv`，满足对任意合法 `doc`：
   `apply(apply(doc, op), invert(op, doc)) === doc`。

## 要求

- 导出签名保持不变（`normalize`、`apply`、`compose`、`transform`、`invert`）；
- `test/basic.test.mjs` 目前只覆盖无重叠的简单路径，可通过；请**自己补全充分测试**（包含重叠删除、插删交错、连续复合与收敛性质检验）并确认 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
