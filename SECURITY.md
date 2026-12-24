# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities (such as command injection in WHOIS fallback, path traversal in the local preview server, or HTML/script injection in generated dashboards) via public GitHub issues.

Report them privately via [GitHub Security Advisories](https://github.com/asleepwithdreams/wellnamed/security/advisories/new) with:

- A clear description of the issue and affected file(s)
- Minimal reproduction steps
- Suggested mitigation, if known

You can expect an initial acknowledgment within 3 business days.

## Security Design Principles

1. **Zero external dependencies:** All network, parsing, grading, and test functionality runs on Node.js built-ins only (`fetch`, `node:child_process`, `node:test`), minimizing supply-chain surface area.
2. **Safe subprocess invocation:** WHOIS fallback validates strict LDH domain syntax (`isValidDomain`) and passes `--` before the domain argument via `execFile` (never invoking a shell).
3. **Local-only research data:** `reports/` and generated `dashboard.html` files are gitignored so private naming research stays strictly on the operator's machine.
