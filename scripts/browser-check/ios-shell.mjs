#!/usr/bin/env node
// WP-A (I-01, I-02, I-05, I-08): the sheet system (src/sheet.js) and the navigation shell (src/gestures.js),
// on an iPhone-sized touch screen and on the desktop.
//  - A sheet is presented (data-sheet, a grabber, moving at first), follows a drag, closes on a flick and
//    settles back on a short slow drag. The date sheet, created and removed by its owner, slides away too.
//  - A Me page is a pushed screen: one history entry, a slide, an edge swipe from the right (RTL leading)
//    edge pops it, a short swipe does not, and the system back pops it once.
//  - A tab keeps its scroll across a switch, and a pop returns to the row it left.
//  - On the desktop a sheet is a centered dialog with no grabber.
// Touches are dispatched as TouchEvent-shaped events, so the same check runs in Chromium and WebKit
// (BROWSER=webkit, as the lab runs it on GitHub Actions).
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`); if (!ok) failed = true; }
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"})`);
const browser = await engine.launch();

async function open(width, height, touch) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch && engine === chromium, locale: "he-IL", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page);
  await page.addInitScript(() => { window.__blMotion = true; }); // this check is about the motion
  await page.goto(target.url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  await page.evaluate(() => document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open")));
  // Six weeks of sets, so יומן has rows to scroll.
  await page.evaluate(async () => {
    const lifts = ["back-squat", "deadlift", "bench-press", "strict-press", "front-squat", "power-clean"];
    let i = 0;
    for (let d = 1; d < 42; d++) {
      const date = window.localISODate(new Date(Date.now() - d * 86400000));
      for (const [k, ex] of lifts.entries()) if ((d + k) % 3 === 0) await window.dbPut({ id: "w-" + i, ts: Date.parse(date + "T08:00:00") + i++, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight: 60 + k * 5 + (d % 4), reps: 5, sets: 1, date, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    }
    await window.reloadFromDb(); window.switchAppTab("home");
  });
  await page.waitForFunction(() => window.BLSheet && window.BLNav, null, { timeout: 10000 });
  await page.waitForTimeout(400);
  return { context, page, errors };
}
// One finger, as TouchEvent-shaped events: start at (x0,y0), move in `steps` to (x1,y1), `gap` ms apart, lift.
const swipe = (page, sel, x0, y0, x1, y1, steps = 8, gap = 16) => page.evaluate(async ({ sel, x0, y0, x1, y1, steps, gap }) => {
  const el = sel ? document.querySelector(sel) : document.elementFromPoint(x0, y0);
  const fire = (type, x, y) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    const t = [{ clientX: x, clientY: y, target: el }];
    Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : t });
    Object.defineProperty(e, "changedTouches", { value: t });
    (el || document.body).dispatchEvent(e);
  };
  fire("touchstart", x0, y0);
  for (let i = 1; i <= steps; i++) { await new Promise((r) => setTimeout(r, gap)); fire("touchmove", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); }
  fire("touchend", x1, y1);
}, { sel, x0, y0, x1, y1, steps, gap });

// ---- Phone ----
{
  const W = 393, H = 852;
  const { context, page, errors } = await open(W, H, true);

  // Sheets: the lift picker.
  await page.evaluate(() => window.openPicker());
  const early = await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const o = document.getElementById("pickerOverlay"), p = o.querySelector("[data-sheet-panel]");
    r({ kind: o.getAttribute("data-sheet"), state: o.getAttribute("data-sheet-state"), grabber: !!p.querySelector(":scope > .sheet-grabber"), moving: getComputedStyle(p).transform !== "none" });
  }))));
  check("the picker is presented as a sheet with a grabber", early.kind === "sheet" && early.state === "in" && early.grabber, JSON.stringify(early));
  check("the sheet slides in (it is still moving two frames after opening)", early.moving);
  await page.waitForTimeout(600);
  const settled = await page.evaluate(() => getComputedStyle(document.querySelector("#pickerOverlay [data-sheet-panel]")).transform);
  check("the sheet settles in place", settled === "none" || /matrix\(1, 0, 0, 1, 0, 0\)/.test(settled), settled);

  const g = await page.evaluate(() => { const r = document.querySelector("#pickerOverlay .sheet-grabber").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 2 }; });
  // A short slow drag: follows the finger, then settles back.
  await page.evaluate(() => { window.__mid = null; });
  await swipe(page, "#pickerOverlay .sheet-grabber", g.x, g.y, g.x, g.y + 60, 6, 60);
  await page.waitForTimeout(600);
  const stayed = await page.evaluate(() => document.getElementById("pickerOverlay").classList.contains("open") && document.getElementById("pickerOverlay").getAttribute("data-sheet-state") === "in");
  check("a short slow drag settles the sheet back, open", stayed);
  // A flick down closes it, and it slides away before it is hidden.
  await swipe(page, "#pickerOverlay .sheet-grabber", g.x, g.y, g.x, g.y + 220, 5, 12);
  const closing = await page.evaluate(() => { const o = document.getElementById("pickerOverlay"); return { open: o.classList.contains("open"), state: o.getAttribute("data-sheet-state"), shown: getComputedStyle(o).display !== "none" }; });
  check("a flick down closes the sheet through its own close", !closing.open, JSON.stringify(closing));
  check("the closed sheet is still drawn while it slides away", closing.state === "out" && closing.shown, JSON.stringify(closing));
  await page.waitForTimeout(500);
  const gone = await page.evaluate(() => getComputedStyle(document.getElementById("pickerOverlay")).display);
  check("then it is hidden", gone === "none", gone);
  check("the page behind is live again (no inert left)", await page.evaluate(() => !document.querySelector("[data-layer-inert]")));

  // A render that takes a sheet away (the date sheet is created and removed by its owner): it slides away as a copy.
  const hasDate = await page.evaluate(() => typeof window.openDateSheet === "function" || !!document.querySelector("[data-date-field]"));
  if (hasDate) {
    await page.evaluate(() => { const f = document.querySelector("[data-date-field]"); if (f) f.click(); });
    await page.waitForTimeout(600);
    const ds = await page.evaluate(() => { const o = document.getElementById("dateSheetOverlay"); return o ? o.getAttribute("data-sheet") : null; });
    if (ds) {
      check("the date sheet is presented by the same system", ds === "sheet", ds);
      await page.keyboard.press("Escape");
      const ghost = await page.evaluate(() => !!document.querySelector(".date-sheet-overlay.sheet-ghost[data-sheet-state=out]") && !document.getElementById("dateSheetOverlay"));
      check("the removed date sheet slides away as an inert copy", ghost);
      await page.waitForTimeout(500);
      check("and the copy is gone after", await page.evaluate(() => !document.querySelector(".sheet-ghost")));
    }
  }

  // Navigation: Me is a sheet (WP-D, I-24); its pages are pushed inside it (src/me-sheet.js).
  await page.click("#meAvatarBtn");
  await page.waitForTimeout(600);
  check("Me opens as a sheet with one history entry", await page.evaluate(() => !!document.querySelector("#meSheet[data-sheet]") && window.BLMe.depth() === 1 && history.state && history.state.meSheet === 1));
  await page.click('[data-action="me-open-page"]');
  const pushed = await page.evaluate(() => ({ depth: window.BLMe.depth(), state: history.state, moving: (document.querySelector("#meSheet [data-me-page]:not([hidden])").getAnimations() || []).length }));
  check("opening a Me page pushes one screen and one history entry", pushed.depth === 2 && pushed.state && !!pushed.state.mePage, JSON.stringify(pushed));
  check("the push slides", pushed.moving > 0);
  await page.waitForTimeout(500);

  // A short edge swipe does not pop.
  await swipe(page, null, W - 6, 420, W - 60, 425, 6, 40);
  await page.waitForTimeout(500);
  check("a short slow edge swipe does not pop", await page.evaluate(() => window.BLMe.depth() === 2 && !!document.querySelector("[data-me-page]:not([hidden])")));
  // A swipe that starts away from the edge does nothing.
  await swipe(page, null, W / 2, 420, 20, 420, 6, 12);
  await page.waitForTimeout(300);
  check("a swipe away from the edge does not pop", await page.evaluate(() => window.BLMe.depth() === 2));
  // A full edge swipe from the right edge pops.
  await swipe(page, null, W - 6, 420, W - 300, 425, 10, 16);
  await page.waitForTimeout(700);
  const popped = await page.evaluate(() => ({ depth: window.BLMe.depth(), index: !!document.querySelector("[data-me-index]:not([hidden])") }));
  check("an edge swipe from the right edge pops back to the Me index", popped.depth === 1 && popped.index, JSON.stringify(popped));
  check("the edge swipe consumed its history entry", (await page.evaluate(() => history.state && history.state.mePage)) === undefined);

  // The system back pops once.
  await page.click('[data-action="me-open-page"]');
  await page.waitForTimeout(450);
  await page.evaluate(() => history.back());
  await page.waitForTimeout(700);
  check("the system back pops the Me page", await page.evaluate(() => window.BLMe.depth() === 1 && !!document.querySelector("[data-me-index]:not([hidden])")));
  // The app's own back button pops too, and consumes the entry.
  await page.click('[data-action="me-open-page"]');
  await page.waitForTimeout(450);
  await page.click('[data-me-page]:not([hidden]) [data-action="me-close-page"]');
  await page.waitForTimeout(700);
  check("the back button pops and the history is back on the sheet", await page.evaluate(() => window.BLMe.depth() === 1 && !(history.state && history.state.mePage)));
  await page.click("#meSheet .me-sheet__done");
  await page.waitForTimeout(600);
  check("סיום closes Me and the history is back on the anchor", await page.evaluate(() => !document.getElementById("meSheet") && !(history.state && history.state.meSheet) && !document.querySelector(".me-under")));

  // Scroll memory: a tab keeps its place.
  await page.click("#tabJournalBtn");
  await page.waitForTimeout(400);
  const room = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  if (room > 200) {
    await page.evaluate(() => window.scrollTo(0, 200));
    await page.waitForTimeout(100);
    await page.click("#tabHomeBtn");
    await page.waitForTimeout(300);
    await page.click("#tabJournalBtn");
    await page.waitForTimeout(300);
    const y = await page.evaluate(() => window.scrollY);
    check("יומן keeps its scroll across a tab switch", Math.abs(y - 200) < 4, `scrollY=${y}`);
    await page.click("#tabJournalBtn");
    await page.waitForTimeout(800);
    const y2 = await page.evaluate(() => window.scrollY);
    check("the active tab tapped again scrolls to its top", y2 < 4, `scrollY=${y2}`);
  } else console.log(`SKIP  scroll memory: יומן has ${room}px to scroll`);
  check("no console errors on the phone", errors.length === 0, errors.join(" | "));
  await context.close();
}

// ---- Desktop ----
{
  const { context, page, errors } = await open(1440, 900, false);
  await page.evaluate(() => window.openPicker());
  await page.waitForTimeout(500);
  const d = await page.evaluate(() => {
    const o = document.getElementById("pickerOverlay"), p = o.querySelector("[data-sheet-panel]"), r = p.getBoundingClientRect();
    const gr = p.querySelector(".sheet-grabber");
    return { kind: o.getAttribute("data-sheet"), centered: Math.abs(r.top + r.height / 2 - innerHeight / 2) < 4, grabber: gr ? getComputedStyle(gr).display : "none" };
  });
  check("on the desktop a sheet is a centered dialog with no grabber", d.centered && d.grabber === "none", JSON.stringify(d));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  check("Escape closes it", await page.evaluate(() => getComputedStyle(document.getElementById("pickerOverlay")).display === "none"));
  check("no console errors on the desktop", errors.length === 0, errors.join(" | "));
  await context.close();
}

await browser.close();
if (failed) { console.log("\nios-shell: FAILED"); process.exit(1); }
console.log("\nios-shell: all checks passed");
process.exit(0);
