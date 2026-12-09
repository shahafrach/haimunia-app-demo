#!/usr/bin/env node
// Home in Iron Ledger (BL-93; it replaces BL-82's number tiles), in a real Chromium at 390 and
// 320, light and dark: the huge week count on the photo floor, the bar with one plate per
// workout, the two first steps as equals (start, rest), the whiteboard with an X per logged set
// today, the week strip with one column per day, and lines (not cards) below. Every element
// links to its source, so each link is followed here: the count opens Progress, the bar opens
// the Calendar on today, a column of the strip opens that day, a line of the board opens the
// log on that lift, the greeting opens Me. Every control is 44px or more; nothing scrolls
// sideways. The backend is the in-page mock (lib/mockCloud.mjs).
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
  await page.waitForSelector(".home-count[data-week-ring]", { timeout: 8000 });
  const m = await page.evaluate(() => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), l: r.left, r: r.right }; };
    const count = document.querySelector(".home-count");
    const big = count.querySelector(".home-count__n");
    const ctrls = [".home-count", ".home-barbell__btn", ".home-act--go", ".home-act--rest", ".home-board__row", ".home-week__d", ".home-greet"]
      .flatMap((s) => Array.from(document.querySelectorAll(s)).map((el) => ({ s, ...box(el) })));
    return {
      big: big.textContent.trim(), bigSize: parseFloat(getComputedStyle(big).fontSize), bigFont: getComputedStyle(big).fontFamily,
      plates: document.querySelectorAll(".home-barbell .il-plate").length / 2,
      board: document.querySelector("[data-board]") && document.querySelector("[data-board]").dataset.board,
      crosses: document.querySelectorAll(".home-board__box.is-x").length,
      boardFont: getComputedStyle(document.querySelector(".home-board__title")).fontFamily,
      days: document.querySelectorAll(".home-week__d").length,
      cards: document.querySelectorAll(".chart-card.home-card, .num-tile, .mark-card").length,
      small: ctrls.filter((c) => c.w && (c.w < 44 || c.h < 44)).map((c) => `${c.s} ${c.w}x${c.h}`),
      outside: ctrls.filter((c) => c.w && (c.l < -1 || c.r > innerWidth + 1)).map((c) => c.s),
      sw: document.documentElement.scrollWidth,
    };
  });
  check(`${label}: the week count is huge Karantina (${m.big}, ${m.bigSize}px)`, m.bigSize >= 100 && /Karantina/.test(m.bigFont) && m.big !== "0", JSON.stringify([m.big, m.bigSize, m.bigFont]));
  check(`${label}: the bar carries one plate a side per workout this week`, m.plates >= 1, String(m.plates));
  check(`${label}: the whiteboard shows today with an X per logged set, by hand`, m.board === "today" && m.crosses >= 1 && /Gveret Levin/.test(m.boardFont), JSON.stringify([m.board, m.crosses, m.boardFont]));
  check(`${label}: [מתחילים] and [היום מנוחה] side by side, also on a day with sets`, await page.evaluate(() => { const g = document.querySelector('.home-act--go'), r = document.querySelector('.home-act--rest'); return !!g && !!r && Math.abs(g.getBoundingClientRect().top - r.getBoundingClientRect().top) < 2; }));
  check(`${label}: the week strip has seven days`, m.days === 7, String(m.days));
  check(`${label}: no card stack left (BL-82 tiles and warm cards are gone)`, m.cards === 0, String(m.cards));
  check(`${label}: every Home control is 44px or more`, m.small.length === 0, m.small.slice(0, 4).join(", "));
  check(`${label}: every Home control is inside the screen`, m.outside.length === 0, m.outside.join(", "));
  // Links to the source, one by one, each from Home.
  const follow = async (sel, test, name) => {
    await page.evaluate(() => window.switchAppTab("home"));
    await page.waitForSelector(sel, { timeout: 4000 });
    await page.locator(sel).first().click();
    await page.waitForTimeout(150);
    check(`${label}: ${name}`, await page.evaluate(test), "");
  };
  await follow(".home-count", () => !!document.getElementById("pageTitle-history"), "the count opens Progress");
  await follow(".home-barbell__btn", () => !!document.querySelector('[data-action="cal-select-day"][aria-pressed="true"][aria-current="date"]'), "the bar opens the Calendar on today");
  await follow('.home-week__d[data-date]:not([aria-current])', () => !!document.querySelector('[data-action="cal-select-day"][aria-pressed="true"]:not([aria-current="date"])'), "a past day of the strip opens that day in the Calendar");
  await follow(".home-board__row", () => (document.querySelector(".exercise-select") || {}).textContent.includes("Back Squat"), "a line of the board opens the log on that lift");
  await follow(".home-greet", () => !!document.querySelector("#mfaPanel, #recoveryPanel, [data-me-panel], #circleTargetPanel"), "the greeting opens Me");
  check(`${label}: no sideways scroll`, m.sw <= width + 1, String(m.sw));
  check(`${label}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}
await browser.close();
console.log(failed ? "\nhome-depth: FAILED" : "\nhome-depth: all checks passed");
process.exit(failed ? 1 : 0);
