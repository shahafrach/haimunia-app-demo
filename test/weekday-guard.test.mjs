// BL-137: date-bound tests on every day of the week. A test that seeds "last week" or "this week" from today's
// date passes on some weekdays and fails on others (bl122's "no 'חזרה טובה'" passed Monday to Saturday and failed
// on every Sunday, because the circle week starts on Sunday). Each file below pins its own clock
// (helpers/pin-now.mjs), so the calendar no longer decides; this guard runs the date-bound tests of each file
// through TEST_NOW on all seven weekdays, at Sunday 00:30 in Israel (still Saturday in UTC), and across a month
// and a year boundary, so a weekday-only pass fails here on any day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// [file, the tests in it that depend on the week]
const FILES = [
  ["test/bl122-sets-and-target.test.mjs", "חזרה טובה|circle week"],
  ["test/circles-feed-week.test.mjs", "השבוע שלנו"],
  ["test/weekly-target-unset.test.mjs", "target"],
  ["test/home-screen.test.mjs", "week strip"],
  ["test/kind-numbers.test.mjs", "empty week"],
];
// [TEST_NOW, the runner's TZ (helpers/pin-tz.mjs puts the tests on Israel time whatever it is), what it is]
const DAYS = [
  ["2026-12-13T09:00:00Z", "UTC", "Sunday"],
  ["2026-12-14T09:00:00Z", "UTC", "Monday"],
  ["2026-12-15T09:00:00Z", "UTC", "Tuesday"],
  ["2026-12-16T09:00:00Z", "UTC", "Wednesday"],
  ["2026-12-17T09:00:00Z", "UTC", "Thursday"],
  ["2026-12-18T09:00:00Z", "UTC", "Friday"],
  ["2026-12-19T09:00:00Z", "UTC", "Saturday"],
  ["2026-12-19T22:30:00Z", "Asia/Jerusalem", "Sunday 00:30 in Israel, Saturday in UTC"],
  // N5 (P3-11): the CI runner's own zone at the same instant. Before helpers/pin-tz.mjs home-screen's week
  // strip failed here (the test's "today" was Saturday, the app's week had begun on Sunday in Israel).
  ["2026-12-19T22:30:00Z", "UTC", "Saturday 22:30 on a UTC runner, Sunday 00:30 in Israel"],
  ["2026-11-01T06:00:00Z", "Asia/Jerusalem", "Sunday the 1st of a month"],
  ["2027-01-02T22:30:00Z", "Asia/Jerusalem", "Sunday 3 Jan 00:30 in Israel, a week across the new year"],
];

function run(file, pattern, now, tz) {
  return new Promise((resolve) => {
    const env = { ...process.env, TEST_NOW: now, TZ: tz };
    delete env.NODE_TEST_CONTEXT; // a child of the runner reports to its own output, not to ours
    const child = spawn(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern", pattern, file], { cwd: ROOT, env });
    let out = "";
    child.stdout.on("data", (b) => { out += b; });
    child.stderr.on("data", (b) => { out += b; });
    child.on("close", (code) => resolve({ code, out }));
  });
}

for (const [file, pattern] of FILES) {
  test(`${file}: its week tests pass on every weekday and at the week's edges`, { timeout: 240000 }, async () => {
    const results = await Promise.all(DAYS.map(([now, tz]) => run(file, pattern, now, tz)));
    const bad = [];
    results.forEach(({ code, out }, i) => {
      const pass = Number((out.match(/^# pass (\d+)/m) || [])[1] || 0);
      if (code !== 0 || pass === 0) bad.push(`${DAYS[i][2]} (${DAYS[i][0]}, ${DAYS[i][1]}): exit ${code}, pass ${pass}\n${out.split("\n").filter((l) => /^\s*not ok|AssertionError|Error:/.test(l)).slice(0, 6).join("\n")}`);
    });
    assert.deepEqual(bad, [], bad.join("\n\n"));
  });
}
