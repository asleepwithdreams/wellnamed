#!/usr/bin/env node
// Generate a self-contained dashboard.html from reports/. No server, no
// external assets — report data is embedded, so the file opens via file://
// and can be shared as-is. Re-run after new reports or watch alerts.
//
// Usage:  node src/dashboard.js   (writes ./dashboard.html)

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS_DIR = join(ROOT, "reports");
const OUT = join(ROOT, "dashboard.html");

if (!existsSync(join(REPORTS_DIR, "index.json"))) {
  console.error("No reports yet — run /name-report first.");
  process.exit(1);
}

const index = JSON.parse(readFileSync(join(REPORTS_DIR, "index.json"), "utf8"));

// Latest full report per name (cards carry the evidence; the ledger only has grades).
const latest = {};
for (const file of readdirSync(REPORTS_DIR).filter(f => f.endsWith(".json") && f !== "index.json" && f !== "alerts.json").sort()) {
  try {
    const r = JSON.parse(readFileSync(join(REPORTS_DIR, file), "utf8"));
    if (r.card?.name) latest[r.card.name] = r;
  } catch { /* skip unparseable */ }
}

let alerts = [];
try { alerts = JSON.parse(readFileSync(join(REPORTS_DIR, "alerts.json"), "utf8")); } catch { /* none yet */ }

const data = {
  generated: new Date().toISOString().slice(0, 16).replace("T", " "),
  ledger: index,
  reports: Object.values(latest).sort((a, b) => (b.card.overallPoints ?? -1) - (a.card.overallPoints ?? -1)),
  alerts: alerts.slice(-50).reverse(),
};

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WellNamed — Name Report Cards</title>
<style>
  :root {
    --bg: #f6f7f9; --card: #ffffff; --text: #1a1d21; --dim: #6b7280;
    --line: #e5e7eb; --accent: #2563eb;
    --gA: #16a34a; --gB: #0891b2; --gC: #d97706; --gD: #dc2626;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #101317; --card: #1a1f26; --text: #e7eaee; --dim: #9aa4b2;
      --line: #2a323c; --accent: #60a5fa;
      --gA: #4ade80; --gB: #22d3ee; --gC: #fbbf24; --gD: #f87171;
    }
  }
  * { box-sizing: border-box; margin: 0; }
  body { background: var(--bg); color: var(--text); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; padding: 2rem 1.2rem 4rem; }
  main { max-width: 1080px; margin: 0 auto; }
  h1 { font-size: 1.5rem; margin-bottom: .2rem; }
  .sub { color: var(--dim); margin-bottom: 1.6rem; font-size: .9rem; }
  .alerts { background: var(--card); border: 1px solid var(--gC); border-radius: 12px; padding: 1rem 1.2rem; margin-bottom: 1.6rem; }
  .alerts h2 { font-size: 1rem; margin-bottom: .5rem; }
  .alerts li { margin-left: 1.1rem; font-size: .9rem; }
  .alerts .when { color: var(--dim); font-size: .8rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 1.2rem; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 1.2rem 1.3rem; }
  .card header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: .3rem; }
  .card h3 { font-size: 1.15rem; letter-spacing: .02em; text-transform: uppercase; }
  .overall { font-size: 1.5rem; font-weight: 700; }
  .ctx { color: var(--dim); font-size: .8rem; margin-bottom: .8rem; }
  .dims { width: 100%; border-collapse: collapse; }
  .dims td { padding: .28rem 0; border-top: 1px solid var(--line); vertical-align: top; font-size: .88rem; }
  .dims td.g { width: 2.6rem; font-weight: 700; }
  .dims td.l { width: 7.2rem; color: var(--dim); }
  .ev { color: var(--dim); font-size: .8rem; }
  details { margin-top: .7rem; }
  summary { cursor: pointer; color: var(--accent); font-size: .85rem; }
  .verdict { margin-top: .8rem; padding-top: .7rem; border-top: 1px solid var(--line); font-size: .88rem; }
  .board { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 1.2rem 1.3rem; margin-bottom: 1.6rem; overflow-x: auto; }
  .board table { border-collapse: collapse; width: 100%; }
  .board th, .board td { text-align: left; padding: .4rem .8rem .4rem 0; border-bottom: 1px solid var(--line); font-size: .9rem; }
  .board th { color: var(--dim); font-weight: 600; font-size: .8rem; }
  .gA { color: var(--gA); } .gB { color: var(--gB); } .gC { color: var(--gC); } .gD, .gF { color: var(--gD); }
  .hist { color: var(--dim); font-size: .8rem; }
  footer { margin-top: 2rem; color: var(--dim); font-size: .8rem; }
</style>
</head>
<body>
<main>
  <h1>WellNamed</h1>
  <div class="sub">Generated <span id="gen"></span> · <span id="count"></span> name(s) tracked</div>
  <div id="alerts"></div>
  <div class="board"><table id="board"></table></div>
  <div class="grid" id="cards"></div>
  <footer>Screening research, not legal advice. Regenerate with <code>node src/dashboard.js</code>.</footer>
</main>
<script>
const DATA = ${JSON.stringify(data)};
const DIMS = { domains: "Domains", trademark: "Trademark", collisions: "Collisions", brandability: "Brandability", cleverness: "Cleverness", language: "Language", handles: "Handles" };
const cls = g => "g" + (g && g[0] ? g[0].toUpperCase() : "C");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

document.getElementById("gen").textContent = DATA.generated;
document.getElementById("count").textContent = DATA.reports.length;

if (DATA.alerts.length) {
  document.getElementById("alerts").innerHTML =
    '<div class="alerts"><h2>⚠ Watch alerts</h2><ul>' +
    DATA.alerts.map(a => '<li><span class="when">' + esc(a.date) + '</span> — ' + esc(a.message) + '</li>').join("") +
    "</ul></div>";
}

document.getElementById("board").innerHTML =
  "<tr><th>#</th><th>Name</th><th>Overall</th>" + Object.values(DIMS).map(d => "<th>" + d + "</th>").join("") + "<th>History</th></tr>" +
  DATA.reports.map((r, i) => {
    const hist = (DATA.ledger[r.card.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")]?.history ?? [])
      .map(h => h.overall).join(" → ");
    return "<tr><td>" + (i + 1) + "</td><td><b>" + esc(r.card.name) + "</b></td>" +
      '<td class="' + cls(r.card.overall) + '"><b>' + r.card.overall + "</b> <span class=hist>" + (r.card.overallPoints ?? "") + "</span></td>" +
      Object.keys(DIMS).map(k => { const g = r.card.dimensions[k]?.grade ?? "?"; return '<td class="' + cls(g) + '">' + g + "</td>"; }).join("") +
      '<td class="hist">' + esc(hist) + "</td></tr>";
  }).join("");

document.getElementById("cards").innerHTML = DATA.reports.map(r => {
  const c = r.card;
  return '<div class="card"><header><h3>' + esc(c.name) + '</h3><span class="overall ' + cls(c.overall) + '">' + c.overall + "</span></header>" +
    '<div class="ctx">' + esc(r.config?.context ?? "") + " · " + esc(r.date) + (c.capped ? " · capped by trademark" : "") + "</div>" +
    '<table class="dims">' +
    Object.entries(DIMS).map(([k, label]) => {
      const d = c.dimensions[k] ?? { grade: "?", evidence: [] };
      return '<tr><td class="g ' + cls(d.grade) + '">' + d.grade + '</td><td class="l">' + label + '</td><td class="ev">' + esc(d.evidence?.[0] ?? "") + "</td></tr>";
    }).join("") +
    "</table>" +
    "<details><summary>all evidence</summary>" +
    Object.entries(DIMS).map(([k, label]) => {
      const d = c.dimensions[k] ?? { evidence: [] };
      return "<p class=ev><b>" + label + ":</b> " + esc((d.evidence ?? []).join(" · ")) + "</p>";
    }).join("") +
    "<p class=ev><b>Domains:</b> " + Object.entries(c.domains ?? {}).map(([d, s]) => esc(d) + " (" + esc(s) + ")").join(", ") + "</p>" +
    "</details>" +
    (c.verdict ? '<div class="verdict">' + esc(c.verdict) + "</div>" : "") +
    "</div>";
}).join("");
</script>
</body>
</html>
`;

writeFileSync(OUT, html);
console.log(`dashboard.html written (${data.reports.length} report(s), ${data.alerts.length} alert(s))`);
console.log(`open ${OUT}`);
