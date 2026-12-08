// BL-40: which BOX-LOG queue row (QUEUE.md on branch coord-boxlog) owns each kind of screen failure while that row
// is still open. The lab measures these before and after the fix: a run whose every failure is listed here is OPEN
// (red in every count, with the row's ID) instead of FAIL, so the nightly alert stays about regressions.
//
// WHEN A ROW MERGES, DELETE ITS LINE. From then on the same failure is a FAIL, and the lab goes red on it.
//   tabbar    the tab bar's bottom is not the viewport's bottom after resize, keyboard close or resume (BL-01)
//   axe       an axe-core WCAG 2.2 AA violation (BL-21)
//   small     a control under 44x44 px (BL-21; BL-20 lays the ground)
//   sideways  sideways scroll (BL-21)
export const OPEN_ROWS = Object.freeze({
  tabbar: "BL-01",
  axe: "BL-21",
  small: "BL-21",
  sideways: "BL-21",
});
