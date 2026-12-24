#!/usr/bin/env node
// Grade a candidate business name on linguistic quality: is it built from
// words people actually say, or is it cheese? Reports the specific signals
// it found and never rejects — advisory only, the way trademark.js reports
// HIGH/MEDIUM and leaves the decision to a human.
//
// Unlike every other module here this one makes no network calls, so it has
// no "unknown" state. Grading is fully local and deterministic.

import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import process from "node:process";
import { toLetter } from "./grade-scale.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DATA_PATH = join(HERE, "..", "data", "word-frequency.txt");

export const EVERYDAY_MAX = 10_000;
export const UNCOMMON_MAX = 35_000;
export const RARE_MAX = 50_000;

// decompose enumerates every split into up to MAX_PARTS parts, roughly
// O(n^3); a label past this length is treated as a coinage without ever
// being decomposed. Real
// business names are far shorter than this, so no calibrated grade is
// affected — this only guards against a pasted paragraph hanging the CLI
// (a 5,000-char input previously took ~61s).
export const MAX_DECOMPOSE_LENGTH = 40;

const pathCache = new Map();

export function loadRanks(path = DATA_PATH) {
  if (pathCache.has(path)) return pathCache.get(path);
  const map = new Map();
  const lines = readFileSync(path, "utf8").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const word = lines[i].trim();
    if (word && !map.has(word)) map.set(word, i + 1);
  }
  pathCache.set(path, map);
  return map;
}

export function tier(rank) {
  if (rank == null) return "absent";
  if (rank <= EVERYDAY_MAX) return "everyday";
  if (rank <= UNCOMMON_MAX) return "uncommon";
  if (rank <= RARE_MAX) return "rare";
  return "absent";
}

// A split is a valid reading when every part is >=3 chars, at most one part
// is absent from the list, any absent part is >=4 chars and purely
// alphabetic, and every present part is everyday. Allowing one absent part
// is what makes "wellwend" readable as well + wend; requiring all parts
// present would send it to the coinage path and let the name this feature
// exists to catch escape clean. The alphabetic constraint on the absent part
// matters because the frequency list is lowercase alphabetic only — a
// digit- or punctuation-bearing run (e.g. "e24seven") can never be a real
// word, so it must not be allowed to consume the one-absent-part allowance.
const ABSENT_PART_RE = /^[a-z]+$/;

// Phrase names ("peace of mind", "make a name", "fall for it") need words
// shorter than the 3-char minimum. A linking word may sit anywhere but the
// head; only "it" and "up" may close a name. "a" in particular can't, since
// the vowel-salad -a coinages all end there. isValidReading adds the other
// half: a reading with a short word must be made entirely of real words.
const LINKING_WORDS = ["a", "an", "of", "on", "in", "to", "at", "by", "or", "up", "my", "it", "is", "us", "we", "me", "no"];
const CLOSING_WORDS = ["it", "up"];
export const MAX_PARTS = 4;
const MIN_PART_LENGTH = 3;

function partAllowed(part, isHead, isTail) {
  if (part.length >= MIN_PART_LENGTH) return true;
  if (isHead || !LINKING_WORDS.includes(part)) return false;
  return !isTail || CLOSING_WORDS.includes(part);
}

// Every way to cut label into 2..MAX_PARTS parts that pass partAllowed.
// Bounded by MAX_DECOMPOSE_LENGTH at the call site in grade().
function* splits(label, start = 0, parts = []) {
  for (let end = start + 1; end <= label.length; end++) {
    const part = label.slice(start, end);
    const isTail = end === label.length;
    if (!partAllowed(part, parts.length === 0, isTail)) continue;
    const next = [...parts, part];
    if (isTail) {
      if (next.length >= 2) yield next;
    } else if (next.length < MAX_PARTS) {
      yield* splits(label, end, next);
    }
  }
}

function isValidReading(parts, ranks) {
  // Part lengths are already enforced by splits() via partAllowed.
  const absent = parts.filter((p) => !ranks.has(p));
  if (absent.length > 1) return false;
  // A short linking word joins real words; it never props up a fragment.
  if (absent.length && parts.some((p) => p.length < MIN_PART_LENGTH)) return false;
  if (absent.some((p) => p.length < 4 || !ABSENT_PART_RE.test(p))) return false;
  // With an absent part in play, every real part must be everyday, so a rare
  // word can't anchor a junk split. Made only of real words, the split may
  // lean on ONE uncommon word: mail + chimp (14,359) is how anyone reads
  // "mailchimp", and rejecting it left mai + "lchimp" as the only reading.
  // Two uncommon parts look just like two coincidental fragments (venora as
  // ven + ora), and rare-tier parts stay out entirely (nurava as nur + ava).
  const present = parts.filter((p) => ranks.has(p)).map((p) => ranks.get(p));
  if (absent.length) return present.every((rank) => rank <= EVERYDAY_MAX);
  const nonEveryday = present.filter((rank) => rank > EVERYDAY_MAX);
  return nonEveryday.length <= 1 && nonEveryday.every((rank) => rank <= UNCOMMON_MAX);
}

function worstRank(parts, ranks) {
  return Math.max(...parts.map((p) => ranks.get(p) ?? Number.MAX_SAFE_INTEGER));
}

export function decompose(label, ranks = loadRanks()) {
  // Non-string input (null, undefined, booleans, NaN, numbers, ...) is
  // coinage, full stop — never coerced. Coercing via String(label) used to
  // turn sentinels into real dictionary hits (String(null) -> "null", which
  // is a genuine rank-25903 entry in the vendored frequency list), silently
  // reporting a bad input as a readable English word instead of flagging it.
  if (typeof label !== "string") return null;
  label = label.toLowerCase();
  const readings = [];
  if (ranks.has(label)) readings.push([label]);

  for (const parts of splits(label)) {
    if (isValidReading(parts, ranks)) readings.push(parts);
  }

  if (readings.length === 0) return null;
  // Ties go to fewest parts, then to the reading real words cover most:
  // proof + "ofvisit" over pro + "ofofvisit", event + "brite" over
  // eve + "ntbrite". Without the last key the split-index order decided it,
  // and the shortest real head always won.
  const absentChars = (parts) => parts.filter((p) => !ranks.has(p)).join("").length;
  readings.sort(
    (a, b) =>
      worstRank(a, ranks) - worstRank(b, ranks) ||
      a.length - b.length ||
      absentChars(a) - absentChars(b),
  );
  return readings[0];
}

// Word boundaries a caller can type: whitespace, hyphens and dashes,
// underscores. Other punctuation is stripped inside a word as it always was,
// so an apostrophe joins ("don't" -> "dont") rather than splits.
const WORD_SEPARATOR_RE = /[\s_\u2010-\u2015-]+/;

// The parts of a name typed as separate words ("Town Crier", "on-the-record").
// The search in decompose() exists to guess boundaries a squashed label has
// lost; when the caller typed them, they are the reading, and re-guessing
// them is how "Town Crier" became tow + "ncrier". So an everyday word is kept
// whole: decompose("notice") alone returns not + ice, and splitting a word
// that is already everyday can never improve its tier. Any other word is read
// the way it would be on its own (shotclock -> shot + clock, legwork -> leg +
// work), or kept whole when it has no reading. Returns null, so the squashed
// label is decomposed instead, for a single word, for more than MAX_PARTS
// parts (docs/naming-craft.md promises phrase names of up to four words), and
// for a run of one- and two-letter fragments: "i-i-i-i" or "a b c" is a
// stutter or initials, not a phrase, and must still reach the unanalyzable
// checks rather than pass as four everyday words.
function readTypedWords(words, ranks) {
  if (words.length < 2) return null;
  if (!words.some((w) => w.length >= MIN_PART_LENGTH)) return null;
  const parts = words.flatMap((word) =>
    ranks.get(word) <= EVERYDAY_MAX ? [word] : decompose(word, ranks) ?? [word],
  );
  return parts.length <= MAX_PARTS ? parts : null;
}

// "cure" is the odd one out here: unlike the Latin stems, it is itself a
// common English word (rank 2,421). That is fine, because the real-word gate
// at the call site suppresses the signal whenever the label is attested — and
// all three corpus words starting with "cure" (cure, cured, cures) are. So it
// only ever fires on coinages built on it, which is the point: "curely"
// scored B+ before this, indistinguishable from feedly or bitly, when its
// cheesiness comes from the health root and not the -ly.
const CLICHE_ROOTS = ["cura", "cure", "vita", "medi", "sana", "salu", "vive", "reme"];
const GENERIC_WORDS = ["well", "care", "health"];
// Words any business in any industry could bolt onto a name. They are
// common, so before this signal "bestservice" and "homewatchpro" graded A-
// alongside headspace and robinhood. Common is the floor, not the goal.
const FILLER_WORDS = [
  "best", "pro", "service", "services", "solution", "solutions", "smart",
  "plus", "express", "group", "global", "digital", "tech", "systems",
  "network", "connect", "online", "direct", "central",
];
const STARTUP_SUFFIXES = ["ify", "ly", "io", "sy"];
const SPELLING_SWAPS = [["k", "c"], ["z", "s"], ["x", "z"], ["y", "i"]];

export const POINTS_FLOOR = 40;
const VOWELS = new Set(["a", "e", "i", "o", "u", "y"]);

// At or below this length, a vowel-salad coinage is far more likely to be a
// real brand than cheese, so the signal is scaled down. See the call site.
const VOWEL_SALAD_SHORT_MAX = 5;

// Below this length there isn't enough material left to trust a rank hit as
// a genuine word — see unanalyzableReason below. Only 1- and 2-char labels
// are this short; a rank hit on a 2-char string like "zo" (rank 16,145) is
// too coincidental to count as real analysis, but every 3-char word (e.g.
// "sky", "etsy" at 4) gets a real chance.
const MIN_LABEL_LENGTH = 3;

// A label the rest of the grader has nothing to say about. Two kinds of
// check, gated differently:
//  - Unconditional (checked regardless of what decompose found): the label
//    is empty, too long to run through decompose, or shorter than
//    MIN_LABEL_LENGTH.
//  - Conditional on decompose having found nothing at all (parts === null,
//    i.e. coinage): the label contains no letters, no vowels, or is one
//    character repeated. These three are facts ABOUT a failed
//    decomposition, so they must not fire when decompose actually found a
//    reading — "brrr" has no vowels but IS a real dictionary word (rank
//    39,504), so it decomposes to ["brrr"] (coinage === false) and correctly
//    carries no unanalyzable signal. Before this gate, these three checks
//    fired unconditionally and contradicted decompose's own verdict for
//    every real word they happened to match (2,366 corpus words, 1,656 of
//    them carrying a second signal stating a specific analytical fact —
//    e.g. "is rare (rank 39504)" — flatly inconsistent with "cannot be
//    analyzed at all").
//
// Without either kind of check, the label falls through every other signal
// and scores a perfect 100/A+ — see the call site for the "unanalyzable"
// signal this feeds. Deliberately does NOT try to catch keyboard mash like
// "asdfghjkl" or "qwertyuiop" — those have vowels and varied letters, and
// detecting them is out of scope for a linguistic grader.
//
// Accepted residual: "xyz" no longer fires unanalyzable, because "y" counts
// as a vowel here (VOWELS and the /[aeiouy]/ regex both treat it that way).
// That's deliberate — the same rule is what protects "nyx" (rank 46,840, a
// real brand name), plus "gym", "syn", and "lyft". "xyz" and "nyx" are
// structurally identical consonant-y-consonant strings and nothing here
// distinguishes them, so "xyz" scoring as an ordinary coinage instead of
// unanalyzable is the accepted cost of getting "nyx" (and "brrr"-style real
// words) right.
function unanalyzableReason(label, tooLong, coinage) {
  if (!label) {
    return "input is empty or has no letters/digits left after normalization";
  }
  if (tooLong) {
    return `input is ${label.length} characters, too long to analyze (limit is ${MAX_DECOMPOSE_LENGTH})`;
  }
  if (label.length < MIN_LABEL_LENGTH) {
    return `"${label}" is only ${label.length} character${label.length === 1 ? "" : "s"} long, too short to analyze`;
  }
  if (!coinage) return null;
  if (!/[a-z]/.test(label)) {
    return `"${label}" contains no letters`;
  }
  if (!/[aeiouy]/.test(label)) {
    return `"${label}" contains no vowels`;
  }
  if (new Set(label).size === 1) {
    return `"${label}" is a single character repeated ${label.length} times`;
  }
  return null;
}

// An invented word with a high vowel ratio ending in -a or -o: Nurava,
// Veridia, Calyra. Only ever applied to coinages.
function isVowelSalad(label) {
  if (label.length < 5) return false;
  if (!/[ao]$/.test(label)) return false;
  if (/[bcdfghjklmnpqrstvwxz]{3}/.test(label)) return false;
  const vowels = [...label].filter((c) => VOWELS.has(c)).length;
  return vowels / label.length >= 0.4;
}

// Is this a real word with one letter swapped? thryve -> thrive, xero -> zero.
// Gated two ways:
//  1. Suppress when the label itself is an everyday word (rank <=
//     EVERYDAY_MAX) — this protects genuine common words (box, mark, sky,
//     make, lake, zip, zone, key, frank). This gate is load-bearing on its
//     own, not redundant with gate 2: without it, an everyday word whose
//     swap candidate happens to be even MORE common would still pass gate 2
//     and get wrongly flagged — fake -> face, alike -> alice, erik -> eric,
//     hyde -> hide, bryan -> brian, kat -> cat, ike -> ice, karl -> carl,
//     zack -> sack, tyres -> tires, viktor -> victor are all real examples
//     of this.
//  2. Additionally require the swap candidate to be MORE common than the
//     label (candidate rank < label rank; a label absent from the list
//     counts as infinitely rare, Number.MAX_SAFE_INTEGER). "Altered
//     spelling" only makes sense when the form it's altered *from* is the
//     more standard one — realizing (10,013) -> realising (23,747) fails
//     this, correctly, because the candidate is rarer, even though
//     realizing itself isn't "everyday" by gate 1's threshold.
//
// Measured against the 46,717 pure-alphabetic entries in the vendored
// frequency list (every count and rate below uses that same denominator, so
// they're directly comparable):
//   ungated (no suppression at all):  836/46,717 = 1.79%
//   gate 1 alone (the previous gate): 615/46,717 = 1.32%
//   both gates (current):             378/46,717 = 0.81%
// Both gates together beat either alone, but 378 real words is not "solved"
// — three residual classes remain, worst first:
//   - Given names in bulk, dozens of them: sonya, syd, ryder, myra,
//     kristina, erika, robyn, lukas, oskar, jakob, klara, markus, sergey,
//     luka, zak, and more — a legitimate name outranked only because some
//     unrelated name happens to be more common.
//   - Semantically unrelated pairs where the "altered spelling" claim is
//     simply false, not just imprecise: rake -> race, zap -> sap, zane ->
//     sane, kraft -> craft, zing -> sing, dye -> die, zee -> see, perky ->
//     percy. These are two different words that happen to be one
//     letter-swap apart, not spelling variants of each other.
//   - One clean inversion worth calling out on its own: yeast (rank 19,132,
//     an everyday-adjacent word) -> "ieast" (rank 17,326), which is not an
//     English word at all — a transcription artifact that only outranks
//     "yeast" by coincidence.
// The mildest three, kept from the original design: spikes -> spices,
// sonya -> sonia (also a given name, see above), tyre -> tire, where the
// candidate genuinely is the more standard spelling. Telling any of these
// apart from a real altered spelling would need curated word pairs, not
// just a frequency-rank comparison, which is out of scope here — the rule
// stays because it still beats the alternatives, not because 0.81% is clean.
function alteredSpelling(label, ranks) {
  const rank = ranks.get(label);
  if (rank != null && rank <= EVERYDAY_MAX) return null;
  const labelRank = rank ?? Number.MAX_SAFE_INTEGER;
  for (const [from, to] of SPELLING_SWAPS) {
    for (let i = 0; i < label.length; i++) {
      if (label[i] !== from) continue;
      const candidate = label.slice(0, i) + to + label.slice(i + 1);
      const candidateRank = ranks.get(candidate);
      if (candidateRank != null && candidateRank < labelRank) return candidate;
    }
  }
  return null;
}

// String(value) is not actually safe for arbitrary input: it throws for
// Object.create(null) (no toString to call) and for any object whose own
// toString throws. grade() must never reject, so this never lets that
// exception escape. The fallback is a literal string, not
// Object.prototype.toString.call(value) — that re-enters user code via
// value[Symbol.toStringTag] and can itself throw from inside this catch
// block (a Proxy with a throwing get trap, or a plain object with a
// throwing Symbol.toStringTag getter, both escape grade() that way).
// Nothing user-controlled runs in the fallback path.
function safeString(value) {
  try {
    return String(value);
  } catch {
    return "[unrepresentable input]";
  }
}

export function grade(name, ranks = loadRanks()) {
  // A non-string name (null, undefined, booleans, numbers, ...) is treated
  // as an empty label, not coerced with String(). Coercing used to defeat
  // decompose's own type guard by the time it got there: String(null) is
  // "null", a genuine rank-25903 entry in the vendored frequency list, so
  // grade(null) would score a null input as a readable English word instead
  // of flagging it. Keeping label empty for non-strings means it can never
  // be analyzed as a word — parts stays null and no word-derived signal
  // (rare-component, cliche-root, altered-spelling, ...) can fire.
  //
  // The label is the squashed form a domain would use, and every label-level
  // signal below runs on it. Only the parts come from the typed words.
  const words = typeof name === "string"
    ? name.toLowerCase().split(WORD_SEPARATOR_RE).map((w) => w.replace(/[^a-z0-9]/g, "")).filter(Boolean)
    : [];
  const label = words.join("");
  // decompose's split search is ~O(n^3); skip it past MAX_DECOMPOSE_LENGTH
  // and treat the label as a coinage instead of letting a pasted paragraph
  // hang the process (a 5,000-char input took ~61s before this bound).
  // Scoring still runs and a grade is still returned.
  const tooLong = label.length > MAX_DECOMPOSE_LENGTH;
  const parts = label && !tooLong
    ? readTypedWords(words, ranks) ?? decompose(label, ranks)
    : null;
  const coinage = parts === null;
  const signals = [];
  const add = (code, severity, detail) => signals.push({ code, severity, detail });

  // An input the grader cannot meaningfully analyze — empty after
  // normalization, too long to run through decompose, too short, all
  // digits, vowel-free, or one character repeated — used to fall through
  // to the coinage branch with no signal ever firing, topping out at
  // 100/A+: an unanalyzable input looked like a perfect name (and the
  // string "123" graded opposite to the number 123, since only the former
  // survives normalization into a non-empty label). severity 60 puts a
  // bare unanalyzable input at the 40/F floor, which is the honest answer:
  // not a good name, and we can say why. Other signals may still fire
  // alongside it (a 41-char label starting with "cura" also trips
  // cliche-root); the floor absorbs that.
  const unanalyzable = unanalyzableReason(label, tooLong, coinage);
  if (unanalyzable) add("unanalyzable", 60, unanalyzable);

  if (!coinage) {
    // Each distinct word is charged once: "gavel to gavel" asks the listener
    // to know one uncommon word, not two. A squashed reading can never repeat
    // a non-everyday part (it allows one absent or one uncommon part at
    // most), so this only ever changes a typed phrase.
    for (const part of new Set(parts)) {
      const rank = ranks.get(part) ?? null;
      const band = tier(rank);
      if (band === "absent") {
        add("rare-component", 25, `"${part}" is absent from the top 50k spoken words`);
      } else if (band === "rare") {
        add("rare-component", 18, `"${part}" is rare (rank ${rank})`);
      } else if (band === "uncommon") {
        add("uncommon-component", 8, `"${part}" is uncommon (rank ${rank})`);
      }
    }
    if (parts.length > 1 && !ranks.has(label)) {
      add("unattested-compound", 10, `"${label}" is not an attested English word`);
    }
    const generic = GENERIC_WORDS.find((g) => parts.includes(g));
    if (generic) {
      add("generic-domain-word", 8, `"${generic}" is a generic health-domain component`);
    }
    // Gated off attested words: "progress" reads as pro + "gress" but is a
    // real word, not a name with filler attached.
    if (parts.length > 1 && !ranks.has(label)) {
      for (const filler of new Set(parts.filter((p) => FILLER_WORDS.includes(p)))) {
        add("filler-word", 12, `"${filler}" is generic business filler that says nothing about this product`);
      }
    }
  } else if (isVowelSalad(label)) {
    // Weighted by length, because length is what separates the two populations
    // this pattern catches. Measured over 48 real brands and 28 cheese names:
    // the pattern fires on 79% of cheese but also 21% of real brands, so it is
    // informative but not decisive. Among the names it fires on, though, 6 of
    // 10 real brands are <=5 characters (figma, canva, asana, vimeo, venmo,
    // monzo) against 1 of 22 cheese names (orvia). A short -a/-o coinage reads
    // as a modern brand; a longer one reads as pharmaceutical filler
    // (veridia, selvara, curalia). So a short one gets a nudge and a long one
    // gets the full deduction -- a signal wrong 1-in-5 times on good names
    // should not on its own carry a name from A+ down to C.
    // The ending matters too, and less obviously. Of the names this pattern
    // fires on, -a endings are 77% cheese but -o endings only 50% -- a coin
    // flip. The mechanism is plausible: -a evokes pharmaceutical Latin
    // (veridia, curalia, selvara), while -o is just as often an ordinary short
    // brand (vimeo, venmo, twilio, duolingo). Every -o cheese name in the
    // sample also carried a Latin health root, so it stays condemned by
    // cliche-root rather than by this signal.
    //
    // Caveat for whoever tunes this next: the sample is 48 real brands and 28
    // cheese names, hand-picked. The direction is clear; the exact weights are
    // not precision instruments.
    const short = label.length <= VOWEL_SALAD_SHORT_MAX;
    const endsA = label.endsWith("a");
    const severity = short ? 8 : endsA ? 25 : 12;
    const qualifier = short
      ? ", though short enough to read as a brand"
      : endsA
        ? ""
        : ", though the -o ending is as common in real brands as in filler";
    add(
      "vowel-salad",
      severity,
      `"${label}" is an invented word in the vowel-heavy -${label.slice(-1)} pattern${qualifier}`,
    );
  }

  // Gated like startup-suffix and altered-spelling: if the label is itself
  // an attested word, the root is just how the word starts, not a
  // cliche-root coinage. Without this gate, 65 ordinary corpus words trip
  // it (remember, medical, medicine, media, medium, vital, salute, ...).
  const root = !ranks.has(label) && CLICHE_ROOTS.find((r) => label.startsWith(r));
  if (root) add("cliche-root", 25, `"${root}-" is a generic health-domain root`);

  const original = alteredSpelling(label, ranks);
  if (original) add("altered-spelling", 22, `"${label}" is an altered spelling of "${original}"`);

  // "-io" is the one suffix in the list that ends in a vowel vowel-salad also
  // keys on, so a name like "twilio" was charged twice for the same two
  // letters -- once as a vowel-heavy coinage and once as a startup suffix.
  // Two signals may both fire on a name, but not on the same feature of it.
  const saladFired = signals.some((s) => s.code === "vowel-salad");
  const suffix = STARTUP_SUFFIXES.find(
    (s) => label.endsWith(s) && !ranks.has(label) && !(saladFired && /[ao]$/.test(s)),
  );
  if (suffix) add("startup-suffix", 12, `terminal "-${suffix}" on a non-word stem`);

  const deducted = signals.reduce((sum, s) => sum + s.severity, 0);
  const points = Math.max(POINTS_FLOOR, 100 - deducted);

  return {
    name: words.join(" ") || safeString(name),
    grade: toLetter(points),
    points,
    parts,
    coinage,
    signals,
    evidence: signals.map((s) => s.detail),
  };
}

function usage() {
  console.log(`Usage: node src/quality.js <name...> [options]

Grades candidate names on linguistic quality. Advisory only — nothing is
rejected. Grades use the same letter scale as report.js.

Options:
  --json       Output JSON instead of a table
  -h, --help   Show this help`);
}

function gradeColor(letter) {
  if (letter.startsWith("A")) return "\x1b[32m";
  if (letter.startsWith("B")) return "\x1b[36m";
  if (letter.startsWith("C")) return "\x1b[33m";
  return "\x1b[31m";
}

function printTable(results) {
  const width = Math.max(...results.map((r) => r.name.length), 6) + 2;
  for (const r of results) {
    console.log(`  ${gradeColor(r.grade)}${r.grade.padEnd(3)}\x1b[0m ${r.name.padEnd(width)}\x1b[2m${r.points} pts\x1b[0m`);
    for (const line of r.evidence) console.log(`      \x1b[2m- ${line}\x1b[0m`);
    if (!r.evidence.length) console.log("      \x1b[2m- no quality signals found\x1b[0m");
  }
}

// Unlike check.js, which runs its CLI unconditionally at module top level,
// quality.js must stay importable without side effects so the test file can
// load it. Hence the entry guard. pathToFileURL rather than string-building
// a file:// URL, so paths with spaces or symlinks still match.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
    usage();
    process.exit(argv.length === 0 ? 2 : 0);
  }
  let json = false;
  const names = [];
  for (const arg of argv) {
    if (arg === "--json") {
      json = true;
    } else if (arg.startsWith("--")) {
      console.error(`Unknown option: ${arg}`);
      process.exit(2);
    } else {
      names.push(arg);
    }
  }
  const results = names.map((n) => grade(n));
  if (json) console.log(JSON.stringify(results, null, 2));
  else printTable(results);
}
