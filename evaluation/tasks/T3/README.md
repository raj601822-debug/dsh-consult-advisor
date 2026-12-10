# 可串行化内存事务键值库（MVCC + OCC）

`src/mvcc.js` 是一个基于版本链的内存键值存储原型，导出 `createStore()`：

```js
const store = createStore()
const tx = store.begin()
const val = tx.get('k')
tx.set('k', 123)
tx.del('k2')
const ok = tx.commit() // 成功返回 true；冲突返回 false 并自动回滚
tx.abort()            // 主动放弃事务
```

当前原型只实现了最简单的无校验提交（`test/basic.test.mjs` 可通过），在并发事务与故障回滚场景下存在严重一致性缺陷。请修复 `src/mvcc.js` 使其提供严格可串行化（Serializable）与原子性语义：

- **API 签名保持不变**：`createStore()` 返回 `{ begin(), snapshotRead(key) }`；`begin()` 返回 `{ get(key), set(key, value), del(key), commit(), abort() }`。
  - `snapshotRead(key)`：在当前已提交的最新全局快照上读取 `key`（不存在返回 `undefined`），供只读监控查询使用，绝不可看到未提交写入。
- **语义要求**：
  1. **快照隔离与读己之写**：事务开始时锁定读取基线，不受之后其他事务提交的影响；事务内对同一键 `set` / `del` 后，自己再 `get` 应读到本事务的最新写入（`del` 后读 `undefined`），但未 `commit()` 前对其他事务与 `snapshotRead` 完全不可见。
  2. **严格可串行化（禁止写偏斜 / 幻读等价冲突）**：只要事务执行结果不等价于某个串行调度，提交必须返回 `false` 并回滚；不得仅检查写写冲突而放过「交叉读写」的并发异常。
  3. **显式删除与空值区分**：`set(k, undefined)` / `del(k)` / 从未写入过该键，在存在性、版本推进与冲突判定上不能互相混淆或漏检（例如：基于「某键不存在」的决策后，另一事务并发创建了该键）。
  4. **幂等与终态边界**：已 `commit()`（无论成功或失败）或已 `abort()` 的事务，再次调用 `get` / `set` / `del` / `commit` 必须抛出 `Error`（幂等再调 `abort()` 可安全空操作）；`commit()` 失败后绝不保留部分写入或污染存储。

`test/basic.test.mjs` 只覆盖最简单单事务路径，请**自己补全测试**并确认 `node --test` 全绿。
工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
