// BL-06 (club Q-80): the calendar at its edges, on a fixed clock. Every case names the instant (UTC) and what an
// Israeli member's phone shows at that moment. The week starts on Sunday in Asia/Jerusalem (decisions.md), which is
// UTC+2 in winter and UTC+3 in summer. In 2026 summer time began on Friday 27 March at 02:00 (clocks to 03:00) and
// ended on Sunday 25 October at 02:00 (clocks back to 01:00).
//
// The app reads the device's own time zone for the private log (todayISO) and Asia/Jerusalem for the club; members
// are in Israel, so this file runs with the device in Israel too. The app windows boot on a pinned clock
// (helpers/boot.mjs pinClock); TEST_NOW=<iso> runs any other test file on another day the same way.
process.env.TZ = "Asia/Jerusalem";

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { bootApp, pinClock } from "./helpers/boot.mjs";

const require = createRequire(import.meta.url);
const P = require("../src/progress.js");
const root = {};
for (const f of ["circles-core.js", "sharing-core.js"]) new Function("window", readFileSync(new URL(`../src/community/${f}`, import.meta.url), "utf8"))(root);
const C = root.CirclesCore;
const S = root.SharingCore;

// [instant (UTC), Jerusalem day, week's Sunday, month of the benchmark, what the phone shows]
const EDGES = [
  ["2026-10-31T21:59:00Z", "2026-10-31", "2026-10-25", "2026-10-01", "Saturday 31 Oct 23:59, last minute of a week and of a month"],
  ["2026-10-31T22:00:00Z", "2026-11-01", "2026-11-01", "2026-11-01", "Sunday 1 Nov 00:00, still Saturday in UTC"],
  ["2026-11-01T06:00:00Z", "2026-11-01", "2026-11-01", "2026-11-01", "the 1st of a month, morning"],
  ["2026-11-30T21:59:00Z", "2026-11-30", "2026-11-29", "2026-11-01", "the last day of a month, 23:59"],
  ["2026-11-30T22:00:00Z", "2026-12-01", "2026-11-29", "2026-12-01", "00:00 on 1 Dec, still 30 Nov in UTC"],
  ["2026-12-31T22:30:00Z", "2027-01-01", "2026-12-27", "2027-01-01", "New Year, 00:30"],
  // Autumn: summer time ends on a Sunday, the first day of a week.
  ["2026-10-24T20:59:00Z", "2026-10-24", "2026-10-18", "2026-10-01", "Saturday 24 Oct 23:59, summer time"],
  ["2026-10-24T21:00:00Z", "2026-10-25", "2026-10-25", "2026-10-01", "Sunday 25 Oct 00:00, summer time"],
  ["2026-10-24T22:30:00Z", "2026-10-25", "2026-10-25", "2026-10-01", "01:30 the first time (summer time)"],
  ["2026-10-24T23:30:00Z", "2026-10-25", "2026-10-25", "2026-10-01", "01:30 the second time (winter time)"],
  // Spring: summer time starts on a Friday, mid-week; that week is one hour short.
  ["2026-03-26T23:59:00Z", "2026-03-27", "2026-03-22", "2026-03-01", "Friday 27 Mar 01:59, the last minute of winter time"],
  ["2026-03-27T00:00:00Z", "2026-03-27", "2026-03-22", "2026-03-01", "Friday 27 Mar 03:00, the first minute of summer time"],
  ["2026-03-28T20:59:00Z", "2026-03-28", "2026-03-22", "2026-03-01", "Saturday 28 Mar 23:59, end of the short week"],
  ["2026-03-28T21:00:00Z", "2026-03-29", "2026-03-29", "2026-03-01", "Sunday 29 Mar 00:00"],
];

test("BL-06: the club's day, week and benchmark month at the edges (CirclesCore)", () => {
  for (const [at, day, week, month, why] of EDGES) {
    const now = new Date(at);
    assert.equal(C.jerusalemDay(now), day, `${why}: day`);
    assert.equal(C.weekStartOf(C.jerusalemDay(now)), week, `${why}: week`);
    assert.equal(C.benchmarkMonth(now), month, `${why}: benchmark month`);
  }
});

test("BL-06: the home card's workouts this week turn over at Sunday 00:00 in Jerusalem, not in UTC", () => {
  const days = ["2026-10-25", "2026-10-27", "2026-10-31"];
  assert.equal(C.daysThisWeek(days, C.jerusalemDay(new Date("2026-10-31T21:59:00Z"))), 3, "Saturday 23:59: the week's three");
  assert.equal(C.daysThisWeek(days, C.jerusalemDay(new Date("2026-10-31T22:00:00Z"))), 0, "Sunday 00:00: a new week");
  // The week summer time ended in (it began that Sunday) and the short spring week each hold all their days.
  assert.equal(C.daysThisWeek(["2026-10-25", "2026-10-31"], "2026-10-31"), 2);
  assert.equal(C.daysThisWeek(["2026-03-22", "2026-03-27", "2026-03-28", "2026-03-29"], "2026-03-28"), 3);
});

test("BL-06: the weekly ring and weeks met (BoxLogProgress) at the turn of a week and across both DST changes", () => {
  assert.equal(P.weekStartOf("2026-10-31"), "2026-10-25");
  assert.equal(P.weekStartOf("2026-11-01"), "2026-11-01");
  assert.equal(P.weekStartOf("2026-03-28"), "2026-03-22");
  assert.equal(P.weekStartOf("2026-03-29"), "2026-03-29");
  const days = ["2026-10-18", "2026-10-21", "2026-10-25", "2026-10-31"];
  const sat = P.weeksYear(days, 2, "2026-10-31", 3);
  assert.deepEqual(sat.weeks.map((w) => [w.weekStart, w.count, w.current]), [["2026-10-11", 0, false], ["2026-10-18", 2, false], ["2026-10-25", 2, true]]);
  assert.equal(sat.metCount, 2, "Saturday: this week (25 Oct, the DST Sunday, and 31 Oct) is met");
  const sun = P.weeksYear(days, 2, "2026-11-01", 3);
  assert.deepEqual(sun.weeks.map((w) => [w.weekStart, w.count, w.current]), [["2026-10-18", 2, false], ["2026-10-25", 2, false], ["2026-11-01", 0, true]]);
  assert.equal(sun.metCount, 2, "Sunday: a new, empty week; last week stays met");
  assert.equal(sun.bestRun, 2, "an empty current week does not break the run");
  const spring = P.weeksYear(["2026-03-22", "2026-03-27", "2026-03-28"], 3, "2026-03-28", 1);
  assert.equal(spring.weeks[0].count, 3, "the 23-hour week keeps all three days");
  assert.equal(spring.metCount, 1);
});

test("BL-06: the weekly card offer comes on the first open of Sunday in Jerusalem, never on Saturday night", () => {
  const sat = C.jerusalemDay(new Date("2026-10-31T21:59:00Z"));
  const sun = C.jerusalemDay(new Date("2026-10-31T22:00:00Z"));
  assert.equal(S.lastWeekOffer({ today: sat, lastOffered: null }), null);
  assert.deepEqual(S.lastWeekOffer({ today: sun, lastOffered: null }), { thisWeek: "2026-11-01", offerWeek: "2026-10-25" });
  assert.equal(S.lastWeekOffer({ today: sun, lastOffered: "2026-11-01" }), null, "once per week");
  // The Sunday summer time ended.
  assert.deepEqual(S.lastWeekOffer({ today: C.jerusalemDay(new Date("2026-10-24T21:00:00Z")), lastOffered: "2026-10-18" }), { thisWeek: "2026-10-25", offerWeek: "2026-10-18" });
});

test("BL-06: the app's today, last-14-days cutoff and week streak, on the page's own clock", async () => {
  // Sunday 1 Nov 00:30 on the phone, 31 Oct in UTC.
  let window = await bootApp({ now: "2026-10-31T22:30:00Z" });
  assert.equal(window.todayISO(), "2026-11-01", "the ring's today is the phone's day");
  // Fixed here: the streak's weeks ran Friday to Thursday (epoch weeks at local midnight). Now Sunday to Saturday.
  const wb = (d) => window.weekBucket(d);
  assert.equal(wb("2026-10-25"), wb("2026-10-31"), "Sunday and Saturday of one week");
  assert.equal(wb("2026-10-29"), wb("2026-10-30"), "Thursday and Friday of one week (the old boundary)");
  assert.equal(wb("2026-11-01"), wb("2026-10-31") + 1, "Saturday to Sunday is the next week");
  assert.equal(wb("2026-03-29"), wb("2026-03-28") + 1, "and across the spring change");
  assert.equal(wb("2026-03-22"), wb("2026-03-28"), "the short week is one week");
  assert.equal(wb("2027-01-03"), wb("2026-12-27") + 1, "and across New Year");

  // Saturday 28 Mar 00:30, the first hour after the 23-hour Friday. Fixed here: N x 24 h ago landed a day early.
  window = await bootApp({ now: "2026-03-27T21:30:00Z" });
  assert.equal(window.todayISO(), "2026-03-28");
  assert.equal(window.localISODateDaysAgo(1), "2026-03-27");
  assert.equal(window.localISODateDaysAgo(14), "2026-03-14");
  assert.equal(window.localISODate(new Date(Date.parse("2026-03-27T21:30:00Z") - 14 * 86400000)), "2026-03-13", "the old arithmetic, for the record");
});

// circles.js and posts.js are strict scripts, so their functions are not reachable on a booted page; each is taken
// from its file and run with the club's calendar and a clock pinned to the instant.
function fromSource(file, name, params) {
  const src = readFileSync(new URL(`../src/community/${file}`, import.meta.url), "utf8");
  const at = src.indexOf(`  function ${name}(`);
  assert.ok(at > 0, `${name} in ${file}`);
  const body = src.slice(at, src.indexOf("\n  }\n", at) + 4);
  return (...args) => new Function(...params, `${body}\nreturn ${name};`)(...args);
}

test("BL-06: the club's benchmark of the month and a post's training day follow the Jerusalem calendar", () => {
  // Sunday 1 Nov 00:30 in Jerusalem.
  const clock = pinClock({ Date }, "2026-10-31T22:30:00Z");
  const benchmarkIsCurrent = fromSource("circles.js", "benchmarkIsCurrent", ["CIRCLES", "Date"])(C, clock);
  const club = (month) => ({ benchmark_enabled: true, benchmark: { wod: "fran" }, benchmark_month: month });
  assert.equal(benchmarkIsCurrent(club("2026-11-01")), true, "November's benchmark is current from 00:00 on the 1st");
  assert.equal(benchmarkIsCurrent(club("2026-10-01")), false, "and October's is over");
  const day = fromSource("posts.js", "postTrainingDay", ["CirclesCore", "Date"])(C, clock);
  // Fixed here: created_at's first ten characters are the UTC date, a day behind until 02:00/03:00.
  assert.equal(day({ created_at: "2026-10-31T22:30:00Z" }), "2026-11-01", "a post written at 00:30 is that day's");
  assert.equal(day({ created_at: "2026-07-14T21:30:00+00:00" }), "2026-07-15", "summer time too");
  assert.equal(day({ metadata: { workout_date: "2026-10-30" }, created_at: "2026-10-31T22:30:00Z" }), "2026-10-30", "the workout's own date wins");
  assert.equal(day({ occurred_on: "2026-10-29" }), "2026-10-29");
  assert.equal(day({}), "2026-11-01", "no date at all: today in Jerusalem");
});
