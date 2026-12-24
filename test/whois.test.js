import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWhois, isValidDomain, whoisLookup } from "../src/whois.js";

// Fixtures are trimmed from real macOS `whois` output captured 2026-11-14.
// macOS whois asks IANA first and prints IANA's referral block for the TLD
// before the registry's answer. That block has its own `created:` line (the
// date the TLD was delegated), which must never be read as the domain's.
const IANA_IO = `% IANA WHOIS server
% for more information on IANA, visit http://www.iana.org
% This query returned 1 object

refer:        whois.nic.io

domain:       IO

organisation: Internet Computer Bureau Limited

nserver:      A0.NIC.IO 2a01:8840:9e:0:0:0:0:17 65.22.160.17

whois:        whois.nic.io

status:       ACTIVE
remarks:      Registration information: http://www.nic.io/

created:      1997-09-16
changed:      2026-11-03
source:       IANA
`;

const IO_NOT_FOUND = `${IANA_IO}
# whois.nic.io

Domain not found.
>>> Last update of WHOIS database: 2026-11-15T08:33:53Z <<<
`;

const AI_NOT_FOUND = `% IANA WHOIS server
% This query returned 1 object

refer:        whois.nic.ai

domain:       AI

whois:        whois.nic.ai

status:       ACTIVE

created:      1995-02-16
changed:      2026-10-30
source:       IANA

# whois.nic.ai

Domain not found.
>>> Last update of WHOIS database: 2026-11-15T08:33:54Z <<<
`;

const CO_NOT_FOUND = `% IANA WHOIS server
% This query returned 1 object

refer:        whois.registry.co

domain:       CO

whois:        whois.registry.co

status:       ACTIVE

created:      1991-12-24
changed:      2026-02-17
source:       IANA

# whois.registry.co

The queried object does not exist: DOMAIN NOT FOUND

>>> Last update of WHOIS database: 2026-11-15T08:33:54.0Z <<<
`;

// .app and .dev (Google Registry) publish no port-43 whois server, so all
// macOS whois can print is IANA's block with a blank `whois:` line.
const APP_IANA_ONLY = `% IANA WHOIS server
% This query returned 1 object

refer:

domain:       APP

organisation: Charleston Road Registry Inc.

whois:

status:       ACTIVE
remarks:      Registration information: https://www.registry.google

created:      2015-06-25
changed:      2025-04-11
source:       IANA
`;

const ORG_TAKEN = `% IANA WHOIS server
% This query returned 1 object

refer:        whois.publicinterestregistry.org

domain:       ORG

whois:        whois.publicinterestregistry.org

status:       ACTIVE

created:      1985-01-01
changed:      2026-11-13
source:       IANA

# whois.publicinterestregistry.org

Domain Name: keepyouposted.org
Registry Domain ID: REDACTED
Registrar WHOIS Server: http://whois.yoursrs.com
Registrar URL: http://www.realtimeregister.com
Updated Date: 2026-08-12T03:45:04Z
Creation Date: 2015-06-15T07:52:40Z
Registry Expiry Date: 2027-06-15T07:52:40Z
Registrar: Realtime Register B.V.
Registrar IANA ID: 839
Domain Status: ok https://icann.org/epp#ok
`;

// Verisign indents its fields; the registrar's own whois follows.
const COM_TAKEN = `% IANA WHOIS server
% This query returned 1 object

refer:        whois.verisign-grs.com

domain:       COM

whois:        whois.verisign-grs.com

status:       ACTIVE

created:      1985-01-01
changed:      2026-03-10
source:       IANA

# whois.verisign-grs.com

   Domain Name: CIVOLIO.COM
   Registry Domain ID: 3139950252_DOMAIN_COM-VRSN
   Registrar WHOIS Server: whois.cloudflare.com
   Updated Date: 2026-09-06T21:15:54Z
   Creation Date: 2026-09-06T21:15:53Z
   Registry Expiry Date: 2027-09-06T21:15:53Z
   Registrar: Cloudflare, Inc.
   Domain Status: clientTransferProhibited https://icann.org/epp#clientTransferProhibited

# whois.cloudflare.com

Domain Name: CIVOLIO.COM
Creation Date: 2026-09-06T21:15:53Z
Registrar Registration Expiration Date: 2027-09-06T21:15:53Z
Registrar: Cloudflare, Inc.
`;

test("registry not-found phrases mean available, despite IANA's created: line", () => {
  for (const [label, text] of [[".io", IO_NOT_FOUND], [".ai", AI_NOT_FOUND], [".co", CO_NOT_FOUND]]) {
    const r = parseWhois(text);
    assert.equal(r.status, "available", `${label}: ${JSON.stringify(r)}`);
    assert.equal(r.registrar, null, label);
  }
});

test("an IANA referral block alone is unknown, not taken", () => {
  // The bug to guard against: matching any "created" line would call every
  // unregistered .io taken, because IANA's block says created: 1997-09-16.
  const ianaOnly = parseWhois(IANA_IO);
  assert.equal(ianaOnly.status, "unknown");
  assert.match(ianaOnly.reason, /no registry answer/);

  const app = parseWhois(APP_IANA_ONLY);
  assert.equal(app.status, "unknown");
  assert.match(app.reason, /no registry answer/);
});

test("a registry Creation Date / Registrar line means taken", () => {
  const org = parseWhois(ORG_TAKEN);
  assert.equal(org.status, "taken");
  assert.equal(org.registrar, "Realtime Register B.V.");
  assert.equal(org.expires, "2027-06-15");

  const com = parseWhois(COM_TAKEN);
  assert.equal(com.status, "taken");
  assert.equal(com.registrar, "Cloudflare, Inc.");
  assert.equal(com.expires, "2027-09-06");
});

test("output without an IANA header (e.g. Linux whois) parses the same", () => {
  const linuxNotFound = "Domain not found.\n>>> Last update of WHOIS database: 2026-11-15T08:33:53Z <<<\n";
  assert.equal(parseWhois(linuxNotFound).status, "available");
  const verisignNoMatch = 'No match for "KEEPYOUPOSTED-NOPE.COM".\n>>> Last update of whois database: 2026-11-15T08:35:00Z <<<\n';
  assert.equal(parseWhois(verisignNoMatch).status, "available");
  const linuxTaken = ORG_TAKEN.slice(ORG_TAKEN.indexOf("# whois.publicinterestregistry.org"));
  assert.equal(parseWhois(linuxTaken).status, "taken");
});

test("rate-limit, empty, and contradictory answers stay unknown", () => {
  assert.equal(parseWhois("").status, "unknown");
  assert.equal(parseWhois("Query rate limit exceeded. Try again later.\n").status, "unknown");
  assert.equal(parseWhois("Some registry banner with nothing useful in it.\n").status, "unknown");
  const both = "Domain not found.\nCreation Date: 2015-06-15T07:52:40Z\nRegistrar: Example\n";
  const r = parseWhois(both);
  assert.equal(r.status, "unknown");
  assert.match(r.reason, /contradict/);
});

test("isValidDomain only admits plain LDH domain names", () => {
  for (const ok of ["keepyouposted.io", "bright-forge.com", "a.co", "civolio.org", "x1.dev", "example.xn--p1ai"]) {
    assert.equal(isValidDomain(ok), true, ok);
  }
  for (const bad of [
    "-h", "--version", "-keepyouposted.io", "keepyouposted-.io", "keepyouposted", ".io",
    "keep you.io", "keepyouposted.io;rm -rf ~", "$(id).io", "keep`id`.io", "a..io",
    "keepyouposted.io\n", "KEEP.IO", "a".repeat(64) + ".com", "x.c0m", "", null, undefined, 42,
  ]) {
    assert.equal(isValidDomain(bad), false, JSON.stringify(bad));
  }
});

test("whoisLookup refuses invalid names without running whois", async () => {
  let ran = false;
  const fakeExec = () => { ran = true; return Promise.resolve({ stdout: "" }); };
  const r = await whoisLookup("-h", { exec: fakeExec });
  assert.equal(ran, false);
  assert.equal(r.status, "unknown");
  assert.match(r.reason, /invalid domain/);
});

test("whoisLookup runs whois with -- and the domain, and parses stdout", async () => {
  const calls = [];
  const fakeExec = (file, args, opts) => {
    calls.push({ file, args, opts });
    return Promise.resolve({ stdout: IO_NOT_FOUND });
  };
  const r = await whoisLookup("keepyouposted.io", { exec: fakeExec });
  assert.equal(r.status, "available");
  assert.deepEqual(calls.map(c => [c.file, c.args]), [["whois", ["--", "keepyouposted.io"]]]);
  assert.ok(calls[0].opts.timeout > 0, "must set a timeout");
  assert.notEqual(calls[0].opts.shell, true, "must not use a shell");
});

test("whoisLookup reports a missing whois binary and timeouts as unknown", async () => {
  const missing = Object.assign(new Error("spawn whois ENOENT"), { code: "ENOENT" });
  const r1 = await whoisLookup("keepyouposted.io", { exec: () => Promise.reject(missing) });
  assert.equal(r1.status, "unknown");
  assert.match(r1.reason, /not installed/);

  const timedOut = Object.assign(new Error("Command failed"), { killed: true, signal: "SIGTERM", stdout: "" });
  const r2 = await whoisLookup("keepyouposted.io", { exec: () => Promise.reject(timedOut) });
  assert.equal(r2.status, "unknown");
  assert.match(r2.reason, /timed out/);

  // A non-zero exit that still printed a registry answer is still usable.
  const nonZero = Object.assign(new Error("Command failed"), { code: 1, stdout: IO_NOT_FOUND });
  const r3 = await whoisLookup("keepyouposted.io", { exec: () => Promise.reject(nonZero) });
  assert.equal(r3.status, "available");
});
