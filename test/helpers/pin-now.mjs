// BL-137: a date-bound test file imports this FIRST, before any helper that loads helpers/boot.mjs, so the whole
// file runs on one fixed instant (its own clock and every window it boots) unless TEST_NOW names another.
// boot.mjs reads TEST_NOW once when it loads, which is why this has to come first. test/weekday-guard.test.mjs
// runs such files on all seven days of the week through TEST_NOW, so a test that only holds on some weekdays fails
// there and not on the calendar.
import "./pin-tz.mjs"; // N5: and on Israel time, whatever the runner's zone
export const DEFAULT_NOW = "2026-12-16T09:00:00Z"; // a Wednesday, mid-week, mid-month
if (!process.env.TEST_NOW) process.env.TEST_NOW = DEFAULT_NOW;
