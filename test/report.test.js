import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { LETTER_POINTS } from "../src/grade-scale.js";

const REPORT = join(import.meta.dirname, "..", "src", "report.js");

// Runs report.js on a payload without touching reports/, and strips ANSI
// colour codes so assertions can match plain text.
function runReport(payload) {
  const path = join(tmpdir(), `wellnamed-report-${process.pid}-${Date.now()}.json`);
  try {
    writeFileSync(path, JSON.stringify(payload));
    return execFileSync(process.execPath, [REPORT, path, "--no-save"], { encoding: "utf8" })
      .replace(/\x1b\[[0-9;]*m/g, "");
  } finally {
    unlinkSync(path);
  }
}

test("cleverness is a graded report-card dimension", () => {
  // The checklist in docs/naming-craft.md produces a letter grade; before
  // this dimension existed report.js silently ignored it, so a name's
  // cleverness could never move it up or down the leaderboard.
  const out = runReport({
    names: [
      { name: "zzclever", qualitative: { cleverness: { grade: "A+", evidence: ["9/10: click 2"] } } },
      { name: "zzbland", qualitative: { cleverness: { grade: "C", evidence: ["3/10: no click"] } } },
    ],
  });
  assert.match(out, /Cleverness\s+A\+\s+9\/10: click 2/);
  // With cleverness the only assessed dimension, each overall score must be
  // exactly its cleverness points: proof the dimension carries weight.
  assert.match(out, new RegExp(`1\\. A\\+\\s+zzclever\\s+${LETTER_POINTS["A+"]} pts`));
  assert.match(out, new RegExp(`2\\. C\\s+zzbland\\s+${LETTER_POINTS["C"]} pts`));
});

test("cleverness weighs the same as brandability", () => {
  // The floor (quality.js -> brandability) and the ceiling (cleverness)
  // count equally: a name needs both to rank well.
  const out = runReport({
    names: [
      { name: "zzfloor", qualitative: { brandability: { grade: "A+" }, cleverness: { grade: "F" } } },
      { name: "zzceiling", qualitative: { brandability: { grade: "F" }, cleverness: { grade: "A+" } } },
    ],
  });
  const expected = (LETTER_POINTS["A+"] + LETTER_POINTS["F"]) / 2;
  assert.match(out, new RegExp(`zzfloor\\s+${expected} pts`));
  assert.match(out, new RegExp(`zzceiling\\s+${expected} pts`));
});
