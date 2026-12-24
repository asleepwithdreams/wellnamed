// whois fallback for check.js. Used when RDAP can't answer: rdap.org has no
// RDAP service for some ccTLDs (.io and .co today), and RDAP servers sometimes
// refuse or fail. whois still reaches those registries.
//
// Runs the system `whois` binary with execFile (no shell), a timeout, and
// only after the name passes a strict LDH check, so nothing user-supplied
// can become a flag or a shell command.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const WHOIS_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 1 << 20;

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const TLD = "(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})";
const DOMAIN_RE = new RegExp(`^(?:${LABEL}\\.)+${TLD}$`);

// Lowercase letters, digits and inner hyphens only, at least two labels, and
// never a leading "-" (which whois would read as an option).
export function isValidDomain(domain) {
  return typeof domain === "string" && domain.length <= 253 && DOMAIN_RE.test(domain);
}

// macOS whois asks IANA first and prints IANA's referral block for the TLD
// ahead of the registry's answer. That block carries the TLD's own
// `created:` date (e.g. 1997-09-16 for .io), so it must be cut away before
// looking for registration evidence. Output without the header (Linux whois)
// is returned unchanged.
function stripIanaReferral(text) {
  const lines = text.split(/\r?\n/);
  const first = lines.find(l => l.trim());
  if (!first || !/^%\s*IANA WHOIS server/i.test(first.trim())) return text;
  const end = lines.findIndex(l => /^source:\s*IANA\s*$/i.test(l.trim()));
  return end === -1 ? "" : lines.slice(end + 1).join("\n");
}

const NOT_FOUND_RE = new RegExp(
  [
    "\\bno match for\\b",           // Verisign (.com, .net)
    "\\bnot found\\b",              // nic.io, nic.ai, PIR, registry.co ("DOMAIN NOT FOUND")
    "\\bdoes not exist\\b",         // registry.co
    "\\bno data found\\b",
    "\\bno entries found\\b",
    "\\bno object found\\b",
    "^\\s*status:\\s*(?:free|available)\\s*$",
    "\\bis available for registration\\b",
  ].join("|"),
  "im",
);

// Registration evidence must come from the registry's own field names, never
// a bare "created" (see stripIanaReferral).
const TAKEN_RE = /^\s*(?:Creation Date|Registered On|Registration Time|(?:Sponsoring )?Registrar):[ \t]*\S/im;
const RATE_LIMIT_RE = /\b(?:rate limit|limit exceeded|quota exceeded|too many (?:requests|queries)|try again later)\b/i;

function field(text, names) {
  for (const name of names) {
    const m = text.match(new RegExp(`^\\s*${name}:[ \\t]*(\\S.*?)\\s*$`, "im"));
    if (m) return m[1];
  }
  return null;
}

function isoDate(value) {
  const m = value?.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

// Classifies raw whois output as available / taken / unknown. `reason` says
// why an answer is unknown.
export function parseWhois(text) {
  const unknown = reason => ({ status: "unknown", registrar: null, expires: null, reason });
  const registry = stripIanaReferral(String(text ?? "")).trim();
  if (!registry) return unknown("no registry answer (only IANA's referral; this TLD may not run a public whois server)");

  const taken = TAKEN_RE.test(registry);
  const notFound = NOT_FOUND_RE.test(registry);
  if (taken && notFound) return unknown("whois answers contradict each other (both registered and not found)");
  if (taken) {
    return {
      status: "taken",
      registrar: field(registry, ["Registrar", "Sponsoring Registrar"]),
      expires: isoDate(field(registry, ["Registry Expiry Date", "Registrar Registration Expiration Date", "Expiry Date", "Expiration Date"])),
      reason: null,
    };
  }
  if (RATE_LIMIT_RE.test(registry)) return unknown("whois rate limited");
  if (notFound) return { status: "available", registrar: null, expires: null, reason: null };
  return unknown("unrecognized whois answer");
}

const execFileAsync = promisify(execFile);

// `exec` is injectable so tests can check the call without running whois.
export async function whoisLookup(domain, { exec = execFileAsync, timeoutMs = WHOIS_TIMEOUT_MS } = {}) {
  const unknown = reason => ({ status: "unknown", registrar: null, expires: null, reason });
  if (!isValidDomain(domain)) return unknown(`invalid domain name for whois: ${JSON.stringify(domain)}`);

  let stdout;
  try {
    ({ stdout } = await exec("whois", ["--", domain], {
      timeout: timeoutMs,
      maxBuffer: MAX_OUTPUT_BYTES,
      encoding: "utf8",
      windowsHide: true,
    }));
  } catch (err) {
    if (err.code === "ENOENT") return unknown("whois command not installed");
    if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return unknown("whois output too large");
    if (err.killed || err.signal) return unknown(`whois timed out after ${timeoutMs / 1000}s`);
    // Some whois clients exit non-zero yet still print the registry's answer.
    stdout = err.stdout;
    if (!stdout) return unknown(`whois failed: ${err.message}`);
  }
  return parseWhois(stdout);
}
