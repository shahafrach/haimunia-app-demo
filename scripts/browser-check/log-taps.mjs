#!/usr/bin/env node
// Taps to log, counted as real taps (trusted click events) on an iPhone-sized screen (393x852), from Home,
// for a member with a few weeks of history. Typing into a field is counted apart (a keyboard interaction,
// not a tap), so a design that needs typing cannot hide it. Each task has a budget; a change that adds a
// tap fails here (WP-B, the iOS audit's "Simplify" table).
//
//   task                      before (audit, 5.6.1)                                  budget
//   A  the same set again     2  repeat > סיום (done sheet)                          1  repeat
//   B  a recent lift, a set   3  chip > שמירה > סיום                                 2  chip > שמירה
//   C  5 sets of one lift    12  chip > שמירה > סיום > 4x(עוד סט > שמירה) > סיום      6  chip > 5x שמירה
//   D  a WOD (Fran)           5  WOD > מהספרייה > Fran > fields > רישום > סיום         3  WOD > Fran > fields > רישום
//   E  a lift's progress      3  יומן > שיאים > row                                  2  chip > the lift's name
//
// WP-DAILY-1 (the daily review, 5.7.0), set entry at the bar:
//   F  5 climbing sets 60..72.5 on a lift last done at 60..70    14-18 taps   budget 8  (chip, 5x שמירה, one +)
//   G  a first lift at 120, after a squat at 70                  28 taps      budget 3 taps + 1 typed weight
//      (תרגיל אחר > the search, typed > the lift > 120 typed into the open keypad > שמירה)
//   H  yesterday's lift, 3 sets, late                            24 taps      budget 8
//   I  fix a weight 105 -> 140 from the card                      16 taps      budget 4 taps + 1 typed
// and: no sheet opens between set 1 and set 5 when the week is met on set 1, one sheet when the card is
// left; the live "שיא חדש" mark; the weight is a decimal-keypad field; every target at least 44x44.
//
// Also, on the same screens: the save button is docked above the tab bar (I-03), the toast never covers it
// (I-17), and a plain save confirms itself (a tick on the saved row, an undo in the toast).
// BROWSER=webkit runs it in WebKit; the default is Chromium.
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
// WP-DAILY-1: the card's controls after a save, as axe's target-size rule (WCAG 2.5.8) and as geometry:
// at least 44x44 and not covered (the centre answers a tap), docked and scrolled to the end.
async function cardTargets(pg) {
  if (!(await pg.evaluate(() => !!window.axe))) await pg.evaluate(axeSource);
  const out = [];
  for (const where of ["docked", "end"]) {
    if (where === "end") await pg.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await pg.waitForTimeout(150);
    const r = await pg.evaluate(async () => {
      const card = document.querySelector("[data-home-composer]");
      const ax = await window.axe.run(card, { runOnly: { type: "rule", values: ["target-size"] }, resultTypes: ["violations"] });
      const bad = ax.violations.flatMap((v) => v.nodes.map((n) => "axe " + n.target.join(" ")));
      for (const el of card.querySelectorAll(".steppers button, .steppers input, [data-action='home-save']")) {
        const b = el.getBoundingClientRect();
        if (b.bottom < 0 || b.top > innerHeight) continue;
        if (b.width < 43.5 || b.height < 43.5) bad.push(`${el.dataset.action || el.className} ${Math.round(b.width)}x${Math.round(b.height)}`);
        const hit = document.elementFromPoint(b.left + b.width / 2, Math.min(innerHeight - 1, b.top + b.height / 2));
        // Wave 5.8: the toast's own box too, whatever its pointer-events say: it never sits over a card control.
        const toast = document.querySelector("#appToastBar .toast-card"), tb = toast && toast.getBoundingClientRect();
        if (tb && tb.width && b.bottom > tb.top && b.top < tb.bottom && b.right > tb.left && b.left < tb.right) bad.push(`under the toast: ${el.dataset.action || el.dataset.homeNum || el.className}`);
        if (b.top + b.height / 2 < innerHeight && hit && !el.contains(hit) && !hit.contains(el)) bad.push(`covered: ${el.dataset.action || el.dataset.homeNum || el.className}${el.dataset.k ? "-" + el.dataset.k + el.dataset.d : ""} by ${hit.dataset.action || hit.className || hit.tagName}`);
      }
      return bad;
    });
    out.push(...r.map((x) => where + ": " + x));
  }
  await pg.evaluate(() => window.scrollTo(0, 0));
  return out;
}

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local, mocked backend, ${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"})`);
const browser = await engine.launch();
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true, serviceWorkers: "block" });
const page = await ctx.newPage();
const errors = await consoleErrorCollector(page);
await installMockCloud(page, {});
await page.goto(target.url, { waitUntil: "load" });
await page.waitForSelector("#app", { state: "visible" });
await dismissWelcomeModal(page);

// ---- Seed: four weeks of three lifts, one Fran, and the member's Rx answer (not counted) ------------------
await page.evaluate(async () => {
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return window.localISODate(d); };
  let i = 0;
  // The squat's last session (7 days ago) climbs 60..70 in five sets, saved set by set.
  for (const [ex, wt, ago] of [["back-squat", 60, 28], ["back-squat", 65, 14], ["back-squat", 70, 7], ["back-squat", 67.5, 7], ["back-squat", 65, 7], ["back-squat", 62.5, 7], ["back-squat", 60, 7], ["deadlift", 100, 10], ["deadlift", 110, 3], ["bench-press", 50, 5], ["bench-press", 52.5, 2]]) {
    await window.dbPut({ id: "seed-" + i, ts: Date.now() - i * 1000 - ago * 86400000, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight: wt, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    i++;
  }
  await window.reloadFromDb();
});
// The Rx answer is remembered after the first WOD a member logs (design spec §3.6), so a returning member has one.
await page.evaluate(() => { document.querySelector('[data-action="home-mode"][data-v="wod"]').click(); });
await page.evaluate(() => { document.querySelector('[data-action="home-wod"][data-id="fran"]').click(); });
await page.waitForSelector('[data-action="set-rx"][data-rx="1"]', { timeout: 5000 });
await page.evaluate(() => { document.querySelector('[data-action="set-rx"][data-rx="1"]').click(); window.switchAppTab("home"); });

let n0 = 0;
const counter = () => page.evaluate(() => {
  // Typed = the number of fields typed into (keystrokes in one field are one typed field).
  window.__taps = 0; window.__typed = new Set();
  if (!window.__counting) {
    window.__counting = true;
    document.addEventListener("click", (e) => { if (e.isTrusted) window.__taps++; }, true);
    document.addEventListener("input", (e) => { if (e.isTrusted) window.__typed.add(e.target); }, true);
  }
});
const taps = () => page.evaluate(() => window.__taps);
const typed = () => page.evaluate(() => window.__typed.size);
const count = () => page.evaluate(() => entries.length);
const wodCount = () => page.evaluate(() => wodEntries.length);
const momentOpen = () => page.evaluate(() => !!document.getElementById("momentOverlay")?.classList.contains("open"));
async function home() {
  await page.evaluate(() => {
    window.switchAppTab("home");
    // Leaving the card first: the sheets it held open now (WP-DAILY-1), and are closed below.
    const back = document.querySelector('[data-home-composer="num"] [data-action="home-back"]');
    if (back) back.click();
    const done = document.querySelector('#momentOverlay.open [data-action="close-moment"]');
    if (done) done.click();
    document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open"));
    const seg = document.querySelector('[data-action="home-mode"][data-v="strength"]');
    if (seg && seg.getAttribute("aria-pressed") !== "true") seg.click();
    window.switchAppTab("home");
  });
  await page.waitForSelector('[data-home-composer="pick"]', { timeout: 5000 });
  await counter();
}
const tap = async (sel) => { await page.locator(sel).first().click({ timeout: 5000 }); await page.waitForTimeout(80); };
async function saved(n0, n) { await page.waitForFunction(([a, b]) => entries.length === a + b, [n0, n], { timeout: 5000 }); }


const geomOk = () => page.evaluate(() => {
  const bad = [];
  for (const el of document.querySelectorAll('[data-home-composer="num"] button, [data-home-composer="num"] input, .edit-sheet button, .edit-sheet input')) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height && (r.width < 43.5 || r.height < 43.5)) bad.push((el.dataset.action || el.className || el.tagName) + " " + Math.round(r.width) + "x" + Math.round(r.height));
  }
  return bad;
});
const anySheet = () => page.evaluate(() => [...document.querySelectorAll(".modal-overlay.open")].map((o) => o.id));

// F: a climbing 5 sets on the squat, last done 60..70 (seeded above), the week met on set 1.
await page.evaluate(() => {
  const today = window.localISODate(new Date());
  const ws = window.BoxLogProgress.weekStartOf(today);
  const days = new Set(entries.filter((e) => e.date >= ws && e.date < today).map((e) => e.date));
  localStorage.setItem("haimunia-demo:personalWeeklyTarget", String(Math.min(7, days.size + 1)));
});
await home();
n0 = await count();
await tap('[data-action="home-ex"][data-id="back-squat"]');
const last = await page.locator("[data-home-last-session]").first().textContent();
check("F last time shows the whole session", /5\s*סטים/.test(last) && /60 · 62\.5 · 65 · 67\.5 · 70 \u2068?×5/.test(last), last.trim());
const wIn = page.locator('[data-home-num="w"]');
check("F the card starts at last session's first set (60)", (await wIn.inputValue()) === "60");
check("F the weight is a decimal-keypad field", (await wIn.getAttribute("inputmode")) === "decimal");
const small = await geomOk();
check("F every target on the card is at least 44x44", small.length === 0, small.join(", "));
const savedW = [], sheetsMid = [];
for (let k = 1; k <= 5; k++) {
  if (k === 5) {
    await tap('[data-action="home-inc"][data-k="w"][data-d="1"]');
    const live = await page.locator("[data-home-pr-live]").count();
    check("F the live mark says שיא חדש when 72.5 beats the best for 5 reps", live === 1);
  }
  await tap('[data-action="home-save"]');
  await saved(n0, k);
  savedW.push(await page.evaluate(() => entries[0].weight));
  const open = await anySheet();
  if (open.length) sheetsMid.push(`after set ${k}: ${open.join(",")}`);
  if (k === 2 || k === 5) { const t = await cardTargets(page); check(`F after set ${k}: every stepper and keypad control at least 44x44 and uncovered (axe target-size)`, t.length === 0, t.join(", ")); }
}
const F = await taps();
check(`F 5 climbing sets: ${F} taps (before 14-18, budget 8)`, F <= 8, savedW.join(" · "));
check("F every set started at last session's twin (60, 62.5, 65, 67.5, then +2.5 = 72.5)", savedW.join(",") === "60,62.5,65,67.5,72.5", savedW.join(","));
check("F no sheet opens between set 1 and set 5 (the week met on set 1, a record on set 5)", sheetsMid.length === 0, sheetsMid.join(" | "));
check("F the met week waits as one line on the card", (await page.locator("[data-home-week-held]").count()) === 1);
check("F the record is tagged on its set row", (await page.locator("[data-home-set-row] .tag").count()) >= 1);
await tap('[data-home-composer="num"] [data-action="home-back"]');
const afterLeave = await anySheet();
check("F leaving the card opens one sheet, the done sheet with the week", afterLeave.length === 1 && afterLeave[0] === "momentOverlay" && (await page.locator("#momentOverlay .done-week").count()) === 1, afterLeave.join(","));
await page.evaluate(() => document.querySelector('#momentOverlay [data-action="close-moment"]').click());
check("F no second sheet after the done sheet", (await anySheet()).length === 0, (await anySheet()).join(","));

// G: a first lift (no history), right after the squat: it starts at the bar with the keypad up.
await home();
n0 = await count();
await tap('[data-action="home-other"]');
await page.locator("#pickerSearch").fill("Power Clean");
await tap('#pickerOverlay [data-action="pick-movement"][data-id="power-clean"]');
await page.waitForFunction(() => document.activeElement && document.activeElement.dataset.homeNum === "w", null, { timeout: 1500 }).catch(() => {});
const g0 = await page.evaluate(() => ({ w: Number(document.querySelector('[data-home-num="w"]').value), focused: document.activeElement && document.activeElement.dataset.homeNum, active: document.activeElement ? document.activeElement.tagName + "." + document.activeElement.className + "#" + document.activeElement.id : "", step: document.querySelector("[data-home-composer]")?.dataset.homeComposer, inp: !!document.querySelector("[data-home-num=w]") }));
check("G a new lift starts at the bar (20), not at the squat's weight, the keypad open", g0.w === 20 && g0.focused === "w", JSON.stringify(g0));
await page.keyboard.type("120");
await tap('[data-action="home-save"]');
await saved(n0, 1);
const G = await taps(), Gt = await typed();
check(`G a first lift at 120: ${G} taps + ${Gt} typed (search, weight) (before 28, budget 3 + 2)`, G <= 3 && Gt <= 2 && (await page.evaluate(() => entries[0].weight)) === 120);

// H: yesterday's deadlift, 3 sets, logged late.
await home();
n0 = await count();
await tap('[data-action="home-ex"][data-id="deadlift"]');
await tap("#homeDateInput");
await tap(`[data-ds-pick="${await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return window.localISODate(d); })}"]`);
for (let k = 1; k <= 3; k++) { await tap('[data-action="home-save"]'); await saved(n0, k); }
const H = await taps();
const hDates = await page.evaluate((n) => entries.slice(0, n).map((e) => e.date), 3);
check(`H yesterday's lift, 3 sets: ${H} taps (before 24, budget 8)`, H <= 8);
check("H all three sets landed on yesterday", hDates.every((d) => d === hDates[0]) && hDates[0] < (await page.evaluate(() => window.localISODate(new Date()))), hDates.join(","));

// I: a wrong weight fixed from the card: the set row, the number, 140, save.
await home();
n0 = await count();
await tap('[data-action="home-ex"][data-id="bench-press"]');
await page.locator('[data-home-num="w"]').fill("105");
await page.locator('[data-home-num="w"]').press("Enter");
await tap('[data-action="home-save"]');
await saved(n0, 1);
const wrongId = await page.evaluate(() => entries[0].id);
await counter();
await tap(`[data-home-set-row][data-id="${wrongId}"]`);
await tap('[data-edit-num="w"]');
await page.keyboard.press("Control+A");
await page.keyboard.type("140");
check("I the edit sheet's targets are at least 44x44", (await geomOk()).length === 0, (await geomOk()).join(", "));
await tap('[data-action="save-edit-sheet"]');
if (await page.locator("#appConfirmOverlay.open, .modal-overlay.open [data-action='app-confirm-yes']").count()) console.log("note: the unusual-weight question opened");
await page.waitForFunction((id) => entries.find((e) => e.id === id).weight === 140, wrongId, { timeout: 5000 });
const I = await taps(), It = await typed();
check(`I fix 105 -> 140: ${I} taps + ${It} typed (before 16, budget 4 + 1)`, I <= 4 && It <= 1);

// A: the same set again.
await home();
n0 = await count();
await tap('[data-action="home-repeat"]');
await saved(n0, 1);
const A = await taps();
check(`A the same set again: ${A} tap (before 2, budget 1)`, A <= 1);
check("A no done sheet for a plain set", !(await momentOpen()));
check("A the saved row carries the tick", (await page.locator("[data-home-set-row].is-new .setlist__tick").count()) === 1);
check("A the toast offers the undo", (await page.locator('#appToastBar [data-action="toast-action"]').count()) === 1);
// The save button stays fully visible: not under the tab bar, not under the toast.
const geo = await page.evaluate(() => {
  // From the top of the page, as the card opens: the button docks above the bar (position: sticky).
  window.scrollTo(0, 0);
  const b = document.querySelector('[data-action="home-save"]');
  const r = b.getBoundingClientRect();
  const bar = document.getElementById("bottomTabBar");
  const br = bar && bar.offsetParent ? bar.getBoundingClientRect() : null;
  const t = document.querySelector("#appToastBar .toast-card");
  const tr = t ? t.getBoundingClientRect() : null;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { bottom: r.bottom, barTop: br ? br.top : null, overlapToast: !!tr && tr.bottom > r.top && tr.top < r.bottom, hitSelf: !!hit && !!hit.closest('[data-action="home-save"]'), h: innerHeight };
});
check("I-03 שמירה sits above the tab bar and answers a tap at its centre", (geo.barTop === null || geo.bottom <= geo.barTop + 0.5) && geo.hitSelf, JSON.stringify(geo));
check("I-17 the toast does not cover שמירה", !geo.overlapToast, JSON.stringify(geo));

// B: a recent lift, one set.
await home();
n0 = await count();
await tap('[data-action="home-ex"]');
await tap('[data-action="home-save"]');
await saved(n0, 1);
const B = await taps();
check(`B a recent lift, one set: ${B} taps (before 3, budget 2)`, B <= 2 && !(await momentOpen()));

// C: five sets of one lift; leaving the card ends it.
await home();
n0 = await count();
await tap('[data-action="home-ex"]');
const c0 = await page.locator("[data-home-set-row]").count();
for (let k = 1; k <= 5; k++) {
  await tap('[data-action="home-save"]');
  await saved(n0, k);
  if (await momentOpen()) await page.evaluate(() => document.querySelector('#momentOverlay [data-action="close-moment"]').click());
}
const C = await taps();
const labels = await page.locator('[data-action="home-save"]').first().textContent();
check(`C five sets of one lift: ${C} taps (before 12, budget 6)`, C <= 6, labels.trim());
check("C the button numbers the next set", new RegExp("שמירת סט\\s*" + (c0 + 6)).test(labels), labels.trim());
check("C five more rows on the card", (await page.locator("[data-home-set-row]").count()) === c0 + 5);

// D: a WOD (Fran), the time typed in its two fields.
await home();
let w0 = await wodCount();
await tap('[data-action="home-mode"][data-v="wod"]');
await tap('[data-action="home-wod"][data-id="fran"]');
await page.waitForSelector("[data-field='wodMinutes'].stepper-val", { timeout: 5000 });
const order = await page.evaluate(() => {
  const y = (s) => { const el = document.querySelector(s); return el ? el.getBoundingClientRect().top + scrollY : -1; };
  return { result: y("[data-field='wodMinutes'].stepper-val"), rx: y(".rx-toggle"), partner: y(".wod-partner"), partnerOpen: !!document.querySelector(".wod-partner[open]") };
});
check("D the result comes first, then Rx, then the partner tag (collapsed)", order.result < order.rx && order.rx < order.partner && !order.partnerOpen, JSON.stringify(order));
await page.locator("[data-field='wodMinutes'].stepper-val").fill("4");
await page.locator("[data-field='wodSeconds'].stepper-val").fill("30");
await page.locator("[data-field='wodSeconds'].stepper-val").press("Enter");
await tap("#bottomBarBtn");
await page.waitForFunction((a) => wodEntries.length === a + 1, w0, { timeout: 5000 });
const D = await taps(), Dt = await typed();
check(`D a WOD (Fran): ${D} taps + ${Dt} typed fields (before 5 + 2, budget 3 + 2)`, D <= 3 && Dt <= 2);

// E: a lift's progress, from Home.
await home();
await tap('[data-action="home-ex"]');
await tap('[data-action="home-lift-page"]');
await page.waitForSelector("[data-lift-page]", { timeout: 5000 });
const E = await taps();
check(`E a lift's progress: ${E} taps (before 3, budget 2)`, E <= 2);

check("no console errors", errors.length === 0, errors.join(" | "));

// WP-DAILY-1: 320 px at 200% text, after a save.
{
  const sctx = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, serviceWorkers: "block" });
  const sp = await sctx.newPage();
  await sp.addInitScript(() => localStorage.setItem("haimunia-demo:textScale", "large"));
  await installMockCloud(sp, {});
  await sp.goto(target.url, { waitUntil: "load" });
  await sp.waitForSelector("#app", { state: "visible" });
  await dismissWelcomeModal(sp);
  await sp.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return window.localISODate(d); };
    for (let i = 0; i < 5; i++) await window.dbPut({ id: "t-" + i, ts: Date.now() - 7 * 86400000 + i * 1000, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 60 + i * 2.5, reps: 5, sets: 1, date: day(7), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.dbPut({ id: "t-dl", ts: Date.now() - 86400000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 100, reps: 5, sets: 1, date: day(1), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb();
    window.switchAppTab("home");
  });
  await sp.locator('[data-action="home-ex"][data-id="back-squat"]').first().click();
  for (let k = 1; k <= 2; k++) { await sp.locator('[data-action="home-save"]').click(); await sp.waitForFunction((n) => entries.length === 6 + n, k, { timeout: 5000 }); }
  const t = await cardTargets(sp);
  check("320 at 200% text, after a save: every stepper control at least 44x44 and uncovered (axe target-size)", t.length === 0, t.join(", "));
  await sctx.close();
}

// WP-DAILY-1 on the owner's engine: the climbing sets, the keypad and the edit sheet again in WebKit
// (skipped where WebKit is not installed; CI installs it, and there a missing WebKit fails).
if (process.env.BROWSER !== "webkit") {
  let wk = null;
  try { wk = await webkit.launch(); } catch (e) {
    if (process.env.CI) check("webkit: the browser launches", false, String(e.message || e).split("\n")[0]);
    else console.log(`SKIP  webkit: not installed on this machine (${String(e.message || e).split("\n")[0].slice(0, 80)})`);
  }
  if (wk) {
    const wctx = await wk.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true, serviceWorkers: "block" });
    const wp = await wctx.newPage();
    const werr = await consoleErrorCollector(wp);
    await installMockCloud(wp, {});
    await wp.goto(target.url, { waitUntil: "load" });
    await wp.waitForSelector("#app", { state: "visible" });
    await dismissWelcomeModal(wp);
    await wp.evaluate(async () => {
      const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return window.localISODate(d); };
      let i = 0;
      for (const [ex, wt] of [["back-squat", 60], ["back-squat", 62.5], ["back-squat", 65], ["back-squat", 67.5], ["back-squat", 70], ["deadlift", 110]]) {
        await window.dbPut({ id: "w-" + i, ts: Date.now() - 7 * 86400000 + (i++) * 1000, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight: wt, reps: 5, sets: 1, date: day(7), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
      }
      await window.reloadFromDb();
      window.switchAppTab("home");
    });
    const wtap = async (sel) => { await wp.locator(sel).first().click({ timeout: 5000 }); await wp.waitForTimeout(80); };
    await wtap('[data-action="home-ex"][data-id="back-squat"]');
    const ws = [], wsheets = [];
    for (let k = 1; k <= 5; k++) {
      await wtap('[data-action="home-save"]');
      await wp.waitForFunction((n) => entries.length === n, 6 + k, { timeout: 5000 });
      ws.push(await wp.evaluate(() => entries[0].weight));
      const o = await wp.evaluate(() => [...document.querySelectorAll(".modal-overlay.open")].map((x) => x.id));
      if (o.length) wsheets.push(o.join(","));
    }
    { const t = await cardTargets(wp); check("webkit: after the saves, every stepper control at least 44x44 and uncovered (axe target-size)", t.length === 0, t.join(", ")); }
    check("webkit: five climbing sets follow last session (60..70), no sheet between them", ws.join(",") === "60,62.5,65,67.5,70" && !wsheets.length, ws.join(",") + " " + wsheets.join("|"));
    await wtap('[data-home-num="w"]');
    await wp.keyboard.press("Meta+A").catch(() => {});
    await wp.locator('[data-home-num="w"]').fill("");
    await wp.keyboard.type("72.5");
    check("webkit: a tap on the weight focuses the decimal field, and typing sets it", await wp.evaluate(() => document.activeElement && document.activeElement.dataset.homeNum === "w" && document.activeElement.inputMode === "decimal" && document.activeElement.value === "72.5"));
    await wtap('[data-action="home-save"]');
    await wp.waitForFunction(() => entries.length === 12, null, { timeout: 5000 });
    const wid = await wp.evaluate(() => entries[0].id);
    await wtap(`[data-home-set-row][data-id="${wid}"]`);
    await wp.waitForSelector('[data-edit-num="w"]', { timeout: 5000 });
    await wtap('[data-edit-num="w"]');
    await wp.locator('[data-edit-num="w"]').fill("75");
    await wtap('[data-action="save-edit-sheet"]');
    await wp.waitForFunction((id) => entries.find((e) => e.id === id).weight === 75, wid, { timeout: 5000 }).catch(() => {});
    check("webkit: a set row opens the edit sheet and a typed weight saves", await wp.evaluate((id) => entries.find((e) => e.id === id).weight === 75, wid));
    check("webkit: no console errors", werr.length === 0, werr.join(" | "));
    await wk.close();
  }
}
console.log(`\ntaps: A ${A}, B ${B}, C ${C}, D ${D}+${Dt} typed, E ${E}, F ${F}, G ${G}+${Gt} typed, H ${H}, I ${I}+${It} typed`);
await browser.close();
await target.close();
console.log(failed ? "\nlog-taps: FAILED" : "\nlog-taps: all checks passed");
process.exit(failed ? 1 : 0);
