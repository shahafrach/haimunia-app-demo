// BL-133: the queue leftovers. BL-71 Hebrew lift names on every screen, BL-74 then and now on the lift
// page, BL-23 the manual update check in Me, BL-13 the backup import on the first run.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp, waitFor } from "./helpers/boot.mjs";

const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
async function seed(window, rows) {
  let i = 0;
  for (const [ago, w] of rows) {
    await window.dbPut({ id: "b" + i++, ts: Date.now() - ago * 86400000, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: Math.round(w * 7 / 6 * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "" });
  }
  await window.reloadFromDb();
}
const openLift = (window) => {
  window.switchAppTab("history");
  window.document.querySelector('#content [data-action="select-history"][data-id="back-squat"]').click();
  return window.document.querySelector(".lift-page");
};

test("BL-71: the records list and the lift page name the lift in Hebrew, the stored name stays English", async () => {
  const window = await bootApp();
  await seed(window, [[3, 100]]);
  window.switchAppTab("history");
  const row = window.document.querySelector('#content [data-action="select-history"][data-id="back-squat"]');
  assert.match(row.textContent, /סקוואט אחורי/);
  assert.doesNotMatch(row.textContent, /Back Squat/);
  const page = openLift(window);
  assert.match(page.querySelector(".phead__title").textContent, /סקוואט אחורי/);
  assert.match(page.querySelector(".lift-page__log").textContent, /רישום סקוואט אחורי היום/);
  assert.equal(window.movementById("back-squat").name, "Back Squat", "history, records and circles keep matching on the stored name");
});

test("BL-74: then and now: a month ago and a year ago against today, with the change", async () => {
  const window = await bootApp();
  await seed(window, [[400, 80], [40, 100], [2, 110]]);
  const page = openLift(window);
  const block = page.querySelector("[data-lift-then-now]");
  assert.ok(block, "the block is on the page");
  const cells = [...block.querySelectorAll("[data-lift-then]")].map((c) => c.dataset.liftThen);
  assert.deepEqual(cells, ["לפני שנה", "לפני חודש", "היום"], "oldest first in reading order, today last");
  assert.match(block.querySelector('[data-lift-then="לפני חודש"]').textContent, /\+11\.5 ק״ג עד היום/);
  assert.match(block.querySelector('[data-lift-then="לפני שנה"]').textContent, /עד היום/);
});

test("BL-74: a lift with only recent days shows no then and now", async () => {
  const window = await bootApp();
  await seed(window, [[5, 100], [2, 110]]);
  assert.equal(openLift(window).querySelector("[data-lift-then-now]"), null);
});

test("BL-23: Me's foot has one 'בדיקת עדכון' button that checks and says when nothing is new", async () => {
  const window = await bootApp();
  let updates = 0;
  const reg = { waiting: null, installing: null, update: async () => { updates++; } };
  Object.defineProperty(window.navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => reg, controller: {} } });
  window.switchAppTab("me");
  const btns = window.document.querySelectorAll('[data-action="check-update"]');
  assert.equal(btns.length, 1);
  btns[0].click();
  await waitFor(() => /זו הגרסה האחרונה/.test(window.document.body.textContent), 2000);
  assert.equal(updates, 1, "registration.update() ran once");
});

test("BL-13: the first run offers the backup import, the profile edit does not", async () => {
  const window = await bootApp();
  window.openWelcomeModal();
  const btn = window.document.getElementById("welcomeImportBtn");
  assert.equal(btn.hidden, false);
  assert.equal(btn.dataset.action, "import-data");
  assert.match(btn.textContent, /אימונים קודמים/);
  window.openWelcomeModal(true);
  assert.equal(btn.hidden, true);
});
