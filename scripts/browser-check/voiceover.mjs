#!/usr/bin/env node
// BL-144: the VoiceOver pass, as far as a browser can stand in for VoiceOver (real VoiceOver cannot run here;
// docs/ops/VOICEOVER.md is the owner's manual pass on the phone). Real Chromium, 390x844, mocked backend.
//   1. Reading order: on every main screen and Me page, the headings and controls in DOM order are the order
//      a sighted member reads them in RTL: nothing wholly above another in the same column comes after it, and on
//      one row the right-hand one comes first (columns side by side are read right column first, as VoiceOver does). The fixed bars (tab bar, nav bar) are left out: they are read last.
//   2. Names: every visible button, link and form field has an accessible name; an icon-only control has a label.
//   3. Rotor headings: every screen has one h1, and every open sheet is a dialog named by a heading inside it.
//   4. Sheets: opened from a real control, focus moves into the sheet; closed, it comes back to that control.
//   5. Announcements: a save says it saved, an undo says it was undone, and a record is announced, through the
//      one polite live region that is on the page before anything is said (src/voiceover.js, #blAnnounce),
//      because VoiceOver on iOS skips a live region that arrives already holding its text.
// SHOTS=<dir> saves a screenshot of each screen.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const SHOTS = process.env.SHOTS || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server)`);
const browser = await chromium.launch();
let page, errors, ctx;
async function boot({ width = 390, height = 844, style = "sky", theme = "light", scale = 1 } = {}) {
  if (ctx) await ctx.close();
  ctx = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1024, locale: "he-IL", colorScheme: theme });
  page = await ctx.newPage();
  errors = await consoleErrorCollector(page);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.fulfill({ status: 204, body: "" }));
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:style","${style}");localStorage.setItem("haimunia-demo:theme","${theme}")}catch(e){}` });
  if (scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; });` });
  await page.goto(target.url, { waitUntil: "load" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    let i = 0;
    for (const ago of [21, 14, 7, 2]) { await window.dbPut({ id: "s-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 116.7, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
    await window.reloadFromDb(); window.switchAppTab("home");
  });
}
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150)))));

// ---- 1-3: every screen --------------------------------------------------------------------------------------
function audit() {
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); const shut = el.closest("details:not([open])"); return r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && !el.closest("[aria-hidden='true'], [inert], [hidden]") && !(shut && !el.closest("summary")); };
  const fixed = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement) { const p = getComputedStyle(n).position; if (p === "fixed" || p === "sticky") return true; } return false; };
  const name = (el) => {
    const by = el.getAttribute("aria-labelledby");
    if (by) return by.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || "").join(" ").trim();
    const al = (el.getAttribute("aria-label") || "").trim(); if (al) return al;
    if (el.id) { const l = document.querySelector(`label[for="${el.id}"]`); if (l && l.textContent.trim()) return l.textContent.trim(); }
    const wrap = el.closest("label"); if (wrap && wrap.textContent.trim()) return wrap.textContent.trim();
    const t = [...el.childNodes].map((n) => n.nodeType === 3 ? n.textContent : (n.nodeType === 1 && !n.closest("[aria-hidden='true']") && getComputedStyle(n).display !== "none") ? (n.getAttribute("aria-label") || n.textContent) : "").join("").trim();
    return t || (el.getAttribute("title") || "").trim() || (el.getAttribute("placeholder") || "").trim() || (el.getAttribute("alt") || "").trim();
  };
  const scope = document.querySelector(".modal-overlay.open .modal-sheet, .date-sheet-overlay.open") || document.querySelector("#main");
  const items = [...scope.querySelectorAll("h1, h2, h3, button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch]")].filter(vis);
  const unnamed = items.filter((el) => !/^H\d$/.test(el.tagName) && !name(el)).map((el) => el.outerHTML.slice(0, 90));
  const flow = items.filter((el) => !fixed(el)).map((el) => { const r = el.getBoundingClientRect(); return { t: r.top + scrollY, b: r.bottom + scrollY, l: r.left, r: r.right, s: (name(el) || el.tagName).slice(0, 24) }; });
  const inversions = [];
  for (let i = 0; i < flow.length; i++) for (let j = i + 1; j < flow.length; j++) {
    const a = flow[i], b = flow[j];
    // b wholly above a in the same column, read after it (side-by-side columns are read right column first).
    const above = b.b <= a.t - 2 && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0;
    const row = Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5 * Math.min(a.b - a.t, b.b - b.t);
    const leftFirst = row && a.r <= b.l + 1; // on one row, a sits wholly left of b but is read first
    if (above || leftFirst) inversions.push(`${a.s} > ${b.s}`);
  }
  const h1 = [...document.querySelectorAll("#main h1")].filter(vis).length;
  return { unnamed, inversions: inversions.slice(0, 6), count: inversions.length, h1 };
}
let pass = "";
async function screen(label, go) {
  label = `${pass} ${label}`;
  await go();
  await settle();
  const a = await page.evaluate(audit);
  check(`${label}: reading order follows the screen (RTL, top to bottom)`, a.count === 0, a.inversions.join(" | "));
  check(`${label}: every control has a name`, a.unnamed.length === 0, a.unnamed.slice(0, 3).join(" | "));
  check(`${label}: one h1 for the rotor`, a.h1 === 1, `h1 x${a.h1}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/vo-${label.replace(/\W+/g, "-")}.png` });
}
// Home's lift chips give way to "again as last time" once there is history, and that saves at once; the picker
// is the way in that never saves.
const openLift = async () => {
  await settle();
  if (await page.$('[data-action="home-ex"][data-id="back-squat"]')) await tap('[data-action="home-ex"][data-id="back-squat"]');
  else { await tap('[data-action="home-other"]'); await page.fill("#pickerSearch", "סקוואט אחורי"); await sleep(300); await tap('#pickerOverlay .movement-btn[data-id="back-squat"]'); }
  await page.waitForSelector('[data-home-composer="num"]', { timeout: 4000 });
};
const tap = async (sel) => { try { await page.locator(sel).first().click({ timeout: 5000 }); } catch (e) { const acts = await page.$$eval("#content [data-action]", (els) => [...new Set(els.map((x) => x.dataset.action + (x.dataset.id ? ":" + x.dataset.id : "")))].join(",")); throw new Error(`no ${sel}; on screen: ${acts.slice(0, 600)}`); } };
const nav = (id) => tap(`#tab${id[0].toUpperCase() + id.slice(1)}Btn:visible, [data-rail="${id}"]:visible`);
const PASSES = [
  ["390 sky light", {}], ["390 poster dark", { style: "poster", theme: "dark" }], ["390 calm light", { style: "calm" }],
  ["320 sky 200%", { width: 320, height: 640, scale: 2 }], ["1440 sky", { width: 1440, height: 900 }],
];
for (const [name, opts] of PASSES) {
  pass = name;
  await boot(opts);
  await screen("Home", () => nav("home"));
  await screen("יומן: ימים", async () => { await nav("journal"); await settle(); await tap('.journal-seg [data-tab="calendar"]'); });
  await screen("יומן: שיאים", () => tap('.journal-seg [data-tab="history"]'));
  await screen("יומן: WOD", () => tap('.journal-seg [data-tab="wod"]'));
  // BL-150 (solo first): with no circle, Me's one circles row opens the מעגלים screen.
  await screen("מעגלים", async () => { await nav("home"); await settle(); await tap('#meAvatarBtn:visible, [data-rail="me"]:visible'); await settle(); await tap('[data-me-circles="1"]'); });
  await screen("Me", () => tap('#meAvatarBtn:visible, [data-rail="me"]:visible'));
  const mePages = await page.$$eval('[data-action="me-open-page"]', (els) => els.map((e) => e.getAttribute("data-page")).filter(Boolean));
  for (const p of mePages) {
    await screen(`Me > ${p}`, () => tap(`[data-action="me-open-page"][data-page="${p}"]`));
    // WP-D: on a phone a page is pushed inside the Me sheet (back pops it); at 1440 the index stays beside it.
    if (await page.$("[data-me-index][hidden]")) await page.evaluate(() => history.back());
    await page.waitForSelector("[data-me-index]:not([hidden])", { timeout: 5000 }).catch(() => {});
  }
  check(`${name}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
}

await boot();
const ready = await page.waitForFunction(() => !!document.getElementById("blAnnounce"), null, { timeout: 8000 }).then(() => true, () => false);
check("the announcer is on the page before anything is said (src/voiceover.js)", ready);
// ---- 4: sheets: focus in on open, back on close --------------------------------------------------------------
async function sheet(label, before, opener, closeKey = "Escape") {
  await before();
  await settle();
  const handle = page.locator(opener).first();
  if (!(await handle.isVisible().catch(() => false))) { check(`${label}: the opener is on screen`, false, opener); return; }
  await handle.focus();
  await handle.press("Enter");
  await sleep(500);
  const open = await page.evaluate(() => {
    const o = [...document.querySelectorAll(".modal-overlay.open, .date-sheet-overlay.open, [role=dialog][aria-modal=true]")].filter((e) => getComputedStyle(e).display !== "none").pop();
    if (!o) return null;
    const dlg = o.getAttribute("role") === "dialog" ? o : o.querySelector("[role=dialog]") || o;
    const by = dlg.getAttribute("aria-labelledby");
    const head = by && document.getElementById(by);
    return { inside: o.contains(document.activeElement), active: (document.activeElement && document.activeElement.outerHTML || "").slice(0, 80), named: !!(head && /^H[1-3]$/.test(head.tagName) && dlg.contains(head)) || !!(dlg.getAttribute("aria-label") && dlg.querySelector("h1, h2, h3")) };
  });
  if (!open) { check(`${label}: it opens`, false); return; }
  check(`${label}: focus moves into the sheet`, open.inside, open.active);
  check(`${label}: the sheet is a dialog named by its own heading (rotor)`, open.named);
  const a = await page.evaluate(audit);
  check(`${label}: reading order in the sheet follows the screen`, a.count === 0, a.inversions.join(" | "));
  check(`${label}: every control in the sheet has a name`, a.unnamed.length === 0, a.unnamed.slice(0, 3).join(" | "));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/vo-sheet-${label.replace(/\W+/g, "-")}.png` });
  await page.keyboard.press(closeKey);
  await sleep(600);
  const back = await page.evaluate((sel) => { const el = document.querySelector(sel); return { same: !!el && (document.activeElement === el || el.contains(document.activeElement)), active: (document.activeElement && document.activeElement.outerHTML || "").slice(0, 80) }; }, opener);
  check(`${label}: closed, focus is back on the control that opened it`, back.same, back.active);
}
await sheet("the lift picker", () => nav("home"), '[data-action="home-other"]');
await sheet("the date sheet", async () => { await nav("home"); await openLift(); }, '#homeDateInput');
await sheet("the WOD picker", async () => { await nav("journal"); await settle(); await tap('.journal-seg [data-tab="wod"]'); }, '[data-action="open-wod-picker"]');
await sheet("the edit sheet", async () => { await nav("journal"); await settle(); await tap('.journal-seg [data-tab="calendar"]'); await settle(); await tap('[data-action="cal-select-day"][aria-label*="אימון"], [data-action="cal-select-day"].has-entry, [data-action="cal-select-day"]:not([disabled])'); }, '[data-action="edit-entry"]');

// ---- 5: announcements ---------------------------------------------------------------------------------------
if (ready) await page.evaluate(() => { window.__said = []; new MutationObserver(() => { const t = document.getElementById("blAnnounce").textContent.trim(); if (t) window.__said.push(t); }).observe(document.getElementById("blAnnounce"), { childList: true, subtree: true, characterData: true }); });
await nav("home");
await settle();
if (!(await page.$('[data-home-composer="num"]'))) await openLift();
await tap('[data-action="home-save"]');
await sleep(900);
let said = await page.evaluate(() => window.__said.slice());
const record = said.some((s) => /שיא/.test(s));
if (!record) check("a save is announced (נשמר)", said.some((s) => /נשמר|נרשם/.test(s)), said.join(" | "));
else check("a record is announced (שיא)", true, said.join(" | "));
await page.evaluate(() => { const c = document.querySelector('#momentOverlay.open [data-action="close-moment"], #celebrationOverlay.open [data-action="close-celebration"]'); if (c) c.click(); });
await sleep(400);
await page.evaluate(() => { window.__said.length = 0; });
await tap('[data-action="home-save"]');
await sleep(900);
said = await page.evaluate(() => window.__said.slice());
check("the next save is announced too", said.some((s) => /נשמר|נרשם|שיא/.test(s)), said.join(" | "));
const undo = page.locator('[data-action="toast-action"]').first();
if (await undo.isVisible().catch(() => false)) {
  await page.evaluate(() => { window.__said.length = 0; });
  await undo.click();
  await sleep(600);
  said = await page.evaluate(() => window.__said.slice());
  check("an undo is announced (its toast, or בוטל)", said.some((s) => /בוטל|נמחק/.test(s)), said.join(" | "));
} else check("the save offers an undo", false);
// A record: a weight above every squat so far.
await page.evaluate(() => { window.__said.length = 0; });
for (let i = 0; i < 8; i++) await tap('[data-action="home-inc"][data-k="w"][data-d="1"]');
await tap('[data-action="home-save"]');
await sleep(1200);
said = await page.evaluate(() => window.__said.slice());
check("a record is announced (שיא), once, where the number lands", said.filter((s) => /שיא חדש/.test(s)).length === 1, said.join(" | "));
check("a toast is said without its buttons", !said.some((s) => /בטלו/.test(s)), said.join(" | "));

// N4: a record that does not open its sheet has a toast whose text is a button (a tap opens the record).
// Its words are the news and are said; its בטלו is still a control and is not. Same markup as renderToastBar.
await page.evaluate(() => {
  window.__said.length = 0;
  const n = document.createElement("div");
  n.setAttribute("role", "status"); n.setAttribute("data-vo-probe", "");
  n.innerHTML = '<div class="toast-card"><button type="button" class="toast-card__text" data-action="toast-open-moment">שיא חדש בבדיקה</button><button class="toast-card__act">בטלו</button></div>';
  document.body.appendChild(n);
});
await sleep(900);
said = await page.evaluate(() => { document.querySelector("[data-vo-probe]")?.remove(); return window.__said.slice(); });
check("a record toast whose text is a button is said, without בטלו", said.some((s) => /שיא חדש בבדיקה/.test(s)) && !said.some((s) => /בטלו/.test(s)), said.join(" | "));

check("sheets and announcements: no console errors", errors.length === 0, errors.join(" | ").slice(0, 200));
await browser.close();
await target.close();
console.log(failed ? "\nvoiceover: FAILED" : "\nvoiceover: all checks passed");
process.exit(failed ? 1 : 0);
