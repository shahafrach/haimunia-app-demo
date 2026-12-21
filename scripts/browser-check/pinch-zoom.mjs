#!/usr/bin/env node
// BL-134 (audit A-04, WCAG 2.2 1.4.4) in a real Chromium on a touch phone at 390x844, in the three styles:
// the page takes touch-action:manipulation (not pan-y), so a two-finger pinch zooms the page in; a quick
// double tap on a stepper does not zoom; and the set steppers still count every tap. Local-only, mocked backend.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

// The same signed-in member in one circle as home-sets.mjs, since Home draws its lift chips once circles load.
const ME = "11111111-1111-4111-8111-111111111111", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const tables = {
  profiles: [{ id: ME, handle: "member_me", display_name: "אני", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club, profiles: { id: ME, display_name: "אני", emoji: "💪" } }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
function rpcs() {
  const m = window.__mock; const ok = (d) => () => ({ data: d, error: null });
  m.onRpc("circle_feed", ok([])); m.onRpc("circle_week", ok([])); m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([])); m.onRpc("mark_recovery_verified", ok(true));
}

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server)`);
const browser = await chromium.launch();
for (const style of ["sky", "calm", "poster"]) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false, email: "member_me@members.haimuniya.invalid" } });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:style",${JSON.stringify(style)})}catch(e){}` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  const ta = await page.evaluate(() => [getComputedStyle(document.documentElement).touchAction, getComputedStyle(document.body).touchAction]);
  check(`${style}: html and body are touch-action:manipulation`, ta.every((v) => v === "manipulation"), ta.join(", "));

  // The set steppers: open the logging card on a lift and tap + on the weight, one tap at a time.
  await page.evaluate(async () => {
    const d = new Date(Date.now() - 7 * 86400000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    await window.dbPut({ id: "pz-1", ts: Date.now() - 7 * 86400000, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: day, isPR: false, est1RM: 116.7, durationSeconds: 0, groupId: null, blockLabel: "" });
    // WP-D: a later lift is the repeat card, so back-squat is a chip (Home's "next" card is gone).
    await window.dbPut({ id: "pz-2", ts: Date.now() - 6 * 86400000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 120, reps: 5, sets: 1, date: day, isPR: false, est1RM: 140, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb(); window.switchAppTab("home");
  });
  await page.waitForSelector('[data-action="home-ex"][data-id="back-squat"]', { timeout: 8000 });
  await page.tap('[data-action="home-ex"][data-id="back-squat"]');
  await page.waitForSelector('[data-home-composer="num"]', { timeout: 4000 });
  const weight = () => page.$eval('[data-home-composer="num"] .stepper .num', (e) => Number(e.textContent.replace(/[^\d.]/g, "")));
  const plus = '[data-action="home-inc"][data-k="w"][data-d="1"]';
  await page.waitForTimeout(400);
  const w0 = await weight();
  await page.tap(plus); await page.waitForTimeout(400);
  const step = (await weight()) - w0;
  for (let i = 0; i < 2; i++) { await page.tap(plus); await page.waitForTimeout(400); }
  const w1 = await weight();
  check(`${style}: three separate taps on + move the weight three steps`, step > 0 && Math.abs(w1 - w0 - 3 * step) < 0.01, `${w0} -> ${w1}, step ${step}`);

  // A quick double tap on the stepper counts twice and is not a zoom.
  await page.tap(plus); await page.waitForTimeout(80); await page.tap(plus); await page.waitForTimeout(400);
  const w2 = await weight();
  check(`${style}: a quick double tap on a stepper counts both taps`, Math.abs(w2 - w1 - 2 * step) < 0.01, `${w1} -> ${w2}`);
  const scaleAfterDouble = await page.evaluate(() => window.visualViewport.scale);
  check(`${style}: a quick double tap on a stepper does not zoom the page`, Math.abs(scaleAfterDouble - 1) < 0.01, `scale ${scaleAfterDouble}`);

  // A two-finger pinch zooms in. Raw touch points: headless Chromium ignores Input.synthesizePinchGesture,
  // and with touch-action:pan-y on html these same points leave the scale at 1.
  const cdp = await ctx.newCDPSession(page);
  const pts = (d) => [{ x: 195 - d, y: 500, id: 1 }, { x: 195 + d, y: 500, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(30) });
  for (let d = 35; d <= 150; d += 5) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(d) }); await page.waitForTimeout(16); }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
  const zoomed = await page.evaluate(() => window.visualViewport.scale);
  check(`${style}: a pinch zooms the page in`, zoomed > 1.3, `scale ${zoomed}`);
  check(`${style}: no console errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
