# 发布流程（维护者）

这份文档写给维护者：怎么把一个新版本发出去、发到哪里、以及发完要检查什么。

## 一次发布的完整链路

```
改代码 → npm run check && npm test → 改版本号 → 合入 main → 打 tag vX.Y.Z
      → CI 校验 tag 与版本一致 → npm publish → GitHub Release
      → CI 重建 market/index.json → GitHub Pages 发布索引
      → 社区索引收录（人工，一次性或按需）
```

## 1. 发版前

```bash
npm run check          # client.js 与 client-src/ 同步 + 全文件语法检查
npm test               # 149 个离线单测
npm pack --dry-run     # 确认打出来的文件清单
```

`npm pack --dry-run` 的清单里必须包含（且只包含需要的东西）：

```
index.js  client.js  src/  client-src/  scripts/  cordis.patch.yml
locale/*.json  docs/  icon.svg  README.md  LICENSE  package.json
```

`package.json` 的 `files` 白名单决定发布内容。**不要**把 `evaluation/`、`tests/`、`node_modules/` 放进 `files`；
`evaluation/` 与 `tests/` 留在 GitHub 仓库里，贡献者能看到，但不会进 npm 包。

## 2. 版本号与 tag

版本号是 SemVer：

- **patch**（`0.4.1`）：修 bug、不改行为。
- **minor**（`0.5.0`）：加功能、加配置项、改默认策略。
- **major**（`1.0.0`）：改配置字段名或默认行为，用户必须改自己的 `cordis.patch.yml`。

`engines.dsh` 是另一条独立的轴：它描述**这个版本能跑在哪些 DSH 上**，和插件自身的版本无关。
DSH 在安装时会检查它，不满足就拒绝安装。范围要跟着实测结论走，不要为了「装得上」而随便放宽。

## 3. 发布到 npm

推 tag 即可，CI 会自动发布：

```bash
npm version patch          # 或 minor / major；会改 package.json 并打 tag
git push origin main
git push origin v0.4.1
```

CI（`.github/workflows/publish.yml`）会：

1. 校验 tag 与 `package.json` 的 `version` 一致，不一致直接失败（不会碰 registry）；
2. 跑 `npm run check` 与 `npm test`；
3. `npm pack` 并把 tarball 作为 artifact 上传；
4. 在 `npm-publish` 环境里执行 `npm publish ./dist/*.tgz --provenance --access public`；
5. 建 GitHub Release 并附上 tarball。

### 一次性配置

1. 在 npm 创建一个 **Automation token**（npm → Settings → Access tokens → Generate New Token → Automation）。
   普通的 publish token 在 CI 里会被 2FA 拒绝。
2. 把它存进仓库：**Settings → Secrets and variables → Actions → New repository secret → `NPM_TOKEN`**。
3. （可选）**Settings → Environments → npm-publish → Required reviewers**，让发布需要人工点一次确认。

发布环境变量里 `NODE_AUTH_TOKEN` 取的就是这个 secret。

> 没有配 `NPM_TOKEN` 时，publish 作业会跳过 npm 发布（打印一行说明），**GitHub Release 照常产出**——
> 市场条目依赖的是 Release 里的预构建 tarball，不依赖 npm。

### 可选：npm 可信发布（OIDC，不存 token）

不想在仓库里放 token，可以改用 npm 的可信发布：npmjs.com → 包页面 → Settings → Trusted Publisher，
填 `raj601822-debug/dsh-consult-advisor` 与工作流文件名 `publish.yml`，之后 CI 用 OIDC 身份发布，
仓库里不需要任何 secret。此时把 `publish.yml` 里那段 token 检查去掉即可（`npm publish --provenance`
在有 OIDC 环境变量时不需要 `NODE_AUTH_TOKEN`）。

### 不走 CI 的本地发布

```bash
npm login --registry=https://registry.npmjs.org/
npm publish --provenance --access public
```

注意本机 npm 的默认 registry 是 npmmirror。发布必须显式指向官方 registry，
`package.json` 里的 `publishConfig.registry` 已经写死了 `https://registry.npmjs.org/`，`npm publish` 会读它。

## 4. 插件索引（Discover 页）

`market/index.json` 是 DSH 的 format 1 索引，用户把它加进 **插件 → 发现 → 添加索引源** 就能浏览和安装本插件。

- 索引文件托管在 GitHub Pages：<https://raj601822-debug.github.io/dsh-consult-advisor/index.json>
- `main` 分支一有提交，`.github/workflows/pages.yml` 会重建索引、校验格式、发布到 Pages。
- 索引里的 `source`：
  - 已经发到 npm 的版本用 `{ "type": "npm" }`；
  - 还没发到 npm 时，用 `node scripts/build-index.mjs --git` 生成 git commit 形式的条目，用户也能装。

改索引内容后本地自查：

```bash
npm run build:index
node scripts/check-index.mjs      # 用 DSH 官方的校验器检查格式
```

校验用的是 `@deepseek-ai/dsh-plugin-market-index`，和 DSH 读索引时同一份规则，所以这里能过，Discover 就能读。

## 5. 让更多人看到

| 渠道 | 怎么做 |
|---|---|
| npm | 发版后自动出现在 `dsh plugin --profile X add dsh-consult-advisor` |
| Discover 索引 | GitHub Pages 地址，用户手动添加索引源 |
| [开放插件市场](https://dshopen.org/zh/) | 在 [dsh-plugin-index](https://github.com/polang233/dsh-plugin-index) 提收录申请 |
| [DSH Marketplace](https://dshmarketplace.dev/zh/) | 给仓库加 `dsh-plugin` topic，它会自己爬；要求仓库公开、有 npm 包、提交数 ≥ 10 |
| awesome 列表 | [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提 PR |

仓库的 GitHub topic 已包含 `dsh-plugin` 与 `deepseek-harness`。

## 6. 发完检查

```bash
npm view dsh-consult-advisor --registry=https://registry.npmjs.org/
```

- `version` 是刚才的版本；
- `dist-tags.latest` 指向它；
- 装一次试试：`dsh plugin --profile <临时 profile> add dsh-consult-advisor@<版本>`。

新版本发布后 npm 的 install-v1 abbreviated metadata 可能有 1–2 分钟延迟，
期间 `npm view` 正常但 `pnpm add` 找不到包——这是 registry 的传播延迟，不是包有问题。

## 7. 兼容性与安全

- 每周一 CI 会跑 `scripts/check-compat.mjs`：对比 npm 上最新的 `@deepseek-ai/dsh` 与本包声明的 `engines.dsh`。
  超出范围会自动开一个 issue，提醒扩大范围或发新版本。
- 漏洞不要走公开 issue，按 [SECURITY.md](../SECURITY.md) 私下报告。

## 8. 依赖说明（别顺手改坏）

`@deepseek-ai/schemastery` 同时出现在 `peerDependencies` 和 `dependencies` 里，这是有意为之：

- `peerDependencies` 表达「宿主通常会提供这个版本的 schema 校验库」，宿主已经有同一版本时 pnpm 会复用，不装第二份；
- `dependencies` 是保底：DSH profile 的 pnpm 配置是 `autoInstallPeers: false`，只写 peer 时，
  在没有其它插件顺带装进 schemastery 的 profile 里会直接 `ERR_MODULE_NOT_FOUND` 加载失败（0.4.1 就是修这个）。

schemastery 是无状态的 schema 工具，多一份拷贝没有副作用，所以保底依赖可以安全保留。
