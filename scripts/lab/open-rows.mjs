// BL-40: which BOX-LOG queue row (QUEUE.md on branch coord-boxlog) owns each kind of screen failure while that row
// is still open. The lab measures these before and after the fix: a run whose every failure is listed here is OPEN
// (red in every count, with the row's ID) instead of FAIL, so the nightly alert stays about regressions.
//
// WHEN A ROW MERGES, DELETE ITS LINE. From then on the same failure is a FAIL, and the lab goes red on it.
// BL-01 (tab bar) merged 2026-12-08 (PR 215): a tab bar off the bottom edge is a FAIL now.
//   axe       an axe-core WCAG 2.2 AA violation (BL-21)
//   small     a control under 44x44 px (BL-21; BL-20 lays the ground)
//   sideways  sideways scroll (BL-21)
// Console lines a row owns, by pattern: [RegExp, "BL-xx"]. Empty now: BL-01 (merged 2026-12-08, PR 215) dropped the
// interactive-widget viewport key whose "not recognized" line WebKit logged on every BOX-LOG page.
export const OPEN_CONSOLE = Object.freeze([]);

export const OPEN_ROWS = Object.freeze({
  axe: "BL-21",
  small: "BL-21",
  sideways: "BL-21",
});
