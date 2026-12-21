// BL-151: the logic half of the QA review of 5.8.0 (the layout half is scripts/browser-check/qa-58-fixes.mjs).
//   P1-1  an undone or deleted set never opens its held done sheet and is never shared as a record.
//   P2-3  undoing a delete gives the circles back the day the delete took away (sets and WODs).
//   P2-4  the repeat card replays a ramped session in order, each set with its own weight.
import "./helpers/pin-now.mjs";
import { test } from "node:test";
import assert from "node:assert";
import { bootCommunity, waitFor, click } from "./helpers/circles.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const $ = (w, s) => w.document.querySelector(s);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const isOpen = (w) => $(w, "#momentOverlay").classList.contains("open");
const row = (id, ex, w, ago, ts) => ({ id, ts, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight: w, reps: 5, sets: 1, isPR: false, est1RM: Math.round(w * (1 + 5 / 30) * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(ago) });

async function boot(rows) {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  for (const r of rows) await window.dbPut(r);
  await window.reloadFromDb();
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-composer]"), 4000);
  return window;
}
function openLift(window, id) {
  if (!$(window, `[data-action="home-ex"][data-id="${id}"]`)) {
    const b = window.document.createElement("button");
    b.dataset.action = "home-ex"; b.dataset.id = id;
    window.document.getElementById("content").appendChild(b);
  }
  click(window, `[data-action="home-ex"][data-id="${id}"]`);
}

test("P2-4: after a ramped session (70..80) the repeat card logs set 1 at 70, and set 2 is offered at 72.5", async () => {
  const base = Date.now() - 2 * 86400000;
  const window = await boot([70, 72.5, 75, 77.5, 80].map((w, i) => row("r" + i, "back-squat", w, 2, base + i * 1000)));
  const go = $(window, '[data-action="home-repeat"]');
  assert.ok(go, "the repeat card");
  assert.match(go.getAttribute("aria-label"), /70 ק״ג/);
  assert.doesNotMatch(go.getAttribute("aria-label"), /80 ק״ג/);
  const n0 = window.entriesFor("back-squat").length;
  click(window, '[data-action="home-repeat"]');
  await waitFor(() => window.entriesFor("back-squat").length > n0, 4000);
  const today = window.entriesFor("back-squat").filter((e) => e.date === daysAgo(0));
  assert.deepStrictEqual(today.map((e) => e.weight), [70]);
  assert.strictEqual($(window, '[data-home-num="w"]').value, "72.5", "set 2 follows last session's set 2, no +10 offset");
});

test("P2-4: a one-row session (5x5 in one entry) still repeats whole", async () => {
  const window = await boot([Object.assign(row("one", "back-squat", 100, 3, Date.now() - 3 * 86400000), { sets: 5 })]);
  assert.match($(window, '[data-action="home-repeat"]').getAttribute("aria-label"), /100 ק״ג · 5×5/);
});

test("P1-1: a record saved from Home's card and undone opens no held sheet and is never shared", async () => {
  const window = await boot([[90, 21], [95, 14], [100, 7]].map(([w, ago], i) => Object.assign(row("s" + i, "back-squat", w, ago, Date.now() - (ago + 1) * 86400000), { sets: 3 }))
    .concat([row("dl", "deadlift", 120, 1, Date.now() - 43200000)]));
  openLift(window, "back-squat");
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  click(window, '[data-action="home-inc"][data-k="w"][data-d="1"]');
  const n0 = window.entriesFor("back-squat").length;
  click(window, '[data-action="home-save"]');
  await waitFor(() => window.entriesFor("back-squat").length > n0, 4000);
  const id = window.entriesFor("back-squat").find((e) => e.date === daysAgo(0)).id;
  assert.ok(window.doneScreenFor(id), "the done sheet is held by the card");
  let shared = 0;
  window.communitySharePrFromDone = () => { shared++; };
  // The toast's בטלו is deleteEntry (a save that also earns a medal has no בטלו yet: QA P3-1).
  await window.deleteEntry(id);
  assert.ok(!window.doneScreenFor(id), "the undo drops the held sheet");
  click(window, '[data-home-composer="num"] [data-action="home-back"]');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!isOpen(window), "no done sheet for the undone record");
  assert.strictEqual(shared, 0);
  assert.strictEqual(window.haimuniaRecordAlive(id), false, "the share doors refuse it");
  assert.strictEqual(window.haimuniaRecordAlive("never-seen"), true, "an id this device never deleted is not refused");
});

test("P1-1: merged held sheets keep the older one when the newer save is undone", async () => {
  const window = await boot([row("x", "deadlift", 100, 1, Date.now() - 86400000)]);
  const kept = window.heldMomentKept({ model: { entry: { id: "b" } }, prior: { model: { entry: { id: "a" } } } }, (x) => x !== "b");
  assert.strictEqual(kept.model.entry.id, "a");
  assert.strictEqual(window.heldMomentKept({ model: { wodEntryId: "w1" } }, (x) => x !== "w1"), null, "a held WOD sheet goes with its WOD");
});

test("P2-3: undoing a delete gives back the day's circle post the delete removed (set and WOD)", async () => {
  const window = await boot([row("del", "deadlift", 100, 0, Date.now() - 1000), row("keep", "bench-press", 50, 3, Date.now() - 3 * 86400000)]);
  const calls = [];
  // The delete's refresh removes the day from club-1; the undo's refresh is told to put it back there.
  window.refreshWorkoutDayInCircles = async (day, back) => { if (!back) return ["club-1"]; calls.push([day, back]); return []; };
  await window.deleteEntry("del");
  click(window, '#appToastBar [data-action="toast-action"]');
  await waitFor(() => calls.length === 1, 4000);
  assert.deepStrictEqual(calls[0], [daysAgo(0), ["club-1"]]);

  await window.dbPutWodEntry({ id: "wod-del", wodId: "fran", date: daysAgo(0), scoreType: "time", timeSeconds: 300, rx: true, ts: Date.now(), updatedAt: Date.now() });
  await window.reloadFromDb();
  await window.deleteWodEntry("wod-del");
  click(window, '#appToastBar [data-action="toast-action"]');
  await waitFor(() => calls.length === 2, 4000);
  assert.deepStrictEqual(calls[1], [daysAgo(0), ["club-1"]]);
});
