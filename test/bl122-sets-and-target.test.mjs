// BL-122 (per-set logging, the rest timer, the day's note) and BL-123 (a personal weekly target
// without a circle; the circle week marks "בהפסקה" and "חזרה טובה"; a tap on a day says who trained).
import "./helpers/pin-now.mjs"; // BL-137: one fixed day unless TEST_NOW; the weekday guard runs every day
import { test } from "node:test";
import assert from "node:assert";
import { createCirclesMock, bootCommunity, bootCircle, waitFor, tick, click, ME, FRIEND, FRIEND2, CIRCLE_A } from "./helpers/circles.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const $ = (w, s) => w.document.querySelector(s);
const $$ = (w, s) => [...w.document.querySelectorAll(s)];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

async function seedLog(window, sets) {
  let i = 0;
  for (const s of sets) {
    await window.dbPut({ id: "seed-" + i, ts: Date.now() - i * 1000 - 86400000 * (s.ago || 0), updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", sets: 1, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "", ...s, date: daysAgo(s.ago || 0) });
    i++;
  }
  await window.reloadFromDb();
}
async function openHome(window) {
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-composer]") && !!$(window, "[data-week-ring]"), 4000);
}
function closeMomentIfOpen(window) {
  const b = $(window, '#momentOverlay.open [data-action="close-moment"]');
  if (b) b.click();
}
// A deadlift last, so the repeat card is the deadlift and Back Squat is a chip (as in home-screen.test).
const LOG = [{ exerciseId: "deadlift", weight: 120, reps: 3, ago: 1 }, { weight: 100, reps: 5, ago: 21 }, { weight: 100, reps: 5, ago: 14 }, { weight: 100, reps: 5, ago: 7 }];

// WP-B (I-04): no "עוד סט" step. A save keeps the card on the numbers, the values carried over and the button
// reading "שמירת סט N", so five sets are five taps; the done sheet comes only for a record or a met week.
test("per set: a save keeps the card on the numbers, the values carried over, each set has its own numbers", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG);
  await openHome(window);
  click(window, '[data-action="home-ex"][data-id="back-squat"]');
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  click(window, '[data-action="home-save"]');
  await waitFor(() => $$(window, "[data-home-set-row]").length === 1, 4000);
  assert.equal($(window, "#momentOverlay.open"), null, "a plain first set: no done sheet");
  assert.ok($(window, '[data-home-composer="num"]'), "the card stays on the numbers");
  assert.match($(window, "[data-home-set-row]").textContent, /סט 1/);
  assert.match($(window, "[data-home-set-row]").textContent, /מקסימום משוער/, "the estimate per set");
  assert.ok($(window, "[data-home-set-row].is-new .setlist__tick"), "the saved row carries the tick");
  assert.match($(window, "#appToastBar").textContent, /נשמר/, "and the toast");
  assert.ok($(window, '#appToastBar [data-action="toast-action"]'), "with its undo");
  const vals = $$(window, ".composer [data-home-num]").map((n) => n.value);
  assert.deepEqual(vals, ["100", "5", "1"], "the values carried over");
  assert.match($(window, '[data-action="home-save"]').textContent, /שמירת סט 2/);
  // A heavier second set, fewer reps: its own weight and reps.
  click(window, '[data-action="home-inc"][data-k="w"][data-d="1"]');
  click(window, '[data-action="home-inc"][data-k="r"][data-d="-1"]');
  const moments = () => $$(window, "#momentOverlay.open").length;
  click(window, '[data-action="home-save"]');
  await waitFor(() => $$(window, "[data-home-set-row]").length === 2, 4000);
  const today = window.entriesFor("back-squat").filter((e) => e.date === daysAgo(0));
  assert.equal(today.length, 2, "two entries, one per set");
  assert.deepEqual(today.map((e) => [e.weight, e.reps, e.sets]).sort(), [[100, 5, 1], [102.5, 4, 1]].sort());
  // Data compatibility: the same entry shape as before, no new field to sync.
  for (const e of today) assert.deepEqual(Object.keys(e).sort(), ["blockLabel", "date", "durationSeconds", "est1RM", "exerciseId", "groupId", "id", "isPR", "reps", "sets", "ts", "type", "updatedAt", "weight"]);
  assert.ok(today.every((e) => e.est1RM > 0), "the estimate is stored per set");
  // 102.5 x 4 beats the 100 x 5 estimate: a record, so the second set may open the moment; a plain one would not.
  assert.ok(moments() <= 1);
  closeMomentIfOpen(window);
  // Leaving the card ends the lift: back to the choice, the 1-tap repeat still there.
  click(window, '[data-home-composer="num"] [data-action="home-back"]');
  await waitFor(() => !!$(window, '[data-home-composer="pick"]'), 2000);
  assert.ok($(window, '[data-action="home-repeat"]'), "the 1-tap repeat stays");
});

test("a sets stepper logs several sets in one save, and the button says how many", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG);
  await openHome(window);
  click(window, '[data-action="home-ex"][data-id="back-squat"]');
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  for (let i = 0; i < 4; i++) click(window, '[data-action="home-inc"][data-k="s"][data-d="1"]');
  assert.match($(window, '[data-action="home-save"]').textContent, /שמירת 5 סטים/);
  click(window, '[data-action="home-save"]');
  await waitFor(() => $$(window, "[data-home-set-row]").length === 1, 4000);
  const today = window.entriesFor("back-squat").filter((e) => e.date === daysAgo(0));
  assert.deepEqual(today.map((e) => e.sets), [5], "one entry of five sets");
});

test("a plain second set is quiet: no done screen after the first", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG);
  await openHome(window);
  click(window, '[data-action="home-repeat"]');
  await waitFor(() => $$(window, "[data-home-set-row]").length === 1, 4000);
  closeMomentIfOpen(window);
  await waitFor(() => !$(window, "#momentOverlay.open"), 2000);
  click(window, '[data-action="home-inc"][data-k="w"][data-d="-1"]');
  click(window, '[data-action="home-save"]');
  await waitFor(() => $$(window, "[data-home-set-row]").length === 2, 4000);
  await tick(50);
  assert.equal($(window, "#momentOverlay.open"), null, "the second, lighter set gets the quiet check only");
});

test("the rest timer: off by default, a pill picks the length, it starts after a save, no permission prompt", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  let asked = 0;
  window.Notification = function () {};
  window.Notification.permission = "default";
  window.Notification.requestPermission = async () => { asked++; return "denied"; };
  await seedLog(window, LOG);
  await openHome(window);
  click(window, '[data-action="home-ex"][data-id="back-squat"]');
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  assert.match($(window, '[data-action="rest-cycle"]').textContent, /מנוחה: בלי/);
  click(window, '[data-action="rest-cycle"]');
  await waitFor(() => /1:00/.test($(window, '[data-action="rest-cycle"]').textContent), 2000);
  click(window, '[data-action="rest-cycle"]');
  await waitFor(() => /1:30/.test($(window, '[data-action="rest-cycle"]').textContent), 2000);
  assert.equal(window.localStorage.getItem("haimunia-demo:restSeconds"), "90", "kept on this device");
  click(window, '[data-action="home-save"]');
  await waitFor(() => !!$(window, '[data-rest-timer="running"] [data-rest-left]'), 4000);
  assert.match($(window, "[data-rest-left]").textContent, /^1:(30|29)$/);
  assert.equal($(window, "[data-rest-left]").getAttribute("role"), "timer", "a timer region, not a live one every second");
  assert.equal(asked, 0, "no notifications prompt without a tap");
  // The opt-in asks only on its own tap.
  click(window, '[data-action="rest-notify"]');
  await waitFor(() => asked === 1, 2000);
  click(window, '[data-action="rest-stop"]');
  await waitFor(() => !$(window, '[data-rest-timer="running"]'), 2000);
});

test("the day's note: one line on the card, the same note as the calendar's", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG);
  await openHome(window);
  click(window, '[data-action="home-repeat"]');
  await waitFor(() => !!$(window, "[data-session-note]"), 4000);
  closeMomentIfOpen(window);
  const input = $(window, "[data-session-note]");
  assert.equal(input.dataset.sessionNote, daysAgo(0));
  assert.equal(input.closest("label").textContent.includes("הערה ליום"), true, "a visible label");
  input.value = "אנרגיה טובה";
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
  await waitFor(async () => (await window.dbGetSetting("sessionNote:" + daysAgo(0))) === "אנרגיה טובה", 2000);
});

test("the full log: 'עוד סט' puts the last set of the lift back as one set, with the rest pill beside it", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, [...LOG, { weight: 80, reps: 3, sets: 3, ago: 0 }]);
  window.startLogSameLift("back-squat");
  await waitFor(() => !!$(window, "[data-log-set-tools]"), 3000);
  assert.ok($(window, '[data-log-set-tools] [data-action="rest-cycle"]'));
  window.document.querySelector('[data-action="log-add-set"]').click();
  await tick(20);
  const val = (f) => $(window, `.stepper-val[data-field="${f}"]`).value;
  assert.deepEqual([val("weight"), val("reps"), val("sets")], ["80", "3", "1"]);
});

test("a personal weekly target from Home's week strip, kept on the device, used when there is no circle target", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, [...LOG, { weight: 100, reps: 5, ago: 0 }]);
  await openHome(window);
  assert.equal(window.homeSummary().target, 0, "no target until one is set");
  click(window, '[data-personal-target="unset"] [data-action="ptarget-open"]');
  await waitFor(() => !!$(window, '[data-personal-target="edit"]'), 2000);
  assert.equal($(window, "[data-ptarget-value]").textContent, "3", "starts from the default");
  click(window, '[data-action="ptarget-step"][data-d="1"]');
  await waitFor(() => $(window, "[data-ptarget-value]").textContent === "4", 2000);
  click(window, '[data-action="ptarget-close"]');
  await waitFor(() => !!$(window, '[data-personal-target="set"]'), 2000);
  assert.equal(window.localStorage.getItem("haimunia-demo:personalWeeklyTarget"), "4");
  assert.equal(window.homeSummary().target, 4, "Home and the done screen read it");
  assert.equal(window.effectiveWeeklyTarget(0), 4);
  assert.equal(window.effectiveWeeklyTarget(5), 5, "a circle target wins");
  assert.match($(window, "[data-week-next]").textContent, /עוד \d+ השבוע|עוד אימון אחד השבוע|היעד השבועי הושג|השבוע מתחיל מחדש/);
  click(window, '[data-action="ptarget-open"]');
  await waitFor(() => !!$(window, '[data-action="ptarget-clear"]'), 2000);
  click(window, '[data-action="ptarget-clear"]');
  await waitFor(() => !!$(window, '[data-personal-target="unset"]'), 2000);
  assert.equal(window.homeSummary().target, 0);
});

test("one helper: every target reader goes through effectiveWeeklyTarget (sibling drift)", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const ui = fs.readFileSync(new URL("../src/community/circles-ui.js", import.meta.url), "utf8");
  assert.match(app, /function weeklyTargetForRing\(\) \{\n\s+return effectiveWeeklyTarget\(/);
  assert.match(ui, /window\.effectiveWeeklyTarget\(circleT\)/, "the circle hero");
  assert.doesNotMatch(app.replace(/function personalWeeklyTarget[\s\S]*?\n\}\n/, "").replace(/function setPersonalWeeklyTarget[\s\S]*?\n\}\n/, ""), /localStorage\.getItem\(PERSONAL_TARGET_KEY\)/, "one reader of the stored target");
});

test("the circle week: a paused member is 'בהפסקה', a return after a week without is 'חזרה טובה', a tap on a day says who", async () => {
  const week = [
    { user_id: FRIEND, display_name: "דנה", emoji: "🦁", workouts: 1, target: 3, percent: 33, paused: false, weeks_met: 2 },
    { user_id: ME, display_name: "אני", emoji: "💪", workouts: 0, target: null, percent: null, paused: false, weeks_met: 0 },
    { user_id: FRIEND2, display_name: "גל", emoji: "🌿", workouts: null, target: null, percent: null, paused: true, weeks_met: null },
  ];
  const row = (id, day, author = FRIEND, name = "דנה") => ({ post_id: id, author_id: author, author_name: name, author_emoji: "🦁", post_type: "POST_WORKOUT", title: "סקוואט", result_text: null, body: null, metadata: {}, occurred_on: day, published_at: day + "T10:00:00Z", reaction_counts: {}, my_reactions: [], unreacted_pr: false });
  const mock = createCirclesMock({ week, feed: [row("a", daysAgo(0)), row("b", daysAgo(15))] });
  mock.db.circle_members.push({ club_id: CIRCLE_A, user_id: FRIEND2, role: "member", joined_at: "2026-10-03T00:00:00Z", share_defaults: {}, profiles: { display_name: "גל", emoji: "🌿" } });
  const window = await bootCircle(mock);
  await waitFor(() => !!$(window, `[data-circle-week="ours"] [data-member-mark="back"]`) && !!$(window, '[data-member-mark="paused"]'), 4000);
  assert.match($(window, '[data-member-mark="back"]').textContent, /דנה.*חזרה טובה/);
  assert.match($(window, '[data-member-mark="paused"]').textContent, /גל.*בהפסקה/);
  const hero = $(window, '[data-circle-week="ours"]');
  assert.ok(!/%|מקום|דירוג/.test(hero.textContent), "no ranking, no percent");
  // Tap today: who trained, under the strip; tap again closes it.
  click(window, '[data-circle-week="ours"] .c4-day.is-today');
  await waitFor(() => !!$(window, "[data-week-day-detail]"), 2000);
  assert.match($(window, "[data-week-day-detail]").textContent, /דנה/);
  assert.ok($(window, ".c4-day.is-today.is-open"));
  assert.equal($$(window, ".c4-days li").length, 7, "the keyboard way in: every day as a row");
  click(window, '[data-circle-week="ours"] .c4-day.is-today');
  await waitFor(() => !$(window, "[data-week-day-detail]"), 2000);
});

test("no 'חזרה טובה' when the feed does not reach last week, or the member trained last week", async () => {
  const week = [{ user_id: FRIEND, display_name: "דנה", emoji: "🦁", workouts: 2, target: 3, percent: 67, paused: false, weeks_met: 2 }];
  const row = (id, day) => ({ post_id: id, author_id: FRIEND, author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "x", result_text: null, body: null, metadata: {}, occurred_on: day, published_at: day + "T10:00:00Z", reaction_counts: {}, my_reactions: [], unreacted_pr: false });
  // BL-137: "last week" is the Sunday-first week before this one, so its days are counted from today's weekday.
  // daysAgo(8) was in last week on Monday to Saturday and the Saturday before it on a Sunday.
  // N5: the local weekday is the Jerusalem weekday, because helpers/pin-tz.mjs puts the run on Israel time.
  const dow = new Date().getDay();
  const lastWeek = daysAgo(dow + 4), beforeLastWeek = daysAgo(dow + 14);
  const mock = createCirclesMock({ week, feed: [row("a", daysAgo(0)), row("b", lastWeek), row("c", beforeLastWeek)] });
  const window = await bootCircle(mock);
  await waitFor(() => !!$(window, '[data-circle-week="ours"] .c4-legend'), 4000);
  await tick(30);
  assert.equal($(window, '[data-member-mark="back"]'), null);
});

// ---- Review fixes: records and shares are by day, not by entry -------------------------------
const rowAt = (id, ago, weight, reps = 5, ts) => ({ id, ts: ts || Date.now() - 86400000 * ago, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight, reps, sets: 1, isPR: false, est1RM: Math.round(weight * (1 + reps / 30) * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(ago) });
async function seedRows(window, rows) { for (const r of rows) await window.dbPut(r); await window.reloadFromDb(); }

test("four rising sets on a lift's first day are not a record anywhere (the gate counts earlier days)", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedRows(window, [100, 105, 110, 115].map((w, i) => rowAt("f" + i, 0, w, 5, Date.now() + i)));
  assert.equal(window.celebratablePrEntryIds().size, 0, "no PR badge or medal count");
  assert.deepEqual(window.BoxLogProgress.repMaxPrs(window.entriesFor("back-squat"), { minPrior: 3 }), [], "no rep-max PR");
  assert.equal(Object.values(window.categoryPRCounts()).reduce((a, b) => a + b, 0), 0);
});

test("four rising sets saved from the card on a first day: no 'שיא אישי חדש' and no PR badge", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await openHome(window);
  click(window, '[data-action="home-ex"][data-home-first-lift="1"][data-id="deadlift"]');
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  const titles = [];
  for (let k = 0; k < 4; k++) {
    if (k) click(window, '[data-action="home-inc"][data-k="w"][data-d="1"]');
    click(window, '[data-action="home-save"]');
    await waitFor(() => $$(window, "[data-home-set-row]").length === k + 1, 4000);
    await tick(30);
    const t = $(window, "#momentOverlay.open #momentTitle");
    if (t) titles.push(t.textContent);
    closeMomentIfOpen(window);
    const c = $(window, '#celebrationOverlay.open [data-action="close-celebration"]');
    if (c) c.click();
  }
  assert.ok(!titles.some((t) => /שיא/.test(t)), titles.join(" | "));
  assert.equal(window.celebratablePrEntryIds().size, 0);
});

test("one record a lift a day: three rising sets after earlier days count once, on the day's best", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedRows(window, [rowAt("e1", 21, 100), rowAt("e2", 14, 100), rowAt("e3", 7, 100),
    rowAt("t1", 0, 102.5, 5, Date.now()), rowAt("t2", 0, 105, 5, Date.now() + 1), rowAt("t3", 0, 107.5, 5, Date.now() + 2)]);
  const ids = window.celebratablePrEntryIds();
  assert.deepEqual([...ids], ["t3"], "only the day's best set");
  assert.equal(Object.values(window.categoryPRCounts()).reduce((a, b) => a + b, 0), 1, "one medal count, not three");
  const prs = window.BoxLogProgress.repMaxPrs(window.entriesFor("back-squat"), { minPrior: 3 });
  assert.equal(prs.length, 1);
  assert.equal(prs[0].id, "t3");
  assert.equal(prs[0].prev, 100, "against the earlier days' record");
});

test("a backdated set is judged in date order everywhere (celebratablePrEntryIds agrees with donePrFor)", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  // B is logged last (largest ts) but dated before A: by date it is the record of its day.
  await seedRows(window, [rowAt("e1", 30, 100), rowAt("e2", 20, 100), rowAt("e3", 10, 100),
    rowAt("A", 5, 110, 5, Date.now() - 1000), rowAt("B", 7, 105, 5, Date.now())]);
  const ids = window.celebratablePrEntryIds();
  assert.ok(ids.has("B"), "105 on day -7 beat 100");
  assert.ok(ids.has("A"), "110 on day -5 beat 105");
  const prs = window.BoxLogProgress.repMaxPrs(window.entriesFor("back-squat"), { minPrior: 3 }).map((p) => p.id);
  assert.deepEqual(prs, ["B", "A"]);
});

test("a day logged set by set is one share: workout_shared once, no bar for the later sets", async () => {
  const { membership: m } = await import("./helpers/circles.mjs");
  const mock = createCirclesMock({ circles: [m({ id: CIRCLE_A, name: "הזוג", type: "couple", emoji: "💞" })] });
  const window = await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => window.isCommunitySignedIn && window.isCommunitySignedIn() && window.communityCircleIds().length > 0, 4000);
  const events = [];
  window.analyticsTrack = (name) => events.push(name);
  await window.addMovement("Day Deadlift", "Deadlift");
  const logSet = async (w) => { window.applyFieldValue("step", "weight", w); window.applyFieldValue("step", "reps", 5); window.applyFieldValue("step", "sets", 1); await window.saveSet(); };
  await logSet(100);
  await waitFor(() => (mock.db.workout_posts || []).length === 1, 4000);
  await waitFor(() => !!window.document.querySelector("[data-share-bar]"), 4000);
  click(window, '[data-community-action="c-share-bar-close"]');
  await waitFor(() => !window.document.querySelector("[data-share-bar]"), 2000);
  await logSet(95);
  await tick(300);
  await logSet(90);
  await tick(300);
  assert.equal(events.filter((e) => /workout_shared/i.test(String(e))).length, 1, events.join(","));
  assert.equal(window.document.querySelector("[data-share-bar]"), null, "no second 'shared' bar");
});

test("a backdated day: the same set twice is one record, the moment opens once", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  // Earlier days at 100 x 5, and a later day already at 105 x 5 (so yesterday's sets are not flagged isPR).
  await seedRows(window, [rowAt("e1", 21, 100), rowAt("e2", 14, 100), rowAt("e3", 7, 100), rowAt("later", 0, 105)]);
  window.startLogSameLift("back-squat");
  await waitFor(() => !!$(window, "#logDateInput"), 3000);
  const titles = [];
  for (let k = 0; k < 2; k++) {
    const { setLogDaysAgo } = await import("./helpers/boot.mjs");
    setLogDaysAgo(window, 1);
    window.applyFieldValue("step", "weight", 105); window.applyFieldValue("step", "reps", 5); window.applyFieldValue("step", "sets", 1);
    await window.saveSet();
    await tick(30);
    const t = $(window, "#momentOverlay.open #momentTitle");
    titles.push(t ? t.textContent : "");
    closeMomentIfOpen(window);
  }
  assert.match(titles[0], /שיא/, "the first 105 x 5 yesterday beats the earlier days");
  assert.doesNotMatch(titles[1], /שיא/, "the identical second set is not a second record");
  const prs = window.BoxLogProgress.repMaxPrs(window.entriesFor("back-squat"), { minPrior: 3 }).filter((p) => p.date === daysAgo(1));
  assert.equal(prs.length, 1);
  const first = window.entriesFor("back-squat").filter((e) => e.date === daysAgo(1)).sort((a, b) => a.ts - b.ts)[0];
  assert.equal(prs[0].id, first.id, "a tie keeps the first set of the day");
});
