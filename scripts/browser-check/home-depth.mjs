#!/usr/bin/env node
// Depth on Home's surfaces (BL-82), in a real Chromium at 390 and 320, light and dark: the
// three big numbers in their domain colors (workouts this week in the progress color, PRs this
// month in the PR color, days together in violet), each tile with its drawing and a soft
// corner mark, the cards on the warm layer, and nothing scrolling sideways. Colors are compared
// with the token values the page itself resolves, so the check follows the palette.
// The backend is the in-page mock (lib/mockCloud.mjs).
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
for (const width of [390, 320]) for (const theme of ["light", "dark"]) {
  const label = `${width} ${theme}`;
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: theme });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false, email: "member_me@members.haimuniya.invalid" } });
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:theme","${theme}")}catch(e){}` });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  // A PR this month (four sets of one lift, the last one heavier) and a workout today.
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
    const rows = [[60, 3], [60, 2], [60, 1], [70, 0]];
    let i = 0;
    for (const [w, ago] of rows) { await window.dbPut({ id: "d-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
    await window.reloadFromDb(); window.switchAppTab("home");
  });
  await page.waitForSelector("[data-home-numbers]", { timeout: 8000 });
  const m = await page.evaluate(() => {
    const probe = (v) => { const d = document.createElement("div"); d.style.color = `var(${v})`; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; };
    const tiles = Array.from(document.querySelectorAll("[data-home-numbers] [data-num]")).map((t) => {
      const r = t.getBoundingClientRect(), n = t.querySelector(".num-tile__n"), art = t.querySelector("svg.art");
      const ar = art && art.getBoundingClientRect();
      return { domain: t.dataset.num, l: r.left, r: r.right, color: getComputedStyle(n).color, text: n.textContent.trim(), size: parseFloat(getComputedStyle(n).fontSize), art: ar ? Math.round(ar.width) : 0, mark: getComputedStyle(t, "::before").backgroundColor };
    });
    const card = document.querySelector("[data-week-ring]");
    return { tiles, tokens: { progress: probe("--color-progress"), pr: probe("--color-pr"), violet: probe("--color-violet") }, warm: card ? getComputedStyle(card).backgroundImage : "", sw: document.documentElement.scrollWidth };
  });
  check(`${label}: three number tiles with a circle`, m.tiles.map((t) => t.domain).join(",") === "progress,pr,violet", m.tiles.map((t) => t.domain).join(","));
  for (const t of m.tiles) {
    check(`${label}: ${t.domain} number is in its token color`, t.color === m.tokens[t.domain], `${t.color} vs ${m.tokens[t.domain]}`);
    check(`${label}: ${t.domain} tile has its drawing and a corner mark, inside the screen`, t.art > 0 && t.mark !== "rgba(0, 0, 0, 0)" && t.l >= -1 && t.r <= width + 1, JSON.stringify({ art: t.art, mark: t.mark, l: t.l, r: t.r }));
  }
  const byDomain = Object.fromEntries(m.tiles.map((t) => [t.domain, t]));
  check(`${label}: a big number (at least 32px) for workouts and PRs`, byDomain.progress.size >= 32 && /^\d+$/.test(byDomain.progress.text) && /^\d+$/.test(byDomain.pr.text), JSON.stringify([byDomain.progress.text, byDomain.pr.text, byDomain.progress.size]));
  check(`${label}: no days together yet reads as a dash, never "0"`, /^—/.test(byDomain.violet.text) && !/\b0\b/.test(byDomain.violet.text), byDomain.violet.text);
  check(`${label}: the week card sits on the warm layer`, /gradient/.test(m.warm), m.warm.slice(0, 60));
  check(`${label}: no sideways scroll`, m.sw <= width + 1, String(m.sw));
  check(`${label}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}
await browser.close();
console.log(failed ? "\nhome-depth: FAILED" : "\nhome-depth: all checks passed");
process.exit(failed ? 1 : 0);
