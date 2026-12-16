#!/usr/bin/env node
// The monthly recap (BL-75) in a real Chromium: Home's card about last month, the recap page with
// its numbers, the share image drawn on canvas before the tap, and the way back to past months.
// At 390 light and dark, 320 at 200% text, and the 1440 desktop with its side rail. Every control is
// 44px or more, nothing leaves the screen, nothing scrolls sideways. Screenshots go to
// $BROWSER_CHECK_ARTIFACTS if set, else <tmpdir>/boxlog-monthly-recap.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const outDir = process.env.BROWSER_CHECK_ARTIFACTS || path.join(tmpdir(), "boxlog-monthly-recap");
mkdirSync(outDir, { recursive: true });

const ME = "11111111-1111-4111-8111-111111111111", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const tables = {
  profiles: [{ id: ME, handle: "member_me", display_name: "דנה", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 1 }], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
function rpcs() {
  const m = window.__mock; const ok = (d) => () => ({ data: d, error: null });
  m.onRpc("circle_feed", ok([])); m.onRpc("circle_week", ok([])); m.onRpc("notif_unread_count", ok(0)); m.onRpc("post_training_partners_for", ok([])); m.onRpc("mark_recovery_verified", ok(true));
}
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend)`);
const browser = await chromium.launch();
const RUNS = [[390, "light", 1], [390, "dark", 1], [320, "light", 2], [1440, "light", 1]];
for (const [width, theme, scale] of RUNS) {
  const label = `${width} ${theme}${scale > 1 ? " 200%" : ""}`;
  const ctx = await browser.newContext({ viewport: { width, height: width > 1000 ? 900 : 844 }, colorScheme: theme });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false, email: "member_me@members.haimuniya.invalid" } });
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:theme","${theme}")}catch(e){}` });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  if (scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; }); /* BL-25: a constructed sheet, since the CSP blocks an injected <style> */` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  // Last month: history first, then three rising squat sets on the 3rd (one PR), a squat PR on the
  // 10th, a deadlift on the 3rd and the 17th. Today a set too, so Home has its usual content.
  const month = await page.evaluate(async () => {
    const now = new Date();
    const d = (monthsBack, day) => { const x = new Date(now.getFullYear(), now.getMonth() - monthsBack, day); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
    const rows = [[2, 1, "back-squat", 100], [2, 8, "back-squat", 100], [2, 15, "back-squat", 100], [1, 3, "back-squat", 102.5], [1, 3, "back-squat", 105], [1, 3, "back-squat", 107.5], [1, 10, "back-squat", 110], [1, 3, "deadlift", 140], [1, 17, "deadlift", 140], [0, now.getDate(), "back-squat", 100]];
    let i = 0;
    for (const [mb, day, ex, w] of rows) { const date = d(mb, day); await window.dbPut({ id: "m-" + i, ts: Date.parse(date + "T08:00:00") + i, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight: w, reps: 5, sets: 1, date, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
    await window.reloadFromDb(); window.switchAppTab("home");
    return d(1, 1).slice(0, 7);
  });
  await page.waitForSelector(`[data-recap-card="${month}"]`, { timeout: 8000 });
  const measure = (sels) => page.evaluate((sels) => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), l: r.left, r: r.right }; };
    const ctrls = sels.flatMap((s) => Array.from(document.querySelectorAll(s)).filter((el) => el.offsetParent).map((el) => ({ s, ...box(el) })));
    return {
      small: ctrls.filter((c) => c.w && (c.w < 44 || c.h < 44)).map((c) => `${c.s} ${c.w}x${c.h}`),
      outside: ctrls.filter((c) => c.w && (c.l < -1 || c.r > innerWidth + 1)).map((c) => c.s),
      sw: document.documentElement.scrollWidth,
    };
  }, sels);
  const h = await measure(['[data-recap-card] [data-action="open-recap"]', '[data-action="recap-dismiss"]']);
  check(`${label}: Home's recap card controls are 44px or more`, h.small.length === 0, h.small.join(", "));
  check(`${label}: Home's recap card is inside the screen`, h.outside.length === 0, h.outside.join(", "));
  check(`${label}: Home does not scroll sideways`, h.sw <= width + 1, String(h.sw));
  await page.locator("[data-recap-card]").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(outDir, `recap-home-${width}-${theme}${scale > 1 ? "-200" : ""}.png`) });

  await page.click('[data-recap-card] [data-action="open-recap"]');
  await page.waitForSelector(`[data-recap-page="${month}"]`, { timeout: 4000 });
  await page.waitForSelector('[data-recap-share="ready"]', { timeout: 8000 }).catch(() => null);
  const r = await page.evaluate(() => {
    const v = (k) => { const el = document.querySelector(`[data-recap-stat="${k}"]`); return el ? el.textContent.replace(/\s+/g, " ").trim() : null; };
    return { workouts: v("workouts"), prs: v("prs"), top: v("top-lift"), together: v("together"), weeks: v("weeks-met"), share: (document.querySelector("[data-recap-share]") || {}).dataset?.recapShare || "" };
  });
  check(`${label}: workouts are training days`, /^3 ?אימונים/.test(r.workouts || ""), String(r.workouts));
  check(`${label}: PRs once per lift per day`, /^2 ?שיאים חדשים/.test(r.prs || ""), String(r.prs));
  check(`${label}: the lift done most`, /סקוואט אחורי/.test(r.top || "") && /2 ימים/.test(r.top || ""), String(r.top));
  check(`${label}: in a circle the together number shows`, r.together !== null, String(r.together));
  check(`${label}: weeks met shows with a target`, r.weeks !== null, String(r.weeks));
  check(`${label}: the share image is drawn before the tap`, r.share === "ready", r.share);
  const p = await measure(['[data-recap-page] button', '.recap-back', '.recap-past .row', '.journal-seg button']);
  check(`${label}: recap page controls are 44px or more`, p.small.length === 0, p.small.join(", "));
  check(`${label}: recap page controls are inside the screen`, p.outside.length === 0, p.outside.join(", "));
  check(`${label}: the recap page does not scroll sideways`, p.sw <= width + 1, String(p.sw));
  await page.screenshot({ path: path.join(outDir, `recap-page-${width}-${theme}${scale > 1 ? "-200" : ""}.png`), fullPage: true });

  // Hiding the card keeps it hidden.
  await page.evaluate(() => window.switchAppTab("home"));
  await page.click('[data-action="recap-dismiss"]');
  const gone = await page.evaluate(() => !document.querySelector("[data-recap-card]") && localStorage.getItem("haimunia-demo:recapDismissed"));
  check(`${label}: hiding the card is kept on the device`, gone === month, String(gone));
  check(`${label}: no console errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}
console.log(`Screenshots saved to ${outDir}`);
await browser.close();
await target.close();
process.exit(failed ? 1 : 0);
