import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { loadRanks, tier, decompose, grade, POINTS_FLOOR } from "../src/quality.js";
import { toLetter, LETTER_POINTS } from "../src/grade-scale.js";

test("loadRanks maps words to 1-based ranks", () => {
  const ranks = loadRanks();
  assert.equal(ranks.get("well"), 59);
  assert.equal(ranks.get("work"), 151);
  assert.equal(ranks.get("leg"), 1271);
  assert.equal(ranks.get("legwork"), 32189);
});

test("wend is absent — the cutoff that makes the grader work", () => {
  assert.equal(loadRanks().get("wend"), undefined);
});

test("tier maps ranks to frequency bands", () => {
  assert.equal(tier(59), "everyday");
  assert.equal(tier(10000), "everyday");
  assert.equal(tier(10001), "uncommon");
  assert.equal(tier(32189), "uncommon");
  assert.equal(tier(35000), "uncommon");
  assert.equal(tier(35001), "rare");
  assert.equal(tier(50000), "rare");
  assert.equal(tier(50001), "absent");
  assert.equal(tier(null), "absent");
});

test("loadRanks honors the path parameter", () => {
  const fixturePath = join(tmpdir(), `wellnamed-fixture-${Date.now()}.txt`);
  try {
    writeFileSync(fixturePath, "apple\nbanana\ncherry\n");
    const fixtureRanks = loadRanks(fixturePath);
    assert.equal(fixtureRanks.get("apple"), 1, "fixture apple should rank 1");
    assert.equal(fixtureRanks.get("banana"), 2, "fixture banana should rank 2");
    assert.equal(fixtureRanks.get("cherry"), 3, "fixture cherry should rank 3");
    const defaultRanks = loadRanks();
    assert.equal(defaultRanks.get("well"), 59, "default well should rank 59");
    assert.notEqual(fixtureRanks.get("well"), defaultRanks.get("well"), "fixture and default should differ");
  } finally {
    unlinkSync(fixturePath);
  }
});

test("decompose splits compounds into their best reading", () => {
  const ranks = loadRanks();
  assert.deepEqual(decompose("legwork", ranks), ["leg", "work"]);
  assert.deepEqual(decompose("walkthrough", ranks), ["walk", "through"]);
  assert.deepEqual(decompose("housecall", ranks), ["house", "call"]);
});

test("decompose allows exactly one absent part — the wellwend case", () => {
  assert.deepEqual(decompose("wellwend", loadRanks()), ["well", "wend"]);
});

test("decompose rejects two absent parts — pins absent.length > 1, not > 2", () => {
  // Both "wend" and "kyth" are absent from the frequency list, so this
  // split has two absent parts. The at-most-one-absent rule must reject it
  // (-> null). A loosened mutant (absent.length > 2) would let it through
  // as ["wend", "kyth"], so this assertion is what catches that mutation —
  // the wellwend test above only pins the one-absent-part *allowance*, not
  // the boundary that shuts two-absent-parts back down.
  assert.equal(decompose("wendkyth", loadRanks()), null);
});

test("decompose accepts a split with a 3-char head and 3-char tail", () => {
  // hot + dog is the shortest legal head with the shortest legal tail (3
  // chars each). A split search whose length bound were off by one would
  // never consider it and decompose would wrongly return null.
  assert.deepEqual(
    decompose("hotdog", loadRanks()),
    ["hot", "dog"],
    "a 3-char tail must be a legal part, not one short of it",
  );
});

test("decompose considers genuine 3-part readings", () => {
  // now + got + ten is only reachable as a 3-part reading. This pins both
  // "3-part splits are considered at all" and the 3-char middle part.
  assert.deepEqual(
    decompose("nowgotten", loadRanks()),
    ["now", "got", "ten"],
    "3-part reading must be found; a missing or off-by-one split search would drop it",
  );
});

test("decompose returns the whole name when it is itself an everyday-adjacent word", () => {
  // "business" is in the list at rank 353 and is never split — the
  // whole-name reading (readings.push([label])) must be reachable and must
  // be able to win outright, not just participate as a fallback.
  assert.deepEqual(
    decompose("business", loadRanks()),
    ["business"],
    "whole-name reading path must fire for a label present in the list",
  );
});

test("decompose rejects upwork because its only split has two absent parts", () => {
  // "upwork" is 6 chars, so with a 3-char head the only split is
  // ["upw", "ork"]. ["up", "work"] is never generated at all — "up" is a
  // linking word, and linking words may never be the head. The one
  // split that IS generated is rejected because both "upw" and "ork" are
  // absent from the frequency list, violating the at-most-one-absent rule
  // — not because of any part-length guard.
  assert.equal(
    decompose("upwork", loadRanks()),
    null,
    "upwork's only generated split has two absent parts, violating the at-most-one-absent rule",
  );
});

test("decompose breaks worst-rank ties by fewest parts", () => {
  // ["something", "coffee"] and ["some", "thing", "coffee"] tie on
  // worst-rank (both bottleneck on the same word), so the 2-part reading
  // must win the fewest-parts tie-break over the 3-part one.
  assert.deepEqual(
    decompose("somethingcoffee", loadRanks()),
    ["something", "coffee"],
    "fewest-parts tie-break must prefer the 2-part reading over the tied 3-part reading",
  );
});

test("decompose is case-insensitive", () => {
  const ranks = loadRanks();
  assert.deepEqual(decompose("LEGWORK", ranks), ["leg", "work"]);
  assert.deepEqual(decompose("Legwork", ranks), ["leg", "work"]);
  assert.deepEqual(decompose("legWork", ranks), ["leg", "work"]);
});

test("decompose rejects a digit-bearing run masquerading as the absent part", () => {
  // Without the alphabetic constraint, "e24seven" (>=4 chars) could
  // consume the one-absent-part allowance and pair with "car", producing
  // nonsense. The frequency list is lowercase-alphabetic only, so no run
  // containing a digit can ever be a real word.
  assert.equal(decompose("care24seven", loadRanks()), null);
});

test("decompose treats non-string input as coinage, not a coercion target", () => {
  // A previous fix pass coerced with String(label), which never throws but
  // produces silent wrong answers: String(null) -> "null" is a genuine
  // rank-25903 entry in the vendored frequency list, String(undefined) ->
  // "undefined" splits as ["undefi","ned"] ("ned" is rank 5009), String(true)
  // -> "true" is rank 357, and String(NaN) -> "nan" is rank 7582. Each of
  // those would report a bad input as a readable English word instead of
  // flagging it. The fix is a type guard: any non-string input must return
  // null (coinage), never throw, and never be coerced into a lookup.
  assert.equal(decompose(null, loadRanks()), null);
  assert.equal(decompose(undefined, loadRanks()), null);
  assert.equal(decompose(true, loadRanks()), null);
  assert.equal(decompose(NaN, loadRanks()), null);

  // decompose(123) returning null used to be incidental rather than
  // meaningful: under the old String(label) coercion, "123" is exactly 3
  // characters, too short for any split to be generated, and "123" itself is not in the frequency list — it
  // returned null without ever exercising a non-string check, because there
  // wasn't one. Now, with the type guard in place, this same assertion
  // passes for the right reason: typeof 123 !== "string" is caught
  // immediately, before label ever reaches the split search.
  assert.equal(decompose(123, loadRanks()), null);

  // decompose(123456789) pins that the type guard itself is doing the work,
  // independent of any given label's length: it's long enough that the old
  // coercion path would have run the split search, but the guard now rejects
  // it up front, before the search ever runs, purely because typeof
  // 123456789 !== "string".
  assert.equal(decompose(123456789, loadRanks()), null);
});

test("decompose returns null for coinages", () => {
  const ranks = loadRanks();
  // The coinage verdicts below are a property of the vendored 50k list,
  // not a robust invariant. Margins are thin: zocdoc is held out only
  // because "zoc" is 3 chars, and curalis/veridia only because "cur"
  // (28,089) and "ver" (19,476) sit above the everyday cutoff. Swapping
  // the frequency list requires re-verifying these.
  for (const name of ["nurava", "curalis", "veridia", "thryve", "zocdoc", "etsy", "hulu", "xero"]) {
    assert.equal(decompose(name, ranks), null, `${name} should be a coinage`);
  }
});

test("decompose reads two real words as words even when one is uncommon", () => {
  // chimp (14,359) and caliber (11,039) are real words just past the everyday
  // cutoff. Requiring every present part to be everyday used to reject
  // mail + chimp outright, so the only surviving reading was the junk split
  // mai + "lchimp" (absent) and mailchimp graded D for a word that isn't in
  // it. caliberwatch had no reading at all and escaped to the coinage path
  // clean. A split made only of real words is a real reading; the everyday
  // guard exists to stop a rare word anchoring a split with an absent part.
  const ranks = loadRanks();
  assert.deepEqual(decompose("mailchimp", ranks), ["mail", "chimp"]);
  assert.deepEqual(decompose("caliberwatch", ranks), ["caliber", "watch"]);
});

test("among equally-ranked readings, decompose prefers the one real words cover most", () => {
  // proof + "ofvisit" and pro + "ofofvisit" both carry one absent part, so
  // they tie on worst rank, and the split-index order used to hand the win to
  // "pro" — which then tripped filler-word on a name with no "pro" in it.
  // Same for event + "brite" vs eve + "ntbrite". A listener reads the longest
  // real word they can find; the absent part should be as short as possible.
  assert.deepEqual(decompose("eventbrite", loadRanks()), ["event", "brite"]);
});

test("decompose reads a two-letter linking word in the middle of a phrase", () => {
  // "Bend a phrase" names are often X-of-Y. With every part required to be
  // 3+ characters, "proofofvisit" could only read as proof + "ofvisit"
  // (absent), graded D, and before the tie-break fix pro + "ofofvisit",
  // which also tripped filler-word. A short list of linking words may sit in
  // the middle of a three-part split; head and tail still need 3+ chars.
  const ranks = loadRanks();
  assert.deepEqual(decompose("proofofvisit", ranks), ["proof", "of", "visit"]);
  assert.deepEqual(decompose("peaceofmind", ranks), ["peace", "of", "mind"]);
  const r = grade("proofofvisit");
  assert.ok(!r.signals.some((s) => s.code === "filler-word"));
  assert.equal(r.points, 90);
});

test("decompose reads four-word phrase names", () => {
  // "Bend a phrase" produces names like these, and with a three-part cap
  // every one of them graded D or F and was cut from a shortlist.
  const ranks = loadRanks();
  assert.deepEqual(decompose("whileyouwereout", ranks), ["while", "you", "were", "out"]);
  assert.deepEqual(decompose("wishyouwerehere", ranks), ["wish", "you", "were", "here"]);
  assert.deepEqual(decompose("cleanbillofhealth", ranks), ["clean", "bill", "of", "health"]);
});

test("decompose reads short linking words inside a phrase and it/up closing one", () => {
  const ranks = loadRanks();
  assert.deepEqual(decompose("makeaname", ranks), ["make", "a", "name"]);
  assert.deepEqual(decompose("crossitoff", ranks), ["cross", "it", "off"]);
  assert.deepEqual(decompose("fallforit", ranks), ["fall", "for", "it"]);
  assert.deepEqual(decompose("seetoit", ranks), ["see", "to", "it"]);
});

test("a short word can only join real words, never prop up a fragment or end a coinage", () => {
  // Every reading that uses a 1-2 letter word must be made entirely of real
  // words. Without that, "solvara" could read as sol + var + a and pass as
  // an everyday phrase; "a" is also never allowed to close a name, which is
  // exactly where the vowel-salad -a coinages end.
  const ranks = loadRanks();
  assert.deepEqual(decompose("solvara", ranks), ["sol", "vara"]);
  for (const name of [
    "nurava", "veridia", "calyra", "venora", "clarova", "selvara", "curalis",
    "kalenton", "brevito", "zentin", "peloton", "lululemon", "canva", "asana",
  ]) {
    const parts = decompose(name, ranks);
    if (parts?.some((p) => p.length < 3)) {
      assert.ok(parts.every((p) => ranks.has(p)), `${name} read as ${parts} with a fragment`);
    }
    assert.ok(!parts || parts.at(-1) !== "a", `${name} must not end on "a": ${parts}`);
  }
});

test("a real-word split may lean on one uncommon word, not two", () => {
  // venora would otherwise read as ven (30,773) + ora (27,595) — subtitle
  // fragments, not words anyone hears in "venora" — and escape vowel-salad
  // at B-. Two uncommon parts look exactly like two coincidental fragments,
  // so, like the one-absent-part rule, a split gets one.
  assert.equal(decompose("venora", loadRanks()), null);
});

test("an all-real-word split still needs its parts in the uncommon tier or better", () => {
  // nur (42,330) is in the list but rare. If any present word were allowed,
  // nurava would read as nur + ava and stop being a vowel-salad coinage.
  assert.equal(decompose("nurava", loadRanks()), null);
});

test("grade reads a spaced or hyphenated phrase on the words the caller typed", () => {
  // grade() used to strip every space before decomposing, so the split search
  // re-cut phrase names where no listener would: "Town Crier" as tow +
  // "ncrier", "On the Record" as "onthere" + cord, each graded 65/D on a
  // rare-component for a fragment nobody says. The typed boundaries are the
  // reading.
  const phrases = {
    "Town Crier": ["town", "crier"],
    "On the Record": ["on", "the", "record"],
    "On Notice": ["on", "notice"],
    "In Good Time": ["in", "good", "time"],
    "One If By Land": ["one", "if", "by", "land"],
    "Gavel to Gavel": ["gavel", "to", "gavel"],
    "Gavel-to-Gavel": ["gavel", "to", "gavel"],
    // "notice" is everyday (1,188) yet decompose() alone reads it as not +
    // ice, so an everyday word the caller typed must never be re-split.
    "Fair Notice": ["fair", "notice"],
  };
  for (const [input, parts] of Object.entries(phrases)) {
    const r = grade(input);
    assert.deepEqual(r.parts, parts, `${input} should read as its typed words`);
    assert.ok(!r.evidence.some((e) => e.includes("absent")), `${input}: ${r.evidence}`);
  }
  assert.equal(grade("Town Crier").name, "town crier", "name keeps the typed word boundaries");
  // crier is genuinely rare (39,511) and gavel uncommon (12,174): the phrase
  // is graded on its real words, not waved through.
  assert.equal(grade("On the Record").points, 90);
  assert.equal(grade("Town Crier").points, 72);
  // One unfamiliar word heard twice is one cost to the listener, not two.
  const gavel = grade("Gavel to Gavel");
  assert.equal(gavel.signals.filter((s) => s.code === "uncommon-component").length, 1);
  assert.equal(gavel.points, 82);
});

test("a typed phrase still decomposes a word the list does not rank everyday", () => {
  // "Shotclock Notice": the typed word "shotclock" is absent, so it is read
  // the way the squashed name would be (shot + clock), and "legwork" (32,189,
  // uncommon) reads as leg + work exactly as it does on its own.
  assert.deepEqual(grade("Shotclock Notice").parts, ["shot", "clock", "notice"]);
  assert.deepEqual(grade("Legwork Labs").parts, ["leg", "work", "labs"]);
  // An apostrophe joins a word, it doesn't split one.
  assert.deepEqual(grade("Don't Panic").parts, ["dont", "panic"]);
});

test("a typed phrase grades the same as its squashed form whenever that form already split right", () => {
  // The fix changes which words a phrase is read as, nothing else: the
  // label-level signals still run on the squashed label a domain would use.
  for (const [spaced, squashed] of [
    ["Proof of Visit", "proofofvisit"],
    ["Peace of Mind", "peaceofmind"],
    ["Caliber Watch", "caliberwatch"],
    ["Best Service", "bestservice"],
    ["Well Wend", "wellwend"],
  ]) {
    const a = grade(spaced);
    const b = grade(squashed);
    assert.deepEqual(a.parts, b.parts, spaced);
    assert.equal(a.points, b.points, spaced);
    assert.deepEqual(a.signals, b.signals, spaced);
  }
});

test("a phrase past MAX_PARTS words falls back to the squashed reading", () => {
  // docs/naming-craft.md promises phrase names of up to four words. Past
  // that the typed words are not used as parts; the squashed label is
  // decomposed as before, and the guide tells the caller to judge it.
  const r = grade("One If By Land Two");
  assert.deepEqual(r.parts, decompose("oneifbylandtwo", loadRanks()));
  assert.ok(r.parts.length <= 4);
});

test("typed fragments with no 3-letter word are not a phrase and still floor as unanalyzable", () => {
  // Without this, "i-i-i-i" read as four everyday words and scored 90/A-,
  // where the squashed "iiii" is one character repeated: 40/F.
  for (const value of ["i-i-i-i", "a a a a"]) {
    const r = grade(value);
    assert.equal(r.points, 40, `${value} should floor at 40, got ${r.points}`);
    assert.ok(r.signals.some((s) => s.code === "unanalyzable"), value);
  }
});

test("decompose prefers the reading with the best worst-rank", () => {
  // legwork is itself in the list at 32,189 (uncommon), but reads as
  // leg (1,271) + work (151). The split must win.
  assert.deepEqual(decompose("legwork", loadRanks()), ["leg", "work"]);
});

test("grade returns a full result shape", () => {
  const r = grade("wellwend");
  assert.equal(r.name, "wellwend");
  assert.deepEqual(r.parts, ["well", "wend"]);
  assert.equal(r.coinage, false);
  assert.equal(r.grade, "F");
  assert.equal(r.points, 57);
  assert.deepEqual(r.evidence, r.signals.map((s) => s.detail));
});

test("clean everyday compounds score perfectly", () => {
  const r = grade("legwork");
  assert.equal(r.points, 100);
  assert.equal(r.grade, "A+");
  assert.deepEqual(r.signals, []);
});

test("signals fire with the substring that triggered them", () => {
  assert.ok(grade("wellwend").evidence.some((e) => e.includes('"wend"')));
  assert.ok(grade("curalis").evidence.some((e) => e.includes("cura")));
  assert.ok(grade("thryve").evidence.some((e) => e.includes("thrive")));
  assert.ok(grade("nurava").signals.some((s) => s.code === "vowel-salad"));
});

// This is the calibration for the whole feature: fourteen hand-verified
// (name, points, grade) triples. Unlike the arithmetic test this replaces
// (which recomputed its expectation from the same r.signals array grade()
// had just produced, so it only ever verified reduce()/Math.max()), these
// values are pinned externally and do not move when the implementation
// changes — if any of the nine deduction constants drifted, one of these
// fourteen names would land on the wrong points or the wrong letter.
test("grade matches the calibrated (name, points, grade) triples", () => {
  const calibration = [
    ["wellwend", 57, "F"],
    ["legwork", 100, "A+"],
    ["nurava", 75, "C"],
    ["veridia", 75, "C"],
    ["curalis", 75, "C"],
    ["solvara", 65, "D"],
    ["thryve", 78, "C+"],
    ["xero", 78, "C+"],
    ["etsy", 88, "B+"],
    ["slack", 100, "A+"],
    ["stripe", 92, "A-"],
    ["oscar", 100, "A+"],
    ["hulu", 100, "A+"],
    ["zocdoc", 100, "A+"],
  ];
  for (const [name, expectedPoints, expectedGrade] of calibration) {
    const r = grade(name);
    assert.equal(r.points, expectedPoints, `${name}: expected ${expectedPoints} points, got ${r.points}`);
    assert.equal(r.grade, expectedGrade, `${name}: expected grade ${expectedGrade}, got ${r.grade}`);
  }
});

test("rare-component and uncommon-component fire at their respective severities", () => {
  // "wend" (absent from the list) already pins severity 25 via the
  // wellwend calibration above. These two pin the other two rungs of the
  // same ladder, neither of which had any existence test before: a
  // whole-word reading whose rank lands in the rare band (rank 35,001,
  // just past RARE_MAX's uncommon/rare split) and one in the uncommon band
  // (rank 10,010, just past EVERYDAY_MAX). Both are short enough (<=5
  // chars) that decompose never attempts a split, so the whole-word
  // reading — with its non-everyday rank — is the only reading available.
  const rare = grade("matsu");
  assert.deepEqual(rare.parts, ["matsu"]);
  assert.ok(
    rare.signals.some((s) => s.code === "rare-component" && s.severity === 18),
    `matsu should carry rare-component at severity 18, got ${JSON.stringify(rare.signals)}`,
  );

  const uncommon = grade("cube");
  assert.deepEqual(uncommon.parts, ["cube"]);
  assert.ok(
    uncommon.signals.some((s) => s.code === "uncommon-component" && s.severity === 8),
    `cube should carry uncommon-component at severity 8, got ${JSON.stringify(uncommon.signals)}`,
  );
});

test("cliche-root fires for every entry in CLICHE_ROOTS and is gated off real words", () => {
  // One coinage per root, chosen so the root-prefixed label itself is
  // absent from the frequency list (the finding-5 gate: cliche-root must
  // not fire when the label is itself an attested word). Trimming any of
  // these seven roots from CLICHE_ROOTS would silently stop flagging the
  // matching row below.
  const coinagesByRoot = {
    cura: "curalis",
    cure: "curely",
    vita: "vitazon",
    medi: "medizon",
    sana: "sanavex",
    salu: "saluvex",
    vive: "vivezon",
    reme: "remezon",
  };
  for (const [root, name] of Object.entries(coinagesByRoot)) {
    const r = grade(name);
    assert.ok(
      r.signals.some((s) => s.code === "cliche-root" && s.detail.includes(`"${root}-"`)),
      `${name} should carry cliche-root for "${root}-", got ${JSON.stringify(r.signals)}`,
    );
  }

  // The gate itself: these are ordinary English words that happen to start
  // with a cliche root. Before the finding-5 fix, all of them (65 corpus
  // words in total) incorrectly carried cliche-root.
  for (const word of ["remember", "medical"]) {
    const r = grade(word);
    assert.ok(
      !r.signals.some((s) => s.code === "cliche-root"),
      `${word} is a real word and must not carry cliche-root, got ${JSON.stringify(r.signals)}`,
    );
  }

  // curalis is absent from the frequency list, so the gate must not apply
  // to it — its cliche-root signal (and its calibrated 75/C) must survive.
  const curalis = grade("curalis");
  assert.ok(curalis.signals.some((s) => s.code === "cliche-root"));
  assert.equal(curalis.points, 75);
  assert.equal(curalis.grade, "C");
});

test("filler-word flags generic business words bolted onto a name", () => {
  // Before this, "bestservice" and "homewatchpro" graded A-, the same as
  // headspace and robinhood: every word in them is common, so nothing
  // fired. Common isn't the same as good. "Pro", "best" and "service" are
  // words any business could use, and they tell the listener nothing.
  const best = grade("bestservice");
  const fillers = best.signals.filter((s) => s.code === "filler-word");
  assert.deepEqual(fillers.map((s) => s.severity), [12, 12]);
  assert.ok(fillers[0].detail.includes('"best"'), fillers[0].detail);
  assert.ok(fillers[1].detail.includes('"service"'), fillers[1].detail);
  assert.equal(best.points, 66);
  assert.equal(grade("homewatchpro").points, 78);
});

test("filler-word is gated off attested words, so pro- and -service words stay clean", () => {
  // "progress" reads as pro + "gress"; it is a real word, not a name with
  // filler attached. Same gate as cliche-root and startup-suffix.
  for (const name of ["progress", "express", "smart"]) {
    assert.ok(
      !grade(name).signals.some((s) => s.code === "filler-word"),
      `${name} should not carry filler-word`,
    );
  }
});

test("filler-word stays off real compound brands", () => {
  for (const name of [
    "dropbox", "basecamp", "headspace", "robinhood", "nextdoor", "doordash",
    "salesforce", "wealthfront", "squarespace", "legwork", "mailchimp", "github",
  ]) {
    assert.ok(
      !grade(name).signals.some((s) => s.code === "filler-word"),
      `${name} should not carry filler-word, got ${JSON.stringify(grade(name).signals)}`,
    );
  }
});

test("generic-domain-word fires for every entry in GENERIC_WORDS", () => {
  // "well" is already pinned by the wellwend calibration triple above;
  // "care" and "health" had no coverage at all before this.
  const casesByWord = {
    well: "wellwend",
    care: "carework",
    health: "healthcall",
  };
  for (const [word, name] of Object.entries(casesByWord)) {
    const r = grade(name);
    assert.ok(
      r.signals.some((s) => s.code === "generic-domain-word" && s.detail.includes(`"${word}"`)),
      `${name} should carry generic-domain-word for "${word}", got ${JSON.stringify(r.signals)}`,
    );
  }
});

test("startup-suffix fires for every entry in STARTUP_SUFFIXES", () => {
  // "sy" is already exercised by the etsy calibration triple (though it
  // was never asserted there that startup-suffix specifically is what
  // fires); "ify", "ly", and "io" had no coverage at all.
  const casesBySuffix = {
    ify: "zenify",
    ly: "trendly",
    // Not "flowio": that also fires vowel-salad, and startup-suffix is now
    // suppressed when vowel-salad already charged for the same terminal vowel.
    // "scriptio" has a three-consonant run, so vowel-salad skips it and the
    // "-io" suffix is pinned on its own.
    io: "scriptio",
    sy: "etsy",
  };
  for (const [suffix, name] of Object.entries(casesBySuffix)) {
    const r = grade(name);
    assert.ok(
      r.signals.some((s) => s.code === "startup-suffix" && s.detail.includes(`-${suffix}`)),
      `${name} should carry startup-suffix for "-${suffix}", got ${JSON.stringify(r.signals)}`,
    );
  }
});

test("altered-spelling fires for every entry in SPELLING_SWAPS and is gated off real words", () => {
  // One invented word per swap pair. thryve (y/i) and xero (x/z) already
  // appear in the calibration table; kome (k/c) and waz (z/s) had no
  // coverage at all. All four are absent from the frequency list, so the
  // finding-4 gate does not suppress them.
  const casesBySwap = {
    "k/c": ["kome", "come"],
    "z/s": ["waz", "was"],
    "x/z": ["xero", "zero"],
    "y/i": ["thryve", "thrive"],
  };
  for (const [swap, [name, original]] of Object.entries(casesBySwap)) {
    const r = grade(name);
    assert.ok(
      r.signals.some((s) => s.code === "altered-spelling" && s.detail.includes(`"${original}"`)),
      `${name} (${swap} swap) should carry altered-spelling of "${original}", got ${JSON.stringify(r.signals)}`,
    );
  }

  // The gate itself: box and mark are real, attested words that happen to
  // become a different real word under a swap (box -> boz is not real, but
  // e.g. mark -> marc is). Before the finding-4 fix, both were falsely
  // flagged.
  for (const word of ["box", "mark"]) {
    const r = grade(word);
    assert.ok(
      !r.signals.some((s) => s.code === "altered-spelling"),
      `${word} is a real word and must not carry altered-spelling, got ${JSON.stringify(r.signals)}`,
    );
  }

  // xero and thryve are both absent from the frequency list, so the gate
  // must not apply to them — their altered-spelling signals (and their
  // calibrated 78/C+) must survive.
  for (const [name, expectedPoints, expectedGrade] of [["xero", 78, "C+"], ["thryve", 78, "C+"]]) {
    const r = grade(name);
    assert.ok(r.signals.some((s) => s.code === "altered-spelling"));
    assert.equal(r.points, expectedPoints, name);
    assert.equal(r.grade, expectedGrade, name);
  }
});

test("altered-spelling gate suppresses only everyday words, not brand-shaped rare/absent ones", () => {
  // The old gate was `!ranks.has(label)`: present anywhere in the 50k-word
  // list, at any rank, suppressed the signal. That's too coarse -- of the
  // 852 words it silently protected, only 223 are everyday; the other 629
  // are pure-alphabetic brand-shaped strings present in the corpus only as
  // surnames or subtitle-transcription artifacts, exactly what this signal
  // exists to catch. The fix gates on rank <= EVERYDAY_MAX instead.

  // Genuine everyday words must still be protected.
  for (const word of ["box", "mark", "sky", "make", "lake", "zip", "zone", "key", "frank"]) {
    const r = grade(word);
    assert.ok(
      !r.signals.some((s) => s.code === "altered-spelling"),
      `${word} is an everyday word and must not carry altered-spelling, got ${JSON.stringify(r.signals)}`,
    );
  }

  // Brand-shaped strings that are present in the list but only as a rare
  // surname / artifact (far past EVERYDAY_MAX) must now be flagged -- the
  // coarse gate used to wrongly suppress these.
  for (const [word, original] of [["kash", "cash"], ["kool", "cool"], ["whyte", "white"], ["flynt", "flint"]]) {
    const r = grade(word);
    assert.ok(
      r.signals.some((s) => s.code === "altered-spelling" && s.detail.includes(`"${original}"`)),
      `${word} should carry altered-spelling of "${original}", got ${JSON.stringify(r.signals)}`,
    );
  }

  // xero and thryve are absent from the frequency list entirely, so neither
  // the old nor the new gate touches them -- their signal and their
  // calibrated 78/C+ must be unaffected by this change.
  for (const [name, expectedPoints, expectedGrade] of [["xero", 78, "C+"], ["thryve", 78, "C+"]]) {
    const r = grade(name);
    assert.ok(r.signals.some((s) => s.code === "altered-spelling"));
    assert.equal(r.points, expectedPoints, name);
    assert.equal(r.grade, expectedGrade, name);
  }
});

test("altered-spelling additionally requires the swap candidate to be more common than the label", () => {
  // The everyday-only gate (rank <= EVERYDAY_MAX suppresses) is not enough
  // by itself: it re-admits 629 non-everyday words, 444 of which assert an
  // altered spelling of a word nobody says. The fix requires the candidate
  // to be strictly more common (lower rank) than the label -- "altered
  // spelling" only makes sense if the form it's altered *from* is the more
  // standard one. An absent label counts as infinitely rare, so any present
  // candidate beats it.
  const stillFires = {
    xero: "zero", thryve: "thrive", kash: "cash", kool: "cool",
    whyte: "white", flynt: "flint", karat: "carat", zale: "sale",
  };
  for (const [name, original] of Object.entries(stillFires)) {
    const r = grade(name);
    assert.ok(
      r.signals.some((s) => s.code === "altered-spelling" && s.detail.includes(`"${original}"`)),
      `${name} should still carry altered-spelling of "${original}", got ${JSON.stringify(r.signals)}`,
    );
  }

  // thrive (12,657) is not itself everyday, so this must not be gated on
  // the *candidate* being everyday -- gating there would break thryve's
  // calibrated 78/C+.
  const thryve = grade("thryve");
  assert.equal(thryve.points, 78);
  assert.equal(thryve.grade, "C+");

  // None of these must fire under the tightened gate: genuine everyday
  // words (already covered above), backwards US/UK pairs where the
  // "altered" form is actually the more common one (realizing/organizing),
  // ordinary inflections (flyer/dryer), given names (kerry/layla), and
  // brand-shaped strings whose only candidate is rarer than they are
  // (ick/yow/kale). "fake", "erik", and "hyde" specifically pin gate 1 (the
  // everyday-label suppression) on its own: all three are everyday words
  // whose swap candidate (face/eric/hide, respectively) is MORE common than
  // the label, so gate 2 alone would NOT suppress them -- only gate 1 does.
  // Every other word in this list is also suppressed by gate 2 alone (its
  // candidate is rarer or absent), so without "fake"/"erik"/"hyde" here,
  // deleting gate 1 entirely would still pass every test in this file.
  const noLongerFires = [
    "box", "mark", "make", "sky", "zip", "zone", "key", "frank", "lake",
    "ick", "yow", "realizing", "organizing", "flyer", "dryer", "kerry",
    "layla", "kale", "fake", "erik", "hyde",
  ];
  for (const word of noLongerFires) {
    const r = grade(word);
    assert.ok(
      !r.signals.some((s) => s.code === "altered-spelling"),
      `${word} must not carry altered-spelling under the tightened gate, got ${JSON.stringify(r.signals)}`,
    );
  }

  // Three residual false positives are accepted by design: for these, the
  // swap candidate genuinely is the more standard spelling, so the rarity
  // comparison alone can't distinguish them from a real altered spelling.
  const residual = { spikes: "spices", sonya: "sonia", tyre: "tire" };
  for (const [word, candidate] of Object.entries(residual)) {
    const r = grade(word);
    assert.ok(
      r.signals.some((s) => s.code === "altered-spelling" && s.detail.includes(`"${candidate}"`)),
      `${word} is a known residual false positive and should still carry altered-spelling of "${candidate}"`,
    );
  }
});

test("POINTS_FLOOR clamps a genuinely bottomed-out raw score to 40/F", () => {
  // Each of these deducts 72 raw (25 rare-component + 10 unattested-compound
  // + 25 cliche-root + 12 startup-suffix), which is 28 uncomputed points --
  // below the 40 floor. No calibrated name reaches this low (the lowest,
  // wellwend, is 57), so without this test, mutating POINTS_FLOOR (40->35,
  // 40->0, or deleting Math.max entirely) survives the whole suite.
  for (const name of ["salubrio", "sanazio", "salukyzio"]) {
    const r = grade(name);
    const deducted = r.signals.reduce((sum, s) => sum + s.severity, 0);
    assert.equal(deducted, 72, `${name} should deduct exactly 72 raw, got ${deducted}`);
    assert.equal(r.points, 40, `${name} should clamp to the 40 floor, not sit at the uncomputed 28`);
    assert.equal(r.grade, "F");
  }
});

test("individual signal severities are pinned, not just their sum", () => {
  // A compensating mutation (rare-component 25->30 alongside
  // unattested-compound 10->5) passes the whole suite via the points total
  // alone, because only wellwend carries both and 30+5+8 == 25+10+8.
  // Pinning each severity individually closes that gap.
  const w = grade("wellwend");
  const byCode = (code) => w.signals.find((s) => s.code === code)?.severity;
  assert.equal(byCode("rare-component"), 25, "wellwend's rare-component severity must stay 25");
  assert.equal(byCode("unattested-compound"), 10, "wellwend's unattested-compound severity must stay 10");
  assert.equal(byCode("generic-domain-word"), 8, "wellwend's generic-domain-word severity must stay 8");

  // Two more signals, pinned independently via other calibrated names.
  const cliche = grade("curalis").signals.find((s) => s.code === "cliche-root");
  assert.equal(cliche?.severity, 25, "curalis's cliche-root severity must stay 25");

  const altered = grade("thryve").signals.find((s) => s.code === "altered-spelling");
  assert.equal(altered?.severity, 22, "thryve's altered-spelling severity must stay 22");
});

test("grade never throws even when String(name) would", () => {
  // Object.create(null) has no prototype, so String() has nothing to call
  // toString on and throws "TypeError: Cannot convert object to primitive
  // value". An object with a throwing toString() throws for the same
  // reason. grade's internal fallback (label || String(name)) used to hit
  // this directly. grade must never reject on any input.
  assert.doesNotThrow(() => grade(Object.create(null)));
  assert.doesNotThrow(() => grade({ toString() { throw new Error("boom"); } }));

  const r1 = grade(Object.create(null));
  assert.equal(typeof r1.name, "string");
  assert.equal(r1.points, 40);
  assert.equal(r1.grade, "F");

  const r2 = grade({ toString() { throw new Error("boom"); } });
  assert.equal(typeof r2.name, "string");
  assert.equal(r2.points, 40);
  assert.equal(r2.grade, "F");
});

test("grade treats a non-string name as an empty label, not a coercion target", () => {
  // This reintroduces the exact bug commit aa2d5e4 fixed for decompose:
  // String(name) used to coerce null/undefined/booleans/numbers into
  // genuine dictionary hits (String(null) -> "null", rank 25903), so
  // decompose's own `typeof label !== "string"` guard never got a chance
  // to see the real, non-string input — it only ever saw the coerced
  // string. grade(null) used to come back as
  // {name: "null", parts: ["null"], points: 92, grade: "A-"}, reporting a
  // null input as a readable English word. Now parts must be null and no
  // word-derived signal can fire, for every non-string input.
  for (const value of [null, undefined, true, 123]) {
    const r = grade(value);
    assert.equal(r.parts, null, `grade(${String(value)}).parts should be null`);
    assert.ok(
      !r.signals.some((s) =>
        ["rare-component", "uncommon-component", "unattested-compound", "generic-domain-word", "cliche-root", "altered-spelling"].includes(s.code),
      ),
      `grade(${String(value)}) should carry no word-derived signal, got ${JSON.stringify(r.signals)}`,
    );
    assert.equal(typeof r.grade, "string");
    assert.ok(r.points >= 40 && r.points <= 100);
  }
});

test("grade bounds decompose to MAX_DECOMPOSE_LENGTH, scores it unanalyzable, and returns quickly for a huge input", () => {
  // decompose's split search is ~O(n^3): before this bound, a
  // 5,000-character input took ~61s. A label past MAX_DECOMPOSE_LENGTH must
  // skip decomposition (parts stays null) and must not silently top out at
  // 100/A+ -- it has to carry the unanalyzable signal and floor at 40/F,
  // the honest answer for input the grader could not look at. "b" (not "a")
  // is deliberate: "a".repeat(5000) incidentally trips vowel-salad too,
  // which used to mask this exact bug behind a passing 40-100 range check.
  const huge = "b".repeat(5000);
  const start = Date.now();
  const r = grade(huge);
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 1000, `grading a 5,000-char input took ${elapsed}ms, expected well under 1000ms`);
  assert.equal(r.parts, null);
  assert.equal(r.points, 40, "a too-long input must floor at 40, not top out at 100");
  assert.equal(r.grade, "F");
  assert.ok(
    r.signals.some((s) => s.code === "unanalyzable"),
    `a too-long input must carry the unanalyzable signal, got ${JSON.stringify(r.signals)}`,
  );
});

test("grade scores unanalyzable input (empty, unusable, or non-string) at the 40/F floor with a stated reason", () => {
  // Before the unanalyzable signal existed, none of these fired any signal
  // at all -- an input the grader flatly could not analyze scored a
  // perfect 100/A+, indistinguishable from a genuinely excellent name.
  for (const value of ["", "!!!", null, undefined, true, 123]) {
    const r = grade(value);
    assert.equal(r.points, 40, `grade(${JSON.stringify(value)}).points should floor at 40`);
    assert.equal(r.grade, "F", `grade(${JSON.stringify(value)}).grade should be F`);
    assert.ok(
      r.signals.some((s) => s.code === "unanalyzable"),
      `grade(${JSON.stringify(value)}) must carry an unanalyzable signal, got ${JSON.stringify(r.signals)}`,
    );
  }
});

test("unanalyzable fires exactly past the decompose length cap, not at the boundary itself", () => {
  const atLimit = "wellwend".repeat(5); // 40 chars, analyzable
  assert.equal(atLimit.length, 40, "test fixture must be exactly 40 chars");
  const overLimit = atLimit + "s"; // 41 chars, one past the cap
  assert.equal(overLimit.length, 41, "test fixture must be exactly 41 chars");

  const rAtLimit = grade(atLimit);
  assert.ok(
    !rAtLimit.signals.some((s) => s.code === "unanalyzable"),
    "a 40-character analyzable label must not be flagged unanalyzable",
  );
  assert.equal(rAtLimit.points, 57, "a 40-char repeat of wellwend decomposes and scores just like wellwend");

  const rOverLimit = grade(overLimit);
  assert.ok(
    rOverLimit.signals.some((s) => s.code === "unanalyzable"),
    "a 41-character label must be flagged unanalyzable",
  );
  assert.equal(rOverLimit.points, 40);
  assert.equal(rOverLimit.grade, "F");
});

test("unanalyzable fires on structural unanalyzability, not just length", () => {
  // Before this fix, the whole 1-40 character garbage space that wasn't
  // empty or over-length fired no signal at all and scored a perfect
  // 100/A+: "b".repeat(40) (40 chars, no vowels), the string "123" (no
  // letters), "qqq"/"zzz" (no vowels), "x"/"zo" (too short) all topped out
  // at 100/A+, and the string "123" graded opposite to the number 123
  // (which normalizes to an empty label and was already unanalyzable).
  // "b".repeat(41) pins that the too-long path still fires (it would ALSO
  // match the no-vowels / identical-character checks, but must not need
  // to). "zo" (2 chars) pins the length-3 floor: it's a genuine rank-16,145
  // dictionary hit, so decompose succeeds and parts is non-null, but it is
  // still too short to trust as real analysis.
  const shouldFire = [
    "b".repeat(40), "b".repeat(41), "123", "qqq", "zzz", "x", "zo", "", "!!!",
    null, undefined, true, 123,
  ];
  for (const value of shouldFire) {
    const r = grade(value);
    assert.equal(r.points, 40, `grade(${JSON.stringify(value)}) should floor at 40`);
    assert.equal(r.grade, "F", `grade(${JSON.stringify(value)}) should be F`);
    assert.ok(
      r.signals.some((s) => s.code === "unanalyzable"),
      `grade(${JSON.stringify(value)}) must carry an unanalyzable signal, got ${JSON.stringify(r.signals)}`,
    );
  }

  // Real short words -- everyday vocabulary and real short brand names --
  // must not be swept up by the broadened check, even though every one of
  // them is 3 or 4 characters. Before the MIN_LABEL_LENGTH regression this
  // fixes, every one of these floored at 40/F despite being a perfectly
  // legitimate name or word.
  const shouldNotFire = [
    "sky", "box", "gap", "kia", "rio", "ace", "nyx", "bic",
    "you", "the", "and", "brrr", "lyft", "etsy", "visa",
  ];
  for (const name of shouldNotFire) {
    const r = grade(name);
    assert.ok(
      !r.signals.some((s) => s.code === "unanalyzable"),
      `${name} is a real short word/name and must not carry unanalyzable, got ${JSON.stringify(r.signals)}`,
    );
  }

  // Accepted residual, documented in the code comment above
  // unanalyzableReason: "xyz" no longer fires, because "y" counts as a
  // vowel -- the same rule that correctly protects "nyx" above. "xyz" and
  // "nyx" are structurally identical (consonant-y-consonant) and nothing
  // here distinguishes them, so this is the accepted cost of getting "nyx"
  // right.
  assert.ok(
    !grade("xyz").signals.some((s) => s.code === "unanalyzable"),
    "xyz is an accepted residual and must not carry unanalyzable",
  );
});

test("unanalyzable's no-vowels and all-identical branches are isolated, not just caught by an earlier branch", () => {
  // Every fixture elsewhere in the suite that trips the no-vowels or
  // all-identical checks is also caught by an earlier branch (too short,
  // no letters, or too long), so neither branch had a fixture that
  // uniquely exercised it.
  //
  // "grnd" is 4 characters (not too short), all letters (not no-letters),
  // has no vowel (a/e/i/o/u/y), and its four characters aren't all the same
  // -- it isolates the no-vowels branch. It's also absent from the
  // frequency list and un-splittable at 4 chars, so decompose returns null
  // (coinage), which is required for the branch to be reachable at all.
  const grnd = grade("grnd");
  assert.equal(grnd.parts, null, "grnd must be a coinage for the gated branch to apply");
  assert.ok(
    grnd.signals.some((s) => s.code === "unanalyzable" && s.detail.includes("no vowels")),
    `grnd should carry unanalyzable for containing no vowels, got ${JSON.stringify(grnd.signals)}`,
  );

  // "aaaa" is 4 characters, all letters, and DOES contain a vowel ("a"), so
  // it must fall through the no-vowels check and reach the all-identical
  // check -- it's the only input in this suite that is both all-identical
  // and a repeated vowel, which is what uniquely isolates this branch (a
  // repeated consonant, e.g. "bbbb", would also be caught here, but
  // wouldn't distinguish this branch from a mutant that checked
  // no-vowels twice instead of no-vowels-then-all-identical).
  const aaaa = grade("aaaa");
  assert.equal(aaaa.parts, null, "aaaa must be a coinage for the gated branch to apply");
  assert.ok(
    aaaa.signals.some((s) => s.code === "unanalyzable" && s.detail.includes("single character repeated")),
    `aaaa should carry unanalyzable for being a single character repeated, got ${JSON.stringify(aaaa.signals)}`,
  );
});

test("unanalyzable's severity (60) is pinned, and its coupling to POINTS_FLOOR is explicit", () => {
  // 60 -> 61 and 60 -> 900 both survive an assertion that only checks
  // r.points === 40, because 60 already saturates past the 40 floor
  // (100 - 60 == 40 == POINTS_FLOOR, and anything >= 60 clamps the same
  // way). Asserting the severity value directly closes that gap.
  const r = grade("");
  const sig = r.signals.find((s) => s.code === "unanalyzable");
  assert.equal(sig?.severity, 60, "the unanalyzable signal's severity must be exactly 60");

  // The two numbers are coupled by construction (100 - POINTS_FLOOR == 60),
  // not by coincidence -- if POINTS_FLOOR ever changed independently of the
  // severity above (or vice versa), this documents the relationship so the
  // drift is caught here instead of silently changing what a bare
  // unanalyzable input floors to.
  assert.equal(100 - POINTS_FLOOR, 60, "100 - POINTS_FLOOR must equal unanalyzable's severity (60)");
});

test("safeString's fallback never re-enters user code", () => {
  // A Proxy whose get trap throws for every property access defeats
  // String(value) (which needs Symbol.toPrimitive/toString/valueOf, all
  // accessed through the trap) the same way it defeats the old fallback,
  // Object.prototype.toString.call(value) (which reads
  // value[Symbol.toStringTag], also through the trap) -- both throw, and
  // the second throw used to escape from inside the catch block.
  const proxy = new Proxy({}, { get() { throw new Error("boom"); } });
  assert.doesNotThrow(() => grade(proxy));
  const r1 = grade(proxy);
  assert.equal(r1.name, "[unrepresentable input]");
  assert.equal(r1.points, 40);
  assert.equal(r1.grade, "F");

  // A plain object with a throwing Symbol.toStringTag getter: String(value)
  // throws because the default toString() (Object.prototype.toString)
  // reads Symbol.toStringTag internally, and the old fallback called
  // exactly that same path again, throwing a second time.
  const evilTag = {};
  Object.defineProperty(evilTag, Symbol.toStringTag, {
    get() { throw new Error("boom"); },
  });
  assert.doesNotThrow(() => grade(evilTag));
  const r2 = grade(evilTag);
  assert.equal(r2.name, "[unrepresentable input]");
  assert.equal(r2.points, 40);
  assert.equal(r2.grade, "F");
});

test("toLetter (shared grade-scale module) matches every boundary from 0 to 100", () => {
  // quality.js and report.js both import this from src/grade-scale.js
  // rather than keeping their own copy, so a future edit to one can't
  // silently diverge from the other. This pins the exact thresholds: the
  // boundary value itself and the value just below it, for every rung.
  const boundaries = [
    [100, "A+"], [96.5, "A+"], [96.4, "A"],
    [93, "A"], [92.9, "A-"],
    [90, "A-"], [89.9, "B+"],
    [86.5, "B+"], [86.4, "B"],
    [83, "B"], [82.9, "B-"],
    [80, "B-"], [79.9, "C+"],
    [76.5, "C+"], [76.4, "C"],
    [73, "C"], [72.9, "C-"],
    [70, "C-"], [69.9, "D+"],
    [66.5, "D+"], [66.4, "D"],
    [63, "D"], [62.9, "D-"],
    [60, "D-"], [59.9, "F"],
    [0, "F"],
  ];
  for (const [points, expected] of boundaries) {
    assert.equal(toLetter(points), expected, `toLetter(${points})`);
  }
});

test("grading never throws and never rejects", () => {
  for (const n of ["", "x", "a-b-c", "ZoCDoC", "123"]) {
    const r = grade(n);
    assert.equal(typeof r.grade, "string");
    assert.ok(r.points >= 40 && r.points <= 100);
  }
});

test("LETTER_POINTS values are pinned, not free to drift", () => {
  // Entirely unpinned before this: changing "A+" from 98 to 94, shifting
  // every entry by -10, or even emptying the object entirely all survived
  // the suite, because nothing ever compared LETTER_POINTS's own values
  // against anything.
  assert.deepEqual(LETTER_POINTS, {
    "A+": 98, "A": 95, "A-": 91, "B+": 88, "B": 85, "B-": 81,
    "C+": 78, "C": 75, "C-": 71, "D+": 68, "D": 65, "D-": 61, "F": 40,
  });
});

test("toLetter(null) returns the sentinel '?', not a real grade", () => {
  // toLetter(null) returning "F" or "A+" instead of "?" survived the suite
  // before this test existed.
  assert.equal(toLetter(null), "?");
});

test("toLetter round-trips every LETTER_POINTS entry back to its own letter", () => {
  for (const [letter, points] of Object.entries(LETTER_POINTS)) {
    assert.equal(toLetter(points), letter, `toLetter(${points}) should round-trip to "${letter}"`);
  }
});

test("startup-suffix gate suppresses an attested word ending in a suffix, not just non-words", () => {
  // "family" ends in "ly" (one of STARTUP_SUFFIXES) and is a common,
  // attested English word. The `!ranks.has(label)` gate must suppress
  // startup-suffix for it; without the gate, "family" would be wrongly
  // flagged as a coined "-ly" startup name.
  const r = grade("family");
  assert.ok(
    !r.signals.some((s) => s.code === "startup-suffix"),
    `family is a real word and must not carry startup-suffix, got ${JSON.stringify(r.signals)}`,
  );
  assert.equal(r.points, 100);
  assert.equal(r.grade, "A+");
});

test("isVowelSalad's 0.4 vowel-ratio threshold is a real boundary, not incidental", () => {
  // Both fixtures are coinages ending in "a" with no run of 3+ consonants,
  // so isVowelSalad's other two gates are equally satisfied for both --
  // only the vowel ratio differs. "brendostilumena" is 6/15 = 0.400 (right
  // at the threshold, must fire).
  //
  // The below-threshold fixture must sit just under 0.4, not comfortably
  // below it: the previous fixture, "brendostilmutva", is 5/15 = 0.3333,
  // so any threshold from 0.34 to 0.40 would leave both fixtures' verdicts
  // unchanged -- a mutation of 0.4 down to, say, 0.35 would survive
  // undetected. "vgunsogfenradnulnesvekfisibanabefipova" (38 chars, 15
  // vowels) is 15/38 = 0.3947 -- just below 0.4 -- so mutating the
  // threshold down to 0.35 flips this fixture's verdict and is caught.
  const atThreshold = grade("brendostilumena");
  assert.equal(atThreshold.coinage, true);
  assert.ok(
    atThreshold.signals.some((s) => s.code === "vowel-salad"),
    `brendostilumena (ratio 0.400) should carry vowel-salad, got ${JSON.stringify(atThreshold.signals)}`,
  );

  const belowThreshold = grade("vgunsogfenradnulnesvekfisibanabefipova");
  assert.equal(belowThreshold.coinage, true);
  assert.ok(
    !belowThreshold.signals.some((s) => s.code === "vowel-salad"),
    `vgunsogfenradnulnesvekfisibanabefipova (ratio 0.3947) should not carry vowel-salad, got ${JSON.stringify(belowThreshold.signals)}`,
  );
});

// ---------------------------------------------------------------------------
// Acceptance criteria: the four fixture groups from the design spec.
//
// The calibration test above ("grade matches the calibrated (name, points,
// grade) triples") and these four groups assert different properties, and
// both must exist:
//   - The exact-value calibration pins today's fourteen (name, points,
//     grade) triples. It catches any UNINTENDED drift in the deduction
//     weights — a one-point wobble in any signal's severity fails it.
//   - These four threshold groups express the invariant that must hold even
//     if the calibration is DELIBERATELY retuned. If someone intentionally
//     rebalances the deduction weights, every exact-value assertion breaks
//     at once, and the natural response is to update the fourteen numbers —
//     at which point nothing would be left asserting that a known-good
//     brand still must not grade below B-, unless these four groups exist
//     independently of the exact values above. They are the durable half of
//     the coverage, not duplicate coverage.
// ---------------------------------------------------------------------------

test("acceptance: known-good brands must not grade below B-", () => {
  // The false-positive guard. Advisory-only scoring (report, never reject)
  // was chosen precisely because a mechanical detector like this one is
  // certain to flag real successes somewhere; this test bounds how badly it
  // can flag them. Must keep holding even if the deduction weights are
  // deliberately rebalanced later — that is the entire reason it is a
  // threshold and not a repeat of the exact-value calibration above.
  for (const name of ["etsy", "slack", "stripe", "oscar", "zocdoc", "hulu"]) {
    const r = grade(name);
    assert.ok(
      r.points >= LETTER_POINTS["B-"],
      `${name} graded ${r.grade} (${r.points} pts), expected at least B- (${LETTER_POINTS["B-"]} pts)`,
    );
  }
});

test("acceptance: known-bad names must grade C+ or below", () => {
  // All five are real output from the naming session that motivated this
  // feature — not synthetic worst-case strings. This is the other half of
  // the advisory contract: a manufactured-sounding name must not come back
  // looking fine at a glance. Like the group above, this must survive a
  // deliberate recalibration, which is why it is a ceiling on points rather
  // than a repeat of the exact-value calibration.
  for (const name of ["nurava", "solvara", "curalis", "thryve", "veridia"]) {
    const r = grade(name);
    assert.ok(
      r.points <= LETTER_POINTS["C+"],
      `${name} graded ${r.grade} (${r.points} pts), expected at most C+ (${LETTER_POINTS["C+"]} pts)`,
    );
  }
});

test("acceptance: xero is a documented false positive, no worse than C+", () => {
  // xero cannot join the known-good group above. xero and thryve (in the
  // known-bad group above) are the same shape: a real word with one letter
  // swapped — zero -> xero, thrive -> thryve. No morphological rule
  // separates them, because there is no morphological difference between
  // them: one became a public company, one is cheese, and the difference
  // lives entirely in execution the grader never sees. This test pins xero
  // at no worse than C+ directly, rather than contorting the altered-
  // spelling rule to distinguish two inputs that are structurally
  // identical.
  //
  // xero and thryve currently score exactly 78 each, so this group and the
  // known-bad group above meet at that point from opposite directions: that
  // group asserts thryve <= 78, this one asserts xero >= 78. Any future
  // change to the altered-spelling weight breaks one of them whichever way
  // it moves. When that happens, the fix is to separate the two names on
  // some signal other than morphology, or to move both thresholds together
  // — never to nudge the weight until whichever test is failing happens to
  // pass again.
  const r = grade("xero");
  assert.ok(
    r.points >= LETTER_POINTS["C+"],
    `xero graded ${r.grade} (${r.points} pts), expected at least C+ (${LETTER_POINTS["C+"]} pts)`,
  );
});

test("acceptance: the decisive pair — wellwend must fail, legwork must succeed", () => {
  // This single contrast is the reason the feature exists. wellwend (well +
  // wend, a real compound whose second half is absent from the vocabulary
  // list) must grade poorly; legwork (leg + work, two everyday words) must
  // grade well. If this pair ever landed on the same side of the line, the
  // grader would have stopped doing its job regardless of what any exact
  // point total says — which is why this is a threshold check, not a
  // restatement of the exact-value calibration above.
  const bad = grade("wellwend");
  const good = grade("legwork");
  assert.ok(
    bad.points <= LETTER_POINTS["D+"],
    `wellwend graded ${bad.grade} (${bad.points} pts), expected at most D+ (${LETTER_POINTS["D+"]} pts)`,
  );
  assert.ok(
    good.points >= LETTER_POINTS["B"],
    `legwork graded ${good.grade} (${good.points} pts), expected at least B (${LETTER_POINTS["B"]} pts)`,
  );
});

test("CLI rejects unknown flags with exit code 2 and Unknown option message", () => {
  // Test that an unknown flag like --bogus is rejected
  let error;
  try {
    execFileSync("node", ["src/quality.js", "--bogus"], { encoding: "utf8" });
    assert.fail("Expected exit code 2");
  } catch (e) {
    error = e;
    assert.equal(e.status, 2, "exit code must be 2 for unknown flag");
    assert.ok(e.stderr.includes("Unknown option: --bogus"), `stderr must contain "Unknown option: --bogus", got: ${e.stderr}`);
  }
  assert.ok(error, "execFileSync must throw for non-zero exit");

  // Test that a normal case still works (exit 0, produces output)
  const output = execFileSync("node", ["src/quality.js", "etsy"], { encoding: "utf8" });
  assert.ok(output.includes("etsy"), "output must contain the name");
  assert.ok(output.includes("B+"), "output must contain the grade");
});


// ---------------------------------------------------------------------------
// Semantics pins found missing by the final whole-branch review. Each of these
// closes a surviving mutant: the behaviour was already correct, but a plausible
// "simplifying" refactor could have silently changed it with the suite green.
// ---------------------------------------------------------------------------

test("cliche-root matches a prefix, not a substring anywhere in the name", () => {
  // Mutating startsWith -> includes survived the suite. It would newly condemn
  // ordinary words that merely contain a root: acura, novita, amedica all drop
  // a further 25 points, and obscura falls from A+ to C.
  const carries = (n) => grade(n).signals.some((s) => s.code === "cliche-root");
  for (const name of ["acura", "novita", "amedica", "obscura"]) {
    assert.equal(carries(name), false, `${name} contains a root mid-word and must not fire cliche-root`);
  }
  assert.equal(carries("curalis"), true, "curalis genuinely starts with cura- and must still fire");
});

test("generic-domain-word matches a decomposed component, not a substring", () => {
  // Mutating parts.includes -> label.includes survived the suite while changing
  // 77 corpus words: career, careful, healthy, farewell and swell would each
  // lose 8 points for containing "care"/"health"/"well" incidentally.
  const carries = (n) => grade(n).signals.some((s) => s.code === "generic-domain-word");
  for (const name of ["career", "careful", "healthy", "farewell", "swell"]) {
    assert.equal(carries(name), false, `${name} only contains a generic word incidentally`);
    assert.equal(grade(name).grade, "A+", `${name} must stay clean`);
  }
  assert.equal(carries("wellwend"), true, "wellwend has 'well' as a real component");
});

test("normalization preserves digits, so a digit-bearing name stays a coinage", () => {
  // Mutating /[^a-z0-9]/ -> /[^a-z]/ survived because no test passed a
  // digit-bearing name. Stripping digits would silently rewrite shop4less into
  // "shopless" and decompose it as shop + less.
  for (const name of ["shop4less", "care24seven"]) {
    const r = grade(name);
    assert.equal(r.name, name, `${name} must keep its digits after normalization`);
    assert.equal(r.parts, null, `${name} must stay a coinage, not decompose`);
  }
});

test("vowel-salad is weighted by length and ending, not flat", () => {
  // The pattern fires on 79% of cheese but also 21% of real brands, so it is
  // informative without being decisive. Weighting keeps it from carrying a
  // real brand from A+ to C on its own. Short names and -o endings are the
  // two cases where the pattern is weakest evidence.
  const salad = (n) => grade(n).signals.find((s) => s.code === "vowel-salad");
  assert.equal(salad("orvia").severity, 8, "short (<=5) gets only a nudge");
  assert.equal(salad("canva").severity, 8, "figma/canva/asana shape must not be condemned");
  assert.equal(salad("nurava").severity, 25, "long -a is the pharmaceutical-filler shape");
  assert.equal(salad("veridia").severity, 25, "long -a, full weight");
  assert.equal(salad("duolingo").severity, 12, "long -o is a coin flip, so half weight");
  assert.equal(salad("twilio").severity, 12, "long -o, reduced");
  // The real brands this fix exists for.
  for (const n of ["figma", "canva", "asana", "vimeo", "venmo", "monzo"]) {
    assert.equal(grade(n).grade, "A-", `${n} must not be condemned to C by this signal alone`);
  }
  // ...without letting the cheese back through.
  for (const n of ["nurava", "veridia", "calyra", "venora", "selvara", "clarova"]) {
    assert.ok(grade(n).points <= 78, `${n} must stay at C+ or below, got ${grade(n).grade}`);
  }
});

test("vowel-salad and startup-suffix do not both charge for the same -o", () => {
  // "twilio" was charged 12 for a vowel-heavy -o coinage AND 12 more for the
  // "-io" startup suffix: two signals, one feature of the word. Two signals may
  // both fire on a name, but not on the same two letters.
  const codes = (n) => grade(n).signals.map((s) => s.code);
  assert.ok(codes("twilio").includes("vowel-salad"), "twilio still reads as a vowel-heavy coinage");
  assert.ok(!codes("twilio").includes("startup-suffix"), "but must not pay twice for the -o");
  assert.equal(grade("twilio").grade, "B+");
  // A suffix that does not overlap vowel-salad is unaffected.
  assert.ok(codes("scriptio").includes("startup-suffix"), "-io still fires when vowel-salad did not");
  assert.ok(codes("etsy").includes("startup-suffix"), "-sy is unaffected by the overlap rule");
});
