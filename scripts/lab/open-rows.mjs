// BL-40: which BOX-LOG queue row (QUEUE.md on branch coord-boxlog) owns each kind of screen failure while that row
// is still open. The lab measures these before and after the fix: a run whose every failure is listed here is OPEN
// (red in every count, with the row's ID) instead of FAIL, so the nightly alert stays about regressions.
//
// WHEN A ROW MERGES, DELETE ITS LINE. From then on the same failure is a FAIL, and the lab goes red on it.
// Merged, so their failures are FAIL now: BL-01 (tab bar, PR 215), BL-16 (two tabs, analytics_events, PR 228),
// BL-11 (Face ID, PR 233; persona N runs).
//   axe       an axe-core WCAG 2.2 AA violation (BL-21)
//   small     a control under 44x44 px (BL-21; BL-20 lays the ground)
//   sideways  sideways scroll (BL-21)
// Console lines a row owns, by pattern: [RegExp, "BL-xx"]. Empty now: BL-01 (merged 2026-12-08, PR 215) dropped the
// interactive-widget viewport key whose "not recognized" line WebKit logged on every BOX-LOG page.
// BL-61 merged (PR 242). BL-62 (open): the retry recovers, but the first request still goes out with an expired
// token, so two tabs can still log one 401 on invite_redemptions (persona R).
export const OPEN_CONSOLE = Object.freeze([
  [/status of 401 \(Unauthorized\) @ .*\/rest\/v1\/invite_redemptions/, "BL-62"],
]);

export const OPEN_ROWS = Object.freeze({
  axe: "BL-21",
  small: "BL-21",
  sideways: "BL-21",
});
