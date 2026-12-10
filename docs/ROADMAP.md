# Roadmap

[English](ROADMAP.md) · [简体中文](ROADMAP.zh.md)

The direction of this plugin: **give any model combination an independent advisor**, with a safe, controllable, community-maintainable chain.

## Already in progress

- Three entry points (settings page / model menu / `/advisor`) write one live config and take effect immediately.
- Three collaboration strategies: checkpoint review, hard-case consultation, periodic patrol.
- **Final review before delivery** (upstream 0.8.5): when a turn is about to close the runtime deterministically asks the advisor to review once; advice goes back to the main model so it rewrites its reply; silence by default (`NO_CONCERNS` does not disturb).
- **A dedicated review prompt family**: reviews and tool consultations use two different prompts; the mid-turn review and the final review share one byte-identical system prompt, with the stage note written after the transcript so the provider's prefix cache still hits.
- Full conversation plus tool arguments are sent out through unified redaction and credential policy.
- Single-dispatch contract: observing a second real spawn or a native tool step on the advisor side discards the whole advice.
- Cross-vendor multimodal fallback, connectivity probe, and lightweight runtime stats.
- Zero-dependency modular frontend and a full offline unit-test suite.

## Next, by priority

| Priority | Item | Notes |
|---|---|---|
| High | More provider adapters | Let more model routes serve reliably as the advisor, especially routes that enable tools by default |
| High | Advisor effectiveness baseline | Build long-term metrics from `evaluation/samples-v3.json`: independent finding rate, restatement rate, miss rate, p90 latency, human adoption rate |
| Medium | In-session follow-up from the advisor | Let the advisor ask the main model for more context on one point (still no tools) |
| Medium | Strategy orchestration | Mix strategies within a session (e.g. checkpoint review early, hard-case consultation later) |
| Medium | More languages | Complete English UI text and docs; add Japanese, German and other locales |
| Low | Team mode | Attach multiple advisors (different vendors) to one session and let the main model choose |
| Low | Local-model advisor | Support purely local models as the advisor for privacy-sensitive scenarios |

## Explicitly out of scope

- **Never give the advisor tools.** It only returns text advice; once it can act, "independent review" becomes "another executor" and the plugin loses its purpose.
- **No silent uploads.** Advisor conversations always go through the existing redaction pipeline and can be turned off at any time.
- **No automatic iterative improvement** (the experimental capability in `src/refinement.js` stays frozen and off by default). Do not expand it until a real evaluation set proves net benefit.

## How to participate

See "Want to help but not sure where to start" in [CONTRIBUTING.md](../.github/CONTRIBUTING.md). Any item in the table above can be split into small issues to claim.
