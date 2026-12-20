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
// Also, on the same screens: the save button is docked above the tab bar (I-03), the toast never covers it
// (I-17), and a plain save confirms itself (a tick on the saved row, an undo in the toast).
// BROWSER=webkit runs it in WebKit; the default is Chromium.
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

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
  for (const [ex, wt, ago] of [["back-squat", 60, 28], ["back-squat", 65, 14], ["back-squat", 70, 7], ["deadlift", 100, 10], ["deadlift", 110, 3], ["bench-press", 50, 5], ["bench-press", 52.5, 2]]) {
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

const counter = () => page.evaluate(() => {
  window.__taps = 0; window.__typed = 0;
  if (!window.__counting) {
    window.__counting = true;
    document.addEventListener("click", (e) => { if (e.isTrusted) window.__taps++; }, true);
    document.addEventListener("input", (e) => { if (e.isTrusted) window.__typed++; }, true);
  }
});
const taps = () => page.evaluate(() => window.__taps);
const typed = () => page.evaluate(() => window.__typed);
const count = () => page.evaluate(() => entries.length); // eslint-disable-line no-undef
const wodCount = () => page.evaluate(() => wodEntries.length); // eslint-disable-line no-undef
const momentOpen = () => page.evaluate(() => !!document.getElementById("momentOverlay")?.classList.contains("open"));
async function home() {
  await page.evaluate(() => {
    document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open"));
    window.switchAppTab("home");
    const back = document.querySelector('[data-home-composer="num"] [data-action="home-back"]');
    if (back) back.click();
    const seg = document.querySelector('[data-action="home-mode"][data-v="strength"]');
    if (seg && seg.getAttribute("aria-pressed") !== "true") seg.click();
    window.switchAppTab("home");
  });
  await page.waitForSelector('[data-home-composer="pick"]', { timeout: 5000 });
  await counter();
}
const tap = async (sel) => { await page.locator(sel).first().click({ timeout: 5000 }); await page.waitForTimeout(80); };
async function saved(n0, n) { await page.waitForFunction(([a, b]) => entries.length === a + b, [n0, n], { timeout: 5000 }); } // eslint-disable-line no-undef

// A: the same set again.
await home();
let n0 = await count();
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
for (let k = 1; k <= 5; k++) {
  await tap('[data-action="home-save"]');
  await saved(n0, k);
  if (await momentOpen()) await page.evaluate(() => document.querySelector('#momentOverlay [data-action="close-moment"]').click());
}
const C = await taps();
const labels = await page.locator('[data-action="home-save"]').first().textContent();
check(`C five sets of one lift: ${C} taps (before 12, budget 6)`, C <= 6, labels.trim());
check("C the button numbers the next set", /שמירת סט\s*6/.test(labels), labels.trim());
check("C five rows on the card", (await page.locator("[data-home-set-row]").count()) === 5);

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
await page.waitForFunction((a) => wodEntries.length === a + 1, w0, { timeout: 5000 }); // eslint-disable-line no-undef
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
console.log(`\ntaps: A ${A}, B ${B}, C ${C}, D ${D}+${Dt} typed, E ${E}`);
await browser.close();
await target.close();
console.log(failed ? "\nlog-taps: FAILED" : "\nlog-taps: all checks passed");
process.exit(failed ? 1 : 0);
