# dsh-consult-advisor · DSH advisor mode

> Pair any two models as a main model plus an independent advisor. The advisor reads the whole conversation and only returns written advice — **no tools, no read access, no execution rights**. The main model verifies and delivers the final result itself.

[English](README.md) · [简体中文](README.zh.md)

Aligned with [MiniMax Code advisor mode](https://code.minimax.cn/docs/code/agents/advisor) and extended to full-scenario consultation and proactive patrol.

[![npm](https://img.shields.io/npm/v/dsh-consult-advisor?registry=https%3A%2F%2Fregistry.npmjs.org)](https://www.npmjs.com/package/dsh-consult-advisor)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.2--rc.1%20%3C0.3.0--0-blue)](package.json)

## Three entry points, one live config

The settings page, the composer model menu, and `/advisor` all write the same configuration. They stay in sync and take effect immediately, without restarting the host.

| MiniMax Code | This plugin | Where it lives |
|---|---|---|
| Settings → **Advisor (Beta)** global switch | Settings → Advisor section (switch, model, reasoning effort, three strategies, scope, test response) | `client.js` registers `settings.section` |
| Composer model menu → Advisor → pick a model | Advisor subpanel in the composer model menu (groups, search, thinking depth, switch) | `client.js` registers `conversation.input.model.options` |
| `/advisor` slash command | `/advisor`, `/advisor on|off|status|test|reset|provider/model` | `src/advisor-command.js` |

## Install

### Option 1: npm (recommended)

```bash
dsh plugin --profile desktop add dsh-consult-advisor
```

Then enable it on the **Plugins** page. Config is written to the profile's `cordis.patch.yml`:

```yaml
- id: consult-advisor
  name: 'dsh-consult-advisor'
  config:
    enabled: true
    provider: your-provider
    model: your-model
    strategy: minimax
```

### Option 2: GitHub source

```bash
dsh plugin --profile desktop add github:raj601822-debug/dsh-consult-advisor
```

No build step is required (`client.js` ships with the repository), so there is no build script to approve.

### Option 3: Discover plugin market

This repository ships a format 1 index hosted on GitHub Pages:

```
https://raj601822-debug.github.io/dsh-consult-advisor/index.json
```

In DSH: **Plugins → Experimental plugins → Custom plugin market**, turn the switch on, then go to **Discover → Add index source** and paste the URL above.

Community indexes are also being updated: [Open Plugin Market](https://dshopen.org/en/), [DSH Marketplace](https://dshmarketplace.dev/) (auto-listed via the `dsh-plugin` topic), and [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin).

## Three collaboration strategies

| Strategy | Config value | When and how it fires |
|---|---|---|
| **Checkpoint review** | `minimax` (default) | Steps in before acting, when stuck, after a direction change, and before delivery; a concise ~300-word three-part review, up to 4 times per turn |
| **Hard-case consultation** | `breakthrough` | For coding, papers, slides, study, and trade-offs: silent normally, steps in on hard problems (`solve`/`decide`), conflicting evidence, or ≥2 consecutive tool failures; `compact` compresses early read-only output by default, up to 2 times per turn |
| **Periodic patrol** | `proactive` | Hides the `consult_advisor` tool; the runtime automatically asks for a review on `agent/pre-step` every `reviewEverySteps` steps (default 10), fail-open on errors so the main loop is never blocked |

## Core features

- **Full conversation + tool arguments**: rebuilds user messages, assistant text, tool call arguments and results, and non-offloaded image blocks; `compact` compresses early read-only output but keeps argument summaries.
- **Unified outbound pipeline (`src/outbound.js`)**: applies path/email/long-number redaction and high-confidence credential handling to both text and tool arguments (`secretPolicy: 'mask' | 'block'`); `focus` hard-rejects on high-confidence credentials; optional per-send confirmation preview.
- **No self-consultation**: automatically skipped when the main and advisor models are exactly the same.
- **Connectivity test**: the settings "Test response" button and `/advisor test` share a real route probe.
- **Cross-vendor multimodal fallback**: if the advisor model does not support images, the payload is downgraded to text and retried once.
- **Lightweight runtime stats**: the settings "Runtime stats" card and `/advisor status` show call counts, success/failure, average latency and cumulative tokens (metadata only, no message text).
- **Zero-dependency modular frontend**: sources under `client-src/` are assembled into a single `client.js` by a dependency-free script.

## Data and privacy

The advisor model receives your conversation content (redacted by default). Configure it according to how much you trust that model service:

| Config | Default | Effect |
|---|---|---|
| `redactBeforeSend` | `true` | Redact paths, emails, and long numbers before sending |
| `secretPolicy` | `mask` | Mask high-confidence credentials; `block` rejects the whole send |
| `confirmBeforeSend` | `false` | When `true`, every send requires your confirmation preview |
| `maxConversationBytes` | `120000` | Maximum bytes per outbound request |

See [SECURITY.md](SECURITY.md) for details.

## Configuration reference

| Field | UI writable | Description |
|---|---|---|
| `enabled` | Yes | Global switch; remembers the last advisor model when off |
| `provider` / `model` | Yes | Advisor route, required when enabled; no implicit fallback |
| `reasoningEffort` | Yes | Advisor reasoning effort; empty uses the adapter default |
| `strategy` | Yes | `minimax` / `breakthrough` / `proactive` |
| `reviewEverySteps` | Yes | Patrol interval for `proactive`, default `10` (1–100) |
| `scope` / `mainModels` | Yes | `all` or `selected` (only listed main models) |
| `pilotPreset` | No (patch) | Pilot preset; empty means no filtering |
| `maxConversationBytes` / `maxEvents` | No (patch) | Conversation byte budget / local event window limit |
| `redactBeforeSend` / `secretPolicy` | No (patch) | Redaction switch and credential policy |
| `contextMode` / `reviewProfile` | No (patch) | `full` / `compact`; `general` / `security` |
| `confirmBeforeSend` | No (patch) | Per-send confirmation preview |
| `routeContract` / `routeTransport` / `routeSandbox` | No (patch) | Single-dispatch contract, CLI transport pinning, sandbox toggle |

## Contributing

Long-term usability needs more than one maintainer; contributions are welcome:

- **Report bugs / request features**: open an [issue](https://github.com/raj601822-debug/dsh-consult-advisor/issues). Please discuss new features in an issue first to avoid wasted work.
- **Pick up a task**: [CONTRIBUTING.md](CONTRIBUTING.md) lists good starting points (documentation translation, evaluation samples, provider adapters, UI polish, regression coverage).
- **Roadmap**: [docs/ROADMAP.md](docs/ROADMAP.md) lists what is next and what is explicitly out of scope; PRs are welcome there.
- **Open a PR**: see the hard constraints and checklist in [CONTRIBUTING.md](CONTRIBUTING.md); run `npm run check && npm test` locally.
- **Security issues**: do not open a public issue; report privately via [SECURITY.md](SECURITY.md).
- **Code of conduct**: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

Release flow: push a `vX.Y.Z` tag → CI validates and publishes to npm → a GitHub Release is generated automatically → the Discover index is rebuilt. Maintainer details are in [docs/PUBLISHING.md](docs/PUBLISHING.md) ([中文](docs/PUBLISHING.zh.md)).

## Development

```bash
npm install
npm test            # offline unit tests
npm run check       # client bundle sync check + syntax checks
npm run build:client
```

## License

[MIT](LICENSE)
