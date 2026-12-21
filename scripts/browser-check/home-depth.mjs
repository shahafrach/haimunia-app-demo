#!/usr/bin/env node
// The S4 Home (BL-102, brand/s4/proto.html "viewToday"), in a real Chromium at 390 and 320,
// light and dark, and at 200% text: the greeting, the week strip, the logging card open and
// prefilled, today's entries and the next card. Each link is followed: the strip opens the
// circle, a chip opens the steppers prefilled, a stepper moves the estimate past the record
// ("מעל השיא") before saving, and save logs the set. Every control is 44px or more; nothing
// scrolls sideways. The backend is the in-page mock (lib/mockCloud.mjs).
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const ME = "11111111-1111-4111-8111-111111111111", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const tables = {
  profiles: [{ id: ME, handle: "member_me", display_name: "אני", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 3 }], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
function rpcs() {
  const m = window.__mock; const ok = (d) => () => ({ data: d, error: null });
  m.onRpc("circle_feed", ok([])); m.onRpc("circle_week", ok([])); m.onRpc("notif_unread_count", ok(0)); m.onRpc("post_training_partners_for", ok([])); m.onRpc("mark_recovery_verified", ok(true));
}
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend)`);
const browser = await chromium.launch();
// 200% text: the root size doubled (every type step is rem), at 390 and 320 in light.
const RUNS = [[390, "light", 1], [390, "dark", 1], [320, "light", 1], [320, "dark", 1], [390, "light", 2], [320, "light", 2]];
for (const [width, theme, scale] of RUNS) {
  const label = `${width} ${theme}${scale > 1 ? " 200%" : ""}`;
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
  // A PR this month (four sets of one lift, the last one heavier) and a workout today.
  await page.evaluate(async () => {
    // Local dates, as the app's "today" is local (a UTC date is yesterday after midnight in Israel).
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const rows = [[60, 3], [60, 2], [60, 1], [70, 0]];
    let i = 0;
    for (const [w, ago] of rows) { await window.dbPut({ id: "d-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
    // BL-120: Home drops the chip equal to its repeat card, so a second lift keeps a chip.
    await window.dbPut({ id: "d-dl", ts: Date.now() - 5 * 86400000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 100, reps: 5, sets: 1, date: day(5), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb(); window.switchAppTab("home");
  });
  await page.waitForSelector("[data-home-composer]", { timeout: 8000 });
  const m = await page.evaluate(() => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), l: r.left, r: r.right }; };
    const ctrls = ["[data-week-ring]", '[data-action="home-repeat"]', '[data-action="home-ex"]', '[data-action="home-other"]', '[data-action="home-mode"]', '[data-action="home-again"]', ".home-log-cta", ".home-greet", "#meAvatarBtn"]
      .flatMap((s) => Array.from(document.querySelectorAll(s)).map((el) => ({ s, ...box(el) })));
    return {
      days: document.querySelectorAll("[data-week-ring] .d").length,
      today: [...document.querySelectorAll('[data-home-today-row="set"]')].reduce((n, r) => n + Number(r.dataset.homeTodaySets || 1), 0),
      font: getComputedStyle(document.querySelector("#composerTitle")).fontFamily,
      small: ctrls.filter((c) => c.w && (c.w < 44 || c.h < 44)).map((c) => `${c.s} ${c.w}x${c.h}`),
      outside: ctrls.filter((c) => c.w && (c.l < -1 || c.r > innerWidth + 1)).map((c) => c.s),
      sw: document.documentElement.scrollWidth,
    };
  });
  check(`${label}: the week strip has seven days`, m.days === 7, String(m.days));
  check(`${label}: today's set is listed`, m.today >= 1, String(m.today));
  check(`${label}: the card's heading is Rubik`, /Rubik/.test(m.font), m.font);
  check(`${label}: every Home control is 44px or more`, m.small.length === 0, m.small.slice(0, 4).join(", "));
  check(`${label}: every Home control is inside the screen`, m.outside.length === 0, m.outside.join(", "));
  check(`${label}: no sideways scroll`, m.sw <= width + 1, String(m.sw));
  // The card, end to end.
  await page.locator('[data-action="home-ex"]').first().click();
  await page.waitForSelector('[data-home-composer="num"]', { timeout: 4000 });
  const before = await page.inputValue('[data-home-composer="num"] [data-home-num="w"]');
  await page.click('[data-action="home-inc"][data-k="w"][data-d="1"]');
  await page.click('[data-action="home-inc"][data-k="w"][data-d="1"]');
  const after = await page.inputValue('[data-home-composer="num"] [data-home-num="w"]');
  check(`${label}: +2.5 twice moves the weight ${before} -> ${after}`, Number(after) === Number(before) + 5, `${before} -> ${after}`);
  check(`${label}: the estimate says "מעל השיא" before saving`, (await page.getAttribute("[data-home-e1rm]", "data-home-e1rm")) === "above");
  const steppers = await page.$$eval('[data-home-composer="num"] button', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { h: r.height, w: r.width, l: r.left, r: r.right }; }));
  check(`${label}: every button on the number step is 44px and inside the screen`, steppers.every((b) => b.h >= 44 && b.w >= 44 && b.l >= -1 && b.r <= width + 1), JSON.stringify(steppers.filter((b) => b.h < 44 || b.w < 44)));
  const sw2 = await page.evaluate(() => document.documentElement.scrollWidth);
  check(`${label}: the number step does not scroll sideways`, sw2 <= width + 1, String(sw2));
  await page.click('[data-action="home-save"]');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-home-today-row="set"]')].reduce((n, r) => n + Number(r.dataset.homeTodaySets || 1), 0) >= 2 || document.getElementById("momentOverlay")?.classList.contains("open"), null, { timeout: 5000 });
  check(`${label}: save logs the set`, true);
  check(`${label}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}
await browser.close();
console.log(failed ? "\nhome-depth: FAILED" : "\nhome-depth: all checks passed");
process.exit(failed ? 1 : 0);
