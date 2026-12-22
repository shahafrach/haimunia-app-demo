#!/usr/bin/env node
// tech P1-1: two members on one phone, in a real Chromium (one browser context, one IndexedDB).
// 1. A, signed in, has three sets. A signs out; B signs in, with three sets of B's own in the
//    cloud. B's sets stay out of A's log, nothing of A's goes up under B, and B is asked once
//    whether the log is theirs (Home, at 390 light and dark, 320 at 200% text and 1440).
// 2. B answers no: A's log is kept for A, B's own log comes in.
// 3. A signs in again: A's log is back without a question, B's waits for B.
// The backend is the in-page mock (lib/mockCloud.mjs); nothing here reaches a real project.
// Screenshots go to SHARED_DEVICE_SHOTS when it is set.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const SHOTS = process.env.SHARED_DEVICE_SHOTS || "";
const TODAY = new Date().toLocaleDateString("en-CA");
const A = { id: "11111111-1111-4111-8111-111111111111", is_anonymous: false, email: "aviv@members.haimuniya.invalid" };
const B = { id: "22222222-2222-4222-8222-222222222222", is_anonymous: false, email: "bar@members.haimuniya.invalid" };
const A_SETS = ["a-1", "a-2", "a-3"].map((id, k) => ({ id, exerciseId: "back-squat", weight: 100 + k * 5, reps: 5, sets: 1, date: TODAY, type: "reps", ts: Date.now() + k }));
const B_ROWS = ["b-1", "b-2", "b-3"].map((id, k) => {
  const at = new Date(Date.UTC(2026, 11, 1 + k)).toISOString();
  return { user_id: B.id, record_type: "strength_entry", record_id: id, payload: { id, exerciseId: "deadlift", weight: 140 + k, reps: 3, sets: 1, date: at.slice(0, 10), type: "reps", ts: Date.parse(at) }, deleted_at: null, created_at: at, updated_at: at };
});
function tables(rows) {
  return {
    profiles: [A, B].map((u, k) => ({ id: u.id, handle: k ? "bar" : "aviv", display_name: k ? "בר" : "אביב", emoji: "🙂", recovery_verified_at: "2026-12-01T00:00:00Z" })),
    circle_members: [], private_records: rows, member_targets: [], circle_targets: [], post_training_partners: [], workout_posts: [],
    benchmark_results: [], blocks: [], reactions: [], notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
  };
}
async function open(context, user, rows) {
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables(rows), { user });
  await page.addInitScript({ content: `(() => { const w = () => { if (!window.__mock) return setTimeout(w, 1); for (const n of ["circle_feed", "circle_week", "post_training_partners_for"]) window.__mock.onRpc(n, () => ({ data: [], error: null })); window.__mock.onRpc("notif_unread_count", () => ({ data: 0, error: null })); }; w(); })();` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  return { page, errors };
}
const localIds = (page) => page.evaluate(async () => (await window.dbLoadAll()).map((e) => e.id).sort().join(","));
async function logBecomes(page, want) {
  for (let k = 0; k < 100 && (await localIds(page)) !== want; k++) await page.waitForTimeout(100);
}
const uploads = (page, uid) => page.evaluate((uid) => (window.__mock.db.private_records || []).filter((r) => r.user_id === uid).map((r) => r.record_id), uid);

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend — see lib/mockCloud.mjs)`);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "light", serviceWorkers: "block" });

// 1. A's phone.
{
  const { page, errors } = await open(context, A, []);
  await page.waitForFunction(() => window.haimuniaLogOwnerIs && window.communityFirstPullDone && window.communityFirstPullDone(), null, { timeout: 10000 });
  await page.evaluate(async (sets) => { for (const s of sets) await window.dbPut(s); await window.reloadFromDb(); }, A_SETS);
  check("A: the log belongs to A", await page.evaluate((id) => window.haimuniaLogOwnerIs(id), A.id));
  check("A: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// 2. B signs in on the same phone.
{
  const { page, errors } = await open(context, B, B_ROWS);
  await page.evaluate(() => window.switchAppTab("home"));
  const card = '[data-log-owner-question="1"]';
  await page.waitForSelector(card, { state: "visible", timeout: 10000 });
  check("B: asked whether the log is theirs", true);
  check("B: B's records stayed out of A's log", (await localIds(page)) === "a-1,a-2,a-3", await localIds(page));
  await page.evaluate(() => window.dispatchEvent(new Event("haimunia-sync-needed")));
  await page.waitForTimeout(300);
  check("B: nothing of A's went up under B", !(await uploads(page, B.id)).some((id) => id.startsWith("a-")), (await uploads(page, B.id)).join(","));
  const geo = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); const btns = [...document.querySelectorAll(sel + " button")].map((b) => Math.round(b.getBoundingClientRect().height)); return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, w: Math.round(r.width), btns }; }, card);
  check("B: the card fits, buttons at least 44 px", geo.sw <= geo.cw + 1 && geo.btns.every((h) => h >= 44), JSON.stringify(geo));
  if (SHOTS) {
    for (const s of [{ name: "390-light", vp: { width: 390, height: 844 }, scheme: "light" }, { name: "390-dark", vp: { width: 390, height: 844 }, scheme: "dark" }, { name: "320-200pct", vp: { width: 320, height: 720 }, scheme: "light", scale: 2 }, { name: "1440", vp: { width: 1440, height: 900 }, scheme: "light" }]) {
      await page.setViewportSize(s.vp);
      await page.emulateMedia({ colorScheme: s.scheme });
      await page.evaluate((k) => { document.documentElement.style.fontSize = k ? k * 100 + "%" : ""; window.render(); }, s.scale || 0);
      await page.waitForTimeout(250);
      const el = await page.$(card);
      await el.scrollIntoViewIfNeeded();
      const fit = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
      check(`B: ${s.name} no sideways scroll`, fit);
      await page.screenshot({ path: `${SHOTS}/owner-question-${s.name}.png` });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; window.render(); });
  }
  await page.click(`${card} [data-action="log-owner-fresh"]`);
  await logBecomes(page, "b-1,b-2,b-3");
  check("B: after no, B's own log is on the phone", (await localIds(page)) === "b-1,b-2,b-3", await localIds(page));
  check("B: the question is gone", !(await page.$(card)));
  check("B: nothing of A's went up under B", !(await uploads(page, B.id)).some((id) => id.startsWith("a-")));
  check("B: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// 3. A signs in again.
{
  const { page, errors } = await open(context, A, []);
  await logBecomes(page, "a-1,a-2,a-3");
  check("A again: A's log is back", (await localIds(page)) === "a-1,a-2,a-3", await localIds(page));
  check("A again: not asked", !(await page.$('[data-log-owner-question="1"]')));
  check("A again: B's log waits for B", await page.evaluate((id) => window.dbGetSetting("haimunia-demo:parkedLog:" + id).then((v) => !!v), B.id));
  check("A again: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

await browser.close();
await target.close();
console.log(failed ? "\nFAILED" : "\nAll checks passed");
process.exit(failed ? 1 : 0);
