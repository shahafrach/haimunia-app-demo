// BL-131: dates in the browser checks, as the app reads them.
//
// The app's "today" is the device's LOCAL day (todayISO in src/format.js). A seed written as
// toISOString().slice(0, 10) is the UTC day, which is yesterday for the first two hours after
// midnight in Asia/Jerusalem (and tomorrow in the evening west of UTC): desktop-layout failed every
// night from 00:00 to 02:00 because "today's" sets were seeded on the UTC day. Seed with these, or
// in the page with the app's own localISODate().
//
// To reproduce a date, pin the clock and the timezone of a check that calls pinClock/pageOptions:
//   CHECK_NOW=2026-12-16T00:30:00+02:00 CHECK_TZ=Asia/Jerusalem node desktop-layout.mjs
// CHECK_TZ sets the browser's timezone and this process's TZ, so both sides agree on the day.
// CHECK_NOW fixes Date in the page (timers still run, like page.clock.setFixedTime).
export const CHECK_TZ = process.env.CHECK_TZ || "";
if (CHECK_TZ) process.env.TZ = CHECK_TZ;
const PINNED = process.env.CHECK_NOW ? new Date(process.env.CHECK_NOW) : null;
if (PINNED && Number.isNaN(PINNED.getTime())) throw new Error(`CHECK_NOW is not a date: ${process.env.CHECK_NOW}`);

/** The check's "now": CHECK_NOW when pinned, else the check's own default pin, else the real time. */
export function checkNow(fallback = null) { return PINNED ? new Date(PINNED) : fallback ? new Date(fallback) : new Date(); }

/** The local calendar day of a Date, YYYY-MM-DD (the same as localISODate in src/format.js). */
export function localISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The local day n days before `from` (default: the check's now). */
export function localDaysAgo(n, from = checkNow()) {
  const d = new Date(from);
  d.setDate(d.getDate() - n);
  return localISO(d);
}

/** browser.newPage options with the pinned timezone, if any. */
export function pageOptions(options = {}) {
  return CHECK_TZ ? { ...options, timezoneId: CHECK_TZ } : options;
}

/**
 * Fix the page's clock at CHECK_NOW, or at the check's own default pin (a check whose expectations
 * depend on the weekday pins one). Call before page.goto.
 */
export async function pinClock(page, fallback = null) {
  const at = PINNED || fallback;
  if (at) await page.clock.setFixedTime(at);
}
