# Publishing process (maintainers)

[English](PUBLISHING.md) · [简体中文](PUBLISHING.zh.md)

This document is for maintainers: how to release a new version, where it goes, and what to check afterwards.

> **Read §4 first.** npm changed several hard rules in 2026; without them you will hit repeated 403/404 errors:
> a new package must be staged then approved, bypass-2FA tokens can no longer perform account-level operations,
> and OIDC trusted publishing requires npm ≥ 11.5.1. See [npm's 2026 rules (pitfall guide)](#4-npms-2026-rules-pitfall-guide).

## Full release chain

```
change code → npm run check && npm test → bump version → merge to main → tag vX.Y.Z
      → CI verifies tag matches version → npm publish (OIDC, with provenance)
      → GitHub Release → Sync plugin markets workflow: wait for npm propagation, rebuild and validate market/index.json
      → GitHub Pages publishes the index → community index submissions (manual, once or as needed)
```

## 1. Before releasing

```bash
npm run check          # client.js matches client-src/ + syntax checks
npm test               # offline unit tests (count: see npm test output)
npm pack --dry-run     # inspect the packed file list
```

The `npm pack --dry-run` list must contain (and only contain) what is needed:

```
index.js  client.js  src/  client-src/  scripts/  cordis.patch.yml
locale/*.json  docs/  assets/  icon.svg  screenshots.json  README.md  LICENSE  package.json
```

The `files` allowlist in `package.json` decides what is published. **Do not** add `evaluation/`, `tests/`, or `node_modules/` to `files`; those stay in the GitHub repository for contributors but are excluded from the npm package.

Two easy-to-miss entries:

- **`assets/`** (`icon-180.png`, `preview.png`) — without it, the market detail page falls back to the author's avatar;
- **`screenshots.json`** — without it, the market cannot read the screenshot list.

## 2. Version numbers and tags

Versions follow SemVer:

- **patch** (`0.4.3`): bug fixes without behavior changes.
- **minor** (`0.5.0`): new features, config fields, or default strategy changes.
- **major** (`1.0.0`): config field names or default behavior change; users must edit their `cordis.patch.yml`.

`engines.dsh` is a separate axis: it describes **which DSH versions this release runs on** and has nothing to do with the plugin's own version. DSH checks it at install time and refuses incompatible hosts. Keep the range tied to verified results; do not widen it just to make installation pass.

The tag must equal the `version` in `package.json`; CI checks this during pack and fails immediately (the registry is never touched).

## 3. Publishing to npm

Push a tag and CI publishes automatically:

```bash
npm version patch          # or minor / major; updates package.json and creates the tag
git push origin main
git push origin v0.4.3
```

CI (`.github/workflows/publish.yml`) will:

1. verify the tag matches `package.json` `version`, failing immediately if not (no registry access);
2. run `npm run check` and `npm test`;
3. `npm pack` and upload the tarball as an artifact;
4. run `npm publish ./dist/*.tgz --provenance --access public`;
5. create a GitHub Release and attach the tarball.

### Publishing identity: trusted publishing (OIDC), no stored token

This repository uses npm **Trusted Publishing**: CI publishes with the GitHub Actions OIDC identity,
**no npm token is stored in the repository and no 2FA is required for publishing**.

Configure at npmjs.com → package page → **Settings → Trusted publishing** with:

| Field | Value |
|---|---|
| Organization / user | `raj601822-debug` |
| Repository | `dsh-consult-advisor` |
| Workflow filename | `publish.yml` |
| Environment name | **leave empty** |

> **The environment name must match on both sides.** The `publish` job in `publish.yml` deliberately declares **no** `environment`,
> so the npm side must also leave it empty. A name on one side and not the other makes the registry reject the OIDC identity with an unhelpful error.

CLI configuration also works:

```bash
npm trust github dsh-consult-advisor --file publish.yml \
  --repo raj601822-debug/dsh-consult-advisor --allow-publish --yes
npm trust list dsh-consult-advisor      # verify
```

> `npm trust` requires the account to have **2FA enabled**, otherwise the registry returns
> `403 {"message":"Please enable 2fa for your account"}`.
> It is also an account-governance operation, so a **bypass-2FA granular token cannot run it**;
> use a session token (`npm login --auth-type=web`) and complete the browser 2FA challenge.

**Node version**: OIDC trusted publishing requires npm ≥ 11.5.1; the npm 10 bundled with Node 22 does not work.
Both jobs in `publish.yml` pin **Node 24**.

### Fallback: repository secret `NPM_TOKEN`

If you prefer not to use OIDC, store an **Automation token** at **Settings → Secrets and variables → Actions → New repository secret → `NPM_TOKEN`**
(npm → Settings → Access tokens → Generate New Token → Automation; a regular publish token is rejected by 2FA in CI).

`publish.yml` supports both identities: it uses `NPM_TOKEN` when present, otherwise OIDC.

> Note the 2026 npm limits: bypass-2FA tokens stop supporting direct publishing in **January 2027**;
> **stage-only** tokens (`read-write-stage-only`) can never publish directly,
> only `npm stage publish` followed by maintainer approval. See [§4.1](#41-new-packages-must-be-staged-then-approved).

### Local publishing without CI

```bash
npm login --registry=https://registry.npmjs.org/
npm publish --access public
```

Two notes:

- This machine's default npm registry is **npmmirror**, so publishing must explicitly target the official registry.
  `publishConfig.registry` in `package.json` pins `https://registry.npmjs.org/` and `npm publish` reads it.
- **`--provenance` only works in CI** (it needs a CI identity signature). A local `Automatic provenance generation not supported for provider: null` error is expected; drop `--provenance`.
  Local publishing **still hits the new-package restrictions** (see §4.1); use CI for routine releases.

## 4. npm's 2026 rules (pitfall guide)

This section records pitfalls this repository actually hit. **Read it fully before first publishing a new package name.**

### 4.1 New packages must be staged, then approved

npm now requires a two-step flow for package names not yet in the registry:

```bash
npm stage publish          # stage; no 2FA, returns a stage id
npm stage list             # list the staging area
npm stage view <id>        # inspect details
npm stage approve <id>     # approve; requires 2FA
```

Staging a new package first creates a public placeholder version **`0.0.0-stage`** with empty content.
Before approval, `npm view dsh-consult-advisor` shows only `0.0.0-stage` —
that is the source of "the package just appeared but cannot be installed", **not a broken package**.

Key points:

- staged and published versions share one semver index. If 0.4.1 is held by a stage, you cannot publish 0.4.1; publish 0.4.2 instead.
- staged and published entries can coexist.
- `npm stage approve` / `reject` both require 2FA.

### 4.2 The three 403 meanings are different

Registry errors are often unclear; use this table:

| Error | Real cause | Fix |
|---|---|---|
| `403 … this token can only publish to a staging area` (`E_STAGE_REQUIRED`) | stage-only token, or the package name does not exist yet | `npm stage publish`, then have someone approve |
| `403 … may not perform this action` (bypass token) | a bypass-2FA token was used for an account-governance operation | switch to a session token + browser 2FA |
| `403 {"message":"Please enable 2fa for your account"}` | 2FA is not enabled on the account | enable 2FA at npmjs.com → Settings → 2FA |
| `404 … staged version "<id>" not found` | **the id is not wrong**; without a 2FA context the registry masks the real reason with 404 | enable 2FA, then retry |
| `EOTP … requires a one-time password` | interactive 2FA is needed | run in a real TTY and let npm open the browser |

Debugging technique: **run `npm stage list` first to confirm the record still exists** (a 200 means the record is fine),
then try `npm stage view <id>` alone. If they disagree, the id is not the problem.

### 4.3 The CLI web 2FA flow needs a real TTY

npm's built-in web OTP flow (`npm login --auth-type=web`, `npm stage approve`, `npm trust`)
prints an authorization URL, waits for browser confirmation, then polls `/-/v1/done?authId=…` for a one-time password.

It requires **`process.stdin.isTTY` and `process.stdout.isTTY` to both be true**:

- in a pipe / redirect / background task → the web flow never starts and you get 403/404 directly;
- in a real terminal → it opens the browser and polls by itself; **do not interrupt it**,
  interrupting invalidates the `authId` (clicking the old link then returns `Invalid or Expired Token`).

Run these commands in an interactive terminal and wait for them to finish.

### 4.4 DSH's PTY cannot handle paste

Pasting text into `Read-Host`-style prompts in a DSH terminal becomes **Ctrl+V (`\x16`)**.
Symptom: npm reports `Bearer ^V is not a legal HTTP header value` because control characters got into the token.

Reliable approach:

- put the **token** into `npm config set` or a file to read from;
- enter **one-time passwords / verification codes** in the browser, do not paste them into the terminal.

### 4.5 This machine's npm registry is npmmirror

`npm publish` / `npm view` both need explicit `--registry=https://registry.npmjs.org/`,
or the request goes to the mirror. `publishConfig.registry` overrides only `publish`, not `view` / `whoami`.

## 5. Plugin index (Discover page)

`market/index.json` is a DSH format 1 index. Users add it under **Plugins → Discover → Add index source** to browse and install this plugin.

- The index is hosted on GitHub Pages: <https://raj601822-debug.github.io/dsh-consult-advisor/index.json>
- Every commit to `main` makes `.github/workflows/pages.yml` rebuild, validate, and publish the index to Pages.
- The `source` in the index:
  - versions already on npm use `{ "type": "npm" }`;
  - before npm publication, use `node scripts/build-index.mjs --git` to generate a git-commit entry, which is still installable.

`scripts/build-index.mjs` decides automatically: if the version exists on npm it uses an npm source, otherwise it falls back to git.

After a release, run the multi-market sync (wait for npm propagation → rebuild/validate the index → probe the live Pages index → produce the community-submission handoff):

```bash
npm run market:sync
# or write the checklist to a file: node scripts/market-sync.mjs --out market-sync-checklist.md
```

`.github/workflows/market-sync.yml` runs the same script when the `Publish` workflow succeeds (or on `workflow_dispatch`) and uploads the checklist as an artifact. Note that `workflow_run` reads workflow definitions from the default branch, so the file must be merged to `main` before automatic triggering takes effect. It is **read-only**: the live Pages index is still published by `pages.yml` on a `main` push. At that moment npm may not yet have the new version, so `pages.yml` writes a git source — still installable. To make the index show an npm source, commit the locally rebuilt `market/index.json` to `main`; `pages.yml` then redeploys. The live-index probe is a warning by default; add `--require-remote` to make CI fail on a mismatch.

Check index changes locally:

```bash
npm run build:index
node scripts/check-index.mjs      # validate format with DSH's official validator
```

The validator is `@deepseek-ai/dsh-plugin-market-index`, the same rules DSH uses at runtime, so passing here means Discover can read it.

## 6. Getting discovered

| Channel | How |
|---|---|
| npm | automatically available via `dsh plugin --profile X add dsh-consult-advisor` after release |
| Discover index | GitHub Pages URL; users add the index source manually |
| [Open Plugin Market](https://dshopen.org/en/) | submit an inclusion request at [dsh-plugin-index](https://github.com/polang233/dsh-plugin-index) |
| [DSH Marketplace](https://dshmarketplace.dev/) | add the `dsh-plugin` topic; it crawls automatically and requires a public repo, an npm package, and ≥10 commits |
| awesome lists | open a PR at [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) |

The repository already has the `dsh-plugin` and `deepseek-harness` topics.

Two hard checks in the awesome list (CI runs them automatically):

- the repo must declare `dsh.bundle` (declaring only `dsh.client` does not count and is not installable);
- the repo must be **at least 1 day old**. This check reruns automatically, so **no PR resubmission is needed**.

## 7. Post-release checks

```bash
npm view dsh-consult-advisor --registry=https://registry.npmjs.org/
```

- `version` is the version you just released;
- `dist-tags.latest` points to it;
- the tarball downloads: `https://registry.npmjs.org/dsh-consult-advisor/-/dsh-consult-advisor-<version>.tgz`;
- install it once: `dsh plugin --profile <temp profile> add dsh-consult-advisor@<version>`.

After a new release npm's install-v1 abbreviated metadata can lag 1–2 minutes:
`npm view` works while `pnpm add` cannot find the package. That is registry propagation, not a broken package.

In CI logs, `Your package is being processed and may take a few minutes to become available.`
is followed by `+ dsh-consult-advisor@<version>`; the latter is the real confirmation.

## 8. Compatibility and security

- Every Monday CI runs `scripts/check-compat.mjs`: it compares the latest `@deepseek-ai/dsh` on npm with this package's declared `engines.dsh`.
  Out-of-range results automatically open an issue to widen the range or release a new version.
- Report vulnerabilities privately via [SECURITY.md](../SECURITY.md); do not use public issues.

## 9. Dependency notes (do not break these)

`@deepseek-ai/schemastery` appears in both `peerDependencies` and `dependencies` on purpose:

- `peerDependencies` expresses "the host usually provides this version of the schema library", so pnpm reuses it when the host already has the same version;
- `dependencies` is the fallback: DSH profiles use `autoInstallPeers: false`, so a peer-only declaration fails with `ERR_MODULE_NOT_FOUND` in a profile where no other plugin happened to install schemastery (this is what 0.4.1 fixed).

Schemastery is stateless, so an extra copy has no side effects and the fallback dependency is safe to keep.

Verify with a fresh profile that has never installed plugins:

```bash
dsh plugin --profile scratch-verify add dsh-consult-advisor
# confirm node_modules/@deepseek-ai/schemastery exists
```

## 10. Changing machines or accounts

- **Changing npm accounts**: the package belongs to the account that published it, regardless of the GitHub username.
  This package is published under npm account `waynezhou` (GitHub is `raj601822-debug`).
- **Changing GitHub accounts**: reconfigure the trust relationship at npmjs.com → Trusted publishing with the new workflow filename and repository name.
- **First release on a new account**: enable 2FA (`npm trust` and `npm stage approve` both require it),
  then `npm stage publish` to create the package and approve once; after that OIDC publishing works directly.

## 11. References

- [Staged publishing for npm packages](https://docs.npmjs.com/staged-publishing/)
- [Trusted publishing for npm packages](https://docs.npmjs.com/trusted-publishers/)
- [npm Registry API](https://api-docs.npmjs.com/) (the Stage / Trust / Tokens sections document headers and 2FA requirements in most detail)
- [About access tokens](https://docs.npmjs.com/about-access-tokens/) (boundaries of stage-only tokens)
