// BL-75: the monthly recap. From the 1st of a month until the member dismisses it, Home shows one
// calm card about the month before; it opens a recap page (יומן > ימים) with the month's numbers and
// a share-as-image button, and walks back through past months. All of it from this device: workouts
// are training days, PRs count once per lift per day, the lift done most, days trained together
// (in a circle), weeks met. No comparison with anyone, no ranking, no streak.
import { test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { bootCommunity, waitFor, pinClock } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { createCirclesMock, bootCircle, click, ME, FRIEND } from "./helpers/circles.mjs";

const require = createRequire(import.meta.url);
const P = require("../src/progress.js");
const S = require("../src/share-cards.js");

// ---- Pure ---------------------------------------------------------------------------------------

const NOV = {
  month: "2026-11",
  sets: [
    // Three sets of squat on Nov 3 and one on Nov 10; deadlift on Nov 3 and Nov 17 (a tie on days,
    // broken by sets); an October set that must not count.
    { date: "2026-11-03", id: "back-squat", name: "Back Squat" }, { date: "2026-11-03", id: "back-squat", name: "Back Squat" },
    { date: "2026-11-03", id: "back-squat", name: "Back Squat" }, { date: "2026-11-10", id: "back-squat", name: "Back Squat" },
    { date: "2026-11-03", id: "deadlift", name: "Deadlift" }, { date: "2026-11-17", id: "deadlift", name: "Deadlift" },
    { date: "2026-10-31", id: "deadlift", name: "Deadlift" }, { date: "2026-10-30", id: "deadlift", name: "Deadlift" },
  ],
  days: ["2026-10-30", "2026-10-31", "2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24", "2026-11-29", "2026-12-01"],
  // Two PR events for squat on one day (a duplicate must count once), deadlift the same day, squat again.
  prs: [{ id: "back-squat", date: "2026-11-03" }, { id: "back-squat", date: "2026-11-03" }, { id: "deadlift", date: "2026-11-03" }, { id: "back-squat", date: "2026-11-10" }, { id: "deadlift", date: "2026-10-31" }],
  target: 1,
  together: ["2026-11-10", "2026-11-10", "2026-11-11", "2026-10-31"],
};

test("monthRecap: workouts are training days, PRs once per lift per day, the lift done most", () => {
  const r = P.monthRecap(NOV);
  assert.equal(r.workouts, 5, "Nov 3, 10, 17, 24 and 29: three sets on one day are one workout");
  assert.equal(r.prs, 3, "squat and deadlift on Nov 3, squat on Nov 10");
  assert.deepEqual(r.topLift, { id: "back-squat", name: "Back Squat", days: 2 }, "a tie on days goes to more sets");
  assert.equal(r.together, 1, "together only on a day I trained that month (Nov 11 was not one), each day once");
});

test("monthRecap: weeks met are the weeks that end in the month", () => {
  // Saturdays of November 2026: 7, 14, 21, 28. Nov 29 starts a week that ends in December.
  assert.equal(P.monthRecap(NOV).weeksMet, 4);
  assert.equal(P.monthRecap({ ...NOV, target: 2 }).weeksMet, 0, "one workout a week is short of 2, and nothing scolds it");
  // Oct 25 to 31 ends in October: its two days count there, not in November.
  assert.equal(P.monthRecap({ ...NOV, month: "2026-10", target: 2 }).weeksMet, 1);
  assert.equal(P.monthRecap({ ...NOV, target: 0 }).weeksMet, 0, "no target, nothing measured");
});

test("monthRecap: outside a circle there is no together number, and an empty month is all zero", () => {
  assert.equal(P.monthRecap({ ...NOV, together: null }).together, null);
  const empty = P.monthRecap({ ...NOV, month: "2026-09" });
  assert.deepEqual([empty.workouts, empty.prs, empty.topLift, empty.weeksMet], [0, 0, null, 0]);
});

test("recapCardMonth: the month before, from the 1st until dismissed; none for an empty month", () => {
  assert.equal(P.previousMonth("2026-12-01"), "2026-11");
  assert.equal(P.previousMonth("2027-01-15"), "2026-12");
  assert.equal(P.shiftMonth("2026-01", -1), "2025-12");
  assert.equal(P.recapCardMonth("2026-12-01", "", 4), "2026-11", "on the 1st");
  assert.equal(P.recapCardMonth("2026-12-15", "", 4), "2026-11", "still there mid-month until dismissed");
  assert.equal(P.recapCardMonth("2026-12-15", "2026-11", 4), "", "dismissed: gone for the rest of the month");
  assert.equal(P.recapCardMonth("2027-01-01", "2026-11", 4), "2026-12", "next month brings the next card");
  assert.equal(P.recapCardMonth("2026-12-01", "", 0), "", "no workouts, no card");
});

test("the month card layout: my numbers only, no weight, no ranking", () => {
  const L = S.buildMonthLayout({ monthLabel: "נובמבר 2026", memberName: "דנה", workouts: 1, prs: 3, topLift: "Back Squat", topLiftDays: 2, together: null, weeksMet: 4, weight: 140, rank: 1 });
  assert.deepEqual(L.tiles.map((t) => [t.value, t.label]), [[1, "אימון"], [3, "שיאים חדשים"], [4, "שבועות ביעד"]]);
  assert.equal(L.topLiftLine, "2 ימים");
  assert.ok(!/140|מקום|דירוג|רצף/.test(JSON.stringify(L)), "nothing the caller did not ask for reaches the card");
  assert.equal(S.buildMonthLayout({ monthLabel: "x", workouts: 2, prs: 0, together: 1, weeksMet: null }).tiles.length, 3, "together shows in a circle");
});

// ---- The app ------------------------------------------------------------------------------------

const $ = (w, s) => w.document.querySelector(s);
const NOW = "2026-12-15T10:00:00";
let n = 0;
const row = (date, exerciseId, weight, reps) => ({ id: "r" + ++n, ts: Date.parse(date + "T08:00:00Z") + n, updatedAt: Date.now(), date, exerciseId, type: "reps", weight, reps, sets: 1, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
// History in October, then November: squat 3 rising sets on Nov 3 (one PR), squat Nov 10 (PR),
// deadlift Nov 3 (PR, same day, another lift) and Nov 17. A WOD on Nov 24 makes a fourth workout.
const SEED = [
  row("2026-10-01", "back-squat", 100, 5), row("2026-10-08", "back-squat", 100, 5), row("2026-10-15", "back-squat", 100, 5),
  row("2026-10-02", "deadlift", 140, 5), row("2026-10-09", "deadlift", 140, 5), row("2026-10-16", "deadlift", 140, 5),
  row("2026-11-03", "back-squat", 102.5, 5), row("2026-11-03", "back-squat", 105, 5), row("2026-11-03", "back-squat", 107.5, 5),
  row("2026-11-10", "back-squat", 110, 5), row("2026-11-03", "deadlift", 150, 5), row("2026-11-17", "deadlift", 140, 5),
];
async function seed(window) {
  for (const s of SEED) await window.dbPut(s);
  await window.dbPutWodEntry({ id: "w1", wodId: "fran", date: "2026-11-24", scoreType: "time", rx: true, timeSeconds: 300, ts: Date.parse("2026-11-24T08:00:00Z") });
  await window.reloadFromDb();
}
async function home(window) {
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-week-ring]"), 4000);
}

test("Home: the card about November, its numbers on the recap page, and a dismissal that holds", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  pinClock(window, NOW);
  window.localStorage.setItem("haimunia-demo:personalWeeklyTarget", "1");
  await seed(window);
  await home(window);
  const card = $(window, '[data-recap-card="2026-11"]');
  assert.ok(card, "the card about the month before, mid-month while not dismissed");
  assert.match(card.textContent, /החודש שלכם: נובמבר/);
  assert.match(card.textContent, /4 אימונים · 3 שיאים חדשים/);
  assert.ok(!/מקום|דירוג|רצף|%/.test(card.textContent));

  click(window, '[data-action="open-recap"][data-month="2026-11"]');
  await waitFor(() => !!$(window, '[data-recap-page="2026-11"]'), 4000);
  const stat = (k) => $(window, `[data-recap-stat="${k}"]`);
  assert.equal(stat("workouts").querySelector("b").textContent.trim(), "4", "Nov 3, 10, 17 and the WOD on 24");
  assert.equal(stat("prs").querySelector("b").textContent.trim(), "3", "three rising sets on one day are one PR");
  assert.match(stat("top-lift").textContent, /סקוואט אחורי/);
  assert.match(stat("top-lift").textContent, /2 ימים/);
  assert.equal(stat("weeks-met").querySelector("b").textContent.trim(), "4");
  assert.equal(stat("together"), null, "not in a circle: no together number");
  assert.ok($(window, '[data-recap-share]'), "the share button (drawn as an image in Chromium; jsdom has no canvas)");
  assert.ok($(window, ".journal-seg"), "the page is part of יומן");
  // Past months: October has workouts, December is not over.
  assert.ok($(window, '.recap-past [data-month="2026-10"]'));
  assert.ok($(window, '[aria-label="החודש הבא"]').disabled, "December is not over yet");

  // An empty month: a kind line and no numbers.
  click(window, '[data-action="open-recap"][aria-label="החודש הקודם"]');
  await waitFor(() => !!$(window, '[data-recap-page="2026-10"]'), 4000);
  click(window, '[data-action="open-recap"][aria-label="החודש הקודם"]');
  await waitFor(() => !!$(window, '[data-recap-page="2026-09"]'), 4000);
  assert.ok($(window, '[data-recap-empty="1"]'));
  assert.equal($(window, "[data-recap-share]"), null, "nothing to share");

  await home(window);
  click(window, '[data-action="recap-dismiss"]');
  await waitFor(() => !$(window, "[data-recap-card]"), 4000);
  assert.equal(window.localStorage.getItem("haimunia-demo:recapDismissed"), "2026-11", "kept on this device");
  window.render();
  assert.equal($(window, "[data-recap-card]"), null, "still gone mid-month after a render");
});

test("a dismissal stored on this device hides the card; the calendar still opens that recap", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  pinClock(window, NOW);
  window.localStorage.setItem("haimunia-demo:recapDismissed", "2026-11");
  await seed(window);
  await home(window);
  assert.equal($(window, "[data-recap-card]"), null);
  window.switchAppTab("calendar");
  await waitFor(() => !!$(window, "#calGrid"), 4000);
  click(window, '[data-action="cal-prev"]');
  await waitFor(() => !!$(window, '#calRecapLink [data-month="2026-11"]'), 4000);
  click(window, '#calRecapLink [data-month="2026-11"]');
  await waitFor(() => !!$(window, '[data-recap-page="2026-11"]'), 4000);
  click(window, '[data-action="switch-tab"][data-tab="calendar"].recap-back');
  await waitFor(() => !!$(window, "#calGrid"), 4000);
});

test("in a circle: days trained together come from the loaded feed's confirmed partners", async () => {
  const mock = createCirclesMock({ feed: [
    { post_id: "t1", author_id: ME, author_name: "אני", author_emoji: "🔥", post_type: "POST_WORKOUT", title: "סקוואט", result_text: "סקוואט", body: null, metadata: {}, occurred_on: "2026-11-10", published_at: "2026-11-10T10:00:00Z", reaction_counts: {}, my_reactions: [], unreacted_pr: false },
    { post_id: "t2", author_id: FRIEND, author_name: "גל", author_emoji: "🌿", post_type: "POST_WORKOUT", title: "ריצה", result_text: "ריצה", body: null, metadata: {}, occurred_on: "2026-11-17", published_at: "2026-11-17T10:00:00Z", reaction_counts: {}, my_reactions: [], unreacted_pr: false },
  ] });
  mock.onRpc("post_training_partners_for", () => ({ data: [{ post_id: "t1", user_id: FRIEND, display_name: "גל", handle: "gal" }], error: null }));
  const window = await bootCircle(mock);
  pinClock(window, NOW);
  await seed(window);
  await waitFor(() => (window.communityTogetherDays("2026-11") || []).length === 1, 4000);
  assert.deepEqual(window.communityTogetherDays("2026-11"), ["2026-11-10"], "Nov 17 was the friend's alone");
  window.switchAppTab("home");
  await waitFor(() => !!$(window, '[data-recap-card="2026-11"]'), 4000);
  const before = mock.rpcCalls.length;
  click(window, '[data-action="open-recap"][data-month="2026-11"]');
  await waitFor(() => !!$(window, '[data-recap-page="2026-11"]'), 4000);
  assert.equal($(window, '[data-recap-stat="together"] b').textContent.trim(), "1");
  assert.match($(window, '[data-recap-stat="together"]').textContent, /יום יחד במעגל/);
  assert.deepEqual(mock.rpcCalls.slice(before).map((c) => c.name), [], "the recap asks the server for nothing");
});
