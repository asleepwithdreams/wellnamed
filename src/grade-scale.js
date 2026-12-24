// Shared letter-grade scale. Zero side effects, zero dependencies — safe to
// import from anywhere, including modules (like src/report.js) that run a
// CLI at import time, since importing *this* module does nothing but define
// two exports.
//
// Extracted so src/quality.js and src/report.js can't silently drift apart:
// grades must stay comparable across report-card dimensions.

export const LETTER_POINTS = {
  "A+": 98, "A": 95, "A-": 91, "B+": 88, "B": 85, "B-": 81,
  "C+": 78, "C": 75, "C-": 71, "D+": 68, "D": 65, "D-": 61, "F": 40,
};

export function toLetter(points) {
  if (points == null) return "?";
  if (points >= 96.5) return "A+";
  if (points >= 93) return "A";
  if (points >= 90) return "A-";
  if (points >= 86.5) return "B+";
  if (points >= 83) return "B";
  if (points >= 80) return "B-";
  if (points >= 76.5) return "C+";
  if (points >= 73) return "C";
  if (points >= 70) return "C-";
  if (points >= 66.5) return "D+";
  if (points >= 63) return "D";
  if (points >= 60) return "D-";
  return "F";
}
