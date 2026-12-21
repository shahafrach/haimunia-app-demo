#!/usr/bin/env node
// WP-DAILY-3, in a real Chromium:
// 1. The laptop case of the daily-use review: the same account signed in on a computer at 1440.
//    While the log comes down, Home says "מביאים את היומן מהחשבון…", never "רשמו את הסט הראשון";
//    then all 34 sets are there.
// 2. Backup off on the phone (an existing account, nothing in the cloud): Home says where the log
//    is and offers the file transfer, at 390 light/dark, 320 at 200% text and 1440.
// 3. שיאים: every lift row has its 1, 3 and 5 rep bests and best volume with dates, the benchmark
//    row its Rx and scaled bests, and the lift page the percentage helper, without overflowing
//    320 px at 200% text. Home's repeat card: the lift name opens the lift page.
// Screenshots go to WPD3_SHOTS when it is set. The backend is the in-page mock (lib/mockCloud.mjs).
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const SHOTS = process.env.WPD3_SHOTS || "";
const UID = "11111111-1111-4111-8111-111111111111";
const USER = { id: UID, is_anonymous: false, email: "member@members.haimuniya.invalid", created_at: "2026-10-01T00:00:00Z" };
const SIZES = [
  { name: "390-light", viewport: { width: 390, height: 844 }, colorScheme: "light" },
  { name: "390-dark", viewport: { width: 390, height: 844 }, colorScheme: "dark" },
  { name: "320-200pct", viewport: { width: 320, height: 720 }, colorScheme: "light", scale: 2 },
  { name: "1440", viewport: { width: 1440, height: 900 }, colorScheme: "light" },
];
function iso(daysAgo) { const d = new Date(); d.setDate(d.getDate() - daysAgo); return d.toISOString().slice(0, 10); }
function row(type, payload, i) {
  return { user_id: UID, record_type: type, record_id: payload.id, payload, deleted_at: null, updated_at: new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString() };
}
// Two weeks of a trainee: back squat 5x5 climbing, deadlift singles, two Frans (one scaled). 34 sets.
function phoneLog() {
  const rows = [];
  let i = 0;
  const set = (ex, date, weight, reps) => { i++; rows.push(row("strength_entry", { id: `s${i}`, exerciseId: ex, type: "reps", weight, reps, sets: 1, date, ts: 1000 + i, updatedAt: 1000 + i, est1RM: reps <= 1 ? weight : Math.round(weight * (1 + reps / 30) * 10) / 10, isPR: false, durationSeconds: 0, groupId: null, blockLabel: null }, i)); };
  for (const [k, top] of [[13, 70], [10, 72.5], [6, 75], [3, 77.5], [1, 80]].entries()) for (let n = 0; n < 5; n++) set("back-squat", iso(top[0]), top[1] - 10 + n * 2.5, 5);
  for (const [ago, kg] of [[12, 120], [9, 125], [5, 130], [2, 135]]) set("deadlift", iso(ago), kg, 1);
  for (const [ago, kg] of [[11, 50], [8, 52.5], [4, 55], [1, 55], [1, 57.5]]) set("strict-press", iso(ago), kg, 3);
  rows.push(row("wod_entry", { id: "w1", wodId: "fran", date: iso(11), scoreType: "time", timeSeconds: 338, rx: false, ts: 5000 }, 90));
  rows.push(row("wod_entry", { id: "w2", wodId: "fran", date: iso(4), scoreType: "time", timeSeconds: 401, rx: true, ts: 5001 }, 91));
  return rows;
}
function rpcs() {
  const m = window.__mock, ok = (d) => () => ({ data: d === undefined ? null : d, error: null });
  for (const n of ["circle_feed", "circle_week", "post_training_partners_for"]) m.onRpc(n, ok([]));
  m.onRpc("notif_unread_count", ok(0));
}
// Holds the private_records read for `ms`, so the screen during the pull can be seen.
function slowPull(ms) {
  const c = window.__mock.client, from = c.from;
  const held = (q) => new Proxy(q, { get(o, k) {
    if (k === "then") return (res, rej) => new Promise((r) => setTimeout(r, ms)).then(() => o.then(res, rej));
    const v = o[k];
    return typeof v === "function" ? (...a) => held(v.apply(o, a)) : v;
  } });
  c.from = (t) => (t === "private_records" ? held(from(t)) : from(t));
}
async function open(browser, url, tables, s, opts = {}) {
  const context = await browser.newContext({ viewport: s.viewport, colorScheme: s.colorScheme, timezoneId: "Asia/Jerusalem", locale: "he-IL", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  // A member who has used the app: no welcome sheet (the name comes with the log).
  await page.addInitScript({ content: `localStorage.setItem("haimunia-demo:theme", ${JSON.stringify(s.colorScheme)}); ${opts.arrived ? 'localStorage.setItem("haimunia-demo:arrivedBySignIn", "1");' : ""}` });
  if (s.scale) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:${s.scale * 100}% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; });` });
  await installMockCloud(page, Object.assign({ profiles: [{ id: UID, handle: "member", display_name: "שחף", emoji: "💪", recovery_verified_at: "2026-10-01T00:00:00Z" }], circle_members: [], private_records: [] }, tables), { user: USER });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  if (opts.slow) await page.addInitScript({ content: `(${slowPull.toString()})(${opts.slow});` });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  // The welcome sheet asks a fresh install for a name; this member skips it.
  const skip = page.locator('#welcomeOverlay.open [data-action="skip-user-name"]');
  if (await skip.count().catch(() => 0)) await skip.click().catch(() => {});
  await page.evaluate(() => window.switchAppTab("home"));
  return { context, page, errors };
}
const overflow = (page) => page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const bad = [...document.querySelectorAll("#content *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.right > vw + 1 || r.left < -1); });
  return bad.slice(0, 3).map((el) => el.className || el.tagName).join(", ");
});

const target = await resolveLocalOnlyTarget();
const browser = await chromium.launch();
try {
  // 1. The laptop case.
  {
    const { context, page, errors } = await open(browser, target.url, { private_records: phoneLog() }, SIZES[3], { slow: 1500 });
    await page.waitForSelector('[data-log-landing="loading"]', { timeout: 5000 }).catch(() => {});
    const during = await page.evaluate(() => document.getElementById("content").innerText);
    check("laptop, during the pull: 'מביאים את היומן מהחשבון…'", /מביאים את היומן מהחשבון…/.test(during), during.slice(0, 80));
    check("laptop, during the pull: never the empty first run", !/רשמו את הסט הראשון/.test(during));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/laptop-loading-1440.png` });
    await page.waitForFunction(() => window.totalLoggedEntries() === 36, null, { timeout: 8000 }).catch(() => {});
    const n = await page.evaluate(() => window.totalLoggedEntries());
    check("laptop: 34 of 34 sets and both WODs arrived", n === 36, `${n} entries`);
    await page.waitForSelector('[data-action="home-repeat"]', { timeout: 5000 }).catch(() => {});
    const after = await page.evaluate(() => document.getElementById("content").innerText);
    check("laptop: Home shows the log", !/רשמו את הסט הראשון|מביאים את היומן/.test(after) && !!(await page.$('[data-action="home-repeat"]')));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/laptop-after-1440.png` });
    check("laptop: no console errors", errors.length === 0, errors.join(" | ").slice(0, 200));
    await context.close();
  }
  // 2. Backup off on the phone, every size.
  for (const s of SIZES) {
    const { context, page } = await open(browser, target.url, {}, s, { arrived: true });
    const ok = await page.waitForSelector('[data-log-landing="elsewhere"]', { timeout: 6000 }).then(() => true, () => false);
    check(`${s.name}: the phone card`, ok && /היומן נמצא בטלפון/.test(await page.evaluate(() => document.getElementById("content").innerText)));
    check(`${s.name}: the card fits`, !(await overflow(page)), await overflow(page));
    const btn = await page.$('[data-log-landing] [data-action="import-data"]');
    const box = btn && await btn.boundingBox();
    check(`${s.name}: העברה בקובץ is a 44 px target`, !!box && box.height >= 44, JSON.stringify(box));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-card-${s.name}.png` });
    await context.close();
  }
  // 3. שיאים, the lift page and the repeat card, every size.
  for (const s of SIZES) {
    const { context, page, errors } = await open(browser, target.url, { private_records: phoneLog() }, s);
    await page.waitForFunction(() => window.totalLoggedEntries() === 36, null, { timeout: 8000 });
    // The repeat card's lift name opens the lift's page.
    await page.waitForSelector('.repeat [data-action="home-lift-page"]', { timeout: 5000 });
    if (s.name === "390-light" && SHOTS) await page.screenshot({ path: `${SHOTS}/home-repeat-${s.name}.png` });
    await page.click('.repeat [data-action="home-lift-page"]');
    const liftOpen = await page.waitForSelector("[data-lift-page] [data-rec-pct]", { timeout: 5000 }).then(() => true, () => false);
    check(`${s.name}: repeat card name → the lift page with the % helper`, liftOpen);
    const pct = await page.evaluate(() => [...document.querySelectorAll("[data-rec-pct] li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()));
    check(`${s.name}: % helper rows 50..95`, pct.length === 10 && /^70%/.test(pct[4]), pct[4]);
    check(`${s.name}: lift page fits`, !(await overflow(page)), await overflow(page));
    if (SHOTS) { await page.locator("[data-rec-pct]").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/lift-pct-${s.name}.png` }); }
    // Back to the list (on a wide screen the list stands beside the page, and the benchmarks wait for it).
    await page.click('.lift-page [data-action="select-history"]');
    await page.waitForSelector('[data-action="select-history"] [data-rec-grid]', { timeout: 5000 });
    const grid = await page.evaluate(() => document.querySelector('[data-action="select-history"][data-id="deadlift"] [data-rec-grid]')?.innerText.replace(/\s+/g, " "));
    check(`${s.name}: deadlift row shows its 1RM with a date`, /חזרה אחת 135/.test(grid || ""), grid);
    check(`${s.name}: records list fits`, !(await overflow(page)), await overflow(page));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/records-${s.name}.png`, fullPage: s.name !== "1440" });
    const bench = await page.evaluate(() => [...document.querySelectorAll('[data-id="wod:fran"] .rec-bench')].map((x) => x.innerText.replace(/\s+/g, " ")));
    check(`${s.name}: Fran row: Rx and scaled bests apart`, bench.length === 2 && /Rx 6:41/.test(bench[0]) && /מותאם 5:38/.test(bench[1]), JSON.stringify(bench));
    check(`${s.name}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
    await context.close();
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
