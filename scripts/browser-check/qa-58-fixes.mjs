#!/usr/bin/env node
// BL-151: the independent QA review of 5.8.0 (P1-1, P2-1, P2-2, P2-3, P2-4), each replayed in Chromium on a
// signed-in member in one circle, with a squat that ramps 70..80 last session.
//   P1-1  a record saved, then undone, never opens its held done sheet, and nothing calls pr_share for it.
//   P2-1  after a save on Home the toast and its בטלו are fully visible: below the nav bar, over no card control
//         (393 in sky, poster and calm; 320 at 200% text; landscape 852x393).
//   P2-2  landscape: after set 1, the centre of "שמירת סט 2" answers a tap (not the tab bar's יומן).
//   P2-3  undoing a delete puts the day's circle post back.
//   P2-4  the repeat card replays last session in order: set 1 at 70, then set 2 offered at 72.5.
// The safe areas (59/34, landscape 0/21) are set through CDP, so this check is Chromium only.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const ME = "11111111-1111-4111-8111-111111111111", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
// Weekly target 7: the seed (today, 2 and 5 days ago) is one week on a Friday or Saturday, and a met target of 3
// opened the celebration sheet over the toast under test (red on Saturday 2026-12-26).
const seedTables = () => ({
  profiles: [{ id: ME, handle: "member_me", display_name: "שחף", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME } }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 7 }],
  post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [], notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
});
function mockRpcs() {
  const m = window.__mock, ok = (d) => () => ({ data: d, error: null });
  window.__rpcLog = [];
  for (const n of ["circle_feed", "circle_week", "post_training_partners_for"]) m.onRpc(n, ok([]));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("mark_recovery_verified", ok(true));
  m.onRpc("day_post_restore", ok(null));
  m.onRpc("pr_share", (a) => { window.__rpcLog.push("pr_share:" + a.record_id); return { data: "post-pr", error: null }; });
  m.onRpc("post_delete", (a) => { const db = m.db; db.workout_posts = (db.workout_posts || []).filter((p) => p.id !== a.post_id); return { data: true, error: null }; });
}

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local, mocked backend, Chromium)`);
const browser = await chromium.launch();
const errors = [];

async function open({ w = 393, h = 852, style = "sky", scale = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, serviceWorkers: "block", timezoneId: "Asia/Jerusalem", locale: "he-IL" });
  const page = await ctx.newPage();
  try { const cdp = await ctx.newCDPSession(page); await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: w > h ? { top: 0, bottom: 21, left: 59, right: 59 } : { top: 59, bottom: 34, left: 0, right: 0 } }); } catch (e) { /* older Chromium: no safe areas */ }
  const errs = await consoleErrorCollector(page);
  await page.addInitScript((s) => localStorage.setItem("haimunia-demo:style", s), style);
  await installMockCloud(page, seedTables(), { user: { id: ME } });
  await page.addInitScript({ content: `(${mockRpcs.toString()})();` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible" });
  if (scale) await page.evaluate((s) => document.documentElement.style.setProperty("font-size", s, "important"), scale);
  await dismissWelcomeModal(page);
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return window.localISODate(d); };
    let i = 0;
    const now = Date.now();
    const put = (ex, wt, ago) => window.dbPut({ id: "seed-" + (i++), ts: now - ago * 86400000 - (100 - i) * 1000, updatedAt: now, exerciseId: ex, type: "reps", weight: wt, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: window.estimate1RM(wt, 5), durationSeconds: 0, groupId: null, blockLabel: "" });
    for (const [base, ago] of [[60, 16], [65, 9], [70, 2]]) for (let s = 0; s < 5; s++) await put("back-squat", base + s * 2.5, ago);
    for (const [wt, ago] of [[50, 12], [52.5, 5]]) await put("bench-press", wt, ago);
    await window.reloadFromDb();
    window.switchAppTab("home");
  });
  await page.waitForTimeout(500);
  return { ctx, page, errs };
}
const today = (page) => page.evaluate(() => window.localISODate(new Date()));

// ---- P2-4 first (the squat is the last lift): the repeat card replays last session in order ------------------
{
  const { ctx, page, errs } = await open();
  const card = await page.locator('[data-action="home-repeat"]').getAttribute("aria-label");
  check("P2-4 the repeat card offers last session's set 1 (70), not its heaviest (80)", /70 ק״ג/.test(card) && !/80 ק״ג/.test(card), card);
  await page.locator('[data-action="home-repeat"]').click();
  await page.waitForFunction(() => entries[0] && entries[0].date === window.localISODate(new Date()), null, { timeout: 5000 });
  const first = await page.evaluate(() => entries[0].weight);
  const next = await page.locator('[data-home-num="w"]').inputValue();
  check("P2-4 one tap logs 70 as set 1, and set 2 is offered at 72.5", first === 70 && next === "72.5", `set 1 ${first}, set 2 ${next}`);
  errors.push(...errs);
  await ctx.close();
}

// ---- P1-1: save a record, undo it, leave the card ------------------------------------------------------------
{
  const { ctx, page, errs } = await open();
  await page.locator('#content [data-action="home-ex"][data-id="bench-press"]').first().click();
  await page.waitForTimeout(300);
  await page.fill('[data-home-num="w"]', "57.5");
  await page.locator('[data-action="home-save"]').click();
  await page.waitForFunction(() => entries[0] && entries[0].weight === 57.5, null, { timeout: 5000 });
  const id = await page.evaluate(() => entries[0].id);
  const held = await page.evaluate((x) => window.doneScreenFor(x), id);
  await page.locator('#appToastBar [data-action="toast-action"]').click();
  await page.waitForFunction((x) => !entries.some((e) => e.id === x), id, { timeout: 5000 });
  await page.locator('[data-home-composer="num"] [data-action="home-back"]').click();
  await page.waitForTimeout(900);
  const sheet = await page.evaluate(() => !!document.querySelector("#momentOverlay.open"));
  if (sheet) await page.locator('#momentOverlay.open [data-action="close-moment"]').first().click();
  await page.waitForTimeout(800);
  const rpc = await page.evaluate(() => window.__rpcLog.slice());
  check("P1-1 the record's done sheet was held by the card (the case under test)", held);
  check("P1-1 after the undo, leaving the card opens no done sheet", !sheet);
  check("P1-1 nothing is shared for the undone record (no pr_share)", !rpc.length, rpc.join(", "));
  check("P1-1 a share is refused at share time for a deleted set", await page.evaluate((x) => window.haimuniaRecordAlive(x) === false, id));

  // ---- P2-3 on the same member: save a set, delete it, undo the delete; the day's post comes back ------------
  const day = await today(page);
  const posts = () => page.evaluate((d) => (window.__mock.db.workout_posts || []).filter((p) => p.source_record_id === "day:" + d && !p.deleted_at).length, day);
  await page.evaluate(() => window.switchAppTab("home"));
  await page.locator('#content [data-action="home-ex"][data-id="bench-press"]').first().click();
  await page.locator('[data-action="home-save"]').click();
  await page.waitForFunction((d) => entries[0] && entries[0].date === d, day, { timeout: 5000 });
  await page.waitForFunction((d) => (window.__mock.db.workout_posts || []).some((p) => p.source_record_id === "day:" + d), day, { timeout: 5000 });
  const sid = await page.evaluate(() => entries[0].id);
  await page.locator('[data-home-composer="num"] [data-action="home-back"]').click();
  await page.waitForTimeout(300);
  await page.evaluate((x) => window.deleteEntry(x), sid);
  await page.waitForFunction(() => document.querySelector('#appToastBar [data-action="toast-action"]'), null, { timeout: 5000 });
  await page.waitForTimeout(800);
  const afterDelete = await posts();
  await page.locator('#appToastBar [data-action="toast-action"]').click();
  await page.waitForFunction((x) => entries.some((e) => e.id === x), sid, { timeout: 5000 });
  await page.waitForTimeout(1200);
  const afterUndo = await posts();
  check("P2-3 deleting the day's only set removes the day's circle post", afterDelete === 0, String(afterDelete));
  check("P2-3 undoing the delete puts the day's circle post back", afterUndo === 1, String(afterUndo));
  errors.push(...errs);
  await ctx.close();
}

// ---- P2-1 and P2-2: the toast after a save, and the save button in landscape -----------------------------------
const toastGeo = (page) => page.evaluate(() => {
  const c = document.querySelector("#appToastBar .toast-card");
  if (!c) return { none: true };
  const t = c.getBoundingClientRect();
  const nb = document.querySelector(".navbar"), ncs = nb && getComputedStyle(nb);
  const navOn = !!nb && ncs.display !== "none" && ncs.visibility !== "hidden" && Number(ncs.opacity) > 0;
  const navBottom = navOn ? nb.getBoundingClientRect().bottom : 0;
  const barTop = document.getElementById("bottomNavWrap").getBoundingClientRect().top;
  const act = c.querySelector('[data-action="toast-action"]'), ar = act.getBoundingClientRect();
  const at = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && c.contains(h); };
  // N4: the toast is a line inside the card now; its own בטלו is not a control it covers.
  const covers = [...document.querySelectorAll("[data-home-composer] :is(button, input)")].filter((e) => !c.contains(e)).filter((e) => {
    const r = e.getBoundingClientRect(), bottom = Math.min(r.bottom, barTop);
    return r.width > 0 && bottom > r.top && bottom > t.top && r.top < t.bottom && r.right > t.left && r.left < t.right;
  }).map((e) => e.dataset.action || e.dataset.homeNum || e.tagName);
  return { top: Math.round(t.top), bottom: Math.round(t.bottom), navBottom: Math.round(navBottom), inView: t.top >= 0 && t.bottom <= innerHeight,
    belowNav: t.top >= navBottom - 0.5, centre: at(t.left + t.width / 2, t.top + t.height / 2), undo: at(ar.left + ar.width / 2, ar.top + ar.height / 2), covers };
});
const sizes = [
  { name: "393 sky", w: 393, h: 852, style: "sky" }, { name: "393 poster", w: 393, h: 852, style: "poster" }, { name: "393 calm", w: 393, h: 852, style: "calm" },
  { name: "320 at 200% text", w: 320, h: 568, scale: "200%" }, { name: "landscape 852x393", w: 852, h: 393 },
];
for (const s of sizes) {
  const { ctx, page, errs } = await open(s);
  await page.locator('#content [data-action="home-ex"]').first().click(); // the squat sits in the repeat card
  await page.waitForTimeout(400);
  await page.locator('[data-action="home-save"]').click();
  await page.waitForFunction(() => entries[0] && entries[0].date === window.localISODate(new Date()), null, { timeout: 5000 });
  await page.waitForTimeout(700);
  const g = await toastGeo(page);
  check(`P2-1 ${s.name}: the toast is in view, below the nav bar, and its centre and בטלו answer a tap`, !g.none && g.inView && g.belowNav && g.centre && g.undo, JSON.stringify(g));
  check(`P2-1 ${s.name}: the toast covers no control of the card`, !g.none && !g.covers.length, (g.covers || []).join(", "));
  const save = await page.evaluate(() => {
    const b = document.querySelector('[data-home-composer="num"] > [data-action="home-save"]'), r = b.getBoundingClientRect();
    const barTop = document.getElementById("bottomNavWrap").getBoundingClientRect().top;
    const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), barTop: Math.round(barTop), hit: !!h && !!h.closest('[data-action="home-save"]'), hitEl: h && (h.id || String(h.className)).slice(0, 30) };
  });
  check(`P2-2 ${s.name}: after set 1, "שמירת סט 2" is above the tab bar and its centre answers a tap`, save.hit && save.bottom <= save.barTop, JSON.stringify(save));
  errors.push(...errs);
  await ctx.close();
}

check("no console errors", errors.length === 0, errors.join(" | "));
await browser.close();
await target.close();
process.exit(failed ? 1 : 0);
