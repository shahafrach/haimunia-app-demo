// research-tech P2-5 and P2-1 (night 1, N3). The estimated 1RM comes only from sets of 10 reps or fewer
// (decisions.md), through ONE function (src/progress.js e1rmOf, as estimate1RM / entryE1rm in src/format.js),
// so a 15-rep set is never a record by its estimate: not when it is saved, not in the counts, not on the list.
// The PR scans are memoized on the `entries` array, and fmtDate's cached formatter reads the same as before.
import "./helpers/pin-now.mjs";
import { test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { click } from "./helpers/circles.mjs";

const P = createRequire(import.meta.url)("../src/progress.js");
const $ = (w, s) => w.document.querySelector(s);
const $$ = (w, s) => [...w.document.querySelectorAll(s)];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

async function seed(window, sets) {
  let i = 0;
  for (const s of sets) {
    await window.dbPut({ id: "seed-" + i, ts: Date.now() - 86400000 * s.ago + i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", sets: 1, isPR: false, est1RM: Math.round(s.weight * (1 + s.reps / 30) * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "", ...s, date: daysAgo(s.ago) });
    i++;
  }
  await window.reloadFromDb();
}
const FIVES = [{ weight: 100, reps: 5, ago: 21 }, { weight: 100, reps: 5, ago: 14 }, { weight: 100, reps: 5, ago: 7 }];

test("e1rmOf is the one rule: Epley for 1 to 10 reps, 0 above 10, for a hold or with no weight", () => {
  assert.equal(P.e1rmOf({ weight: 100, reps: 1 }), 100);
  assert.equal(P.e1rmOf({ weight: 100, reps: 5 }), 116.7);
  assert.equal(P.e1rmOf({ weight: 100, reps: 10 }), 133.3);
  assert.equal(P.e1rmOf({ weight: 100, reps: 11 }), 0);
  assert.equal(P.e1rmOf({ weight: 100, reps: 15 }), 0);
  assert.equal(P.e1rmOf({ weight: 100, reps: 5, type: "duration" }), 0);
  assert.equal(P.e1rmOf({ weight: 0, reps: 5 }), 0);
  // The series and the eligibility check agree with it.
  assert.equal(P.e1rmEligible({ weight: 100, reps: 15 }), false);
});

test("the app's estimate1RM and entryE1rm read the same rule, and ignore a stored estimate of a 15-rep set", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  assert.equal(window.estimate1RM(100, 5), 116.7);
  assert.equal(window.estimate1RM(100, 15), 0, "no estimate above 10 reps");
  assert.equal(window.entryE1rm({ weight: 100, reps: 15, est1RM: 150 }), 0, "an old stored est1RM of a 15-rep set does not count");
  // A 15-rep set already on file (stored with its old estimate) is never a record in the counts.
  await seed(window, [...FIVES, { weight: 100, reps: 15, ago: 3 }]);
  assert.equal(window.celebratablePrEntryIds().has("seed-3"), false);
  assert.equal(window.homeBestEst("back-squat"), 116.7, "the best estimate skips it");
  assert.equal(window.bestEst1RM("back-squat"), 116.7);
});

test("saving a 15-rep set from Home that would beat the best estimate is not a record", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  // A deadlift last, so back squat is a chip on Home (as in bl122-sets-and-target).
  await seed(window, [...FIVES, { exerciseId: "deadlift", weight: 120, reps: 3, ago: 1 }]);
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-composer]"), 4000);
  click(window, '[data-action="home-ex"][data-id="back-squat"]');
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  for (let i = 0; i < 10; i++) click(window, '[data-action="home-inc"][data-k="r"][data-d="1"]');
  assert.deepEqual($$(window, ".composer [data-home-num]").map((n) => n.value).slice(0, 2), ["100", "15"]);
  assert.doesNotMatch($(window, "[data-home-composer]").textContent, /שיא חדש|מעל השיא/, "no live record mark for 100 x 15");
  click(window, '[data-action="home-save"]');
  await waitFor(() => $$(window, "[data-home-set-row]").length === 1, 4000);
  const saved = window.entriesFor("back-squat").find((e) => e.date === daysAgo(0));
  assert.equal(saved.reps, 15);
  assert.equal(saved.isPR, false, "not stored as a record (100 x 15 is 150 by Epley, over the 116.7 on file)");
  assert.equal(saved.est1RM, 0, "and no estimate stored for it");
  assert.equal($(window, "#momentOverlay.open"), null, "no record moment");
  assert.doesNotMatch($(window, "#appToastBar").textContent, /שיא/, "the toast does not call it a record");
  assert.doesNotMatch($(window, "[data-home-set-row]").textContent, /שיא|מקסימום משוער/, "no record tag and no estimate on the row");
  assert.equal(window.celebratablePrEntryIds().has(saved.id), false);
});

test("the PR scans are memoized on the log and follow every change to it", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seed(window, FIVES);
  const a = window.celebratablePrEntryIds();
  assert.equal(window.celebratablePrEntryIds(), a, "no change, the same result");
  assert.equal(a.size, 0);
  await window.dbPut({ id: "heavier", ts: Date.now(), updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 110, reps: 5, sets: 1, date: daysAgo(1), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
  await window.reloadFromDb();
  const b = window.celebratablePrEntryIds();
  assert.notEqual(b, a, "a reload makes a new result");
  assert.ok(b.has("heavier"), "110 x 5 beats 100 x 5");
  assert.equal(window.liftRepMaxPrs("back-squat").length, 1, "and the rep-max list sees it too");
});

test("fmtDate's cached formatters read exactly as toLocaleDateString did, with the year only when it is not this year's", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  const thisYear = new Date().getFullYear();
  for (const iso of [`${thisYear}-03-11`, `${thisYear - 3}-03-11`, `${thisYear}-12-01`, `${thisYear - 1}-01-31`]) {
    const d = new Date(iso);
    const opts = { day: "2-digit", month: "2-digit" };
    if (d.getFullYear() !== thisYear) opts.year = "numeric";
    assert.equal(window.fmtDate(iso), d.toLocaleDateString("he-IL", opts), iso);
  }
});

test("a lift logged only above 10 reps still shows its best set in שיאים, with no estimate", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seed(window, [{ weight: 60, reps: 15, ago: 2 }, { weight: 62.5, reps: 12, ago: 1 }]);
  window.switchAppTab("history");
  await waitFor(() => !!$(window, '[data-action="select-history"][data-id="back-squat"]'), 2000);
  const row = $(window, '[data-action="select-history"][data-id="back-squat"]');
  assert.match(row.textContent, /62\.5 ק״ג/, "the heaviest set");
  assert.equal(row.querySelector(".spark"), null, "no estimate line");
  assert.doesNotMatch(row.textContent, /מקסימום משוער/);
});
