// BL-115 (5.2.0 review): Home, the done screen and יומן.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp } from "./helpers/boot.mjs";

const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
async function seedHistory(window, days = 12) {
  for (let i = 0; i < days; i++) {
    const w = 60 + i * 2.5;
    await window.dbPut({ id: "h" + i, ts: Date.now() - (days - i) * 86400000, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: 5, sets: 3, date: day(days - i), isPR: true, est1RM: Math.round(w * 7 / 6 * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "" });
  }
  await window.reloadFromDb();
}

test("history that arrives in bulk earns its medals quietly: the next save announces none of them (review item 7)", async () => {
  const window = await bootApp();
  await seedHistory(window);
  assert.deepEqual(window.newlyEarnedAchievements().map((a) => a.id), []);
});

test("medals: what was earned, the next three, and one quiet line; never a wall of locks (review item 11)", async () => {
  const window = await bootApp();
  await seedHistory(window);
  window.openAchievements();
  const page = window.document.querySelector("#content .scene-page--medals");
  const grids = page.querySelectorAll(".ach-grid");
  assert.equal(grids.length, 2);
  assert.ok(grids[1].querySelectorAll(".medal-badge").length <= 3, "three ahead at most");
  assert.match(page.textContent, /בהמשך הדרך/);
  assert.doesNotMatch(page.textContent, /קבוצה|Squat|Deadlift|Olympic/);
});

test("the lift page marks שיא only on a set that beat the best before it, the rule of the day rows (review item 16)", async () => {
  const window = await bootApp();
  await seedHistory(window, 4);
  window.switchAppTab("history");
  window.document.querySelector('#content [data-action="select-history"]').click();
  const tags = window.document.querySelectorAll(".lift-page .rows .tag");
  const ids = window.celebratablePrEntryIds();
  assert.equal(tags.length, ids.size, `${tags.length} tags, ${ids.size} records`);
  assert.ok(tags.length < 4, "the first sets are not records by default");
});

test("the WOD tab has no second row of tabs: the library first, with + WOD חדש above it (review item 10)", async () => {
  const window = await bootApp();
  window.switchAppTab("wod");
  const doc = window.document;
  assert.equal(doc.querySelector(".subtabbar"), null);
  assert.ok(doc.querySelector('#content [data-action="open-wod-builder"].wod-new-top'));
  assert.ok(doc.querySelector('#wodContent [data-action="select-benchmark"]'), "the library is the first view");
});
