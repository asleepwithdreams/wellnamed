---
description: Deep-vet one business name — trademarks, web collisions, state registrations, handles
argument-hint: <name> [industry/context, e.g. "home watch SaaS"]
allowed-tools: Bash(node src/check.js:*), Bash(node src/trademark.js:*), Bash(node src/handles.js:*), Bash(node src/tmview.js:*), Bash(node src/history.js:*)
---

You are vetting a business name the user is seriously considering: $ARGUMENTS

Run ALL of these checks, then give a single overall verdict.

1. **Domains.** `node src/check.js <name> --tlds com,io,ai,co,app,dev --json`

2. **International trademarks.** `node src/tmview.js <name> --json` — ~75 IP
   offices (EUIPO, WIPO, national registries). An exact live mark anywhere
   the user might operate matters.

2b. **Domain history & reputation.** `node src/history.js <name>.com --json`
   (plus any domain the user already owns or plans to buy) — flag prior
   Wayback lives (what was the site before?) and blocklist findings. If
   pricing matters and the Vercel MCP `check_domain_availability_and_price`
   tool is available, include prices for open domains.

3. **USPTO trademarks.** `node src/trademark.js <name> --json --all --limit 15`
   Also run it for close variants (squashed, spaced, common misspellings) if
   the name is a compound word. Pick `--classes` to match the user's industry
   (009/042 software & SaaS, 035 business services, 045 personal/home
   services, etc.) and interpret: exact live marks = serious problem; similar
   live marks in the same class = risky; same-name marks in unrelated
   industries = usually coexistable but note them; dead marks = mostly noise
   but show why they died if relevant.

4. **Web collisions.** Use web search (search the web yourself — do not
   scrape search engines from a script) for:
   - `"<name>"` + the industry — is anyone already operating under this name?
   - `"<name>" software OR app OR saas` — product collisions
   - `"<name>" LLC OR Inc` — company registrations that may not have
     trademarks (common-law rights still matter)
   Summarize the top collisions with URLs: who they are, what they do, how
   likely customers would confuse them with the user's business.

5. **State registration reality check.** Web-search
   `"<name>" site:sunbiz.org` (Florida) and mention that the user should
   search their own state's Secretary of State registry before filing;
   there is no unified free API for all 50 states.

6. **Handles.** `node src/handles.js <name> --json` — reliable checks for
   GitHub/npm/PyPI/YouTube/Bluesky/Mastodon plus manual-check URLs for the
   login-walled platforms. Relay the manual URLs so the user can click them.

7. **Verdict.** One of: LOOKS CLEAR / USABLE WITH CAUTION / CONFLICTED, with
   the two or three facts that drove it, and what the user should do next
   (typically: professional trademark search before filing, register the
   domains now since they're cheap to hold).

Always close with: this is research, not legal advice.
