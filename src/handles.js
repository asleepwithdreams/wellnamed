#!/usr/bin/env node
// Check username/handle availability across platforms that answer honestly
// without authentication. Platforms with login walls or bot detection
// (X/Twitter, Instagram, TikTok, Facebook, LinkedIn) are reported as
// "manual" with a direct URL — a scripted yes/no there would be unreliable.
//
// Usage:
//   node src/handles.js porchlight
//   node src/handles.js "porch light" fieldnote --json

import process from "node:process";

const TIMEOUT_MS = 10_000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// kind "status404": GET the URL; 404 = free, 200 = taken.
// kind "custom": bespoke logic below.
// kind "manual": never probed, just emit the URL to check by hand.
const PLATFORMS = [
  { id: "github", label: "GitHub", url: u => `https://github.com/${u}`, kind: "status404" },
  { id: "npm", label: "npm", url: u => `https://registry.npmjs.org/${u}`, kind: "status404" },
  { id: "pypi", label: "PyPI", url: u => `https://pypi.org/pypi/${u}/json`, kind: "status404" },
  { id: "youtube", label: "YouTube", url: u => `https://www.youtube.com/@${u}`, kind: "status404" },
  { id: "bluesky", label: "Bluesky", url: u => `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${u}.bsky.social`, kind: "custom" },
  { id: "mastodon", label: "Mastodon (.social)", url: u => `https://mastodon.social/api/v1/accounts/lookup?acct=${u}`, kind: "custom" },
  { id: "reddit", label: "Reddit", url: u => `https://www.reddit.com/user/${u}/`, kind: "manual" },
  { id: "x", label: "X / Twitter", url: u => `https://x.com/${u}`, kind: "manual" },
  { id: "instagram", label: "Instagram", url: u => `https://www.instagram.com/${u}/`, kind: "manual" },
  { id: "tiktok", label: "TikTok", url: u => `https://www.tiktok.com/@${u}`, kind: "manual" },
  { id: "facebook", label: "Facebook", url: u => `https://www.facebook.com/${u}`, kind: "manual" },
  { id: "linkedin", label: "LinkedIn", url: u => `https://www.linkedin.com/company/${u}`, kind: "manual" },
];

function usage() {
  console.log(`Usage: node src/handles.js <name...> [options]

Checks handle availability on platforms that answer reliably (GitHub, npm,
PyPI, YouTube, Bluesky, Mastodon) and lists manual-check URLs for login-walled
or bot-blocking ones (Reddit, X, Instagram, TikTok, Facebook, LinkedIn).

Options:
  --json      Output JSON instead of a table
  -h, --help  Show this help`);
}

function toHandle(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

async function get(url, accept = "*/*") {
  return fetch(url, {
    redirect: "follow",
    headers: { "user-agent": UA, accept },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

async function checkPlatform(platform, handle) {
  const url = platform.url(handle);
  const base = { platform: platform.id, label: platform.label, url: platform.kind === "manual" ? url : url.replace(/^https:\/\/(registry\.npmjs\.org|pypi\.org\/pypi|public\.api\.bsky\.app.*|mastodon\.social.*|www\.reddit\.com.*)$/, url) };
  if (platform.kind === "manual") return { ...base, status: "manual" };
  try {
    if (platform.kind === "status404") {
      const res = await get(url);
      if (res.status === 404) return { ...base, status: "available" };
      if (res.ok) return { ...base, status: "taken" };
      return { ...base, status: "unknown", detail: `HTTP ${res.status}` };
    }
    if (platform.id === "bluesky") {
      const res = await get(url, "application/json");
      if (res.ok) return { ...base, status: "taken" };
      const body = await res.json().catch(() => ({}));
      if (res.status === 400 && /unable to resolve/i.test(body.message ?? "")) return { ...base, status: "available" };
      return { ...base, status: "unknown", detail: `HTTP ${res.status}` };
    }
    if (platform.id === "mastodon") {
      const res = await get(url, "application/json");
      if (res.ok) return { ...base, status: "taken" };
      if (res.status === 404) return { ...base, status: "available" };
      return { ...base, status: "unknown", detail: `HTTP ${res.status}` };
    }
    return { ...base, status: "unknown", detail: "no checker" };
  } catch (err) {
    return { ...base, status: "unknown", detail: err.cause?.message ?? err.message };
  }
}

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help") || args.filter(a => !a.startsWith("--")).length === 0) {
  usage();
  process.exit(args.length ? 0 : 2);
}
const json = args.includes("--json");
const names = args.filter(a => !a.startsWith("--"));

const out = [];
for (const name of names) {
  const handle = toHandle(name);
  if (!handle) continue;
  const results = await Promise.all(PLATFORMS.map(p => checkPlatform(p, handle)));
  out.push({ name, handle, results });
}

if (json) {
  console.log(JSON.stringify(out, null, 2));
} else {
  const ICON = { available: "\x1b[32m✓ free\x1b[0m   ", taken: "\x1b[31m✗ taken\x1b[0m  ", unknown: "\x1b[33m? unknown\x1b[0m", manual: "\x1b[2m→ manual\x1b[0m " };
  for (const r of out) {
    console.log(`\n\x1b[1m@${r.handle}\x1b[0m${r.name !== r.handle ? `  \x1b[2m(from "${r.name}")\x1b[0m` : ""}`);
    for (const p of r.results) {
      const extra = p.status === "manual" ? `\x1b[2m${p.url}\x1b[0m` : (p.detail ? `\x1b[2m(${p.detail})\x1b[0m` : "");
      console.log(`  ${ICON[p.status]}  ${p.label.padEnd(20)}${extra}`);
    }
    const free = r.results.filter(p => p.status === "available").length;
    const taken = r.results.filter(p => p.status === "taken").length;
    console.log(`  \x1b[2m${free} free, ${taken} taken, ${r.results.filter(p => p.status === "unknown").length} unknown, ${r.results.filter(p => p.status === "manual").length} to check manually\x1b[0m`);
  }
}
