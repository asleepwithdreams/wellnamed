# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-23

### Added
- Zero-dependency Node.js CLI toolkit for business name research, grading, and monitoring:
  - `src/check.js` & `src/whois.js`: Domain availability checks via IANA RDAP with hardened `whois` fallback (`isValidDomain` + `--` argument separation).
  - `src/quality.js` & `src/grade-scale.js`: Linguistic name-quality grader with word-frequency decomposition (`data/word-frequency.txt`), cliché/filler/vowel-salad/altered-spelling detection, and phrase-boundary support.
  - `src/trademark.js` & `src/tmview.js`: USPTO and TMview trademark screening with firewall-rejection detection and manual lookup URL fallback.
  - `src/handles.js` & `src/history.js`: Social/package handle checks and Wayback Machine domain history lookup.
  - `src/report.js`, `src/dashboard.js`, & `src/watch.js`: Report-card generator, self-contained HTML dashboard builder, and weekly drift watcher with macOS `launchd` installer scripts.
- Agent workflow commands (`.claude/commands/name-search.md`, `name-vet.md`, `name-report.md`) and naming craft guide (`docs/naming-craft.md`).
- 83 offline unit tests via Node's built-in `node:test` runner.
- Open-source repository scaffolding (`LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, PR/issue templates, and hardened `.gitignore`).
