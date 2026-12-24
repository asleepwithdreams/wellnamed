#!/usr/bin/env node
// Name Report Card engine. Takes a payload JSON (facts from check.js and
// trademark.js plus Claude's qualitative judgments), computes weighted
// letter grades, renders terminal report cards (+ leaderboard for multiple
// names), and persists markdown/JSON reports with a ledger that detects
// changes since the last run.
//
// Usage:
//   node src/report.js payload.json
//   node src/report.js payload.json --no-save
//
// Payload shape (qualitative grades are letters A+..F):
// {
//   "context": "field-notes SaaS", "classes": ["009","042"],
//   "preferredTld": "com", "weights": { ...optional overrides... },
//   "names": [{
//     "name": "fieldnote",
//     "domains": [ <check.js --json entries> ],
//     "trademark": { <one trademark.js --json entry> },
//     "qualitative": {
//       "collisions":   {"grade":"B+","evidence":["..."]},
//       "brandability": {"grade":"A-","evidence":["..."]},   (from quality.js)
//       "cleverness":   {"grade":"B+","evidence":["..."]},   (docs/naming-craft.md checklist)
//       "language":     {"grade":"A","evidence":["..."]},
//       "handles":      {"grade":"B","evidence":["..."]}
//     },
//     "verdict": "one-line recommendation"
//   }]
// }

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { toLetter, LETTER_POINTS } from "./grade-scale.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS_DIR = join(ROOT, "reports");
const INDEX_PATH = join(REPORTS_DIR, "index.json");

// brandability is the floor (quality.js: is it built from words people say?)
// and cleverness the ceiling (the naming-craft checklist: does it reward a
// second look?). They weigh the same, so a name needs both to rank well.
const DEFAULT_WEIGHTS = {
  trademark: 0.25, domains: 0.20, collisions: 0.15,
  brandability: 0.15, cleverness: 0.15, language: 0.05, handles: 0.05,
};

// Preferred TLD open is most of the score; breadth of other open TLDs and
// strong alternates (.io/.ai/.app) fill in the rest.
function gradeDomains(domains, preferredTld) {
  const resolved = domains.filter(d => d.status === "available" || d.status === "taken");
  const unknowns = domains.filter(d => d.status === "unknown").map(d => d.domain);
  if (resolved.length === 0) return { points: null, evidence: ["nothing could be verified"], unknowns };
  const tldOf = d => d.domain.split(".").slice(1).join(".");
  const preferred = resolved.find(d => tldOf(d) === preferredTld);
  const others = resolved.filter(d => d !== preferred);
  const openOthers = others.filter(d => d.status === "available");
  const ratio = others.length ? openOthers.length / others.length : 0;
  let points;
  if (preferred?.status === "available") {
    points = 90 + ratio * 10;
  } else {
    points = 50 + ratio * 35;
    if (["io", "ai", "app"].some(t => resolved.find(d => tldOf(d) === t)?.status === "available")) points += 12;
    points = Math.min(points, 88);
  }
  const open = resolved.filter(d => d.status === "available").map(d => "." + tldOf(d));
  const takenPref = preferred?.status === "taken" ? [`.${preferredTld} taken${preferred.registrar ? ` (${preferred.registrar})` : ""}`] : [];
  const evidence = [
    open.length ? `open: ${open.join(" ")}` : "no checked TLDs open",
    ...takenPref,
    ...(unknowns.length ? [`unverified: ${unknowns.join(", ")}`] : []),
  ];
  return { points, evidence, unknowns };
}

const TM_POINTS = { clear: 96, low: 85, "medium-low": 78, medium: 68, high: 35 };

function gradeTrademark(tm) {
  if (!tm || tm.verdict?.level === "unknown") return { points: null, evidence: ["USPTO lookup failed or missing"] };
  const points = TM_POINTS[tm.verdict.level] ?? null;
  const evidence = [tm.verdict.reason, `${tm.liveHits} live / ${tm.totalHits} total USPTO hits`];
  return { points, evidence };
}

function computeCard(entry, config) {
  const dims = {};
  dims.domains = gradeDomains(entry.domains ?? [], config.preferredTld);
  dims.trademark = gradeTrademark(entry.trademark);
  for (const key of ["collisions", "brandability", "cleverness", "language", "handles"]) {
    const q = entry.qualitative?.[key];
    dims[key] = q?.grade
      ? { points: LETTER_POINTS[q.grade.toUpperCase()] ?? null, evidence: q.evidence ?? [] }
      : { points: null, evidence: ["not assessed"] };
  }

  let totalWeight = 0, weighted = 0;
  for (const [key, weight] of Object.entries(config.weights)) {
    if (dims[key]?.points != null) { totalWeight += weight; weighted += dims[key].points * weight; }
  }
  let overall = totalWeight > 0 ? weighted / totalWeight : null;
  let capped = false;
  if (overall != null && dims.trademark.points != null && dims.trademark.points < 60 && overall > 65) {
    overall = 65; // a failing trademark grade disqualifies regardless of averages
    capped = true;
  }
  return {
    name: entry.name,
    verdict: entry.verdict ?? null,
    overallPoints: overall == null ? null : Math.round(overall * 10) / 10,
    overall: toLetter(overall),
    capped,
    dimensions: Object.fromEntries(Object.entries(dims).map(([k, v]) => [k, { grade: toLetter(v.points), points: v.points, evidence: v.evidence }])),
    domains: Object.fromEntries((entry.domains ?? []).map(d => [d.domain, d.status])),
    tmLevel: entry.trademark?.verdict?.level ?? "unknown",
  };
}

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function loadIndex() {
  try { return JSON.parse(readFileSync(INDEX_PATH, "utf8")); } catch { return {}; }
}

function diffAgainstLast(card, index) {
  const prev = index[slug(card.name)]?.history?.at(-1);
  if (!prev) return [];
  const changes = [];
  if (prev.overall !== card.overall) changes.push(`overall grade ${prev.overall} → ${card.overall}`);
  for (const [domain, status] of Object.entries(card.domains)) {
    const old = prev.domains?.[domain];
    if (old && old !== status && status !== "unknown" && old !== "unknown") {
      changes.push(`${domain}: ${old} → ${status.toUpperCase()}`);
    }
  }
  if (prev.tmLevel !== card.tmLevel) changes.push(`trademark signal: ${prev.tmLevel} → ${card.tmLevel}`);
  return changes.map(c => `${c} (since ${prev.date})`);
}

const DIM_LABELS = {
  domains: "Domains", trademark: "Trademark", collisions: "Collisions",
  brandability: "Brandability", cleverness: "Cleverness", language: "Language", handles: "Handles",
};

function gradeColor(grade) {
  if (grade.startsWith("A")) return "\x1b[32m";
  if (grade.startsWith("B")) return "\x1b[36m";
  if (grade.startsWith("C")) return "\x1b[33m";
  return "\x1b[31m";
}

function renderTerminal(card, config, date, changes) {
  const bar = "━".repeat(60);
  const lines = [];
  lines.push(bar);
  lines.push(`  \x1b[1m${card.name.toUpperCase()}\x1b[0m${" ".repeat(Math.max(2, 26 - card.name.length))}Overall: ${gradeColor(card.overall)}\x1b[1m${card.overall}\x1b[0m${card.capped ? " (capped by trademark)" : ""}    ${date}`);
  if (config.context) lines.push(`  \x1b[2mContext: ${config.context}${config.classes?.length ? ` (IC ${config.classes.join("/")})` : ""}\x1b[0m`);
  lines.push(bar);
  for (const [key, label] of Object.entries(DIM_LABELS)) {
    const d = card.dimensions[key];
    const ev = d.evidence[0] ?? "";
    lines.push(`  ${label.padEnd(13)}${gradeColor(d.grade)}${d.grade.padEnd(4)}\x1b[0m ${ev.length > 58 ? ev.slice(0, 58) + "…" : ev}`);
    for (const extra of d.evidence.slice(1, 3)) {
      lines.push(`  ${" ".repeat(18)}\x1b[2m${extra.length > 56 ? extra.slice(0, 56) + "…" : extra}\x1b[0m`);
    }
  }
  if (changes.length) {
    lines.push("  " + "─".repeat(58));
    for (const c of changes) lines.push(`  \x1b[33m⚠ ${c}\x1b[0m`);
  }
  if (card.verdict) {
    lines.push("  " + "─".repeat(58));
    lines.push(`  Verdict: ${card.verdict}`);
  }
  return lines.join("\n");
}

function renderMarkdown(card, config, date, changes) {
  const md = [];
  md.push(`# Name Report Card: ${card.name}`);
  md.push("");
  md.push(`- **Overall: ${card.overall}**${card.capped ? " _(capped: failing trademark grade disqualifies)_" : ""} (${card.overallPoints}/100)`);
  md.push(`- Date: ${date}`);
  if (config.context) md.push(`- Context: ${config.context}${config.classes?.length ? ` (IC ${config.classes.join("/")})` : ""}`);
  if (card.verdict) md.push(`- Verdict: ${card.verdict}`);
  md.push("");
  md.push("| Dimension | Grade | Evidence |");
  md.push("|---|---|---|");
  for (const [key, label] of Object.entries(DIM_LABELS)) {
    const d = card.dimensions[key];
    md.push(`| ${label} | **${d.grade}** | ${d.evidence.join("; ").replace(/\|/g, "/")} |`);
  }
  if (changes.length) {
    md.push("");
    md.push("## Changes since last report");
    for (const c of changes) md.push(`- ⚠ ${c}`);
  }
  md.push("");
  md.push("## Domain detail");
  md.push("");
  for (const [domain, status] of Object.entries(card.domains)) md.push(`- \`${domain}\` — ${status}`);
  md.push("");
  md.push(`_Screening research, not legal advice. USPTO signal: ${card.tmLevel}._`);
  md.push("");
  return md.join("\n");
}

// --- main ---
const args = process.argv.slice(2);
const save = !args.includes("--no-save");
const payloadPath = args.find(a => !a.startsWith("--"));
if (!payloadPath) {
  console.error("Usage: node src/report.js <payload.json> [--no-save]");
  process.exit(2);
}

const payload = JSON.parse(readFileSync(payloadPath, "utf8"));
const config = {
  context: payload.context ?? null,
  classes: payload.classes ?? [],
  preferredTld: payload.preferredTld ?? "com",
  weights: { ...DEFAULT_WEIGHTS, ...(payload.weights ?? {}) },
};
const date = payload.date ?? new Date().toISOString().slice(0, 10);
const index = loadIndex();

const cards = payload.names.map(entry => computeCard(entry, config));
for (const card of cards) {
  const changes = diffAgainstLast(card, index);
  console.log("\n" + renderTerminal(card, config, date, changes));
  if (save) {
    mkdirSync(REPORTS_DIR, { recursive: true });
    const base = `${date}-${slug(card.name)}`;
    writeFileSync(join(REPORTS_DIR, `${base}.md`), renderMarkdown(card, config, date, changes));
    writeFileSync(join(REPORTS_DIR, `${base}.json`), JSON.stringify({ date, config, card }, null, 2));
    const key = slug(card.name);
    index[key] ??= { name: card.name, history: [] };
    index[key].context = config.context;
    index[key].history.push({
      date, overall: card.overall, overallPoints: card.overallPoints,
      grades: Object.fromEntries(Object.entries(card.dimensions).map(([k, d]) => [k, d.grade])),
      domains: card.domains, tmLevel: card.tmLevel,
    });
  }
}

if (save) writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2));

if (cards.length > 1) {
  const ranked = [...cards].sort((a, b) => (b.overallPoints ?? -1) - (a.overallPoints ?? -1));
  console.log("\n" + "━".repeat(60));
  console.log("  \x1b[1mLEADERBOARD\x1b[0m");
  console.log("━".repeat(60));
  ranked.forEach((c, i) => {
    console.log(`  ${i + 1}. ${gradeColor(c.overall)}${c.overall.padEnd(3)}\x1b[0m ${c.name.padEnd(20)} \x1b[2m${c.overallPoints ?? "?"} pts${c.capped ? " (tm-capped)" : ""}\x1b[0m`);
  });
}
if (save) console.log(`\n\x1b[2mSaved to reports/ (ledger: reports/index.json)\x1b[0m`);
