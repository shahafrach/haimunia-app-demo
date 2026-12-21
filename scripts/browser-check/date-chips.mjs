#!/usr/bin/env node
// BL-140: every date control in the app opens the BL-22 date sheet on a TAP (touch, not a mouse click),
// and a day picked there lands on the control. Home's quick log card ("היום" with the calendar icon) used
// to cycle היום/אתמול/שלשום in place and never opened the sheet. Covered here: Home's card chip (also from
// the lift page's "רישום ... היום"), the full log, the WOD log, the profile's box-start date, and the
// monthly recap's month arrows. An iPhone 15 in a standalone (installed) viewport, 393x852, touch, in
// WebKit and Chromium, in the three styles (sky, calm, poster). WebKit is required on CI (test.yml
// installs it); on a machine without it the WebKit half says SKIP once and the Chromium half still runs.
import { chromium, webkit, devices } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend)`);
const { defaultBrowserType, ...iphone } = devices["iPhone 15"];
const PHONE = { ...iphone, viewport: { width: 393, height: 852 }, screen: { width: 393, height: 852 } }; // standalone: no Safari bars

const engines = [["chromium", chromium], ["webkit", webkit]];
for (const [name, engine] of engines) {
  let browser;
  try { browser = await engine.launch(); } catch (e) {
    if (process.env.CI) { check(`${name}: the browser launches`, false, String(e.message || e).split("\n")[0]); continue; }
    console.log(`SKIP  ${name}: not installed on this machine (${String(e.message || e).split("\n")[0].slice(0, 80)})`);
    continue;
  }
  for (const style of ["sky", "calm", "poster"]) {
    const label = `${name} ${style}`;
    const ctx = await browser.newContext({ ...PHONE, colorScheme: "light" });
    const page = await ctx.newPage();
    const errors = await consoleErrorCollector(page);
    await installMockCloud(page);
    await page.addInitScript({ content: `try{Object.defineProperty(navigator,"standalone",{get:()=>true})}catch(e){}` }); // the installed PWA
    await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:style",${JSON.stringify(style)})}catch(e){}` });
    await page.goto(target.url, { waitUntil: "networkidle" });
    await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
    await dismissWelcomeModal(page);
    await page.evaluate(async () => {
      const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
      let i = 0;
      for (const ago of [9, 4]) { await window.dbPut({ id: "s-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 116.7, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
      await window.dbPut({ id: "s-dl", ts: Date.now() - 3 * 86400000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 120, reps: 3, sets: 1, date: day(3), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
      await window.reloadFromDb(); window.switchAppTab("home");
    });
    const sheetOpen = () => page.waitForSelector("#dateSheetOverlay .date-chip", { timeout: 3000 }).then(() => true, () => false);
    // The sheet is on top where the finger lands: the topmost element at the chip's centre is inside it.
    const sheetOnTop = () => page.evaluate(() => { const c = document.querySelector("#dateSheetOverlay .date-chip"); if (!c) return false; const r = c.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!(hit && c.contains(hit)); });
    async function tapAndPick(sel, nth, want, what) {
      // WebKit: a route change animates the page and redraws it once, so the field can be
      // moving or replaced when we reach for it. Wait for the animations, then for the field.
      await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations !== Infinity), null, { timeout: 4000 }).catch(() => null);
      await page.waitForSelector(sel, { state: "visible", timeout: 4000 });
      await page.locator(sel).scrollIntoViewIfNeeded().catch(() => page.locator(sel).scrollIntoViewIfNeeded());
      await page.tap(sel);
      const opened = await sheetOpen();
      check(`${label}: a tap on ${what} opens the date sheet`, opened);
      if (!opened) return false;
      check(`${label}: ${what}: the sheet is on top, not behind the tab bar or a card`, await sheetOnTop());
      await page.tap(`#dateSheetOverlay .date-chip:nth-child(${nth})`);
      const after = await page.evaluate((s) => ({ open: !!document.getElementById("dateSheetOverlay"), text: (document.querySelector(s) || {}).textContent || "" }), sel);
      check(`${label}: ${what}: ${want} picked lands on it and the sheet closes`, !after.open && after.text.includes(want), after.text.trim().replace(/\s+/g, " "));
      return true;
    }

    // 1. Home's quick log card, the owner's report.
    await page.waitForSelector('[data-action="home-ex"][data-id="back-squat"]', { timeout: 8000 });
    await page.tap('[data-action="home-ex"][data-id="back-squat"]');
    await page.waitForSelector('[data-home-composer="num"] #homeDateInput', { timeout: 4000 });
    check(`${label}: Home's card chip reads היום`, (await page.textContent("#homeDateInput")).includes("היום"));
    if (await tapAndPick("#homeDateInput", 2, "אתמול", "Home's card day chip")) {
      await page.tap('[data-action="home-save"]');
      await page.waitForSelector('[data-home-composer="sets"]', { timeout: 5000 });
      const saved = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); const y = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; return { date: entries[0] && entries[0].date, y }; });
      check(`${label}: the set is saved on the picked day`, saved.date === saved.y, JSON.stringify(saved));
      const close = await page.$('#momentOverlay.open [data-action="close-moment"]');
      if (close) { await close.tap(); await page.waitForFunction(() => !document.querySelector("#momentOverlay.open"), null, { timeout: 4000 }); }
      await page.tap('[data-home-composer="sets"] [data-action="home-add-set"]');
      await page.waitForSelector('[data-home-composer="num"]', { timeout: 4000 });
      await page.tap('[data-home-composer="num"] [data-action="home-save"]');
      await page.waitForFunction(() => entries.length >= 5, null, { timeout: 5000 }).catch(() => null);
      const second = await page.evaluate(() => [entries[0].date, entries[1].date]);
      check(`${label}: "עוד סט" keeps the picked day`, second[0] === second[1], second.join(" / "));
      await page.tap('[data-home-composer] [data-action="home-done"]').catch(() => null);
    }

    // 2. The full log.
    await page.evaluate(() => window.startLogSameLift("back-squat"));
    await page.waitForSelector("#logDateInput", { timeout: 8000 });
    await tapAndPick("#logDateInput", 3, "שלשום", "the full log's date");

    // 3. The WOD log.
    await page.evaluate(() => { selectedWodId = WOD_LIBRARY[0].id; wodSubTab = "log"; window.switchAppTab("wod"); });
    await page.waitForSelector("#wodLogDateInput", { timeout: 8000 });
    await tapAndPick("#wodLogDateInput", 2, "אתמול", "the WOD log's date");

    // 4. The profile's box-start date.
    await page.evaluate(() => openWelcomeModal(true));
    await page.waitForSelector("#welcomeBoxStartInput", { state: "visible", timeout: 4000 });
    await tapAndPick("#welcomeBoxStartInput", 1, "היום", "the profile's box-start date");
    await page.evaluate(() => closeWelcomeModal());

    // 5. The monthly recap's month arrows move the month.
    const month = await page.evaluate(() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; window.switchAppTab("calendar"); openRecap(m); return m; });
    await page.waitForSelector(`[data-recap-page="${month}"]`, { timeout: 4000 }).catch(() => null);
    await page.waitForSelector('[data-recap-share="ready"]', { timeout: 8000 }).catch(() => null);
    const prev = page.locator('[data-recap-page] .cal-nav-btn:not([disabled])').first();
    if (await prev.count()) {
      const to = await prev.getAttribute("data-month");
      await prev.tap();
      const moved = await page.waitForSelector(`[data-recap-page="${to}"]`, { timeout: 3000 }).then(() => true, () => false);
      check(`${label}: a tap on the recap's month arrow opens that month`, moved, to);
    } else check(`${label}: the recap page has a month arrow`, false, month);

    check(`${label}: no console errors`, errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  await browser.close();
}
console.log(failed ? "\ndate-chips: FAILED" : "\ndate-chips: all checks passed");
process.exit(failed ? 1 : 0);
