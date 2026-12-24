#!/usr/bin/env node
// Check domain availability using RDAP (the registries' official lookup
// protocol), falling back to whois for TLDs RDAP can't answer (.io and .co
// have no RDAP service on rdap.org), then to DNS, which can prove a domain is
// taken but never that it's free.
//
// Usage:
//   node src/check.js acme "bright forge" --tlds com,io,ai
//   node src/check.js acme.com brightforge.io
//   node src/check.js acme --json
//
// A name without a dot is expanded across --tlds. A name with a dot is
// checked as-is. Words in a quoted name are squashed ("bright forge" ->
// brightforge); pass --hyphens to join with hyphens instead.

import { resolveNs } from "node:dns/promises";
import process from "node:process";
import { whoisLookup } from "./whois.js";

const DEFAULT_TLDS = ["com", "io", "ai", "co", "app", "dev"];
const RDAP_BASE = "https://rdap.org/domain/";
// rdap.org sits behind Cloudflare, which answers 403 to Node's default
// `User-Agent: node` (and to no User-Agent at all). Any descriptive client
// name gets through. Keep it generic: no contact details.
const USER_AGENT = "wellnamed-domain-check/0.2";
const CONCURRENCY = 5;
const TIMEOUT_MS = 10_000;

function usage() {
  console.log(`Usage: domain-check <name...> [options]

Names without a dot are expanded across TLDs; names with a dot are checked as-is.

Options:
  --tlds <list>       Comma-separated TLDs to try (default: ${DEFAULT_TLDS.join(",")})
  --hyphens           Join multi-word names with hyphens instead of squashing
  --available-only    Only print available domains
  --json              Output JSON instead of a table
  -h, --help          Show this help`);
}

function parseArgs(argv) {
  const opts = { names: [], tlds: DEFAULT_TLDS, hyphens: false, json: false, availableOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") { usage(); process.exit(0); }
    else if (arg === "--tlds") { opts.tlds = (argv[++i] ?? "").split(",").map(t => t.trim().replace(/^\./, "")).filter(Boolean); }
    else if (arg === "--hyphens") { opts.hyphens = true; }
    else if (arg === "--json") { opts.json = true; }
    else if (arg === "--available-only") { opts.availableOnly = true; }
    else if (arg.startsWith("--")) { console.error(`Unknown option: ${arg}`); process.exit(2); }
    else { opts.names.push(arg); }
  }
  if (opts.names.length === 0) { usage(); process.exit(2); }
  return opts;
}

function toLabel(name, hyphens) {
  const sep = hyphens ? "-" : "";
  return name
    .toLowerCase()
    .replace(/[''.]/g, "")
    .replace(/[^a-z0-9-]+/g, sep)
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

function expandDomains({ names, tlds, hyphens }) {
  const domains = new Set();
  for (const name of names) {
    if (name.includes(".")) {
      domains.add(name.toLowerCase());
    } else {
      const label = toLabel(name, hyphens);
      if (!label) continue;
      for (const tld of tlds) domains.add(`${label}.${tld}`);
    }
  }
  return [...domains];
}

// Returns { found: true | false } from the registry, or { found: null } when
// rdap.org has no RDAP server for the TLD.
async function rdapLookup(domain) {
  const res = await fetch(RDAP_BASE + encodeURIComponent(domain), {
    redirect: "follow",
    headers: { accept: "application/rdap+json", "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) {
    // rdap.org redirects to the registry's RDAP server when the TLD has one,
    // so a 404 from the registry means "not registered". A 404 from rdap.org
    // itself means it knows no RDAP server for the TLD, which says nothing
    // about the domain.
    const body = await res.json().catch(() => ({}));
    const fromBootstrap = new URL(res.url).hostname === new URL(RDAP_BASE).hostname;
    if (fromBootstrap || /no rdap service/i.test(body.title ?? "")) return { found: null };
    return { found: false };
  }
  if (res.status === 429) throw new Error("rate limited");
  if (!res.ok) throw new Error(`RDAP HTTP ${res.status}`);
  const data = await res.json().catch(() => ({}));
  const registrar = data.entities
    ?.find(e => e.roles?.includes("registrar"))
    ?.vcardArray?.[1]?.find(f => f[0] === "fn")?.[3];
  const expires = data.events?.find(e => e.eventAction === "expiration")?.eventDate?.slice(0, 10);
  return { found: true, registrar, expires };
}

async function hasNameservers(domain) {
  try {
    const ns = await resolveNs(domain);
    return ns.length > 0;
  } catch (err) {
    if (err.code === "ENOTFOUND" || err.code === "ENODATA") return false;
    throw err;
  }
}

async function withRetry(fn, attempts = 3, delayMs = 600) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const backoff = /rate limited/.test(err.message) ? 3000 * (i + 1) : delayMs * (i + 1);
      if (i < attempts - 1) await new Promise(r => setTimeout(r, backoff));
    }
  }
  throw lastErr;
}

async function checkDomain(domain) {
  const result = { domain, status: "unknown", method: null, registrar: null, expires: null };
  const problems = [];
  const done = () => {
    if (problems.length) result.error = problems.join("; ");
    return result;
  };

  // 1. RDAP: the registry's own structured answer.
  let rdap = null;
  try {
    rdap = await withRetry(() => rdapLookup(domain));
  } catch (err) {
    problems.push(err.cause?.message ?? err.message);
  }
  if (rdap?.found === true) {
    Object.assign(result, { status: "taken", method: "rdap", registrar: rdap.registrar ?? null, expires: rdap.expires ?? null });
    return done();
  }
  if (rdap?.found === false) {
    // The registry says unregistered. A domain that resolves in DNS is in use
    // whatever RDAP says, so cross-check; if DNS itself fails, the registry's
    // answer still stands.
    try {
      if (await hasNameservers(domain)) {
        Object.assign(result, { status: "taken", method: "dns" });
        return done();
      }
    } catch (err) {
      problems.push(`DNS cross-check: ${err.code ?? err.message}`);
    }
    Object.assign(result, { status: "available", method: "rdap" });
    return done();
  }

  // 2. whois: reaches registries rdap.org can't (.io, .co), and covers
  // RDAP failures. .app and .dev run no public whois server, so if RDAP fails
  // for them this comes back unknown and the reason lands in `error`.
  const whois = await whoisLookup(domain);
  if (whois.status === "taken") {
    Object.assign(result, { status: "taken", method: "whois", registrar: whois.registrar, expires: whois.expires });
    return done();
  }
  if (whois.status === "available") {
    try {
      if (await hasNameservers(domain)) {
        Object.assign(result, { status: "taken", method: "dns" });
        return done();
      }
    } catch (err) {
      problems.push(`DNS cross-check: ${err.code ?? err.message}`);
    }
    Object.assign(result, { status: "available", method: "whois" });
    return done();
  }
  problems.push(`whois: ${whois.reason}`);

  // 3. DNS: nameservers prove a domain is taken; their absence proves nothing.
  try {
    const registered = await hasNameservers(domain);
    Object.assign(result, { status: registered ? "taken" : "unknown", method: "dns" });
  } catch {
    Object.assign(result, { status: "unknown", method: "error" });
  }
  return done();
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function printTable(results) {
  const width = Math.max(...results.map(r => r.domain.length), 6) + 2;
  for (const r of results) {
    const pad = r.domain.padEnd(width);
    if (r.status === "available") {
      console.log(`  \x1b[32m✓ ${pad}AVAILABLE\x1b[0m`);
    } else if (r.status === "taken") {
      const info = [r.registrar, r.expires && `expires ${r.expires}`].filter(Boolean).join(", ");
      console.log(`  \x1b[31m✗ ${pad}taken\x1b[0m${info ? `  \x1b[2m(${info})\x1b[0m` : ""}`);
    } else {
      console.log(`  \x1b[33m? ${pad}unknown\x1b[0m  \x1b[2m(couldn't verify — check manually)\x1b[0m`);
    }
  }
}

const opts = parseArgs(process.argv.slice(2));
const domains = expandDomains(opts);
if (domains.length === 0) {
  console.error("No valid domains to check.");
  process.exit(2);
}

const all = await mapLimit(domains, CONCURRENCY, checkDomain);
const results = opts.availableOnly ? all.filter(r => r.status === "available") : all;

if (opts.json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  printTable(results);
  const counts = all.reduce((acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc), {});
  console.log(`\n  ${counts.available ?? 0} available, ${counts.taken ?? 0} taken, ${counts.unknown ?? 0} unknown of ${all.length} checked`);
}
