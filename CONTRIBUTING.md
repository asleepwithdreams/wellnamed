# Contributing to WellNamed

Thanks for contributing! WellNamed is deliberately **zero-dependency** (Node.js ≥ 18.17 ESM + built-in `node:test`).

## Local Setup & Verification

```bash
npm test
```

No `npm install`, API keys, or external services are required to run the test suite—all tests run deterministically offline.

## Development Workflow

1. **Branch from `main`** (`feat/...`, `fix/...`, `ci/...`, `docs/...`) and use [Conventional Commits](https://www.conventionalcommits.org/).
2. **Keep zero runtime dependencies:** Prefer Node.js standard library APIs.
3. **Keep tests offline & deterministic:** Do not hit live RDAP, WHOIS, USPTO, or TMview endpoints inside `test/*.js`.
4. **Never commit personal research or machine paths:** `reports/` and `dashboard.html` are gitignored; scripts and templates must resolve paths dynamically rather than hardcoding `/Users/...`.
5. **Complete `.github/pull_request_template.md`** before opening a pull request.
