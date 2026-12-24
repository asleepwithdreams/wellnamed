#!/usr/bin/env node
// Search USPTO trademarks by wordmark using the public JSON endpoint behind
// tmsearch.uspto.gov (no API key). Searches both the wordmark (WM) and the
// pseudo-mark (PM) field, which catches phonetic/spelling variants the way
// a trademark examiner would.
//
// Usage:
//   node src/trademark.js fieldnote porchlight
//   node src/trademark.js "home watch" --classes 009,042 --all --json
//
// Output is a screening signal, NOT legal advice: it flags likely conflicts
// so you can take the survivors to a trademark attorney.

import process from "node:process";

const ENDPOINT = "https://tmsearch.uspto.gov/prod-v1-0-0/tmsearch";
const TIMEOUT_MS = 15_000;
const USER_AGENT = "wellnamed/0.2 (personal name-screening tool)";

function usage() {
  console.log(`Usage: node src/trademark.js <name...> [options]

Options:
  --classes <list>  Only count conflicts in these international classes
                    (e.g. 009,042 for software/SaaS). Others still listed.
  --all             Include dead (cancelled/abandoned) marks in the listing
  --limit <n>       Max marks listed per name (default 8)
  --json            Output JSON instead of text
  -h, --help        Show this help`);
}

function parseArgs(argv) {
  const opts = { names: [], classes: [], all: false, json: false, limit: 8 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") { usage(); process.exit(0); }
    else if (arg === "--classes") { opts.classes = (argv[++i] ?? "").split(",").map(c => c.trim().padStart(3, "0")).filter(Boolean); }
    else if (arg === "--all") { opts.all = true; }
    else if (arg === "--json") { opts.json = true; }
    else if (arg === "--limit") { opts.limit = Number(argv[++i]) || 8; }
    else if (arg.startsWith("--")) { console.error(`Unknown option: ${arg}`); process.exit(2); }
    else { opts.names.push(arg); }
  }
  if (opts.names.length === 0) { usage(); process.exit(2); }
  return opts;
}

function buildQuery(term) {
  return {
    query: {
      bool: {
        must: [{
          bool: {
            should: [
              { match_phrase: { WM: { query: term, boost: 5 } } },
              { match: { WM: { query: term, boost: 2 } } },
              { match_phrase: { PM: { query: term, boost: 2 } } },
            ],
          },
        }],
      },
    },
    size: 60,
    from: 0,
    track_total_hits: true,
    _source: [
      "alive", "wordmark", "ownerName", "goodsAndServices",
      "internationalClass", "registrationId", "filedDate",
      "registrationDate", "abandonDate", "cancelDate", "markType",
    ],
  };
}

async function searchMarks(term) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify(buildQuery(term)),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`USPTO HTTP ${res.status}`);
  const data = await res.json();
  return (data.hits?.hits ?? []).map(h => {
    const s = h.source ?? {};
    return {
      serial: h.id,
      wordmark: s.wordmark ?? "",
      alive: Boolean(s.alive),
      status: s.registrationDate ? (s.alive ? "registered" : "dead") : (s.alive ? "pending" : "dead"),
      owner: s.ownerName?.[0] ?? null,
      classes: (s.internationalClass ?? []).map(c => c.replace(/^IC\s*/, "")),
      goods: (s.goodsAndServices ?? []).join(" ").replace(/\s+/g, " ").trim(),
      filed: s.filedDate?.slice(0, 10) ?? null,
      registered: s.registrationDate?.slice(0, 10) ?? null,
    };
  });
}

function squash(str) {
  return str.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Screening heuristic. "high" = a live mark with the same (squashed) name;
// "medium" = live marks containing the name, worse if in a watched class;
// "low" = only dead marks; "clear" = nothing at all.
function assess(term, marks, watchClasses) {
  const t = squash(term);
  const live = marks.filter(m => m.alive);
  const exactLive = live.filter(m => squash(m.wordmark) === t);
  const inClass = watchClasses.length
    ? live.filter(m => m.classes.some(c => watchClasses.includes(c)))
    : live;
  if (exactLive.length) return { level: "high", reason: `live ${exactLive[0].status} mark "${exactLive[0].wordmark}" (${exactLive[0].owner ?? "unknown owner"})` };
  if (inClass.length) return { level: "medium", reason: `${inClass.length} live similar mark(s)${watchClasses.length ? ` in class(es) ${watchClasses.join(", ")}` : ""}` };
  if (live.length) return { level: "medium-low", reason: `${live.length} live similar mark(s) in unrelated classes` };
  if (marks.length) return { level: "low", reason: `only dead marks (${marks.length})` };
  return { level: "clear", reason: "no USPTO hits" };
}

const LEVEL_COLOR = { high: "\x1b[31m", medium: "\x1b[33m", "medium-low": "\x1b[33m", low: "\x1b[36m", clear: "\x1b[32m" };

const opts = parseArgs(process.argv.slice(2));
const out = [];

for (const name of opts.names) {
  let marks, error = null;
  try {
    marks = await searchMarks(name);
  } catch (err) {
    marks = [];
    error = err.message;
  }
  const verdict = error ? { level: "unknown", reason: `lookup failed: ${error}` } : assess(name, marks, opts.classes);
  const listed = (opts.all ? marks : marks.filter(m => m.alive)).slice(0, opts.limit);
  out.push({ name, verdict, totalHits: marks.length, liveHits: marks.filter(m => m.alive).length, marks: listed });
  // Be polite to the endpoint when screening many names.
  if (opts.names.length > 1) await new Promise(r => setTimeout(r, 400));
}

if (opts.json) {
  console.log(JSON.stringify(out, null, 2));
} else {
  for (const r of out) {
    const color = LEVEL_COLOR[r.verdict.level] ?? "\x1b[33m";
    console.log(`\n${color}■ ${r.name} — ${r.verdict.level.toUpperCase()}\x1b[0m  ${r.verdict.reason}`);
    console.log(`  \x1b[2m${r.liveHits} live / ${r.totalHits} total USPTO hits\x1b[0m`);
    for (const m of r.marks) {
      const goods = m.goods.length > 110 ? m.goods.slice(0, 110) + "…" : m.goods;
      console.log(`  • ${m.wordmark} [${m.status}] ${m.classes.map(c => "IC " + c).join(", ")} — ${m.owner ?? "?"}`);
      if (goods) console.log(`    \x1b[2m${goods}\x1b[0m`);
    }
  }
  console.log("\n\x1b[2mScreening signal only — not legal advice. Clear names still need a professional search.\x1b[0m");
}
