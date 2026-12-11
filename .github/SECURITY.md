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
| `secretPolicy` | `mask` | Always active across message bodies, structured tool args, and notes: masks high-confidence credentials in place, or `block` to reject the whole send |
| `confirmBeforeSend` | `true` | Require your confirmation preview before every send (set to `false` for silent outbound matching MiniMax) |
| `maxConversationBytes` | `120000` | Maximum bytes per outbound request |

The advisor model has **no tools, no read access, and no execution rights**; it only returns text advice. It is still an external model service and will see the (redacted) conversation body. For cross-vendor use, choose `secretPolicy` and `confirmBeforeSend` according to how much you trust that provider's data policy.
