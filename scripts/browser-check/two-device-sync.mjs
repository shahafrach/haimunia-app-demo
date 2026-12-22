#!/usr/bin/env node
// BL-141: the log and everything a member set follow them to a second device, in a real Chromium.
// 1. Device A has a set and settings from before, and the backup opt-out an earlier account
//    deletion left. Sign-up asks the backup question (on by default); the set and the settings
//    upload under the new account. Screenshots of the sign-up form at 390 light/dark, 320 at
//    200% text and 1440 go to BL141_SHOTS when it is set.
// 2. Device B, a second browser context signed in to the same account, shows A's set and A's
//    settings (theme, text size) right after sign-in. Body weight never leaves A.
// 3. A device whose earlier account was deleted server-side (log owner and outbox rows still
//    name it): the new account's sign-up gets the log once the member says it is theirs.
// The backend is the in-page mock (lib/mockCloud.mjs); nothing here reaches a real project.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal, passRecoveryCode } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const SHOTS = process.env.BL141_SHOTS || "";
const PHONE = { width: 390, height: 844 };
const SET = { id: "bl141-set", exerciseId: "back-squat", weight: 100, reps: 5, sets: 1, date: "2026-12-20", type: "reps" };

function seed(over) {
  return Object.assign({
    profiles: [], circle_members: [], private_records: [],
    member_targets: [], circle_targets: [], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
    notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
  }, over || {});
}
function rpcs() {
  const m = window.__mock;
  const ok = (data) => () => ({ data: data === undefined ? null : data, error: null });
  m.onRpc("circle_feed", ok([]));
  m.onRpc("circle_week", ok([]));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([]));
  m.onRpc("mark_recovery_verified", (args, ctx) => {
    const p = m.db.profiles.find((x) => x.id === ctx.currentUser.id);
    if (p) p.recovery_verified_at = new Date().toISOString();
    return { data: true, error: null };
  });
}
async function newPage(browser, tables, opts = {}) {
  const context = await browser.newContext({ viewport: opts.viewport || PHONE, colorScheme: opts.colorScheme || "light" });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  if (opts.localStorage) await page.addInitScript({ content: `if (!sessionStorage.getItem("bl141-seeded")) { sessionStorage.setItem("bl141-seeded", "1"); ${Object.entries(opts.localStorage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(" ")} }` });
  if (opts.scale) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:${opts.scale * 100}% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; });` });
  await installMockCloud(page, tables, opts.user ? { user: opts.user } : {});
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  return { context, page, errors };
}
async function boot(page, url) {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
}
// BL-150 (solo first): sign-up through Me's "גיבוי וסנכרון" pitch, "יצירת חשבון": credentials, recovery code, name.
async function openSignup(page) {
  await page.evaluate(() => window.switchAppTab("home"));
  await page.click("#meAvatarBtn");
  const start = '#meSheet [data-gate-solo] [data-community-action="start-signup"]';
  await page.waitForSelector(start, { state: "visible", timeout: 8000 });
  await page.click(start);
  await page.waitForSelector("#communityCredentials", { timeout: 10000 });
}
async function finishSignup(page, username) {
  await page.fill('#communityCredentials input[name="username"]', username);
  await page.fill('#communityCredentials input[name="password"]', "Abcdefgh12");
  await page.click('#communityCredentials button[type="submit"]');
  await passRecoveryCode(page);
  await page.waitForSelector("#communityProfile", { timeout: 10000 });
  await page.fill('#communityProfile input[name="displayName"]', username);
  await page.click('#communityProfile button[type="submit"]');
  // A solo sign-up ends signed in with no circle step (BL-150). Me's profile page reuses the form id, hidden.
  await page.waitForFunction(() => ![...document.querySelectorAll("#communityProfile, #circleCreate, #circleJoin")].some((el) => el.getClientRects().length && !el.closest("[hidden]")), null, { timeout: 10000 });
}
const records = (page) => page.evaluate(() => window.__mock.db.private_records || []);

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend — see lib/mockCloud.mjs)`);
const browser = await chromium.launch();

// Screenshots of the sign-up step with its backup switch.
if (SHOTS) {
  const sizes = [
    { name: "390-light", viewport: PHONE, colorScheme: "light" },
    { name: "390-dark", viewport: PHONE, colorScheme: "dark" },
    { name: "320-200pct", viewport: { width: 320, height: 720 }, colorScheme: "light", scale: 2 },
    { name: "1440", viewport: { width: 1440, height: 900 }, colorScheme: "light" },
  ];
  for (const s of sizes) {
    const { context, page } = await newPage(browser, seed(), s);
    await boot(page, target.url);
    await openSignup(page);
    const el = await page.$('[data-signup-backup="1"]');
    await el.scrollIntoViewIfNeeded();
    const geo = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h: document.querySelector('[data-signup-backup="1"] .s4-switch').getBoundingClientRect().height }));
    check(`signup ${s.name}: no sideways scroll`, geo.sw <= geo.cw + 1, JSON.stringify(geo));
    await page.screenshot({ path: `${SHOTS}/signup-${s.name}.png` });
    await context.close();
  }
}

// 1 + 2. Device A signs up and uploads; device B signs in and shows the same.
let uid = "";
{
  const { context, page, errors } = await newPage(browser, seed(), {
    localStorage: { "haimunia-demo:backupOptOut": "1", "haimunia-demo:theme": "dark", "haimunia-demo:textScale": "large", "haimunia-demo:restSeconds": "90" },
  });
  await boot(page, target.url);
  await page.evaluate(async (set) => {
    await window.dbPut({ ...set, ts: Date.now() });
    await window.dbPutBodyweight({ id: "bl141-bw", date: "2026-12-20", weight: 81.5, ts: Date.now() });
    await window.dbSetSetting("haimunia-demo:barWeight", 15);
    await window.reloadFromDb();
  }, SET);
  await openSignup(page);
  const sw = await page.evaluate(() => { const i = document.querySelector('#communityCredentials input[name="backup"]'); return i ? { checked: i.checked, text: i.closest("label").textContent } : null; });
  check("A: the sign-up form asks the backup question, on by default", !!sw && sw.checked && /לגבות את היומן לחשבון ולראות אותו בכל מכשיר\?/.test(sw.text), JSON.stringify(sw));
  await finishSignup(page, "dev_a");
  await page.waitForFunction((id) => (window.__mock.db.private_records || []).some((r) => r.record_id === id), SET.id, { timeout: 8000 });
  await page.waitForFunction(() => (window.__mock.db.private_records || []).some((r) => r.record_type === "setting" && r.record_id === "theme"), null, { timeout: 8000 });
  uid = await page.evaluate(() => window.__mock.getUser().id);
  const rows = await records(page);
  check("A: the set from before sign-up uploaded under the new account", rows.some((r) => r.record_id === SET.id && r.user_id === uid));
  check("A: the settings uploaded", ["theme", "textScale", "restSeconds", "barWeight"].every((id) => rows.some((r) => r.record_type === "setting" && r.record_id === id)));
  check("A: body weight stayed on the device", !rows.some((r) => /bl141-bw|81\.5/.test(JSON.stringify(r))));
  check("A: no console errors", errors.length === 0, errors.join(" | "));
  const tables = await page.evaluate(() => ({ profiles: window.__mock.db.profiles, circle_members: window.__mock.db.circle_members, private_records: window.__mock.db.private_records }));
  await context.close();

  const b = await newPage(browser, seed(tables), { user: { id: uid, is_anonymous: false, email: "dev_a@members.haimuniya.invalid" } });
  await boot(b.page, target.url);
  await b.page.waitForFunction(async (id) => ((await window.buildBackupPayload()).entries || []).some((e) => e.id === id), SET.id, { timeout: 10000 });
  check("B: A's set is in B's log", true);
  // The settings follow the log in the same pull.
  await b.page.waitForFunction(() => document.documentElement.getAttribute("data-text-scale") === "large", null, { timeout: 8000 }).catch(() => {});
  const look = await b.page.evaluate(async () => ({
    theme: localStorage.getItem("haimunia-demo:theme"), dataTheme: document.documentElement.getAttribute("data-theme"),
    scale: document.documentElement.getAttribute("data-text-scale"), rest: localStorage.getItem("haimunia-demo:restSeconds"),
    bw: ((await window.buildBackupPayload()).bodyweightEntries || []).length,
  }));
  check("B: A's theme and text size are applied", look.theme === "dark" && look.dataTheme === "dark" && look.scale === "large", JSON.stringify(look));
  check("B: A's rest timer is set", look.rest === "90", JSON.stringify(look));
  check("B: no body weight arrived", look.bw === 0);
  check("B: no console errors", b.errors.length === 0, b.errors.join(" | "));
  await b.context.close();
}

// 3. The earlier account was deleted server-side.
{
  const { context, page, errors } = await newPage(browser, seed());
  await boot(page, target.url);
  await page.evaluate(async (set) => {
    await window.dbPut({ ...set, ts: Date.now() });
    await window.dbSetSetting("haimunia-demo:logOwnerUserId", "deleted-account");
    await window.dbPutSyncOutboxRow({ id: `strength_entry:${set.id}`, recordType: "strength_entry", recordId: set.id, payload: set, deleted: false, queuedAt: Date.now(), userId: "deleted-account" });
    await window.reloadFromDb();
  }, SET);
  await openSignup(page);
  await finishSignup(page, "dev_c");
  // tech P1-1: a log another id built goes up only after the member says it is theirs.
  await page.evaluate(() => window.switchAppTab("home"));
  const ask = '[data-log-owner-question="1"] [data-action="log-owner-mine"]';
  await page.waitForSelector(ask, { state: "visible", timeout: 8000 });
  check("deleted account: nothing went up before the answer", !(await records(page)).some((r) => r.record_id === SET.id));
  await page.click(ask);
  await page.waitForFunction((id) => (window.__mock.db.private_records || []).some((r) => r.record_id === id), SET.id, { timeout: 8000 });
  const me = await page.evaluate(() => window.__mock.getUser().id);
  const rows = await records(page);
  check("deleted account: the log uploaded under the new account", rows.some((r) => r.record_id === SET.id && r.user_id === me));
  // The settings queued with the log may still be on their way up when the set lands.
  let left = [];
  for (let k = 0; k < 50 && (left = await page.evaluate(() => window.dbLoadSyncOutbox())).length; k++) await page.waitForTimeout(100);
  check("deleted account: nothing is left stranded in the outbox", left.length === 0, JSON.stringify(left.map((r) => [r.id, r.userId])));
  check("deleted account: no console errors", errors.length === 0, errors.join(" | "));
  await context.close();
}

await browser.close();
await target.close();
console.log(failed ? "\nFAILED" : "\nAll checks passed");
process.exit(failed ? 1 : 0);
