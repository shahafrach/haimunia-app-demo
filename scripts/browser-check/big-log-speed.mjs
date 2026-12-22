#!/usr/bin/env node
// Speed with two years of data (research-tech P1-4 and P2-1).
//
// Seeds about 2,500 sets and 200 WODs straight into IndexedDB, reloads, then
// times two interactions at 4x CPU throttle in real Chromium:
//   1. the יומן שיאים (history) segment tap in the Journal tab,
//   2. saving a set from the Home composer.
// For each it reads the Event Timing duration of the tap (input to next
// paint) and the sum of long tasks that follow it (main-thread block).
//
// The target is under 100 ms. The fail line is deliberately generous (a
// loaded CI runner reads two to three times slower than an idle machine), so
// it catches a return to the old 400 to 650 ms without flaking on noise.
//
// Usage: node big-log-speed.mjs
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, dismissCelebrationIfOpen } from "./lib/actions.mjs";

const FAIL_MS = 300;
let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " - " + detail : ""}`);
  if (!ok) failed = true;
}

const OBS = `(() => {
  const P = window.__perf = { long: [], events: [] };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.long.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: true }); } catch (e) {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) P.events.push(Math.round(e.duration)); }).observe({ type: "event", buffered: true, durationThreshold: 16 }); } catch (e) {}
})();`;

// Two years, about four training days a week, six sets a day, a WOD every
// other day. Runs in the page, where MOVEMENTS and WOD_LIBRARY are globals.
async function seed(count) {
  const ids = MOVEMENTS.slice(0, 40).map((m) => m.id);
  const wods = WOD_LIBRARY.slice(0, 30);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const now = Date.now();
  const db = await new Promise((r) => { const q = indexedDB.open("haimunia-demo-db"); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(["entries", "wodEntries"], "readwrite");
  const es = tx.objectStore("entries"), ws = tx.objectStore("wodEntries");
  let k = 0, w = 0;
  for (let day = count.days; day >= 1; day--) {
    if (day % 7 === 5 || day % 7 === 6 || day % 7 === 3) continue;
    const d = new Date(now - day * 86400000); const date = iso(d);
    for (let j = 0; j < count.perDay; j++) {
      const mv = ids[(day * 3 + j) % ids.length]; const weight = 40 + ((day * 7 + j * 13) % 80); const reps = [1, 3, 5, 8, 10, 15][(day + j) % 6];
      es.put({ id: "seed-" + k++, ts: d.getTime() + j, updatedAt: d.getTime() + j, exerciseId: mv, type: "reps", weight, reps, sets: 1 + (j % 3), date, isPR: false, est1RM: Math.round(weight * (1 + reps / 30) * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: null });
    }
    if (day % 2 === 0) { const wd = wods[day % wods.length]; ws.put({ id: "seedw-" + w++, ts: d.getTime() + 99, updatedAt: d.getTime() + 99, date, wodId: wd.id, scoreType: wd.scoreType, rx: day % 3 === 0, timeSeconds: 300 + (day % 400), rounds: 5, reps: 3 }); }
  }
  await new Promise((r) => (tx.oncomplete = r)); db.close();
  return { entries: k, wods: w };
}

const target = await resolveLocalOnlyTarget();
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  const page = await ctx.newPage();
  await page.route(/supabase\.co|challenges\.cloudflare\.com/, (r) => r.abort());
  await page.addInitScript({ content: OBS });
  const cdp = await ctx.newCDPSession(page);
  await page.goto(target.url, { waitUntil: "load" });
  await dismissWelcomeModal(page);
  const seeded = await page.evaluate(seed, { days: 730, perDay: 6 });
  console.log(`seeded ${seeded.entries} sets, ${seeded.wods} WODs`);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("#app", { state: "visible" });
  await page.waitForTimeout(1500);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

  async function timeIt(label, fn) {
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.__perf.events = []; window.__perf.long = []; });
    await fn();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(1200);
    const p = await page.evaluate(() => window.__perf);
    const tap = Math.max(0, ...p.events);
    const block = p.long.reduce((a, b) => a + b, 0);
    console.log(`${label}: tap ${tap} ms, long tasks ${JSON.stringify(p.long)} (${block} ms)`);
    return { tap, block };
  }

  const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const RUNS = 5;

  await page.click("#tabJournalBtn");
  await page.waitForSelector(".journal-seg");
  const hist = [];
  for (let i = 0; i < RUNS; i++) {
    await page.click('.journal-seg [data-tab="calendar"]');
    hist.push(await timeIt(`history segment ${i + 1}`, () => page.click('.journal-seg [data-tab="history"]')));
  }
  const hTap = median(hist.map((r) => r.tap)), hBlock = median(hist.map((r) => r.block));
  console.log(`history segment, median of ${RUNS}: tap ${hTap} ms, long tasks ${hBlock} ms`);
  check(`history segment tap under ${FAIL_MS} ms at 4x (median of ${RUNS})`, hTap < FAIL_MS, `${hTap} ms`);
  // The timing above is noisy on a shared machine; this is the deterministic half: in the tap's own task only
  // the rows on screen get their records grid, the rest wait for the paint.
  await page.click('.journal-seg [data-tab="calendar"]');
  const sync = await page.evaluate(() => {
    document.querySelector('.journal-seg [data-tab="history"]').click();
    return { rows: document.querySelectorAll(".rows.records > .li").length, now: document.querySelectorAll(".rows.records > .li [data-rec-grid]").length, later: document.querySelectorAll("[data-rec-grid-later]").length };
  });
  check("the tap draws the grids of the rows on screen only", sync.rows >= 40 && sync.now > 0 && sync.now <= 16 && sync.later === sync.rows - sync.now, JSON.stringify(sync));

  // The rows past the screen get their records grid after the paint: every row has it in the end, and a render
  // from elsewhere (a sync, a toast that ends) while the member is deep in the list moves nothing on screen.
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await page.waitForFunction(() => !document.querySelector("[data-rec-grid-later]") && document.querySelectorAll(".rows.records > .li [data-rec-grid]").length > 20, null, { timeout: 10000 });
  const rows = await page.evaluate(() => document.querySelectorAll(".rows.records > .li").length);
  const deep = rows - 3;
  const rowTop = (i) => page.evaluate((k) => { const r = document.querySelectorAll(".rows.records > .li")[k]; return r ? Math.round(r.getBoundingClientRect().top) : null; }, i);
  await page.evaluate((k) => document.querySelectorAll(".rows.records > .li")[k].scrollIntoView({ block: "center" }), deep);
  await page.waitForTimeout(300);
  const before = await rowTop(deep);
  const justAfter = await page.evaluate((k) => { window.render(); const r = document.querySelectorAll(".rows.records > .li")[k]; return Math.round(r.getBoundingClientRect().top); }, deep);
  await page.waitForFunction(() => !document.querySelector("[data-rec-grid-later]"), null, { timeout: 10000 });
  const settled = await rowTop(deep);
  check("a render while deep in שיאים moves no row on screen, before or after the grids are drawn", Math.abs(justAfter - before) <= 2 && Math.abs(settled - before) <= 2, `row ${deep + 1} of ${rows}: ${before}, ${justAfter}, ${settled}`);
  // And away to היום and back: the list comes back where it was (a tab's scroll is restored, so the rows above
  // that place must have their grids before the restore).
  await page.click("#tabHomeBtn");
  await page.waitForTimeout(300);
  await page.click("#tabJournalBtn");
  await page.waitForSelector(".rows.records");
  await page.waitForFunction(() => !document.querySelector("[data-rec-grid-later]"), null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const back = await rowTop(deep);
  check("away to היום and back: the row is where it was", Math.abs(back - before) <= 2, `row ${deep + 1}: ${before} then ${back}`);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

  await page.click("#tabHomeBtn");
  const save = [];
  for (let i = 0; i < RUNS; i++) {
    // The composer stays open after a save; the first run opens it.
    if (!(await page.$('[data-action="home-save"]'))) await page.click('[data-action="home-ex"] >> nth=0');
    await page.waitForSelector('[data-action="home-save"]');
    save.push(await timeIt(`save from Home ${i + 1}`, () => page.click('[data-action="home-save"]')));
    await dismissCelebrationIfOpen(page);
  }
  const sTap = median(save.map((r) => r.tap)), sBlock = median(save.map((r) => r.block));
  console.log(`save from Home, median of ${RUNS}: tap ${sTap} ms, long tasks ${sBlock} ms`);
  check(`save from Home blocks under ${FAIL_MS} ms at 4x (median of ${RUNS})`, sBlock < FAIL_MS && sTap < FAIL_MS, `tap ${sTap} ms, long tasks ${sBlock} ms`);
  await ctx.close();
} finally {
  await browser.close();
  await target.close();
}
process.exit(failed ? 1 : 0);
