#!/usr/bin/env node
// BL-147. A logged WOD is a first-class entry: log it, see it on Home and in the
// days, open its sheet (every saved field), edit it, delete it and undo, in all
// three styles at 393x852. The owner could not open a WOD from Home on 5.6.3.
//
// Usage:
//   node wod-entry-sheet.mjs                  # local working tree
//   TARGET_URL=<url> node wod-entry-sheet.mjs # a deployed site
import { chromium } from "playwright";
import { resolveTarget } from "./lib/target.mjs";
import { switchTab, dismissWelcomeModal, dismissCelebrationIfOpen, dismissFirstLogArrival, selectBenchmarkWod, consoleErrorCollector, resolveAppConfirm } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const target = await resolveTarget();
console.log(`Target: ${target.url}${target.local ? " (local static server)" : ""}`);
const browser = await chromium.launch();
const shotDir = process.env.BL147_SHOTS || "";

const readWods = (page) => page.evaluate(() => new Promise((res) => {
  const r = indexedDB.open("haimunia-demo-db");
  r.onsuccess = () => { const q = r.result.transaction("wodEntries").objectStore("wodEntries").getAll(); q.onsuccess = () => { res(q.result); r.result.close(); }; };
}));
const sheetText = (page) => page.evaluate(() => (document.getElementById("wodSheetOverlay")?.innerText || "").replace(/\s+/g, " "));

for (const style of ["sky", "poster", "calm"]) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 } });
  const page = await context.newPage();
  await page.addInitScript((s) => { try { localStorage.setItem("haimunia-demo:style", s); } catch (e) { /* none */ } }, style);
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible" });
  await dismissWelcomeModal(page);
  check(`[${style}] the style is applied`, (await page.evaluate(() => document.documentElement.getAttribute("data-style"))) === style);

  // Log: Fran, 4:00, Scaled at 30 kg, with a partner.
  await switchTab(page, "tabWodBtn");
  await selectBenchmarkWod(page, "fran");
  await page.click('[data-action="set-rx"][data-rx="0"]');
  // WP-B (I-04): the partner field is folded under its summary until it is opened.
  await page.evaluate(() => { const d = document.getElementById("wodPartnerTagInput").closest("details"); if (d) d.open = true; });
  await page.fill("#wodPartnerTagInput", "עם דנה");
  await page.fill("[data-field='wodMinutes'].stepper-val", "4");
  await page.dispatchEvent("[data-field='wodMinutes'].stepper-val", "change");
  await page.fill("#wodNotesInput", "מתח עם גומייה");
  await page.click("[data-action='save-wod']");
  await dismissFirstLogArrival(page);
  await dismissCelebrationIfOpen(page);
  let saved = await readWods(page);
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  check(`[${style}] IndexedDB holds the WOD with every field`, saved.length === 1 && saved[0].wodId === "fran" && saved[0].timeSeconds === 240 && saved[0].rx === false && saved[0].partnerTag === "עם דנה" && saved[0].notes === "מתח עם גומייה" && saved[0].date === today, JSON.stringify(saved));

  // See: Home lists it with its result, and the row opens the sheet.
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForSelector('[data-home-today-row="wod"] [data-action="open-wod-sheet"]', { timeout: 5000 });
  const rowText = await page.evaluate(() => document.querySelector('[data-home-today-row="wod"]').innerText.replace(/\s+/g, " "));
  check(`[${style}] Home lists the WOD with its result`, rowText.includes("Fran") && rowText.includes("4:00"), rowText);
  await page.click('[data-home-today-row="wod"] [data-action="open-wod-sheet"]');
  await page.waitForSelector("#wodSheetOverlay", { timeout: 5000 });
  const t = await sheetText(page);
  check(`[${style}] the sheet shows every field`, ["Fran", "4:00", "Scaled", "עם דנה", "מתח עם גומייה", "21-15-9", "תראסטרים"].every((x) => t.includes(x)), t);
  const box = await page.evaluate(() => { const r = document.querySelector("#wodSheetOverlay .modal-sheet").getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
  check(`[${style}] the sheet fits the screen`, box.l >= 0 && box.r <= 393 && box.t >= 0 && box.b <= 852 + 1, JSON.stringify(box));
  if (shotDir) await page.screenshot({ path: `${shotDir}/sheet-${style}.png` });
  await page.keyboard.press("Escape");
  await page.waitForSelector("#wodSheetOverlay", { state: "detached", timeout: 5000 });

  // Open from the days, then edit: 4:00 becomes 5:10.
  await switchTab(page, "tabCalendarBtn");
  await page.click('#calDetail [data-action="open-wod-sheet"]');
  await page.waitForSelector("#wodSheetOverlay", { timeout: 5000 });
  await page.click('#wodSheetOverlay [data-action="wod-sheet-edit"]');
  await page.waitForFunction(() => window.haimuniaActiveTab === "wod" && !!document.querySelector("[data-field='wodMinutes'].stepper-val"), null, { timeout: 5000 });
  await page.fill("[data-field='wodMinutes'].stepper-val", "5");
  await page.dispatchEvent("[data-field='wodMinutes'].stepper-val", "change");
  await page.fill("[data-field='wodSeconds'].stepper-val", "10");
  await page.dispatchEvent("[data-field='wodSeconds'].stepper-val", "change");
  await page.click("[data-action='save-wod']");
  await page.waitForTimeout(300);
  await dismissCelebrationIfOpen(page);
  saved = await readWods(page);
  check(`[${style}] the edit is saved, same entry`, saved.length === 1 && saved[0].timeSeconds === 310 && saved[0].partnerTag === "עם דנה", JSON.stringify(saved));

  // Records: the Fran benchmark lists the attempt, and it opens the sheet.
  await switchTab(page, "tabHistoryBtn");
  await page.click('[data-action="toggle-benchmark"][data-id="wod:fran"]').catch(() => {});
  const att = page.locator('button[data-benchmark-attempt][data-action="open-wod-sheet"]');
  check(`[${style}] the benchmark attempt is tappable`, (await att.count()) === 1);
  if (await att.count()) {
    await att.first().click();
    await page.waitForSelector("#wodSheetOverlay", { timeout: 5000 });
    check(`[${style}] it opens the edited result`, (await sheetText(page)).includes("5:10"));
    await page.keyboard.press("Escape");
    await page.waitForSelector("#wodSheetOverlay", { state: "detached", timeout: 5000 });
  }

  // Delete from the sheet, then undo.
  await page.evaluate(() => window.switchAppTab("home"));
  await page.click('[data-home-today-row="wod"] [data-action="open-wod-sheet"]');
  await page.waitForSelector("#wodSheetOverlay", { timeout: 5000 });
  await page.click('#wodSheetOverlay [data-action="delete-wod-entry"]');
  await resolveAppConfirm(page, true);
  await page.waitForTimeout(200);
  check(`[${style}] delete closes the sheet and removes the WOD`, !(await page.$("#wodSheetOverlay")) && (await readWods(page)).length === 0);
  const undo = page.locator("[data-action='toast-action'], .toast button").first();
  if (await undo.count()) { await undo.click(); await page.waitForTimeout(300); }
  check(`[${style}] undo brings it back`, (await readWods(page)).length === 1);
  check(`[${style}] no console errors`, errors.length === 0, errors.join(" | "));
  await context.close();
}

await browser.close();
await target.close();
console.log(failed ? "\nwod-entry-sheet: FAILED" : "\nwod-entry-sheet: all checks passed");
process.exit(failed ? 1 : 0);
