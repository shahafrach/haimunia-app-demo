// BL-40: which BOX-LOG queue row (QUEUE.md on branch coord-boxlog) owns each kind of screen failure while that row
// is still open. The lab measures these before and after the fix: a run whose every failure is listed here is OPEN
// (red in every count, with the row's ID) instead of FAIL, so the nightly alert stays about regressions.
//
// WHEN A ROW MERGES, DELETE ITS LINE. From then on the same failure is a FAIL, and the lab goes red on it.
// Merged, so their failures are FAIL now: BL-01 (tab bar, PR 215), BL-16 (two tabs, analytics_events, PR 228),
// BL-11 (Face ID, PR 233; persona N runs), BL-21 (axe, controls under 44x44 px and sideways scroll: the last lab
// finding, the update banner's button-name, is fixed and scripts/browser-check/a11y-axe-scan.mjs gates every screen).
// The kinds a row can own: tabbar, axe, small (a control under 44x44 px), sideways (sideways scroll).
// Console lines a row owns, by pattern: [RegExp, "BL-xx"]. Empty now: BL-01 (merged 2026-12-08, PR 215) dropped the
// interactive-widget viewport key whose "not recognized" line WebKit logged on every BOX-LOG page.
// BL-61 (PR 242) and BL-62 fixed the two-tab 401 on invite_redemptions at its source (no request without the
// member's session). BL-64 owns the one that is left, and only that one: the lab's local stack, whose auth and API
// clocks differ by 2 s or more, refuses the first anonymous read once with PGRST303 ("JWT issued at future"), and
// the app's retry recovers. The line is OPEN only when every 401 on invite_redemptions in that run's backend log
// says PGRST303; any other 401, or one without PGRST303, stays a FAIL.
export const INVITE_REDEMPTIONS_401 = /status of 401 \(Unauthorized\) @ .*\/rest\/v1\/invite_redemptions/;
/** True when the run's backend log has 401s on invite_redemptions and every one of them is PGRST303. */
export function only303OnInviteRedemptions(r) {
  const lines = ((r && r.http) || []).filter((h) => /^401 \S+ \/rest\/v1\/invite_redemptions\b/.test(h));
  return lines.length > 0 && lines.every((h) => /"code":"PGRST303"/.test(h));
}
export const OPEN_CONSOLE = Object.freeze([
  [INVITE_REDEMPTIONS_401, "BL-64", only303OnInviteRedemptions],
]);

export const OPEN_ROWS = Object.freeze({});
