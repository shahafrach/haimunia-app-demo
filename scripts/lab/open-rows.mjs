// BL-40: which BOX-LOG queue row (QUEUE.md on branch coord-boxlog) owns each kind of screen failure while that row
// is still open. The lab measures these before and after the fix: a run whose every failure is listed here is OPEN
// (red in every count, with the row's ID) instead of FAIL, so the nightly alert stays about regressions.
//
// WHEN A ROW MERGES, DELETE ITS LINE. From then on the same failure is a FAIL, and the lab goes red on it.
//   tabbar    the tab bar's bottom is not the viewport's bottom after resize, keyboard close or resume (BL-01)
//   axe       an axe-core WCAG 2.2 AA violation (BL-21)
//   small     a control under 44x44 px (BL-21; BL-20 lays the ground)
//   sideways  sideways scroll (BL-21)
// Console lines a row owns, by pattern. WebKit logs BOX-LOG's interactive-widget viewport key as unknown on every
// page (as it did for the club's older builds); BL-01 drops that key.
export const OPEN_CONSOLE = Object.freeze([
  [/Viewport argument key "interactive-widget" not recognized/, "BL-01"],
]);

export const OPEN_ROWS = Object.freeze({
  tabbar: "BL-01",
  axe: "BL-21",
  small: "BL-21",
  sideways: "BL-21",
});
