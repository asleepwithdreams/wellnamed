#!/usr/bin/env node
// Watchdog: re-checks the deterministic facts (domain status, USPTO signal)
// for every name in the reports/ ledger and raises alerts on drift — a
// domain getting registered, a trademark signal worsening. Designed to run
// unattended (weekly launchd job); no Claude required.
//
// Alerts go to reports/alerts.json (surfaced on the dashboard, which is
// regenerated after each run) and, on macOS, a desktop notification.
//
// Usage:  node src/watch.js [--quiet]

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS_DIR = join(ROOT, "reports");
const INDEX_PATH = join(REPORTS_DIR, "index.json");
const ALERTS_PATH = join(REPORTS_DIR, "alerts.json");
const quiet = process.argv.includes("--quiet");

function log(msg) { if (!quiet) console.log(msg); }

function runJson(script, args) {
  const out = execFileSync(process.execPath, [join(ROOT, "src", script), ...args, "--json"], {
    encoding: "utf8", timeout: 300_000,
  });
  return JSON.parse(out);
}

if (!existsSync(INDEX_PATH)) {
  console.error("No ledger at reports/index.json — nothing to watch.");
  process.exit(1);
}
const index = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
const entries = Object.values(index).filter(e => e.history?.length);
if (entries.length === 0) {
  console.error("Ledger is empty — nothing to watch.");
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const alerts = [];

for (const entry of entries) {
  const last = entry.history.at(-1);
  const domains = Object.keys(last.domains ?? {});
  log(`checking ${entry.name} (${domains.length} domains, tm baseline: ${last.tmLevel})`);

  if (domains.length) {
    const fresh = runJson("check.js", domains);
    for (const f of fresh) {
      const old = last.domains[f.domain];
      // unknown on either side is noise, not drift
      if (old && old !== "unknown" && f.status !== "unknown" && old !== f.status) {
        alerts.push({ date: today, name: entry.name, message: `${f.domain}: ${old} → ${f.status.toUpperCase()}${f.registrar ? ` (${f.registrar})` : ""}` });
      }
      // keep the ledger's view current so the next run diffs against reality
      if (f.status !== "unknown") last.domains[f.domain] = f.status;
    }
  }

  const tmArgs = [entry.name];
  const classes = entry.classes ?? [];
  if (classes.length) tmArgs.push("--classes", classes.join(","));
  try {
    const [tm] = runJson("trademark.js", tmArgs);
    const rank = { clear: 0, low: 1, "medium-low": 2, medium: 3, high: 4 };
    if (tm.verdict.level in rank && last.tmLevel in rank && rank[tm.verdict.level] > rank[last.tmLevel]) {
      alerts.push({ date: today, name: entry.name, message: `USPTO signal worsened: ${last.tmLevel} → ${tm.verdict.level} (${tm.verdict.reason})` });
    }
    if (tm.verdict.level in rank) last.tmLevel = tm.verdict.level;
  } catch {
    log(`  trademark check failed for ${entry.name} — skipping (no alert on lookup failure)`);
  }
}

writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2));

let allAlerts = [];
try { allAlerts = JSON.parse(readFileSync(ALERTS_PATH, "utf8")); } catch { /* first run */ }
allAlerts.push(...alerts);
writeFileSync(ALERTS_PATH, JSON.stringify(allAlerts, null, 2));

try {
  execFileSync(process.execPath, [join(ROOT, "src", "dashboard.js")], { encoding: "utf8" });
} catch { /* dashboard regen is best-effort */ }

if (alerts.length) {
  log(`\n${alerts.length} alert(s):`);
  for (const a of alerts) log(`  ⚠ [${a.name}] ${a.message}`);
  if (process.platform === "darwin") {
    const text = alerts.map(a => `${a.name}: ${a.message}`).join("; ").slice(0, 200);
    try {
      execFileSync("osascript", ["-e", `display notification ${JSON.stringify(text)} with title "Name watch: ${alerts.length} change(s)"`]);
    } catch { /* notification is best-effort */ }
  }
} else {
  log("\nno changes — all watched names stable");
}
