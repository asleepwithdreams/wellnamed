---
description: Generate graded report cards for candidate business names
argument-hint: <name(s)> for <industry/context>   — or: --refresh
allowed-tools: Read, Bash(node src/check.js:*), Bash(node src/trademark.js:*), Bash(node src/report.js:*), Bash(node src/handles.js:*), Bash(node src/quality.js:*)
---

Produce Name Report Cards for: $ARGUMENTS

If the argument is `--refresh`: read `reports/index.json`, take every name in
it, and re-run this whole pipeline for them (the report engine automatically
diffs against the ledger and flags changes like a domain getting taken).

Pipeline — gather facts, judge, then assemble:

1. **Facts (scripts).** For each name:
   - `node src/check.js <names...> --tlds com,io,ai,co,app,dev --json`
   - `node src/trademark.js <names...> --classes <industry classes> --json`
     (009/042 software & SaaS, 035 business services, 045 personal/home
     services…). Re-run any domains that come back "unknown" once before
     accepting them.
   - `node src/tmview.js <names...> --json` — international marks (~75
     offices). Fold into the trademark evidence: an international exact live
     hit downgrades the trademark grade even if USPTO is clear.
   - `node src/history.js <best-domains> --json` on the leading domain per
     name — prior Wayback life or a blocklist hit belongs in the domain
     evidence.
   - **Pricing:** if the Vercel MCP tool `check_domain_availability_and_price`
     is available in this session, call it (up to 10 domains per call) for
     the open domains of shortlisted names and put prices in the domain
     evidence (flag premium pricing, e.g. > $100/yr). If unavailable, skip —
     don't fail the report.

2. **Judgment (you).** For each name, assess five qualitative dimensions and
   assign each a letter grade (A+ through F) with 1-3 short evidence strings:
   - **collisions** — web-search `"<name>" <industry>` and `"<name>" software
     OR company`; grade how crowded/confusable the marketplace is. A = nobody
     uses it; C = active same-space company; F = famous brand.
   - **brandability** — do NOT judge this yourself. Run
     `node src/quality.js <name> --json` and copy its `grade` and `evidence`
     straight into the payload. The grader has a calibrated rubric; your
     impression of a name does not.
   - **cleverness** — read `docs/naming-craft.md` and score the name on the
     five-question checklist in its section 4, then convert the total with
     the table there. Evidence is the breakdown and the click sentence, e.g.
     `["7/10: click 2, promise 1, picture 2, kept 1, apart 1", "we do the
     legwork is exactly what the service sells"]`. Judge it as a stranger
     seeing it fresh, not as whoever proposed it, and name the competitors
     you compared it against.
   - **language** — check for bad meanings/connotations in major languages
     (Spanish, French, German, Portuguese, Japanese romaji) and awkward
     substrings when squashed into a domain.
   - **handles** — `node src/handles.js <names...> --json`; grade on the
     reliable results (GitHub, npm, PyPI, YouTube, Bluesky, Mastodon) and
     put the manual-check URLs in the evidence.
   Also write a one-line `verdict` per name.

3. **Assemble.** Write the payload JSON to the scratchpad directory
   (schema documented at the top of `src/report.js`), then run:
   `node src/report.js <payload-path>`

4. **Present.** The engine prints the cards and leaderboard and saves
   markdown + JSON to `reports/`. Relay the results with your read on the
   winner, anything the grades hide, and next steps. Note that reports are
   saved and can be re-checked later with `/name-report --refresh`.

Grading is screening research, not legal advice.
