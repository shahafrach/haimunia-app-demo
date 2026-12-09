// Kind numbers (BL-73, the glossary rule for BL-24): Home and Progress never put "0 X" or a
// percent of the target in front of the member. A new week says what is next; a count of
// nothing is a quiet dash. Rendered in jsdom against the real app.js, with a log that has
// history but nothing this week, so every zero the screens could show is on screen.
import { test } from "node:test";
import assert from "node:assert";
import { bootCommunity, waitFor } from "./helpers/circles.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const iso = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
// "0 X" as a headline: a zero standing alone before a Hebrew word, or "0%" anywhere.
const ZERO_X = /(^|[^\d.,:])0\s+[א-ת]/;
const PCT_OF_TARGET = /%\s*מהיעד|מהיעד\s*\d+%/;

async function boot() {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  // Ten and more days back: history exists, this week and this month may be empty.
  const ago = [40, 33, 26];
  let i = 0;
  for (const a of ago) {
    await window.dbPut({ id: "k-" + i, ts: Date.now() - a * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 60 + i * 5, reps: 5, sets: 1, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(a) });
    i++;
  }
  await window.reloadFromDb();
  return window;
}
const shown = (w) => w.document.getElementById("content").textContent.replace(/\s+/g, " ");

test("Home: no '0 X' and no percent of the target, with an empty week", async () => {
  const window = await boot();
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!window.document.querySelector("[data-week-ring]"), 4000);
  const t = shown(window);
  assert.doesNotMatch(t, ZERO_X, "a zero headline on Home: " + (t.match(ZERO_X) || [""])[0]);
  assert.doesNotMatch(t, PCT_OF_TARGET, "a percent of the target on Home");
  assert.match(window.document.querySelector("[data-week-next]").textContent, /עוד 3 השבוע|השבוע מתחיל מחדש ביום ראשון/, "says what is next");
  assert.match(window.document.querySelector("[data-weeks-met]").textContent, /כל שבוע ביעד ייספר כאן/);
  const count = window.document.querySelector("[data-week-ring]");
  assert.doesNotMatch(count.getAttribute("aria-label"), /%/, "the week count's name has no percent");
  // BL-93: before the first workout the big number is the target, never "0/3".
  assert.equal(count.dataset.weekRing, "fresh");
  assert.notEqual(count.querySelector(".home-count__n").textContent.trim(), "0", "the big number is never 0");
  assert.equal(count.querySelector(".home-count__of"), null, "no '/N' after an empty count");
});

test("Progress: no '0 X' headline, zero counts are a dash read as 'עוד אין'", async () => {
  const window = await boot();
  window.document.getElementById("tabHistoryBtn").click();
  await waitFor(() => !!window.document.querySelector(".stat-row"), 4000);
  const t = shown(window);
  assert.doesNotMatch(t, ZERO_X, "a zero headline on Progress: " + (t.match(ZERO_X) || [""])[0]);
  assert.doesNotMatch(t, PCT_OF_TARGET, "a percent of the target on Progress");
  const stats = Array.from(window.document.querySelectorAll(".stat-row .stat-value")).map((e) => e.textContent);
  assert.ok(stats.some((v) => v.includes("—") && v.includes("עוד אין")), "an empty count is a dash with a spoken 'עוד אין': " + JSON.stringify(stats));
});
