# Advisor review: design notes and evolution record (v0.3.0)

[English](DESIGN.md) · [简体中文](DESIGN.zh.md)

## 2026-12-07 v0.3.0 evolution: from basic alignment to complete context and engineering convergence

After the three-entry hot updates and three collaboration strategies (`minimax` / `breakthrough` / `proactive`), this round converged on context quality, performance, security consistency, and observability:

1. **Tool call arguments passed through (removing the core context blind spot)**
   - `buildConversation()` previously used `tool/call` only to build a `callId -> name` map, so the advisor saw tool output but not the file paths, command flags, or search terms the main model passed in.
   - Normalized `tool/call` arguments (`MAX_TOOL_ARGS_BYTES = 2000`, empty `{}` omitted as noise) are now paired with the matching `tool/result` and rendered as `Args: ...`. Even if the tool output is empty, a record is kept when arguments are non-empty.
   - `compactConversation()` still keeps argument summaries (up to 400 bytes) when compressing early large read-only output.
2. **Shared outbound pipeline (`src/outbound.js`)**
   - `src/tool.js` and `src/proactive.js` each maintained their own "read snapshot → compact → credential check → redact → trim → render" logic.
   - The logic is now unified in `src/outbound.js`, so both paths apply exactly the same `secretPolicy` (`block`/`mask`) and `redactBeforeSend` (`scrubText` + `maskSecrets`) to `message.content` and `message.args`.
3. **Fixed four O(N²) UTF-8 byte truncations**
   - `src/redaction.js` (`cutToBytes` / `cutToBytesKeepingEnds`), `src/conversation.js` (`clip`), and `src/advisor-protocol.js` (`clipToBytes`) used a per-character `slice(0, -1)` + recompute `Buffer.byteLength` loop, taking about 1.67 seconds for a single 100 KB message.
   - They now use one `Buffer.from(text, 'utf8')` plus at most 3 bytes of UTF-8 continuation alignment, dropping below 1 ms without cutting Chinese or 4-byte emoji.
4. **Chinese verdict classification and false-positive protection**
   - `ON_TRACK_PATTERNS` / `INSUFFICIENT_PATTERNS` in `src/advisor-protocol.js` now cover common Chinese phrasing and add contrast-risk protection (e.g. "overall normal, but there is a concurrency race" still classifies as `issues_found`).
5. **Lightweight runtime stats (command + UI)**
   - `src/runtime.js` aggregates metadata by `sessionId` and globally (capped at 500 sessions to avoid leakage); `tool.js` and `proactive.js` record automatically.
   - `src/probe.js` registers the read-only `GET /plugins/consult-advisor/stats` endpoint (same-origin/CSRF check), the settings "Runtime stats" card fetches and refreshes on demand, and `/advisor status` shows the same session stats.
6. **Zero-dependency modular frontend (`client-src/` + `scripts/build-client.mjs`)**
   - The original 1500-line single `client.js` was split into 7 focused source modules (`i18n` / `styles` / `catalog` / `browser` / `settings-section` / `composer-capsule` / `entry`), assembled deterministically into `client.js` by a dependency-free build script and verified byte-for-byte against the sources in `npm run check` and unit tests.

---

## Early fix retrospective: why "installed and restarted, but advisor is nowhere to be found"

1. **`pilotPreset: 'standard'` blocked other presets**: now empty (no preset filtering).
2. **Two of three entry points were missing and `/advisor` failed silently**: `commands` is now in `inject`, and the `client.js` settings section and model menu entries were added.
3. **No writable live config**: `Config` is now exported with 22 `.volatile()` fields (`enabled`, `route`, `provider`, `model`, `reasoningEffort`, `strategy`, `reviewEverySteps`, `scope`, `finalReview`, `finalReviewInterimMode`, `finalReviewProactiveFallback`, `mainModels`, `decisionLogEnabled`, `privacyTier`, `outboundImagesEnabled`, `maxOutboundImages`, `maxOutboundImageBytes`, `redactBeforeSend`, `secretPolicy`, `fallbackRoute`, `budgetMaxCallsPerSession`, `budgetMaxCallsPerDay`), editable immediately without restart.

---

## Design baseline and cross-project borrowing

This plugin uses [MiniMax Code advisor mode](https://code.minimax.io/docs/code/agents/advisor) as its behavioral baseline and selectively incorporates mature interactions from other systems:

| Source | Borrowed idea | Implementation here | Status |
|---|---|---|---|
| MiniMax Code (incl. v3.1.22) | Three-entry hot updates, full conversation forwarding, three-part prose review, `proactive` periodic patrol | `index.js` / `client.js` / `src/policy.js` / `src/proactive.js` | Implemented |
| MiniMax Code 0.8.5 (now fully open source) | Final review before delivery (`createFinalReviewHook`), the dedicated review prompt family (silence-first + `NO_CONCERNS`), and the `<advisor-review>` tag | `src/final-review.js` / `src/review.js` / `src/policy.js` (`silent-review` mode) | Implemented |
| Claude Code Advisor | In-session `/advisor` management, system prompt at tail to protect prefix cache, user-side brevity hint | `src/advisor-command.js` / `order: 10300` / `advisorBrevityHint` | Implemented |
| OpenHands Critic | Improvement hints when the advisor's self-rated completeness falls below a threshold | `src/refinement.js` | **Experimental, frozen (off by default)** |
| aider architect/editor | Separate reasoning and editing models | Not adopted (different responsibility boundary) | Explicitly rejected |

> About `src/refinement.js`: since the default advisor system policy does not ask the model to output a completeness score, the module is kept off by default as an experiment. Do not expand or enable it until a long-term real evaluation set proves net benefit from automatic follow-ups.

---

## Module layout

| Module | Responsibility |
|---|---|
| `index.js` | Activation; registers tool/command/prompt/patrol/probe routes and cleans up listeners |
| `client-src/*` + `scripts/build-client.mjs` | 7 browser-side source modules (text/styles/catalog/model browser/settings section/model menu/entry) and the dependency-free bundler |
| `client.js` | Generated artifact: DSH browser-side lazy-CJS bundle (never edit by hand; edit `client-src/` then run `npm run build:client`) |
| `src/config.js` | Config normalization, preset/native top-level/main-model whitelist/self-consultation checks |
| `src/conversation.js` | Event stream → full conversation (including `tool/call` arguments), `compact` compression, and window trimming |
| `src/outbound.js` | Shared snapshot reading, redaction/credential rejection, trimming, and rendering for `tool.js` and `proactive.js` |
| `src/policy.js` | Three-strategy system prompts (`minimax` / `breakthrough` / `proactive`) plus the dedicated review prompt family (`silent-review`), security emphasis, and brevity hints |
| `src/proactive.js` | `agent/pre-step` periodic patrol engine and `plugin:consult-advisor` notice construction |
| `src/delivery.js` | Tool semantic classification (`mutating`/`readonly`/`async`/`unknown`), 3-way turn classification (`final`/`answer`/`interim`), false-claim guard, and explicit artifact mutation check for follow-up re-arming |
| `src/review.js` | The stage notes of the review prompt family (proactive / final / answer / follow-up), `NO_CONCERNS` outcome parsing, the `<advisor-review>` tag, and incremental-correction advice-text construction |
| `src/final-review.js` | The `agent/turn-stopping` final-review engine (the DSH landing point of upstream `createFinalReviewHook`) and its loop guards |
| `src/probe.js` | Connectivity probe, `POST /plugins/consult-advisor/test`, and read-only `GET /plugins/consult-advisor/stats` (origin/CSRF checks) |
| `src/advisor-protocol.js` | Prose advice parsing (single outer fence stripping, O(1) byte truncation, Chinese/English verdict classification) |
| `src/advisor-client.js` | Independent single-dispatch route, bounded consumption, cross-vendor multimodal fallback retry |
| `src/advisor-state.js` | Per-session model override table (`/advisor provider/model`) |
| `src/advisor-command.js` | `/advisor` slash command (including `test` and per-session lightweight stats) |
| `src/route-observer.js` | `antigravity` single-dispatch / zero-native-tool contract observation |
| `src/consent.js` | Outbound confirmation preview and hash tamper protection |
| `src/result.js` | Tool output JSON schema and result rendering |
| `src/runtime.js` | Concurrency control, per-turn quota, consecutive failure count, patrol step count, session stats, cancellation broadcast |
| `src/redaction.js` | Path/email/long-number redaction, credential scanning/masking, and O(1) UTF-8 byte truncation |
| `src/refinement.js` | Experimental completeness reading and improvement hint construction (frozen, off by default) |

---

## Native / Bridge(MCP) / unverifiable route support matrix

| Dimension | Native DSH | Bridge / MCP main model | Unverifiable external route |
|---|---|---|---|
| Tool call (`consult_advisor`) | Full | Supported | Depends on the main model |
| Strategy prompt injection (`order: 10300`) | Full | Not guaranteed to reach the external main model; falls back to tool description | Depends on the main model |
| Dynamic consecutive-failure reminder (`breakthrough`) | Full | DSH native tool event stream only | Depends on the main model |
| `proactive` periodic patrol | Full | DSH native `agent/pre-step` only | Depends on the main model |
| Final review before delivery (`finalReview`) | Full | DSH native `agent/turn-stopping` only | Depends on the main model |
| Redaction, credential rejection, confirmation preview | Full | Full | Full |
| Strong single-dispatch contract on the advisor side | `antigravity` + `cli` | `antigravity` + `cli` | Requires `allow-unverified` or a confirmed single-dispatch adapter |

---

## Privacy boundary and fixed route contract

- The advisor receives the **full conversation** (including tool call arguments, tool results, and non-offloaded images). `redactBeforeSend: true` and `secretPolicy: 'mask'` are on by default; sensitive scenarios can switch to `secretPolicy: 'block'` and `confirmBeforeSend: true`.
- The fixed route contract for the `antigravity` route remains `routeTransport: 'cli'` + `agyOnEvent` observation; the **scope decision (2026-12-06) still applies**: no additional custom constraints for third-party adapter internal retries.

---

## Validation status

- **Offline validation**: `npm test` (407/407) and `npm run check` are green, covering three strategies, the final review before delivery (advice handed back / `NO_CONCERNS` silence / no work no review / per-turn cap / read-only follow-up guard / `final`·`answer`·`interim` routing), the dedicated review prompt family and the `<advisor-review>` tag, tool argument passing and redaction/rejection, O(1) UTF-8 boundary truncation, Chinese verdicts, multimodal fallback, connectivity probe, global/session stats, UI interactions, `client.js` build sync, and the dsh-go native tool card, advisor capsule and panel.
- **Real-machine acceptance (passed 2026-12-07)**: see [evaluation/V3-VALIDATION.md](../evaluation/V3-VALIDATION.md) — zero-schema-rejection load self-check on `DeepSeek Harness.exe`, plus a human-confirmed per-send `antigravity/gemini-4-hydrogen-medium` single dispatch (`attempts=1`), zero native tools (`toolSteps=0`), and a canary leak check (`canaryHeld=true`).
- **Final review live validation (passed 2026-12-09)**: see [evaluation/FINAL-REVIEW-VALIDATION.md](../evaluation/FINAL-REVIEW-VALIDATION.md) — `agent/turn-stopping` really fires on a live host, the review request really goes out (`antigravity/gemini-4-neon`, 69.4s), the outcome is classified as `advice`, the `<advisor-review>` message enters the conversation, **the main model really rewrites its reply** (3 assistant messages), the turn is reviewed only once (`finalReviewStarts=1`), and there are no schema errors. The advisor's judgement caught two constraints quoted from the user and the case of file content posing as a user requirement.
  - Known boundary: DSH's `turn-stopping` fires after the reply is committed, so the user sees the first reply and then the rewritten one in the same turn.
- **Optional follow-up evaluation**: for a long-term effectiveness baseline, record `independent` / `restated` / `missed`, false positives, p90 latency, token usage, and human adoption rate on the main route using `evaluation/samples-v3.json`.
- **Final-review anti-drift and re-arming refinement (landed 2026-12-10, 267/267 tests green)**:
  - **Three-way delivery rubrics**: `classifyTurnDelivery()` now returns `final` / `answer` / `interim`; read-only turns without artifact-change claims use `REVIEW_NOTE_ANSWER` (change rubric rather than disabling the check), while zero-write replies that claim unperformed edits stay on `final` to catch false claims.
  - **Explicit-mutation follow-up re-arming**: `finalReviewMaxPerTurn` stays `2`, but follow-up reviews (`done > 0`) only re-arm when explicit artifact mutations occur after the prior review (`isExplicitArtifactMutation`: mutating tools or shell commands with explicit write/script-write markers), and append `REVIEW_NOTE_FOLLOWUP` so second reviews only inspect new changes or unresolved defects rather than read-only verification scripts.
  - **Anti-drift & incremental correction**: `REVIEW_POLICY` (still one verbatim shared prompt for prefix-cache hits) forbids citing the review itself, forbids demanding deletion of bounded judgments without direct contradiction, and separates factual contradictions from pure style (no `optional` tier). `REVIEW_NOTE_FINAL` / `REVIEW_NOTE_ANSWER` prioritize answering the user's latest human message for the turn, and `FINAL_REVIEW_PREAMBLE` switches from full rewrites to brief user-facing incremental corrections from the first review onward.
- **Effectiveness observation layer and budget gate (landed 2026-12-11, 286/286 tests green)**:
  - **Decision log** (`src/decision-log.js`): every call appends one `decision` record to `$DSH_HOME/consult-advisor/decisions.jsonl` (append-only, byte-rotated, 3 files kept by default). **Only metadata and an advice hash** are stored: timestamp, session, turn, channel (tool / proactive / finalReview), outcome, latency, tokens, and the first 12 hex digits of the advice's SHA-256 — never the advice text or any conversation content. On by default (`decisionLogEnabled`); turning it off writes nothing at all.
  - **Adoption inference** (`src/adoption.js`): adoption is judged from structural facts, not semantics — a mutating tool call after delivery records `write`; an assistant reply after a **final review** records `rewrite`; a turn that ends without either records `none`. A "next reply" on the tool channel does not count as a rewrite (it is simply that model's normal next step), otherwise the metric would be pinned at 100%. Conclusions are appended as `response` records keyed by decision id.
  - **Budget gate** (`src/budget.js`): per-session and per-day caps on calls and tokens (0 = unlimited). Crossing a cap **stops sending** rather than blocking only the next call: a session cap holds until the session ends, a daily cap holds across sessions and restarts (daily totals are counted from the decision log by local calendar day). All three channels check the gate before dispatching — the tool channel returns `unavailable` with a reason, patrol and final review skip silently.
  - **Effectiveness report** (`scripts/report.mjs`, `npm run report`): summarizes NO_CONCERNS rate, delivery rate, p50/p90 latency, tokens per delivered advice, adoption rate and a per-channel breakdown, with the final-review increment called out separately.
  - **Live validation (2026-12-11)**: the final-review probe on a real host produced one `decision` plus one `response` (`rewrite`, i.e. the main model really did rewrite its reply), and `npm run report` read the same data back; re-running with a daily cap of 1 changed the probe's `finalReviewStarts` from 1 to 0, so the gate really did stop the review.

- **Failure fallback, review actions, privacy tiers and truncation visibility (landed 2026-12-12, 0.9.0, 407/407 tests green)**:
  - **Failure kinds** (`src/failure.js`): every failure collapses into eight decidable kinds (`rate_limited` / `server_error` / `timeout` / `route_unavailable` / `unparsable_output` / `truncated_output` / `cancelled` / `unknown`), each with a visible "no advice was given this turn" message. **An unrecognised failure still says so — never silence**, because a silent final-review failure used to read as "the advisor saw no problem".
  - **Fallback route** (`fallbackRoute`): retries once on a **user-configured** route, and only for rate-limit / 5xx / route-unavailable. Timeouts, unparsable output and cancellation never fall back; observable routes (antigravity) never fall back either, since that would bypass the single-dispatch contract. A fallback is a second outbound request carrying the same already-redacted, already-confirmed payload. It shares no field and no decision path with #9's `gates.fallback` (malformed output → conservative rewrite).
  - **Review row actions** (`src/review-action.js`): `POST /plugins/consult-advisor/review-action` accepts only `ignore` and writes the user's explicit verdict to the decision log as a new `kind:'ignore'` record that never overwrites the `response` record written by adoption inference; the report gives an explicit ignore precedence. The endpoint writes metadata only — no advice text ever reaches disk.
  - **Privacy tiers and image gates** (`privacyTier` / `outboundImagesEnabled` / `maxOutboundImages` / `maxOutboundImageBytes`): `summary` drops tool results, tool arguments and runtime notices **before** scanning and redaction (images too, since the promise is text-only); `full` passes images through three gates (master switch → count → per-image size), and a dropped image is simply not sent while the `[image]` placeholder stays in the text.
  - **Explicit focus limit** (`src/tool.js`): the silent `.slice(0, 500)` is gone. The limit is 2048 Unicode code points after trimming, stated in both the tool description and the parameter description; going over returns `not_applicable` + `focus_too_long` without sending, counting or echoing the text.
  - **Truncation visibility** (`src/conversation.js` / `src/outbound.js`): per-message 24KB, tool-arg 2KB and anchor-budget clipping are declared in a language-neutral payload header; `omitted` and `clipped` / `compacted` are counted against the messages **actually kept** (`compactedMessages` is a subset of `clippedMessages`), and all three diagnostic channels report them. An edited payload that gets clipped says so and reports `payloadTruncated`. An over-long response now keeps the text already collected and marks `truncated` instead of discarding it.
