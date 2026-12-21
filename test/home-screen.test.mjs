// Home is about me, Circle is about us (docs/circles/decisions.md, "Home and
// recovery"). BL-102 (S4, brand/s4/proto.html "viewToday"): the greeting, the
// personal week strip, the logging card open and prefilled from last time,
// today's entries, the rest-day button and one "next" card. No feed on Home.
import "./helpers/pin-now.mjs"; // BL-137: one fixed day unless TEST_NOW; the weekday guard runs every day
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { createCirclesMock, bootCommunity, waitFor, click, membership } from "./helpers/circles.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const text = (w) => w.document.getElementById("content").textContent;
const $ = (w, s) => w.document.querySelector(s);
// Local dates: the app's "today" is local (a UTC date is yesterday after midnight in Israel).
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

/** Put sets in the device's own log (IndexedDB) and reload the app's view of it. */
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
const LOG = [
  { weight: 60, reps: 5, ago: 14 }, { weight: 60, reps: 5, ago: 10 }, { weight: 60, reps: 5, ago: 7 }, { weight: 70, reps: 5, ago: 0 },
];

test("signed out: the week strip, the open logging card prefilled from last time, today's entries", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG);
  await openHome(window);
  const t = text(window);
  // BL-117: signed out there is no target, so the line counts the week and never says "עוד N".
  assert.match($(window, "[data-week-next]").textContent, /^אימון אחד השבוע$|^\d+ אימונים השבוע$/, "the week's count, no target to fall short of");
  assert.equal(window.document.querySelectorAll("[data-week-ring] .d").length, 7, "seven days");
  assert.equal($(window, "[data-home-composer]").dataset.homeComposer, "pick", "the card is open on Home");
  const repeat = $(window, '[data-action="home-repeat"]');
  assert.ok(repeat, "one tap repeats the last set");
  assert.match(repeat.getAttribute("aria-label"), /סקוואט אחורי/, "its name says what it repeats");
  const rcard = repeat.closest(".repeat");
  assert.ok(rcard.querySelector('[data-action="home-lift-page"][data-id="back-squat"]'), "WP-DAILY-3: the lift name opens its page");
  assert.match(rcard.textContent, /סקוואט אחורי/);
  assert.match(rcard.textContent, /70/);
  // BL-120: the repeat card is Back Squat, so no chip repeats it.
  assert.equal($(window, '[data-action="home-ex"][data-id="back-squat"]'), null, "no chip equal to the repeat card");
  assert.ok($(window, '[data-home-today="1"] [data-home-today-row="set"]'), "today's entries");
  assert.ok($(window, ".home-log-cta"), "the full log is one tap away");
  assert.ok(!$(window, '[data-home-prs], [data-home-happen], [data-board], .home-count'), "the Iron Ledger blocks are gone");
  // BL-150 (solo first): no circle, no card inviting to one, and no circle words on Home.
  assert.equal($(window, '[data-home-circles="none"]'), null, "no circle card");
  assert.ok(!t.includes("מעגל"), "no circle words on Home");
  for (const gateText of ["הוזמנת להצטרף", "יש לי קישור הזמנה", "יש לי קוד", "התחברות", "קישור הזמנה"]) assert.ok(!t.includes(gateText), "no gate copy on Home: " + gateText);
  assert.equal(window.document.getElementById("communityHead"), null, "no signed-in header");
});

test("signed out, first run: it says what to do first", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await openHome(window);
  assert.ok($(window, '[data-home-first-run="1"]'));
  assert.match(text(window), /בוחרים תרגיל, רושמים סט אחד/);
  assert.equal($(window, '[data-action="home-repeat"]'), null, "nothing to repeat yet");
  assert.ok($(window, '[data-action="home-other"]'), "pick an exercise");
  // BL-120: the card says what to do first and offers the common lifts by their Hebrew names.
  assert.equal($(window, "#composerTitle").textContent.trim(), "רשמו את הסט הראשון");
  const first = window.document.querySelectorAll('[data-home-first-lift="1"]');
  assert.ok(first.length >= 3, "common-lift chips");
  assert.match(first[0].textContent, /סקוואט/);
  assert.match(first[0].textContent, /Back Squat/, "the English name as the second line");
});

test("a chip opens the steppers prefilled, the estimate says 'מעל השיא' before saving, and save logs the set", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  // A deadlift last, so the repeat card is the deadlift and Back Squat is a chip (BL-120).
  await seedLog(window, [{ exerciseId: "deadlift", weight: 100, reps: 5, ago: 0 }, ...LOG].map((s) => ({ ...s, est1RM: Math.round(s.weight * (1 + s.reps / 30) * 10) / 10 })));
  await openHome(window);
  assert.match($(window, '[data-action="home-repeat"]').closest(".repeat").textContent, /דדליפט/);
  click(window, '[data-action="home-ex"][data-id="back-squat"]');
  await waitFor(() => $(window, '[data-home-composer="num"]'), 2000);
  assert.match(text(window), /בפעם הקודמת/);
  assert.match($(window, '.composer [data-home-num="w"]').value, /^70$/, "the weight from last time");
  assert.equal($(window, "[data-home-e1rm]").dataset.homeE1rm, "below");
  click(window, '[data-action="home-inc"][data-k="w"][data-d="1"]');
  await waitFor(() => $(window, "[data-home-e1rm]").dataset.homeE1rm === "above", 2000);
  // WP-DAILY-1: 72.5 x 5 beats the best for 5 reps, so the quiet mark names the record ("מעל השיא" is for
  // an estimate that beats the best while the reps' own record stands).
  assert.match($(window, "[data-home-e1rm]").textContent, /שיא חדש/);
  const before = [...window.document.querySelectorAll('[data-home-today-row="set"]')].reduce((n, r) => n + Number(r.dataset.homeTodaySets || 1), 0);
  click(window, '[data-action="home-save"]');
  await waitFor(() => [...window.document.querySelectorAll('[data-home-today-row="set"]')].reduce((n, r) => n + Number(r.dataset.homeTodaySets || 1), 0) === before + 1 || !!$(window, "#momentOverlay.open"), 4000);
});

test("one tap on the repeat bar saves the last set again", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG);
  await openHome(window);
  const before = [...window.document.querySelectorAll('[data-home-today-row="set"]')].reduce((n, r) => n + Number(r.dataset.homeTodaySets || 1), 0);
  click(window, '[data-action="home-repeat"]');
  await waitFor(() => [...window.document.querySelectorAll('[data-home-today-row="set"]')].reduce((n, r) => n + Number(r.dataset.homeTodaySets || 1), 0) === before + 1, 4000);
});

test("rest day: one tap, and one tap undoes it", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG.filter((s) => s.ago > 0));
  await openHome(window);
  click(window, '[data-community-action="c-next-home-rest"]');
  await waitFor(() => !!$(window, '[data-next-up="rest"]') && /יום מנוחה/.test(text(window)), 2000);
  click(window, '[data-community-action="c-next-rest-undo"]');
  await waitFor(() => !!$(window, '[data-community-action="c-next-home-rest"]'), 2000);
});

test("signed in with circles: the strip names the circle and opens it; no feed on Home", async () => {
  const feed = [1, 2].map((n) => ({ post_id: "p" + n, author_id: "f", author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "פוסט " + n, result_text: "", body: "", metadata: {}, occurred_on: daysAgo(0), published_at: daysAgo(0) + "T10:00:00Z", reaction_counts: {}, my_reactions: [] }));
  const mock = createCirclesMock({ circles: [membership()], feed });
  const window = await bootCommunity(mock, { syncEnabled: false });
  await seedLog(window, LOG);
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => $(window, '[data-home-circles="list"]'), 4000);
  const strip = $(window, '[data-home-circles="list"]');
  assert.equal(strip.getAttribute("data-community-action"), "c-open-circle");
  assert.ok(!$(window, "#communityHeldPosts"), "no feed on Home");
  assert.ok(!$(window, "[data-home-happen]"), "no 'מה קרה במעגל' on Home");
  assert.ok(!$(window, '[data-community-action="c-section"]'), "no week/feed/members tabs on Home");
  assert.ok(!$(window, '[data-community-action="c-invite-open"]'), "no invites on Home");
});

test("the full log of the same lift is still one tap from Home", async () => {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  await seedLog(window, LOG);
  await openHome(window);
  click(window, ".home-log-cta");
  await waitFor(() => window.haimuniaActiveTab === "add", 3000);
  assert.match(text(window), /סקוואט אחורי/);
});

test("Home never renders the Circle gate", () => {
  const src = readFileSync(new URL("../src/community/circles-ui.js", import.meta.url), "utf8");
  const a = src.indexOf("function renderHomeScreen()");
  const home = src.slice(src.indexOf("// ---- S4 Home"), src.indexOf("function ICONS_CHEVRON()")).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.ok(a > 0 && home.length > 100 && !home.includes("renderCircleGate"), "no Home function calls renderCircleGate");
});
