# Security policy

[English](SECURITY.md) · [简体中文](../docs/SECURITY.zh.md)

## Supported versions

| Version | Supported |
|---|---|
| 0.8.x | ✅ |
| < 0.8 | ❌ |

## Reporting a vulnerability

Do **not** report security issues in a public issue. Use GitHub's private vulnerability report: **Security** → **Report a vulnerability** on the repository page, or contact the maintainer `raj601822-debug` directly.

Please include when possible:

- the affected version and your DSH version;
- reproduction steps or a minimal config snippet;
- the potential impact (whether content that should stay local could be sent to the advisor model).

We will confirm receipt as soon as possible and credit the reporter after a fix is released, unless you prefer to remain anonymous.

## Plugin-specific security boundary

This plugin sends **conversation content** to a second model you configure (the advisor model). Treat it as an outbound data transfer when configuring:

| Mechanism | Default | Effect |
|---|---|---|
| `redactBeforeSend` | `true` | Redact paths (Windows backslash/JSON-escaped/forward-slash, UNC, POSIX), emails, and 11+ digit identifiers before sending (turning this off never disables `secretPolicy`) |
| `secretPolicy` | `mask` | Always active across full message bodies, structured tool args (plain-data snapshots immune to `toJSON`/getter resurrection), and notes: scans and masks before clipping/compaction, or rejects the whole send when set to `block` |
| `confirmBeforeSend` | `true` | Require your confirmation preview before every send (set to `false` for silent outbound matching MiniMax) |
| `maxConversationBytes` | `120000` | Maximum bytes per outbound request |

The advisor model has **no tools, no read access, and no execution rights**; it only returns text advice, and advisor responses are sanitized before entering the main model (stripping remote/external images, active HTML, dangerous link protocols, and escaping review wrapper tags). It is still an external model service and will see the (redacted) conversation body. For cross-vendor use, choose `secretPolicy` and `confirmBeforeSend` according to how much you trust that provider's data policy.

### Known & explicit non-goal boundaries

- **No OCR on images**: Image attachments are forwarded to multimodal advisors by design; text embedded inside images is not OCR-scanned or redacted.
- **Short or context-free secrets**: Passwords shorter than rule thresholds or opaque strings without credential key context are not guaranteed to trigger high-confidence `block`; private IPs and long hex strings remain in the low-confidence scan channel.
- **Code variable references vs. bare config literals**: Explicit declarations and spaced receiver assignments (such as `const token = defaultAuthToken`, `this.password = incomingToken`, `local password = someVar`) are intentionally exempted to preserve normal code readability, while unspaced Shell `export`/`local`/`readonly` assignments and unspaced `.properties` keys (such as `local PASSWORD=...`, `user.password=...`) fail closed.
- **Provider retention & transport**: Governed by the external model provider you configure and outside this plugin's control.
