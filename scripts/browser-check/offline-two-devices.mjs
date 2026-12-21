#!/usr/bin/env node
// BL-143: two devices of one account go offline, change the same set, and come back, in a real
// browser (two contexts, context.setOffline). One private_records table with the server's
// triggers is held in this process (lib/offlineNet.mjs), so the two devices meet as they do in
// production.
//   1. A edits a set offline, B deletes it offline later; B comes back first, A last (its older
//      edit uploads after the delete): the set is gone on the server, on A and on B.
//   2. A logs a set offline; B logs and pulls meanwhile; A comes back: B gets A's set on its next
//      reconnect (the pull cursor is server time, not the late upload's queue time).
// BROWSER=webkit runs it in WebKit.
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";
import { installOfflineNet, sharePrivateRecords, createPrivateRecordsServer } from "./lib/offlineNet.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const VERIFIED = new Date().toISOString();
const seedTables = { profiles: [{ id: "u1", handle: "dana", display_name: "דנה", emoji: "🔥", recovery_verified_at: VERIFIED }], circle_members: [], blocks: [], notifications: [], notification_preferences: [], analytics_events: [] };
const server = createPrivateRecordsServer();
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"}, two devices, one mocked account)`);
const browser = await engine.launch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function device(name) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true, serviceWorkers: "block" });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, seedTables, { user: { id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" } });
  await sharePrivateRecords(page, server, "u1");
  await installOfflineNet(page);
  await page.addInitScript(() => localStorage.setItem("haimunia-demo:cloudSyncEnabled", "1"));
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page, name);
  await page.waitForFunction(() => window.communityFirstPullDone && window.communityFirstPullDone(), null, { timeout: 10000 });
  return {
    ctx, page, errors,
    has: (id) => page.evaluate((x) => entries.some((e) => e.id === x), id),  
    weight: (id) => page.evaluate((x) => (entries.find((e) => e.id === x) || {}).weight, id),  
    // A return to the app pulls (cloud.js pullOnReturn, at most every 30 s).
    async back() { await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); },
  };
}
async function until(fn, ms = 6000) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100); } return false; }
const row = (id) => server.rows.find((r) => r.record_type === "strength_entry" && r.record_id === id);
const put = (page, rec) => page.evaluate(async (r) => { await window.dbPut(Object.assign({ ts: Date.now(), updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", reps: 5, sets: 1, date: window.localISODate(new Date()), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" }, r)); await window.reloadFromDb(); }, rec);

const A = await device("A");
await put(A.page, { id: "two-1", weight: 100 });
check("A's set uploads", await until(() => !!row("two-1")));
const B = await device("B");
check("B has A's set after sign-in", await until(() => B.has("two-1")));

// 1. An offline edit on A, a later offline delete on B.
await A.ctx.setOffline(true); await B.ctx.setOffline(true);
await A.page.evaluate(() => openEditSheet("two-1")); // eslint-disable-line no-undef
await A.page.waitForSelector("#editSheetOverlay", { timeout: 5000 });
await A.page.locator('#editSheetOverlay [data-action="edit-inc"][data-k="w"][data-d="1"]').click();
await A.page.locator('#editSheetOverlay [data-action="save-edit-sheet"]').click();
check("A edits offline", await until(async () => (await A.weight("two-1")) > 100));
await sleep(30);
await B.page.evaluate(() => openEditSheet("two-1")); // eslint-disable-line no-undef
await B.page.waitForSelector("#editSheetOverlay", { timeout: 5000 });
await B.page.locator('#editSheetOverlay [data-action="delete-entry"]').click();
if (await B.page.locator("#appConfirmOverlay [data-action='app-confirm-yes']").count()) await B.page.locator("#appConfirmOverlay [data-action='app-confirm-yes']").first().click();
check("B deletes offline", await until(async () => !(await B.has("two-1"))));
check("nothing reached the server while offline", row("two-1").payload.weight === 100 && !row("two-1").deleted_at);
await B.ctx.setOffline(false);
check("B's delete uploads", await until(() => !!(row("two-1") && row("two-1").deleted_at)));
await A.ctx.setOffline(false);
await sleep(1500);
check("A's older edit does not undelete it", !!row("two-1").deleted_at);
check("A drops the set", await until(async () => !(await A.has("two-1"))));
await B.back(); await sleep(800);
check("B still has no set", !(await B.has("two-1")));

// 2. A logs offline; B logs and pulls meanwhile; A comes back.
await A.ctx.setOffline(true);
await put(A.page, { id: "two-late", weight: 90 });
await sleep(50);
await put(B.page, { id: "two-b", weight: 50 });
check("B's set uploads (and B's cursor moves past A's queue time)", await until(() => !!row("two-b")));
await B.ctx.setOffline(true); await B.ctx.setOffline(false); // B's connection blinks: a pull
await sleep(600);
await A.ctx.setOffline(false);
check("A's late set uploads", await until(() => !!row("two-late")));
await B.ctx.setOffline(true); await B.ctx.setOffline(false);
check("B gets A's late set", await until(() => B.has("two-late")));
check("A gets B's set", await until(() => A.has("two-b")));
check("no console errors", A.errors.length + B.errors.length === 0, A.errors.concat(B.errors).join(" | "));

await browser.close();
await target.close();
console.log(failed ? "\noffline-two-devices: FAILED" : "\noffline-two-devices: all checks passed");
process.exit(failed ? 1 : 0);
