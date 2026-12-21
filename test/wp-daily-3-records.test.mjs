// WP-DAILY-3: records at a glance, the percentage helper, PRs from a lift's second session, and a
// second device that finds the member's log instead of an empty first run (the laptop case of the
// 2026-12-21 daily-use review: 0 of 34 sets on the same account).
import { test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { bootApp, bootCommunity, waitFor } from "./helpers/boot.mjs";

const require = createRequire(import.meta.url);
const R = require("../src/records.js");
const round25 = (kg) => Math.round(Math.round(kg / 2.5) * 2.5 * 100) / 100;

test("records math: 1, 3 and 5 rep maxes with the day first lifted, and the best training day's volume", () => {
  const r = R.liftRecords([
    { date: "2026-11-16", ts: 1, weight: 60, reps: 5, sets: 1 },
    { date: "2026-11-16", ts: 2, weight: 70, reps: 5, sets: 1 },
    { date: "2026-11-18", ts: 3, weight: 80, reps: 3, sets: 2 },
    { date: "2026-11-20", ts: 4, weight: 100, reps: 1, sets: 1 },
    { date: "2026-11-23", ts: 5, weight: 70, reps: 5, sets: 1 },
    { date: "2026-11-23", ts: 6, weight: 60, reps: 1, sets: 1, type: "duration" },
    { date: "2026-11-24", ts: 7, weight: 0, reps: 10, sets: 3 },
  ]);
  assert.deepEqual(r.rm[1], { weight: 100, date: "2026-11-20" });
  assert.deepEqual(r.rm[3], { weight: 80, date: "2026-11-18" });
  assert.deepEqual(r.rm[5], { weight: 70, date: "2026-11-16" }, "a tie keeps the day it was first lifted");
  assert.deepEqual(r.volume, { kg: 650, date: "2026-11-16" }, "60x5 + 70x5 = 650 beats 80x3x2 = 480");
  assert.equal(R.liftRecords([{ date: "2026-11-24", weight: 0, reps: 10 }]).any, false, "bodyweight sets have no load records");
});

test("percentage helper: 50 to 95% of the 1RM, rounded by the app's plate rule", () => {
  const rows = R.pctLoads(125, round25);
  assert.deepEqual(rows.map((r) => r.pct), [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]);
  assert.equal(rows.find((r) => r.pct === 70).kg, 87.5, "70% = 87.5 ק״ג");
  assert.equal(rows.find((r) => r.pct === 85).kg, 107.5, "106.25 rounds to a loadable 107.5");
  assert.deepEqual(R.pctLoads(0, round25), []);
});

test("benchmark best: Rx and Scaled apart, lower is better for a time, EMOM not compared", () => {
  const a = [
    { value: 338, effort: false, date: "2026-11-24", text: "5:38" },
    { value: 300, effort: true, date: "2026-12-01", text: "5:00" },
    { value: 290, effort: "plus", date: "2026-12-08", text: "4:50" },
    { value: 320, effort: false, date: "2026-12-15", text: "5:20" },
  ];
  const b = R.benchBest(a, true);
  assert.equal(b.rx.text, "4:50", "Rx+ rides with Rx");
  assert.equal(b.scaled.text, "5:20");
  assert.equal(R.benchBest(a, false).rx.text, "5:00");
  assert.deepEqual(R.benchBest(a, null), { rx: null, scaled: null });
});

test("landing state: loading while the pull runs, elsewhere for an existing account with an empty cloud log", () => {
  assert.equal(R.landingState(null, true, false), "", "no account: the ordinary first run");
  assert.equal(R.landingState({ phase: "pulling", ageDays: 0, arrived: false }, true, false), "loading");
  assert.equal(R.landingState({ phase: "pulling", ageDays: 0, arrived: false }, false, false), "", "a log on the device shows itself");
  assert.equal(R.landingState({ phase: "failed", ageDays: 3, arrived: false }, true, false), "failed");
  assert.equal(R.landingState({ phase: "pulled", ageDays: 0.01, arrived: false }, true, false), "", "an account born on this device starts fresh");
  assert.equal(R.landingState({ phase: "pulled", ageDays: 0.01, arrived: true }, true, false), "elsewhere");
  assert.equal(R.landingState({ phase: "pulled", ageDays: 20, arrived: false }, true, false), "elsewhere");
  assert.equal(R.landingState({ phase: "pulled", ageDays: 20, arrived: false }, true, true), "", "after 'start a new log here'");
});

async function seedDeadlift(window, days) {
  let ts = 1;
  for (const [date, weight, reps] of days) {
    await window.dbPut({ id: `dl-${date}`, exerciseId: "deadlift", type: "reps", weight, reps, sets: 1, date, ts: ts++, est1RM: window.estimate1RM(weight, reps), isPR: false });
  }
  await window.reloadFromDb();
  window.render();
}

test("a PR from a lift's second session: deadlift 120, 125, 130 marks 125 and 130, never the first", async () => {
  const window = await bootApp();
  await seedDeadlift(window, [["2026-11-16", 120, 1], ["2026-11-18", 125, 1], ["2026-11-20", 130, 1]]);
  const ids = window.celebratablePrEntryIds();
  assert.deepEqual([...ids].sort(), ["dl-2026-11-18", "dl-2026-11-20"]);
  assert.deepEqual(window.monthPrEvents("2026-11").map((p) => p.date), ["2026-11-18", "2026-11-20"], "the recap counts the same two");
});

test("שיאים: each lift shows its 1, 3 and 5 rep bests and best volume with dates; its page has the % helper", async () => {
  const window = await bootApp();
  await seedDeadlift(window, [["2026-11-16", 100, 5], ["2026-11-18", 115, 3], ["2026-11-20", 125, 1]]);
  window.switchAppTab("history");
  await waitFor(() => !!window.document.querySelector('[data-action="select-history"][data-id="deadlift"] [data-rec-grid]'), 2000);
  const row = window.document.querySelector('[data-action="select-history"][data-id="deadlift"]');
  const grid = row.querySelector("[data-rec-grid]").textContent;
  for (const s of ["חזרה אחת", "125", "3 חזרות", "115", "5 חזרות", "100", "נפח באימון", "500"]) assert.ok(grid.includes(s), `grid has ${s}: ${grid}`);
  assert.match(row.querySelector(".sr-only:last-child").textContent, /חזרה אחת: 125 ק״ג, /, "read aloud with its date");
  row.click();
  await waitFor(() => !!window.document.querySelector("[data-rec-pct]"), 2000);
  const est = window.bestEst1RM("deadlift");
  const pct = window.document.querySelector("[data-rec-pct]");
  assert.equal(pct.dataset.recPct, "est");
  const li70 = [...pct.querySelectorAll("li")].find((li) => li.querySelector("b").textContent === "70%");
  assert.equal(li70.querySelector("span").textContent.replace(/[^\d.]/g, ""), String(window.roundToIncrement(est * 0.7, 2.5)));
  // From the heaviest single instead: 70% of 125 = 87.5.
  pct.querySelector('[data-rec-base="single"]').click();
  await waitFor(() => window.document.querySelector("[data-rec-pct]").dataset.recPct === "single", 2000);
  const li = [...window.document.querySelectorAll("[data-rec-pct] li")].find((x) => x.querySelector("b").textContent === "70%");
  assert.equal(li.querySelector("span").textContent.replace(/[^\d.]/g, ""), "87.5");
});

test("Home's repeat card: the lift name opens its page, the card still repeats", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedDeadlift(window, [[window.localISODateDaysAgo(1), 100, 5]]);
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!window.document.querySelector('[data-home-composer="pick"]'), 4000);
  const name = window.document.querySelector('.repeat [data-action="home-lift-page"][data-id="deadlift"]');
  assert.ok(name, "the name is its own button");
  assert.ok(window.document.querySelector('.repeat [data-action="home-repeat"]'), "the repeat stays one tap");
  name.click();
  await waitFor(() => !!window.document.querySelector('[data-lift-page="deadlift"]'), 2000);
});

// ---- The second device --------------------------------------------------------------------
const UID = "11111111-1111-4111-8111-111111111111";
function phoneLog(n) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const day = String(16 + Math.floor(i / 5)).padStart(2, "0");
    const payload = { id: `ph-${i}`, exerciseId: "back-squat", type: "reps", weight: 60 + (i % 5) * 2.5, reps: 5, sets: 1, date: `2026-11-${day}`, ts: 1000 + i, updatedAt: 1000 + i, est1RM: 70, isPR: false, durationSeconds: 0, groupId: null, blockLabel: null };
    rows.push({ user_id: UID, record_type: "strength_entry", record_id: payload.id, payload, deleted_at: null, updated_at: new Date(Date.UTC(2026, 10, 16, 0, 0, i)).toISOString() });
  }
  return rows;
}
// Holds every private_records read until release(), so the screen during the pull can be read.
function holdPull(mock) {
  let release;
  const gate = new Promise((r) => { release = r; });
  const from = mock.client.from;
  const held = (q) => new Proxy(q, { get(o, k) {
    if (k === "then") return (res, rej) => gate.then(() => o.then(res, rej));
    const v = o[k];
    return typeof v === "function" ? (...a) => held(v.apply(o, a)) : v;
  } });
  mock.client.from = (t) => (t === "private_records" ? held(from(t)) : from(t));
  return () => release();
}
const homeText = (w) => (w.document.querySelector("#content") || w.document.body).textContent;

test("the laptop case: an account with a cloud log shows 'מביאים את היומן' while it pulls, then all 34 sets", async () => {
  const mock = createMockSupabase({ private_records: phoneLog(34) });
  mock.setUser({ id: UID, is_anonymous: false, email: "shahaf@members.haimuniya.invalid", created_at: "2026-10-01T00:00:00Z" });
  const release = holdPull(mock);
  const w = await bootCommunity(mock);
  w.switchAppTab("home");
  await waitFor(() => !!w.document.querySelector('[data-log-landing="loading"]'), 3000, 5, "the skeleton");
  assert.match(homeText(w), /מביאים את היומן מהחשבון…/);
  assert.doesNotMatch(homeText(w), /רשמו את הסט הראשון/, "never the empty first run");
  release();
  await waitFor(() => w.totalLoggedEntries() === 34, 4000, 5, "34 of 34 sets");
  await waitFor(() => !w.document.querySelector("[data-log-landing]"), 2000);
  assert.doesNotMatch(homeText(w), /רשמו את הסט הראשון/);
  assert.ok(w.document.querySelector('[data-action="home-repeat"]'), "Home offers the last lift");
});

test("backup off on the phone: an existing account with an empty cloud log says where the log is and offers the file", async () => {
  const mock = createMockSupabase();
  mock.setUser({ id: UID, is_anonymous: false, email: "shahaf@members.haimuniya.invalid" });
  const w = await bootCommunity(mock, { localStorage: { "haimunia-demo:arrivedBySignIn": "1" } });
  w.switchAppTab("home");
  await waitFor(() => !!w.document.querySelector('[data-log-landing="elsewhere"]'), 4000, 5, "the phone card");
  assert.match(homeText(w), /היומן נמצא בטלפון/);
  assert.match(homeText(w), /כדי לראות אותו כאן, הפעילו גיבוי בטלפון/);
  assert.ok(w.document.querySelector('[data-log-landing] [data-action="import-data"]'), "העברה בקובץ");
  // The records tab says the same, not "רשמו סט".
  w.switchAppTab("history");
  await waitFor(() => !!w.document.querySelector('#historyListArea [data-log-landing="elsewhere"]'), 2000);
  // Starting fresh here is one tap, and sticks.
  w.switchAppTab("home");
  w.document.querySelector("[data-rec-new-log]").click();
  await waitFor(() => /רשמו את הסט הראשון/.test(homeText(w)), 2000);
  assert.equal(w.localStorage.getItem("haimunia-demo:newLogHere"), "1");
});

test("an account born on this device (sign-up, minutes old) gets the ordinary first run", async () => {
  const mock = createMockSupabase();
  mock.setUser({ id: UID, is_anonymous: false, email: "new@members.haimuniya.invalid", created_at: new Date().toISOString() });
  const w = await bootCommunity(mock);
  w.switchAppTab("home");
  await waitFor(() => w.communityFirstPullDone(), 4000);
  w.render();
  assert.ok(!w.document.querySelector("[data-log-landing]"));
  assert.match(homeText(w), /רשמו את הסט הראשון/);
});
