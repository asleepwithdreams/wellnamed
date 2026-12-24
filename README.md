# WellNamed

Research, grade, and monitor business names from Claude Code — and get to
a name that is, well, named well. No API keys,
no accounts, no dependencies — availability comes from **RDAP** (the domain
registries' official successor to WHOIS), falling back to the system `whois`
command and a DNS cross-check, and
trademark screening comes from **USPTO's public search endpoint**.

The pieces:

1. **`src/check.js`** — a zero-dependency Node CLI that checks whether domains
   are registered.
2. **`src/trademark.js`** — a zero-dependency Node CLI that screens a name
   against live and dead USPTO trademarks (wordmark + pseudo-mark match, the
   same fields a trademark examiner searches).
3. **`/name-search`** — a Claude Code slash command. Claude follows the
   method in `docs/naming-craft.md` (using your Claude account — no separate
   API key): a word bank from your customer's world, 30+ candidates across
   seven naming techniques, a five-question cleverness check, and a
   shortlist you react to before it spends any lookups. Then it checks
   domains and screens trademarks for the names you pick.
4. **`/name-vet`** — deep research on one finalist name: trademarks (with
   variants), web collisions via Claude's web search, state-registry
   pointers, and handle checks.
5. **`src/handles.js`** — social/developer handle availability across a dozen
   platforms (honest about which ones can't be checked without logging in).
6. **`src/tmview.js`** — international trademark screening via TMview
   (~75 IP offices: EUIPO, WIPO, USPTO, national registries; keyless).
7. **`src/history.js`** — domain past-life check (Wayback Machine) and spam
   blocklist reputation (Spamhaus DBL/SURBL, with honest "unverifiable" when
   the DNS resolver is blocked by the list).
8. **`src/watch.js` + `scripts/install-watch.sh`** — unattended weekly
   watchdog (launchd, Mondays 9:17am): re-checks every ledger name's domains
   and USPTO signal, appends drift to `reports/alerts.json`, regenerates the
   dashboard, and fires a macOS notification. No Claude tokens used.
9. **`src/dashboard.js`** — generates a self-contained `dashboard.html`
   (leaderboard, report cards, watch alerts); preview with the `dashboard`
   server in `.claude/launch.json` or open the file directly.
10. **`src/report.js` + `/name-report`** — graded Name Report Cards. Scripts
   grade the deterministic dimensions (domains, trademarks, brandability via
   `src/quality.js`), Claude grades the remaining judgment ones (marketplace
   collisions, cleverness, language safety, handles), and the engine rolls them into
   weighted letter grades, a leaderboard, and markdown/JSON reports saved
   under `reports/`.
11. **`src/quality.js` + `data/word-frequency.txt`** — name quality grading.
   Scores a candidate on whether it is built from words people actually say:
   rarity (against a 50k spoken-word frequency list), vowel-salad coinages,
   Latin health roots, altered spellings, startup suffixes, generic filler
   words (Pro, Best, Service), and unattested compounds. Reads phrase names
   up to four words ("proof of visit", "fall for it"). Reports a letter
   grade plus the specific tells it found, and never rejects a name. Feeds
   the `brandability` dimension of a report card. This is the floor: it
   catches cheese and filler, but it can't tell Robinhood from a plain
   descriptive name. That's the next item's job.
12. **`docs/naming-craft.md`** — the ceiling. How clever names get made
   from everyday words (bend a phrase people say, a word doing two jobs, an
   object as the promise, a character, the action, an unexpected pair,
   insider words), the words every AI reaches for first, and a five-question
   checklist (click, points at the promise, picture, heard once and kept,
   stands apart) that `/name-search` filters on and `/name-report` grades
   as the `cleverness` dimension.
13. **`src/grade-scale.js`** — the shared letter-grade ladder (`toLetter`,
   `LETTER_POINTS`) used by both `report.js` and `quality.js`, so the two
   can't drift apart on what an "A-" or "C+" is worth.

## Requirements

Node.js ≥ 18.17 (Node 20+ recommended).

## Usage

### From Claude Code (the fun way)

```
/name-search an AI-powered bookkeeping tool for freelancers
/name-search artisanal coffee subscription, prefer .com and .coffee
```

Claude writes 50+ candidates, keeps 10 to 20 that clear the cleverness bar,
and shows each with the technique it came from and a sentence on what makes
it click. Pick the ones you like and it checks domains and trademarks for
those.

### Direct CLI

```bash
# Expand a name across default TLDs (com,io,ai,co,app,dev)
node src/check.js acme

# Multiple names, custom TLDs
node src/check.js "bright forge" lumenly --tlds com,net,ai

# Exact domains (anything containing a dot is checked as-is)
node src/check.js brightforge.com lumenly.io

# Machine-readable
node src/check.js acme --json

# Only show what's open
node src/check.js acme --available-only

# Join multi-word names with hyphens instead of squashing
node src/check.js "bright forge" --hyphens
```

Output:

```
  ✗ acme.com      taken  (GoDaddy.com, LLC, expires 2027-01-15)
  ✓ acme.dev      AVAILABLE
  ? acme.ai       unknown  (couldn't verify — check manually)

  1 available, 1 taken, 1 unknown of 3 checked
```

### Name quality

```bash
# Grade candidates
node src/quality.js wellwend legwork nurava

# Quote phrase names so the grader reads the words you typed (up to four)
node src/quality.js "On the Record" "Town Crier"

# Machine-readable, for report payloads
node src/quality.js legwork --json
```

Output:

```
  F   wellwend  57 pts
      - "wend" is absent from the top 50k spoken words
      - "wellwend" is not an attested English word
      - "well" is a generic health-domain component
  A+  legwork   100 pts
      - no quality signals found
  C   nurava    75 pts
      - "nurava" is an invented word in the vowel-heavy -a pattern
```

### Trademark screening

```bash
# Screen names against USPTO (live marks only by default)
node src/trademark.js fieldnote porchlight

# Focus the risk verdict on your industry's classes (009/042 = software/SaaS)
node src/trademark.js fieldnote --classes 009,042

# Include dead marks, more results, JSON
node src/trademark.js "home watch" --all --limit 15 --json
```

Each name gets a verdict — **CLEAR** (no hits), **LOW** (only dead marks),
**MEDIUM** (live similar marks), **HIGH** (live exact match) — plus the marks
themselves: owner, status, classes, goods/services, dates.

```
■ fieldnote — CLEAR  no USPTO hits
■ home watch — HIGH  live registered mark "HOMEWATCH" (Homewatch International, Inc.)
```

### Deep vetting

```
/name-vet fieldnote field notes SaaS
```

Runs domains + trademarks (with spelling variants), then Claude web-searches
for companies already using the name (common-law rights), points you at your
state's Secretary of State registry, and checks developer handles.

### Social & developer handles

```bash
node src/handles.js porchlight
node src/handles.js "porch light" fieldnote --json
```

Reliable yes/no for platforms that answer without auth — GitHub, npm, PyPI,
YouTube, Bluesky, Mastodon — and direct manual-check URLs for the ones that
hide profiles behind login walls and bot detection (Reddit, X, Instagram,
TikTok, Facebook, LinkedIn). A scripted answer for those would be a guess,
so the tool doesn't pretend otherwise.

### Report cards

```
/name-report fieldnote porchlight stonecrop for field-notes SaaS
/name-report --refresh        # re-check every name in the ledger and diff
```

Each name gets seven letter grades — Domains, Trademark, Collisions,
Brandability, Cleverness, Language, Handles — rolled into a weighted overall
grade (defaults: trademark 25%, domains 20%, collisions 15%, brandability
15%, cleverness 15%, language 5%, handles 5%; override via the payload's
`weights`). A failing
trademark grade caps the overall at D no matter how good the rest looks.

Reports are saved as markdown + JSON in `reports/`, with a ledger at
`reports/index.json`. On every re-run the engine diffs against the ledger
and flags drift, e.g. `⚠ fieldnote.com: available → TAKEN (since 2026-07-11)`
— names get sniped fast (porchlight.com went from available to registered
within hours of our first check).

The engine (`src/report.js`) is Claude-agnostic: it takes a payload JSON of
facts + qualitative grades, so a future UI or API-driven judge can reuse it
unchanged. Payload schema is documented at the top of the file.

## How availability is determined

- **RDAP** (`rdap.org` bootstrap → authoritative registry): a 404 from the
  registry means the domain is unregistered. A hit also yields registrar and
  expiry date. A 404 from `rdap.org` itself only means it knows no RDAP server
  for that TLD (currently .io and .co), so the check moves on to whois.
  Requests send a generic `User-Agent`; `rdap.org`'s Cloudflare front returns
  403 to Node's default one.
- **whois** (the system `whois` command; preinstalled on macOS, the `whois`
  package on most Linux distros): used when RDAP has no server for the TLD or
  fails. If it isn't installed, the check skips it. The registry's "not found" answer means available; a registry
  `Creation Date` / `Registrar` line means taken. IANA's referral block, which
  macOS whois prints first and which has the TLD's own `created:` date, is
  ignored. .app and .dev run no public whois server, so if RDAP fails for them
  they stay `unknown` and `error` says why.
- **DNS**: if a domain has nameservers it's reported taken, even when RDAP or
  whois says "not found". No nameservers proves nothing, so DNS alone never
  marks a domain available.
- Anything that can't be verified is reported `unknown`, never guessed. The
  JSON `method` field says which source decided (`rdap`, `whois`, `dns`).

Caveats:

- **Available ≠ trademark-clear.** Always do a trademark search (USPTO/EUIPO)
  before committing to a business name.
- Some registries hide expiry/registrar details; the domain still shows taken.
- Heavy batches may hit registry rate limits; those come back `unknown` —
  just re-run them.

## Trademark screening caveats

- The USPTO check covers **federal** US marks (live and dead). It does not
  cover state trademarks, common-law rights from unregistered use, or
  international marks (EUIPO/WIPO) — that's what `/name-vet`'s web-collision
  step and, ultimately, a trademark attorney are for.
- The endpoint is the same public JSON API the official
  [tmsearch.uspto.gov](https://tmsearch.uspto.gov) UI calls — government open
  data, no key needed. The CLI is polite about it: sequential requests with a
  small delay. If USPTO changes the API, `src/trademark.js` is the only file
  to update.
- A CLEAR verdict means "no federal hits on this exact/similar wordmark",
  not "safe to use". A HIGH verdict in an unrelated industry (e.g. your name
  matches a live mark for fishing rods) may still be fine — read the
  goods/services text.

## Monitoring

`sh scripts/install-watch.sh` installs a weekly launchd job (Mondays 9:17am,
missed runs fire when the Mac wakes) that runs `node src/watch.js`: it
re-checks every ledger name, alerts on drift (domain registered, trademark
signal worsened) via macOS notification + `reports/alerts.json`, and
regenerates `dashboard.html`. Remove with `sh scripts/uninstall-watch.sh`.
Run `node src/watch.js` manually any time. Alert-on-drift only — lookup
failures and "unknown" statuses never raise false alarms.

## Later

- Full web UI: `dashboard.html` is a static artifact; a Next.js app on Vercel
  could import the same `reports/*.json` and add actions (buy, re-vet).
- Pricing inside scripts: purchase pricing currently comes from the Vercel
  MCP tool at command time; a registrar API key would let `watch.js` price
  drift too.
