#!/usr/bin/env node
// BL-149: every sheet and dialog moves once, in one direction, and stays where it lands.
// The owner, on his iPhone: "When I tap a workout, it jumps up and then the panel settles". The cause: the
// owner of a sheet focuses its first button about 50 ms after the open, while the panel is still below the
// screen on its way up, and the browser scrolled the overlay to show that button. src/sheet.js now pins
// the overlay's scroll at 0.
// For every sheet (the WOD sheet, the app confirm, the date sheet and Me opened for real; each body-level
// sheet of index.html and each circles dialog key presented the way its owner does: the class or the
// markup, then a focus 50 ms later), the panel's box is read on every animation frame from the tap until
// it settles, then after a redraw, then on close:
//  - phone (393x852 touch, 320x720 at 200% text, 844x390 landscape): a bottom sheet only moves up while it
//    opens, and once it reaches its final place it never leaves it; an alert keeps its center; the overlay
//    never scrolls. Closing, it only moves down.
//  - the WOD sheet tapped before sheet.js arrived (a cold app), then sheet.js let in: it never moves.
//  - desktop (1440, 1024): a centered dialog keeps its center (a fade and a scale only), never slides.
//  - reduced motion: the first frame is the final one.
// One style per size, the three styles across the run, light and dark.
//
// Chromium runs every size; WebKit (the owner's iPhone engine, installed on CI) runs the phone sizes and the
// cold app. A machine without WebKit skips it; CI fails when it does not launch.
// Usage: node sheet-motion.mjs
import { chromium, webkit } from "playwright";
import { resolveTarget } from "./lib/target.mjs";
import { switchTab, dismissWelcomeModal, dismissCelebrationIfOpen, dismissFirstLogArrival, consoleErrorCollector } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`); if (!ok) failed = true; }
const target = await resolveTarget();
console.log(`Target: ${target.url}`);
/** @type {import("playwright").BrowserType} */ let engine = chromium;
/** @type {import("playwright").Browser} */ let browser;

const DESC = "30 KB Swings (American) @ 20kg, 20 KB Clean @ 16kg, 18 Bike (Calories)";
const STATIC = ["navMenuOverlay", "settingsOverlay", "pickerOverlay", "wodPickerOverlay", "wodBuilderOverlay", "notificationsOverlay", "supportOverlay", "onboardingOverlay", "momentOverlay", "celebrationOverlay", "welcomeOverlay"];
const CLOUD = ["confirmSheet", "sharingSheet", "termSheet", "notifCenter", "achUnlock", "prPrompt", "circleSheet", "reactors"];
const RUNS = [
  { name: "393 sky dark", w: 393, h: 852, style: "sky", theme: "dark", touch: true },
  { name: "320 200% poster light", w: 320, h: 720, style: "poster", theme: "light", touch: true, scale: 2 },
  { name: "844x390 calm dark", w: 844, h: 390, style: "calm", theme: "dark", touch: true },
  { name: "393 reduced motion", w: 393, h: 852, style: "sky", theme: "light", touch: true, reduced: true },
  { name: "1440 sky dark", w: 1440, h: 900, style: "sky", theme: "dark", desktop: true },
  { name: "1024 calm light", w: 1024, h: 768, style: "calm", theme: "light", desktop: true },
];

async function boot(run, { cold = false } = {}) {
  const context = await browser.newContext({ viewport: { width: run.w, height: run.h }, colorScheme: run.theme, hasTouch: !!run.touch, isMobile: !!run.touch && engine === chromium, locale: "he-IL", reducedMotion: run.reduced ? "reduce" : "no-preference", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  await page.addInitScript(({ s, t }) => { window.__blMotion = true; try { localStorage.setItem("haimunia-demo:style", s); localStorage.setItem("haimunia-demo:theme", t); } catch (e) { /* none */ } }, { s: run.style, t: run.theme });
  if (run.scale) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; });` });
  let letIn = () => {};
  if (cold) {
    const gate = new Promise((r) => { letIn = r; });
    await page.route(/\/src\/sheet\.js(\?|$)/, async (route) => { await gate; await route.continue(); });
  }
  await page.goto(target.url, { waitUntil: cold ? "domcontentloaded" : "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  // The owner's WOD, logged through the form: Scaled, a weight on each weighted movement.
  await switchTab(page, "tabWodBtn");
  await page.evaluate((d) => window.addCustomWod("אימון", "amrap", d), DESC);
  await page.waitForSelector("[data-wod-amrap-minutes] .stepper-val", { timeout: 8000 });
  await page.click('[data-action="set-rx"][data-rx="0"]');
  await page.click("[data-action='save-wod']");
  await dismissFirstLogArrival(page);
  await dismissCelebrationIfOpen(page);
  await page.evaluate(() => { document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open")); window.switchAppTab("home"); });
  await page.waitForSelector('[data-home-today-row="wod"] [data-action="open-wod-sheet"]', { timeout: 8000 });
  if (!cold) await page.waitForFunction(() => !!window.BLSheet, null, { timeout: 10000 });
  await page.waitForTimeout(500);
  return { context, page, errors, letIn };
}

// Starts the frame sampler on `sel` (an overlay); `done()` returns the frames: the panel's box, the
// overlay's scroll and its kind, from the first frame the panel is drawn.
const startSampling = (page, sel, ms = 900) => page.evaluate(({ sel, ms }) => {
  const frames = [];
  window.__bl149 = frames;
  const t0 = performance.now();
  const f = () => {
    const o = /** @type {HTMLElement|null} */ (document.querySelector(sel));
    const p = o && (o.querySelector(":scope > [data-sheet-panel]") || o.querySelector(":scope > .modal-sheet, :scope > .date-sheet, :scope > .confirm-sheet, :scope > div"));
    if (o && p && getComputedStyle(o).display !== "none") {
      const r = p.getBoundingClientRect();
      if (r.height > 0) frames.push({ t: Math.round(performance.now() - t0), top: r.top, cx: r.left + r.width / 2, cy: r.top + r.height / 2, h: r.height, scroll: Math.abs(o.scrollTop) + Math.abs(o.scrollLeft), kind: o.getAttribute("data-sheet") || "" });
    }
    if (performance.now() - t0 < ms) requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}, { sel, ms });
const frames = async (page, ms = 950) => { await page.waitForTimeout(ms); return page.evaluate(() => window.__bl149 || []); };

/** Opening: what moved wrongly, or "" when the motion is clean. */
function judgeOpen(fr, mode) {
  if (fr.length < 2) return fr.length ? "" : "never drawn";
  const last = fr[fr.length - 1];
  if (fr.some((f) => f.scroll > 0)) return `the overlay scrolled (${Math.max(...fr.map((f) => f.scroll))}px)`;
  if (mode === "still") {
    const off = fr.find((f) => Math.abs(f.top - last.top) > 0.5 || Math.abs(f.h - last.h) > 0.5);
    return off ? `moved at ${off.t} ms: top ${off.top.toFixed(1)} -> ${last.top.toFixed(1)}` : "";
  }
  if (mode === "center" || last.kind === "alert") {
    const off = fr.find((f) => Math.abs(f.cx - last.cx) > 1 || Math.abs(f.cy - last.cy) > 1);
    return off ? `center moved at ${off.t} ms: ${off.cx.toFixed(0)},${off.cy.toFixed(0)} -> ${last.cx.toFixed(0)},${last.cy.toFixed(0)}` : "";
  }
  // A bottom sheet: up only, then still once it got there.
  let reached = false;
  for (let i = 0; i < fr.length; i++) {
    const f = fr[i];
    if (i && f.top > fr[i - 1].top + 0.5) return `moved down at ${f.t} ms: ${fr[i - 1].top.toFixed(1)} -> ${f.top.toFixed(1)}`;
    if (reached && Math.abs(f.top - last.top) > 0.5) return `left its place at ${f.t} ms: ${f.top.toFixed(1)} vs ${last.top.toFixed(1)}`;
    if (Math.abs(f.top - last.top) <= 0.5) reached = true;
  }
  return "";
}
/** Closing: a bottom sheet only moves down, a dialog keeps its center. */
function judgeClose(fr, mode) {
  for (let i = 1; i < fr.length; i++) {
    const a = fr[i - 1], b = fr[i];
    if (b.scroll > 0) return "the overlay scrolled";
    if (mode === "center" || b.kind === "alert") { if (Math.abs(b.cx - a.cx) > 1 || Math.abs(b.cy - a.cy) > 1) return `center moved at ${b.t} ms`; }
    else if (b.top < a.top - 0.5) return `moved up at ${b.t} ms: ${a.top.toFixed(1)} -> ${b.top.toFixed(1)}`;
  }
  return "";
}

/** Presents `id` the way its owner does: the class (or the markup), then the first button focused 50 ms later. */
async function presentStatic(page, id) {
  await page.evaluate((id) => {
    const o = document.getElementById(id);
    o.classList.add("open");
    setTimeout(() => { const b = o.querySelector("button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"); if (b) b.focus(); }, 50);
  }, id);
}
async function presentCloud(page, key) {
  await page.evaluate((key) => {
    const o = document.createElement("div");
    o.className = "modal-overlay open";
    o.setAttribute("data-cloud-dialog", key);
    o.setAttribute("data-bl149", "");
    o.setAttribute("role", "dialog");
    o.setAttribute("aria-modal", "true");
    o.setAttribute("aria-label", key);
    o.innerHTML = `<div class="modal-sheet"><div class="modal-head"><h2>${key}</h2></div><div class="modal-body">${"<p>שורה</p>".repeat(8)}<button type="button" class="chip-btn primary">אישור</button></div></div>`;
    document.body.appendChild(o);
    setTimeout(() => { const b = o.querySelector("button"); if (b) b.focus(); }, 50);
  }, key);
}
async function hideAll(page) {
  await page.evaluate(() => {
    document.querySelectorAll("[data-bl149]").forEach((o) => o.remove());
    document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open"));
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  });
  await page.waitForTimeout(450);
}

for (const [ename, eng] of [["chromium", chromium], ["webkit", webkit]]) {
engine = eng;
try { browser = await engine.launch(); } catch (e) {
  if (process.env.CI) check(`${ename}: the browser launches`, false, String(e.message || e).split("\n")[0]);
  else console.log(`SKIP  ${ename}: not installed on this machine`);
  continue;
}
for (const run0 of RUNS.filter((r) => ename === "chromium" || !r.desktop)) {
  const run = { ...run0, name: `${ename} ${run0.name}` };
  const { context, page, errors } = await boot(run);
  const mode = run.reduced ? "still" : run.desktop ? "center" : "sheet";
  const closeMode = run.desktop ? "center" : "sheet";
  const tag = `[${run.name}]`;

  // 1. The owner's tap: the WOD sheet from Home, for real.
  await startSampling(page, "#wodSheetOverlay");
  await page.click('[data-home-today-row="wod"] [data-action="open-wod-sheet"]');
  let fr = await frames(page);
  check(`${tag} WOD sheet opens in one move`, !judgeOpen(fr, mode), judgeOpen(fr, mode));
  // Content redrawn while open (a render): nothing moves.
  await startSampling(page, "#wodSheetOverlay", 400);
  await page.evaluate(() => window.render());
  fr = await frames(page, 450);
  check(`${tag} WOD sheet stays put through a redraw`, !judgeOpen(fr, "still"), judgeOpen(fr, "still"));
  // The app confirm on top of it (its delete), then Escape.
  await startSampling(page, "#appConfirmOverlay");
  await page.click("#wodSheetOverlay [data-action='delete-wod-entry']");
  fr = await frames(page);
  check(`${tag} app confirm opens in one move`, !judgeOpen(fr, mode), judgeOpen(fr, mode));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(450);
  await startSampling(page, "#wodSheetOverlay .sheet-ghost, #wodSheetOverlay, .sheet-ghost", 500);
  await page.keyboard.press("Escape");
  fr = await frames(page, 550);
  check(`${tag} WOD sheet closes in one direction`, !judgeClose(fr, closeMode), judgeClose(fr, closeMode));
  await hideAll(page);

  // 2. Every body-level sheet of index.html.
  for (const id of STATIC) {
    await startSampling(page, `#${id}`);
    await presentStatic(page, id);
    fr = await frames(page);
    check(`${tag} #${id} opens in one move`, !judgeOpen(fr, mode), judgeOpen(fr, mode));
    await startSampling(page, `#${id}`, 450);
    await page.evaluate((id) => document.getElementById(id).classList.remove("open"), id);
    fr = await frames(page, 500);
    check(`${tag} #${id} closes in one direction`, !judgeClose(fr, closeMode), judgeClose(fr, closeMode));
    await hideAll(page);
  }
  // 3. Every circles dialog key, as cloud.js draws it.
  for (const key of CLOUD) {
    await startSampling(page, `[data-cloud-dialog="${key}"][data-bl149]`);
    await presentCloud(page, key);
    fr = await frames(page);
    check(`${tag} circles ${key} opens in one move`, !judgeOpen(fr, mode), judgeOpen(fr, mode));
    await hideAll(page);
  }
  // 4. The date sheet and Me, for real (phone).
  if (!run.desktop) {
    await page.evaluate(() => window.startLogSameLift("back-squat"));
    await page.waitForSelector("#logDateInput", { timeout: 8000 });
    await page.waitForTimeout(400);
    await startSampling(page, "#dateSheetOverlay");
    await page.click("#logDateInput");
    fr = await frames(page);
    check(`${tag} date sheet opens in one move`, !judgeOpen(fr, mode), judgeOpen(fr, mode));
    await page.keyboard.press("Escape");
    await hideAll(page);
    await page.evaluate(() => window.switchAppTab("home"));
    await page.waitForTimeout(400);
    if (await page.locator("#meAvatarBtn").isVisible()) {
      await startSampling(page, "#meSheet");
      await page.locator("#meAvatarBtn").click();
      fr = await frames(page);
      check(`${tag} Me sheet opens in one move`, !judgeOpen(fr, mode), judgeOpen(fr, mode));
      await hideAll(page);
    }
  }
  check(`${tag} no console errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}

// 5. A cold app: the WOD sheet tapped before sheet.js arrived, then sheet.js let in.
for (const run0 of ename === "chromium" ? [RUNS[0], RUNS[1]] : [RUNS[0]]) {
  const run = { ...run0, name: `${ename} ${run0.name}` };
  const { context, page, letIn } = await boot(run, { cold: true });
  const before = await page.evaluate(() => !!window.BLSheet);
  await startSampling(page, "#wodSheetOverlay", 1400);
  await page.click('[data-home-today-row="wod"] [data-action="open-wod-sheet"]');
  await page.waitForTimeout(200);
  letIn();
  await page.waitForFunction(() => !!window.BLSheet, null, { timeout: 10000 });
  const fr = await frames(page, 1300);
  check(`[${run.name} cold] sheet.js was not there at the tap`, !before);
  check(`[${run.name} cold] the WOD sheet never moves while sheet.js arrives`, !judgeOpen(fr, "still"), judgeOpen(fr, "still"));
  await context.close();
}

await browser.close();
}
console.log(failed ? "FAIL  sheet-motion" : "PASS  sheet-motion");
process.exit(failed ? 1 : 0);
