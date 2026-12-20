// BL-117 (review of 266 + 267): with no weekly target chosen, nothing is measured against the
// default 3. The gear and Me say "עוד לא נקבע"; the circle hero, the weeks-met count and Home's week
// strip must agree: no "x/3", no "עוד N השבוע", no weeks met. Once a target is chosen, they all show it.
import "./helpers/pin-now.mjs"; // BL-137: one fixed day unless TEST_NOW; the weekday guard runs every day
import { test } from "node:test";
import assert from "node:assert";
import { createCirclesMock, bootCircle, waitFor, membership, ME, CIRCLE_A } from "./helpers/circles.mjs";

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sundayPlus = (weeksBack, day) => { const d = new Date(); d.setDate(d.getDate() - d.getDay() - 7 * weeksBack + day); return iso(d); };

// Three days in each of the two weeks before this one, and today: with the old default of 3, two
// weeks would count as met and Home would say "עוד 2 השבוע".
async function seedLog(window) {
  const days = [sundayPlus(1, 0), sundayPlus(1, 2), sundayPlus(1, 4), sundayPlus(2, 0), sundayPlus(2, 2), sundayPlus(2, 4), iso(new Date())];
  let i = 0;
  for (const date of days) {
    await window.dbPut({ id: "t-" + i, ts: Date.now() - i * 1000, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 60, reps: 5, sets: 1, isPR: false, est1RM: 70, durationSeconds: 0, groupId: null, blockLabel: "", date });
    i++;
  }
  await window.reloadFromDb();
}
const $ = (window, sel) => window.document.querySelector(sel);

async function boot(circleTargets) {
  const mock = createCirclesMock({ circles: [membership()], circleTargets });
  const window = await bootCircle(mock);
  await seedLog(window);
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => !!$(window, '#content [data-circle-week="ours"] [data-stat="target"]'), 4000);
  return window;
}

test("no target chosen: no x/3 in the circle, no weeks met, and Home says no 'עוד N'", async () => {
  const window = await boot([]);
  const stats = $(window, "#content .c4-stats");
  assert.doesNotMatch(stats.textContent, /\d+\s*\/\s*\d+/, "no x/3 in the circle hero");
  assert.equal($(window, '[data-stat="target"]').dataset.targetUnset, "1");
  assert.match($(window, '[data-stat="target"]').textContent, /עוד לא נקבע/, "says what the gear and Me say");
  assert.doesNotMatch($(window, '[data-stat="weeks-met"]').textContent, /\d/, "no weeks met against a target never chosen");
  assert.match($(window, "#c4WeekTitle").textContent, /במעגל השבוע/, "the hero's count is the circle's, not 'ביחד'");

  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-week]"), 4000);
  const strip = $(window, "[data-home-week]");
  assert.doesNotMatch($(window, "[data-week-next]").textContent, /עוד/, "no 'עוד N השבוע'");
  assert.equal(strip.dataset.weeksMet, "0");
  assert.doesNotMatch(strip.textContent, /שבועות? (אחד )?ביעד/);
  assert.doesNotMatch(strip.querySelector(".sr-only").textContent, /^\s*\./, "the screen reader text does not start with '. '");
  assert.equal(window.weeksMetEver(), 0, "the one count agrees");
});

test("a chosen target: the hero shows x/target and the weeks met count against it", async () => {
  const window = await boot([{ user_id: ME, club_id: CIRCLE_A, weekly_target: 3 }]);
  await waitFor(() => /\/3/.test($(window, '[data-stat="target"]').textContent), 4000);
  assert.match($(window, '[data-stat="weeks-met"]').textContent, /2/);
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-week]"), 4000);
  assert.equal($(window, "[data-home-week]").dataset.weeksMet, "2");
});
