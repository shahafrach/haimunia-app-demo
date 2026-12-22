// BL-103: the S4 done screen (brand/s4 flow.png frames 4 and 5). A record or a met week ends
// on it (WP-B: a plain set is quiet): the check, what was saved, on a record the estimated 1RM with the gain from the old
// best (the count-up ends on the final value; reduced motion shows only that), the circles
// that will see it, WhatsApp with a personal line, סיום, and "ביטול הרישום".
import "./helpers/pin-now.mjs"; // BL-137: one fixed day unless TEST_NOW; the weekday guard runs every day
import { test } from "node:test";
import assert from "node:assert";
import { bootCommunity, waitFor, click } from "./helpers/circles.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const $ = (w, s) => w.document.querySelector(s);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const isOpen = (w) => $(w, "#momentOverlay").classList.contains("open");

async function boot(sets) {
  const window = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  let i = 0;
  for (const [w, ago] of sets) {
    await window.dbPut({ id: "seed-" + i, ts: Date.now() - (ago + 1) * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: 5, sets: 3, isPR: false, est1RM: Math.round(w * (1 + 5 / 30) * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(ago) });
    i++;
  }
  // BL-120: Home drops the chip equal to its repeat card, so the last lift on file is another one
  // and Back Squat stays a chip.
  await window.dbPut({ id: "seed-dl", ts: Date.now() - 43200000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 120, reps: 5, sets: 1, isPR: false, est1RM: 140, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(1) });
  await window.reloadFromDb();
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-composer]"), 4000);
  return window;
}
// WP-D (I-13): Home's "הבא בתור" card is gone. When back-squat is the repeat card (so no chip), open it
// the way its lift page does (the same home-ex action).
function openSquat(window) {
  if (!$(window, '[data-action="home-ex"][data-id="back-squat"]')) {
    const b = window.document.createElement("button");
    b.dataset.action = "home-ex"; b.dataset.id = "back-squat";
    window.document.getElementById("content").appendChild(b);
  }
  click(window, '[data-action="home-ex"][data-id="back-squat"]');
}
// N4 (daily P2-1): a steady record (no round number, not a heaviest single or triple, not the lift's first)
// stays in the card and the toast; tapping the toast opens the same sheet.
async function openFromToast(window) {
  assert.ok(!isOpen(window), "a steady record opens no sheet by itself");
  click(window, '#appToastBar [data-action="toast-open-moment"]');
  await waitFor(() => isOpen(window), 4000);
}
async function saveFromCard(window, plus, steady) {
  openSquat(window);
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  for (let k = 0; k < plus; k++) click(window, '[data-action="home-inc"][data-k="w"][data-d="1"]');
  const n0 = window.entriesFor("back-squat").length;
  click(window, '[data-action="home-save"]');
  await waitFor(() => window.entriesFor("back-squat").length > n0, 4000);
  // WP-DAILY-1 (P2-2): the done sheet waits while the card is on the numbers; leaving the card opens it.
  assert.ok(!isOpen(window), "no sheet between sets");
  click(window, '[data-home-composer="num"] [data-action="home-back"]');
  if (steady) return openFromToast(window);
  await waitFor(() => isOpen(window), 4000);
}

test("a record from Home's card: the done screen with the new estimated 1RM and the gain", async () => {
  const window = await boot([[90, 21], [95, 14], [100, 7]]);
  await saveFromCard(window, 1, true); // 102.5 x 5, a steady record: from the toast
  assert.match($(window, "#momentTitle").textContent, /שיא אישי חדש/);
  assert.match($(window, ".done-sub").textContent, /סקוואט אחורי/);
  const num = $(window, "#momentPrNum");
  assert.ok(num, "the record band");
  assert.equal(num.dataset.to, String(Math.round(102.5 * (1 + 5 / 30) * 10) / 10), "the new estimate (102.5 x 5)");
  await waitFor(() => num.textContent === "119.5", 3000); // the count-up ends on it, rounded to the half
  assert.equal(num.dataset.from, String(Math.round(100 * (1 + 5 / 30) * 10) / 10), "and starts from the old best");
  assert.match($(window, ".prband").textContent, /מקסימום משוער חדש/);
  assert.match($(window, ".prband__up").textContent, /\+2\.\d% מהשיא הקודם/);
  assert.ok($(window, ".moment-pr .pr-badge"), "a shape and a label, not color alone");
  assert.ok($(window, '[data-action="close-moment"]'), "סיום");
  assert.ok($(window, '[data-action="done-undo"]'), "ביטול הרישום");
});

// WP-B (I-04): only a record or a met week opens the done sheet. A plain set gets the tick on its row
// and the toast, whose undo removes the set.
test("a plain set from Home's card is quiet: the tick, the toast, and its undo removes the set", async () => {
  const window = await boot([[100, 21], [100, 14], [100, 7]]);
  const todayRows = () => [...window.document.querySelectorAll('[data-home-today-row="set"]')].reduce((n, r) => n + Number(r.dataset.homeTodaySets || 1), 0);
  const before = todayRows();
  openSquat(window);
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  click(window, '[data-action="home-save"]');
  await waitFor(() => !!$(window, "[data-home-set-row].is-new"), 4000);
  assert.equal(isOpen(window), false, "no done sheet");
  assert.equal(todayRows(), before + 1);
  click(window, '#appToastBar [data-action="toast-action"]');
  await waitFor(() => todayRows() === before, 3000);
});

test("several circles: chips say which circles will see it, and a tap moves one", async () => {
  const window = await boot([[100, 21], [100, 14], [100, 7]]);
  const toggled = [];
  window.communityDoneCircles = () => [{ id: "a", name: "החבר'ה", emoji: "🔥", on: true }, { id: "b", name: "הזוג", emoji: "💞", on: false }];
  window.communityDoneToggle = (day, id) => { toggled.push([day, id]); return Promise.resolve(); };
  await saveFromCard(window, 1); // a record: the done sheet
  const chips = [...window.document.querySelectorAll(".cchip")];
  assert.deepEqual(chips.map((c) => c.getAttribute("aria-pressed")), ["true", "false"]);
  click(window, '.cchip[data-id="b"]');
  assert.equal(toggled.length, 1);
  assert.equal(toggled[0][1], "b");
  assert.equal(toggled[0][0], daysAgo(0), "for today");
});

test("WhatsApp: the card preview and a personal line, sent with the image", async () => {
  const window = await boot([[100, 21], [100, 14], [100, 7]]);
  const sent = [];
  window.communityMomentPrFile = async (rec) => { sent.push(rec); return { name: "box-log.png" }; };
  window.boxlogShareCards = Object.assign({}, window.boxlogShareCards, { shareCard: async (file, text, opts) => { sent.push({ text, opts }); return "shared"; } });
  await saveFromCard(window, 1); // a record: the done sheet
  click(window, '[data-action="done-share"]');
  await waitFor(() => !!$(window, "#doneShareLine"), 2000);
  assert.ok($(window, ".share-card"), "the card as it will look");
  $(window, "#doneShareLine").value = "100 סוף סוף";
  click(window, '[data-action="done-share-send"]');
  await waitFor(() => sent.length === 2 && !!$(window, '[data-action="close-moment"]'), 3000);
  assert.ok(isOpen(window), "back on the done screen: the chips, סיום and the undo are still there");
  assert.equal(sent[0].line, "100 סוף סוף", "the line goes onto the card");
  assert.notEqual(sent[0].kind, "set", "a record is drawn as the record card, not the plain one");
  assert.deepEqual(sent[1], { text: "100 סוף סוף", opts: { includeText: true } }, "and travels as the message");
});

test("a save from the full log keeps the quiet check unless it made a record", async () => {
  const window = await boot([[100, 21], [100, 14], [100, 7]]);
  window.switchAppTab("add");
  window.applyFieldValue("step", "weight", 100);
  await window.saveSet();
  assert.equal(isOpen(window), false);
});

test("a record from Home's card in a circle: the chips are the only share prompt, and סיום shares it there", async () => {
  const { createCirclesMock, membership } = await import("./helpers/circles.mjs");
  const window = await bootCommunity(createCirclesMock({ circles: [membership()] }), { syncEnabled: false });
  await waitFor(() => typeof window.isCommunitySignedIn === "function" && window.isCommunitySignedIn() && window.communityCircleIds().length > 0, 4000);
  let i = 0;
  for (const [w, ago] of [[90, 21], [95, 14], [100, 7]]) {
    await window.dbPut({ id: "c-" + i, ts: Date.now() - (ago + 1) * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: 5, sets: 3, isPR: false, est1RM: Math.round(w * (1 + 5 / 30) * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(ago) });
    i++;
  }
  await window.reloadFromDb();
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-composer]"), 4000);
  const shared = [];
  const real = window.communitySharePrFromDone;
  window.communitySharePrFromDone = (rec, day) => { shared.push({ rec, day }); return real(rec, day); };
  await saveFromCard(window, 1, true);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal($(window, '[data-cloud-dialog="prPrompt"]'), null, "no old 'לשתף עם המעגלים?' sheet");
  assert.equal($(window, "[data-share-bar]"), null, "no 'shared' bar either");
  assert.match($(window, ".done-note").textContent, /יופיע במעגל/, "the done screen says where it goes");
  click(window, '[data-action="close-moment"]');
  await waitFor(() => shared.length === 1, 2000);
  assert.equal(shared[0].rec.viaDone, true);
  assert.equal(shared[0].day, daysAgo(0));
});
