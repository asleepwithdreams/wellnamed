#!/usr/bin/env node
// Domain history & reputation: has this domain lived a previous life, and
// does it carry baggage?
//
// - Wayback Machine sparkline API: snapshot counts per year, first/last
//   capture — reveals prior use (drop-caught domains can carry SEO/email
//   baggage or, occasionally, valuable age).
// - DNS blocklists (Spamhaus DBL, SURBL): spam reputation. Both SERVFAIL
//   queries from blocked/public resolvers, so each run first queries the
//   documented test record; if the test doesn't answer, results are
//   reported "unverifiable" rather than pretending the domain is clean.
//
// Usage:
//   node src/history.js porchlight.com
//   node src/history.js porchlight.com fieldnote.com --json

import { promises as dns } from "node:dns";
import process from "node:process";

const TIMEOUT_MS = 15_000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

const BLOCKLISTS = [
  { id: "spamhaus-dbl", zone: "dbl.spamhaus.org", test: "dbltest.com" },
  { id: "surbl", zone: "multi.surbl.org", test: "test" },
];

function usage() {
  console.log(`Usage: node src/history.js <domain...> [--json]`);
}

function fmtTs(ts) {
  return ts ? `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}` : null;
}

async function waybackHistory(domain) {
  const url = `https://web.archive.org/__wb/sparkline?output=json&url=${encodeURIComponent(domain)}&collection=web`;
  const res = await fetch(url, {
    headers: { "user-agent": UA, referer: "https://web.archive.org/" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Wayback HTTP ${res.status}`);
  const data = await res.json();
  const years = data.years ?? {};
  const snapshots = Object.values(years).flat().reduce((a, b) => a + b, 0);
  return {
    snapshots,
    firstCapture: fmtTs(data.first_ts),
    lastCapture: fmtTs(data.last_ts),
    activeYears: Object.keys(years).sort(),
  };
}

async function checkBlocklist(list, domain) {
  const resolver = new dns.Resolver({ timeout: 5000, tries: 1 });
  // Self-test first: if the documented test record doesn't answer, this
  // resolver is blocked by the list and negative answers mean nothing.
  try {
    await resolver.resolve4(`${list.test}.${list.zone}`);
  } catch {
    return { list: list.id, status: "unverifiable", detail: "resolver blocked by list; use a non-public DNS resolver to verify" };
  }
  try {
    const answers = await resolver.resolve4(`${domain}.${list.zone}`);
    return { list: list.id, status: "LISTED", detail: answers.join(",") };
  } catch (err) {
    if (err.code === "ENOTFOUND" || err.code === "ENODATA") return { list: list.id, status: "clean" };
    return { list: list.id, status: "unverifiable", detail: err.code };
  }
}

async function checkDomain(domain) {
  const result = { domain, wayback: null, waybackError: null, blocklists: [] };
  try {
    result.wayback = await waybackHistory(domain);
  } catch (err) {
    result.waybackError = err.message;
  }
  result.blocklists = await Promise.all(BLOCKLISTS.map(l => checkBlocklist(l, domain)));
  return result;
}

function summarize(r) {
  const notes = [];
  const w = r.wayback;
  if (w == null) {
    notes.push(`history unknown (${r.waybackError})`);
  } else if (w.snapshots === 0) {
    notes.push("no archived past — likely never meaningfully used");
  } else {
    notes.push(`previous life: ${w.snapshots} snapshot(s), ${w.firstCapture} → ${w.lastCapture} (${w.activeYears.length} year(s))`);
  }
  const listed = r.blocklists.filter(b => b.status === "LISTED");
  const unverifiable = r.blocklists.filter(b => b.status === "unverifiable");
  if (listed.length) notes.push(`⚠ LISTED on ${listed.map(b => b.list).join(", ")} — serious email/SEO baggage`);
  else if (unverifiable.length === r.blocklists.length) notes.push("blocklists unverifiable from this resolver");
  else notes.push("not on checked blocklists" + (unverifiable.length ? ` (${unverifiable.map(b => b.list).join(", ")} unverifiable)` : ""));
  return notes;
}

const args = process.argv.slice(2);
const json = args.includes("--json");
const domains = args.filter(a => !a.startsWith("--"));
if (domains.length === 0 || args.includes("-h") || args.includes("--help")) {
  usage();
  process.exit(domains.length ? 0 : 2);
}

const results = [];
for (const domain of domains) {
  const r = await checkDomain(domain);
  r.summary = summarize(r);
  results.push(r);
  if (domains.length > 1) await new Promise(res => setTimeout(res, 400));
}

if (json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const r of results) {
    console.log(`\n\x1b[1m${r.domain}\x1b[0m`);
    for (const note of r.summary) {
      const color = note.startsWith("⚠") ? "\x1b[31m" : "";
      console.log(`  ${color}${note}\x1b[0m`);
    }
    if (r.wayback?.snapshots > 0) {
      console.log(`  \x1b[2mbrowse: https://web.archive.org/web/*/${r.domain}\x1b[0m`);
    }
  }
}
