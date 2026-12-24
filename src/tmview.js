#!/usr/bin/env node
// International trademark screening via TMview (tmdn.org) — the EUIPO-run
// aggregator covering ~75 IP offices including EUIPO, WIPO, USPTO, UKIPO,
// and national registries. Uses the same public JSON API the tmview.europa.eu
// frontend calls; no API key.
//
// Usage:
//   node src/tmview.js porchlight fieldnote
//   node src/tmview.js "porch light" --json --limit 10

import process from "node:process";

const ENDPOINT = "https://www.tmdn.org/tmview/api/search/results";
// The page a person can open to run the same fuzzy search by hand.
const manualUrl = term => `https://www.tmdn.org/tmview/#/tmview/results?page=1&pageSize=30&criteria=F&basicSearch=${encodeURIComponent(term)}`;
const TIMEOUT_MS = 20_000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// Statuses that no longer block a name.
const DEAD_STATUSES = new Set(["Expired", "Ended", "Withdrawn", "Rejected", "Cancelled", "Surrendered", "Lapsed", "Refused"]);

function usage() {
  console.log(`Usage: node src/tmview.js <name...> [options]

Options:
  --limit <n>   Max marks listed per name (default 8)
  --json        Output JSON instead of text
  -h, --help    Show this help`);
}

function parseArgs(argv) {
  const opts = { names: [], json: false, limit: 8 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") { usage(); process.exit(0); }
    else if (arg === "--json") { opts.json = true; }
    else if (arg === "--limit") { opts.limit = Number(argv[++i]) || 8; }
    else if (arg.startsWith("--")) { console.error(`Unknown option: ${arg}`); process.exit(2); }
    else { opts.names.push(arg); }
  }
  if (opts.names.length === 0) { usage(); process.exit(2); }
  return opts;
}

async function searchTmview(term) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": UA },
    body: JSON.stringify({ page: "1", pageSize: "50", criteria: "C", basicSearch: term }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`TMview HTTP ${res.status}`);
  // TMview's firewall answers scripted calls with a 200 HTML "Request Rejected"
  // page; say so plainly instead of failing on JSON.parse.
  const body = await res.text();
  if (!(res.headers.get("content-type") ?? "").includes("json")) {
    const rejected = /Request Rejected/i.test(body);
    throw new Error(rejected
      ? "TMview's firewall rejected the scripted request; search by hand at the manual URL"
      : `TMview returned ${res.headers.get("content-type") || "non-JSON"} instead of JSON`);
  }
  const data = JSON.parse(body);
  const marks = (data.tradeMarks ?? []).map(m => ({
    name: m.tmName,
    office: m.tmOffice,
    status: m.tradeMarkStatus,
    alive: !DEAD_STATUSES.has(m.tradeMarkStatus),
    classes: m.niceClass ?? [],
    applicant: m.applicantName?.[0] ?? null,
    applied: m.applicationDate?.slice(0, 10) ?? null,
    registered: m.registrationDate?.slice(0, 10) ?? null,
  }));
  return { totalResults: data.totalResults ?? marks.length, marks };
}

function squash(str) {
  return String(str ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function assess(term, result) {
  const t = squash(term);
  const live = result.marks.filter(m => m.alive);
  const exactLive = live.filter(m => squash(m.name) === t);
  if (exactLive.length) {
    const offices = [...new Set(exactLive.map(m => m.office))];
    return { level: "high", reason: `live "${exactLive[0].name}" in ${offices.join(", ")}` };
  }
  if (live.length) return { level: "medium", reason: `${live.length} live similar mark(s) across offices` };
  if (result.marks.length) return { level: "low", reason: `only dead marks (${result.marks.length})` };
  return { level: "clear", reason: "no TMview hits across ~75 IP offices" };
}

const LEVEL_COLOR = { high: "\x1b[31m", medium: "\x1b[33m", low: "\x1b[36m", clear: "\x1b[32m", unknown: "\x1b[33m" };

const opts = parseArgs(process.argv.slice(2));
const out = [];
for (const name of opts.names) {
  let result, error = null;
  try {
    result = await searchTmview(name);
  } catch (err) {
    result = { totalResults: 0, marks: [] };
    error = err.message;
  }
  const verdict = error ? { level: "unknown", reason: `lookup failed: ${error}` } : assess(name, result);
  out.push({ name, verdict, ...(error ? { manualUrl: manualUrl(name) } : {}), totalResults: result.totalResults, liveHits: result.marks.filter(m => m.alive).length, marks: result.marks.filter(m => m.alive).slice(0, opts.limit) });
  if (opts.names.length > 1) await new Promise(r => setTimeout(r, 500));
}

if (opts.json) {
  console.log(JSON.stringify(out, null, 2));
} else {
  for (const r of out) {
    const color = LEVEL_COLOR[r.verdict.level] ?? "";
    console.log(`\n${color}■ ${r.name} — ${r.verdict.level.toUpperCase()}\x1b[0m  ${r.verdict.reason}`);
    if (r.manualUrl) console.log(`  Check by hand: ${r.manualUrl}`);
    console.log(`  \x1b[2m${r.liveHits} live / ${r.totalResults} total TMview hits\x1b[0m`);
    for (const m of r.marks) {
      console.log(`  • ${m.name} [${m.office} ${m.status}] classes ${m.classes.join(",") || "?"} — ${m.applicant ?? "?"}${m.applied ? ` (filed ${m.applied})` : ""}`);
    }
  }
  console.log("\n\x1b[2mScreening signal only — not legal advice.\x1b[0m");
}
