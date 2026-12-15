#!/usr/bin/env node
// BL-122/123 in a real Chromium at 390 and 320, light and dark, and at 200% text: Home's card logs set
// after set ("עוד סט" prefilled from the set before, each set its own numbers), the rest timer runs after
// a save, the day's note sits under the sets, and the personal weekly target opens from the week strip.
// Then the circle week: a paused member is "בהפסקה", a return is "חזרה טובה", a tap on a day says who.
// Every control is 44px or more; nothing scrolls sideways. The backend is the in-page mock.
// SHOTS=<dir> saves a screenshot of each screen.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const SHOTS = process.env.SHOTS || "";
const ME = "11111111-1111-4111-8111-111111111111", F = "22222222-2222-4222-8222-222222222222", G = "33333333-3333-4333-8333-333333333333", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const prof = (id, n, e) => ({ display_name: n, emoji: e, id });
const tables = {
  profiles: [{ id: ME, handle: "member_me", display_name: "אני", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [
    { club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club, profiles: prof(ME, "אני", "💪") },
    { club_id: A, user_id: F, role: "member", joined_at: "2026-10-02T00:00:00Z", share_defaults: {}, clubs: club, profiles: prof(F, "דנה", "🦁") },
    { club_id: A, user_id: G, role: "member", joined_at: "2026-10-03T00:00:00Z", share_defaults: {}, clubs: club, profiles: prof(G, "גל", "🌿") },
  ],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
function rpcs() {
  const m = window.__mock; const ok = (d) => () => ({ data: d, error: null });
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const row = (id, n) => ({ post_id: id, author_id: "22222222-2222-4222-8222-222222222222", author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "סקוואט", result_text: null, body: null, metadata: {}, occurred_on: day(n), published_at: day(n) + "T10:00:00Z", reaction_counts: {}, my_reactions: [], unreacted_pr: false });
  m.onRpc("circle_feed", ok([row("a", 0), row("b", 16)]));
  m.onRpc("circle_week", ok([{ user_id: "33333333-3333-4333-8333-333333333333", display_name: "גל", emoji: "🌿", workouts: null, target: null, percent: null, paused: true, weeks_met: null }]));
  m.onRpc("notif_unread_count", ok(0)); m.onRpc("post_training_partners_for", ok([])); m.onRpc("mark_recovery_verified", ok(true));
}
async function geometry(page, sel) {
  return page.evaluate((s) => {
    const root = document.querySelector(s);
    const small = [...root.querySelectorAll("button, input")].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return { t: (b.textContent || b.dataset.action || "").trim().slice(0, 20), h: r.height, w: r.width, l: r.left, r: r.right }; })
      .filter((b) => b.h < 43.5 || b.w < 43.5 || b.l < -1 || b.r > innerWidth + 1);
    return { small, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
  }, sel);
}
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend)`);
const browser = await chromium.launch();
const RUNS = [[390, "light", 1], [390, "dark", 1], [320, "light", 1], [320, "light", 2], [390, "dark", 2]];
for (const [width, theme, scale] of RUNS) {
  const label = `${width} ${theme}${scale > 1 ? " 200%" : ""}`;
  const tag = `${width}-${theme}${scale > 1 ? "-200" : ""}`;
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: theme });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false, email: "member_me@members.haimuniya.invalid" } });
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:theme","${theme}")}catch(e){}` });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  if (scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; }); /* BL-25: a constructed sheet, since the CSP blocks an injected <style> */` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    let i = 0;
    for (const ago of [21, 14, 7]) { await window.dbPut({ id: "s-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 116.7, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
    await window.dbPut({ id: "s-dl", ts: Date.now() - 2 * 86400000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 120, reps: 3, sets: 1, date: day(2), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb(); window.switchAppTab("home");
  });
  await page.waitForSelector('[data-action="home-ex"][data-id="back-squat"]', { timeout: 8000 });
  await page.click('[data-action="home-ex"][data-id="back-squat"]');
  await page.waitForSelector('[data-home-composer="num"]', { timeout: 4000 });
  await page.click('[data-action="rest-cycle"]');
  await page.click('[data-action="home-save"]');
  await page.waitForSelector('[data-home-composer="sets"]', { timeout: 5000 });
  const close = await page.$('#momentOverlay.open [data-action="close-moment"]');
  if (close) { await close.click(); await page.waitForFunction(() => !document.querySelector("#momentOverlay.open"), null, { timeout: 4000 }); }
  check(`${label}: a save keeps the card on the lift, set 1 listed`, (await page.$$("[data-home-set-row]")).length === 1);
  check(`${label}: the rest timer runs after the save`, !!(await page.$('[data-rest-timer="running"] [data-rest-left]')));
  check(`${label}: the day's note is one line under the sets`, !!(await page.$('[data-home-composer="sets"] input[data-session-note]')));
  let g = await geometry(page, '[data-home-composer="sets"]');
  check(`${label}: every control on the sets card is 44px and inside the screen`, g.small.length === 0, JSON.stringify(g.small));
  check(`${label}: the sets card does not scroll sideways`, g.sw <= g.cw + 1, `${g.sw}/${g.cw}`);
  if (SHOTS) await (await page.$('[data-home-composer="sets"]')).screenshot({ path: `${SHOTS}/sets-${tag}.png` });
  await page.click('[data-action="home-add-set"]');
  await page.waitForSelector('[data-home-composer="num"]', { timeout: 4000 });
  const vals = await page.$$eval('[data-home-composer="num"] .stepper .num', (els) => els.map((e) => e.textContent));
  check(`${label}: עוד סט is prefilled from set 1, one set`, vals.join(",") === "100,5,1", vals.join(","));
  await page.click('[data-action="home-inc"][data-k="w"][data-d="-1"]');
  await page.click('[data-action="home-save"]');
  await page.waitForFunction(() => document.querySelectorAll("[data-home-set-row]").length === 2, null, { timeout: 5000 });
  const sets = await page.$$eval("[data-home-set-row] .setlist__set", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ")));
  check(`${label}: two sets, each with its own weight`, sets.length === 2 && sets[0] !== sets[1], sets.join(" | "));
  // The personal target from the week strip.
  await page.click('[data-action="ptarget-open"]');
  await page.waitForSelector('[data-personal-target="edit"]', { timeout: 3000 });
  g = await geometry(page, '[data-personal-target="edit"]');
  check(`${label}: the personal target controls are 44px and inside the screen`, g.small.length === 0, JSON.stringify(g.small));
  check(`${label}: the target row does not scroll sideways`, g.sw <= g.cw + 1, `${g.sw}/${g.cw}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/target-${tag}.png` });
  await page.click('[data-action="ptarget-close"]');
  const line = await page.textContent("[data-week-next]");
  check(`${label}: the strip measures against the personal target`, /עוד|הושג|מתחיל/.test(line), line);
  // The circle week.
  await page.evaluate(() => window.switchAppTab("community"));
  await page.waitForSelector('[data-circle-week="ours"] [data-member-mark="paused"]', { timeout: 8000 });
  const marks = await page.$$eval("[data-member-mark]", (els) => els.map((e) => `${e.dataset.memberMark}:${e.textContent.trim()}`));
  check(`${label}: a paused member is בהפסקה`, marks.some((m) => /^paused:.*בהפסקה/.test(m)), marks.join(" | "));
  check(`${label}: a return after a week without is חזרה טובה`, marks.some((m) => /^back:.*חזרה טובה/.test(m)), marks.join(" | "));
  await page.click('[data-circle-week="ours"] .c4-day.is-today');
  await page.waitForSelector("[data-week-day-detail]", { timeout: 3000 });
  check(`${label}: a tap on today says who trained`, /דנה/.test(await page.textContent("[data-week-day-detail]")));
  const days = await page.$$eval('[data-circle-week="ours"] .c4-day', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, r: r.right, top: r.top }; }));
  check(`${label}: seven day columns on one row, inside the screen, and the day list`, days.length === 7 && days.every((d) => Math.abs(d.top - days[0].top) < 2 && d.l >= -1 && d.r <= width + 1 && d.h >= 44) && (await page.$$('.c4-days li')).length === 7, JSON.stringify(days[0]));
  await page.click(".c4-days > summary");
  const rows = await page.$$eval(".c4-days > summary, .c4-days li", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { h: r.height, l: r.left, r: r.right }; }));
  check(`${label}: "מי התאמן" opens seven rows of 44px or more, inside the screen`, rows.length === 8 && rows.every((r) => r.h >= 43.5 && r.l >= -1 && r.r <= width + 1), JSON.stringify(rows.filter((r) => r.h < 43.5)));
  if (SHOTS) await (await page.$('[data-circle-week="ours"]')).screenshot({ path: `${SHOTS}/week-${tag}.png` });
  check(`${label}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}
await browser.close();
console.log(failed ? "\nhome-sets: FAILED" : "\nhome-sets: all checks passed");
process.exit(failed ? 1 : 0);
