// BL-27: every write says it landed (a toast, with בטלו where it can be undone), and every failed
// load says it failed and offers נסו שוב, never an empty state that hides the error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootApp } from "./helpers/boot.mjs";
import { createCirclesMock, bootCircle, waitFor, click, membership } from "./helpers/circles.mjs";

const toast = (w) => w.document.getElementById("appToastBar");
const undo = (w) => w.document.querySelector('#appToastBar [data-action="toast-action"]');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test("a saved set: the toast says so and בטלו takes it back out", async () => {
  const w = await bootApp();
  await w.addMovement("Feedback squat", "Squat");
  w.applyFieldValue("step", "weight", 60); w.applyFieldValue("step", "reps", 5); w.applyFieldValue("step", "sets", 1);
  await w.saveSet(); w.closeCelebration();
  w.applyFieldValue("step", "weight", 62.5);
  await w.saveSet(); w.closeCelebration?.();
  await tick();
  assert.match(toast(w).textContent, /נשמר: .*Feedback squat/);
  assert.ok(undo(w), "the save offers בטלו");
  const before = (await w.dbLoadAll()).length;
  undo(w).click();
  await tick(60);
  assert.equal((await w.dbLoadAll()).length, before - 1, "the new set is gone");
});

test("body weight: a toast with בטלו, and בטלו removes today's new reading", async () => {
  const w = await bootApp();
  await w.saveBodyweight();
  await tick();
  assert.match(toast(w).textContent, /משקל הגוף נשמר/);
  assert.equal((await w.dbLoadBodyweight()).length, 1);
  undo(w).click();
  await tick(60);
  assert.equal((await w.dbLoadBodyweight()).length, 0);
});

test("a custom WOD delete offers בטלו and the WOD comes back", async () => {
  const w = await bootApp();
  await w.addCustomWod("Feedback WOD", "time", "");
  await tick();
  const id = (await w.dbLoadCustomWods()).find((x) => x.name === "Feedback WOD").id;
  assert.equal(await w.deleteCustomWod(id), true);
  await tick();
  assert.match(toast(w).textContent, /נמחק: .*Feedback WOD/);
  undo(w).click();
  await tick(60);
  assert.ok((await w.dbLoadCustomWods()).some((x) => x.id === id), "restored on the device");
});

test("a failed device load says so with נסו שוב, and the retry clears it", async () => {
  const w = await bootApp();
  const real = w.dbLoadAll;
  w.dbLoadAll = async () => { throw new Error("boom"); };
  await w.reloadFromDb();
  w.render();
  const banner = w.document.querySelector('[data-load-failed="device"]');
  assert.ok(banner, "the failure is on screen");
  assert.match(banner.textContent, /טעינת האימונים מהמכשיר נכשלה/);
  w.dbLoadAll = real;
  banner.querySelector('[data-action="retry-device-load"]').click();
  await tick(80);
  assert.equal(w.document.querySelector('[data-load-failed="device"]'), null);
});

test("the circle's feed fails: an error with נסו שוב, and the week card does not say zero", async () => {
  let fail = true;
  const mock = createCirclesMock({ rpc: { circle_feed: () => (fail ? { data: null, error: { message: "boom" } } : { data: [], error: null }) } });
  const w = await bootCircle(mock);
  await waitFor(() => !!w.document.querySelector('[data-load-failed="feed"]'), 4000);
  const retry = w.document.querySelector('[data-community-action="c-feed-retry"]');
  assert.equal(retry.textContent.trim(), "נסו שוב");
  const week = w.document.getElementById("c4WeekTitle");
  if (week) assert.doesNotMatch(week.textContent, /^\s*0\s/, "a failed load is not an empty week");
  fail = false;
  click(w, '[data-community-action="c-feed-retry"]');
  await waitFor(() => !w.document.querySelector('[data-load-failed="feed"]'), 4000);
});

test("the benchmark results fail to load: an error with נסו שוב, not the empty form", async () => {
  const mock = createCirclesMock({ circles: [membership({ benchmark_enabled: true, benchmark: "fran", benchmark_month: "2000-01-01" }, { role: "member" })] });
  const w = await bootCircle(mock);
  let fail = true;
  const from = mock.client.from;
  mock.client.from = (t) => {
    if (t !== "benchmark_results") return from(t);
    const api = { select() { return api; }, eq() { return api; }, order() { return api; },
      then(res, rej) { return Promise.resolve(fail ? { data: null, error: { message: "boom" } } : { data: [], error: null }).then(res, rej); } };
    return api;
  };
  mock.db.circle_members[0].clubs.benchmark_month = w.CirclesCore.benchmarkMonth(new Date());
  await w.circlesReload();
  click(w, '[data-community-action="c-section"][data-section="benchmark"]');
  await waitFor(() => !!w.document.querySelector('[data-load-failed="benchmark"]'), 4000);
  assert.equal(w.document.getElementById("circleBenchmark"), null, "no empty form over a failed load");
  fail = false;
  click(w, '[data-community-action="c-bench-retry"]');
  await waitFor(() => !!w.document.getElementById("circleBenchmark"), 4000);
  assert.equal(w.document.querySelector('[data-load-failed="benchmark"]'), null);
});
