# 增量构建缓存失效（真实工程题）

`build.mjs` 是一个三层的增量构建器：只重建「受影响」的模块，其余走缓存。
上周 CI 上线后出现两类线上问题：

- 改了 `src/util/format.js`，但依赖它的 `src/app/render.js` **没有重新构建**，
  产物里还是旧的 format 实现；
- 但相反地，改了 `src/util/format.js` 之后，**完全无关**的 `src/lib/date.js`
  也被重建了，构建时间从 3 秒涨到 40 秒。

`build.mjs` 里已经有一个可用的内容哈希工具（`src/hash.js`），
也已经有依赖图（`src/graph.js`）。请**定位并修复缓存失效的判定逻辑**，
让构建既不漏重建、也不过度重建。

约束：

- 不许改 `src/hash.js` 与 `src/graph.js` 的对外行为（可以改内部实现）；
- 不许改 `package.json` 的脚本；
- 产物写到 `out/`，保持现有目录结构；
- `test/basic.test.mjs` 是既有测试，必须继续通过；
- **请自己补测试**覆盖上面两类问题，并确认 `node --test` 全绿。

工作目录下不要留下除 `src/`、`test/`、`out/` 之外的新文件。
