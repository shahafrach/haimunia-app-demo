#!/usr/bin/env node
// "הבא בתור" on Home (BL-80), in a real Chromium, RTL, at 390 and 320. One card at a time, the
// most useful next step, two 44px buttons; either button retires it for the day, so it never
// nags twice; "יום מנוחה" is a state that survives a reload and can be undone.
//
// The clock is pinned to 15:00 on a Tuesday (Date only, timers run), so the afternoon rule is
// deterministic. The backend is the in-page mock (lib/mockCloud.mjs).
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const NOW = new Date("2026-12-08T15:00:00");
const ME = "11111111-1111-4111-8111-111111111111";
const F = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const tables = {
  profiles: [{ id: ME, handle: "member_me", display_name: "אני", emoji: "💪", recovery_verified_at: NOW.toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 3 }], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
const PR_ROW = { post_id: "pr-1", author_id: F, author_name: "דנה", author_emoji: "🦁", post_type: "POST_PR", title: "Back Squat", result_text: "", body: "", metadata: {}, occurred_on: "2026-12-08", published_at: new Date(NOW.getTime() - 3600e3).toISOString(), reaction_counts: {}, my_reactions: [] };

function rpcs() {
  const m = window.__mock;
  const ok = (d) => () => ({ data: d, error: null });
  m.onRpc("circle_feed", ok(window.__feed)); m.onRpc("circle_week", ok([])); m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([])); m.onRpc("mark_recovery_verified", ok(true));
}
async function open(browser, width, feed, { page: reuse } = {}) {
  const page = reuse || await browser.newPage({ viewport: { width, height: 844 } });
  const errors = reuse ? [] : await consoleErrorCollector(page);
  if (!reuse) {
    await page.clock.setFixedTime(NOW);
    await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false, email: "member_me@members.haimuniya.invalid" } });
    await page.addInitScript({ content: `window.__feed = ${JSON.stringify(feed)};` });
    await page.addInitScript({ content: `(${rpcs.toString()})();` });
  }
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  if (!reuse) {
    // History, last workout yesterday: today has nothing yet and the week is not full.
    await page.evaluate(async () => {
      const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
      let i = 0;
      for (const ago of [9, 6, 1]) { await window.dbPut({ id: "s-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 60 + i * 5, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
      await window.reloadFromDb();
    });
  }
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForSelector("[data-week-ring]", { timeout: 8000 });
  return { page, errors };
}
const cards = (page) => page.$$eval("[data-next-up]", (els) => els.map((e) => e.dataset.nextUp));
const buttons = (page, sel) => page.$$eval(sel + " button", (els) => els.map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.trim(), h: Math.round(r.height), w: Math.round(r.width), l: r.left, r: r.right }; }));

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend)`);
const browser = await chromium.launch();

for (const width of [390, 320]) {
  const { page, errors } = await open(browser, width, [PR_ROW]);
  await page.waitForSelector('[data-next-up="pr"]', { timeout: 8000 });
  check(`${width}: one card, the circle PR first`, JSON.stringify(await cards(page)) === '["pr"]', JSON.stringify(await cards(page)));
  const prText = await page.textContent('[data-next-up="pr"]');
  check(`${width}: it names who and the lift`, /דנה/.test(prText) && /Back Squat/.test(prText), prText.replace(/\s+/g, " ").trim());
  for (const b of await buttons(page, '[data-next-up="pr"]')) check(`${width}: "${b.t}" is a 44px target inside the screen`, b.h >= 44 && b.w >= 44 && b.l >= -1 && b.r <= width + 1, JSON.stringify(b));
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check(`${width}: no sideways scroll`, sw <= width + 1, String(sw));

  await page.click('[data-community-action="c-next-react"]');
  await page.waitForFunction(() => !document.querySelector('[data-next-up="pr"]'), null, { timeout: 5000 });
  check(`${width}: after the cheer the next card is the log question, still one card`, JSON.stringify(await cards(page)) === '["log"]', JSON.stringify(await cards(page)));
  const logBtns = await buttons(page, '[data-next-up="log"]');
  check(`${width}: "לרישום" and "יום מנוחה"`, logBtns.map((b) => b.t).join("|") === "לרישום|יום מנוחה", logBtns.map((b) => b.t).join("|"));
  for (const b of logBtns) check(`${width}: "${b.t}" is a 44px target`, b.h >= 44 && b.w >= 44 && b.l >= -1 && b.r <= width + 1, JSON.stringify(b));

  await page.click('[data-community-action="c-next-rest"]');
  await page.waitForSelector('[data-next-up="rest"]', { timeout: 5000 });
  check(`${width}: a rest day is a calm line, not a card`, JSON.stringify(await cards(page)) === '["rest"]' && /יום מנוחה/.test(await page.textContent('[data-next-up="rest"]')));
  const undo = (await buttons(page, '[data-next-up="rest"]'))[0];
  check(`${width}: its undo is a 44px target`, undo && undo.h >= 44 && undo.w >= 44, JSON.stringify(undo));

  await open(browser, width, [PR_ROW], { page });
  check(`${width}: after a reload the rest day holds and nothing nags again`, JSON.stringify(await cards(page)) === '["rest"]', JSON.stringify(await cards(page)));
  await page.click('[data-community-action="c-next-rest-undo"]');
  await page.waitForFunction(() => !document.querySelector('[data-next-up="rest"]'), null, { timeout: 5000 });
  check(`${width}: undoing the rest day does not bring back the question the same day`, (await cards(page)).length === 0, JSON.stringify(await cards(page)));
  check(`${width}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
  await page.close();
}
{ // "לרישום" opens the Log tab and retires the question for the day.
  const { page } = await open(browser, 390, []);
  await page.waitForSelector('[data-next-up="log"]', { timeout: 8000 });
  await page.click('[data-community-action="c-next-log"]');
  await page.waitForFunction(() => document.getElementById("tabAddBtn").classList.contains("active"), null, { timeout: 5000 });
  check("לרישום opens the Log tab", true);
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForSelector("[data-week-ring]");
  check("back on Home the question is gone for today", (await cards(page)).length === 0, JSON.stringify(await cards(page)));
  await page.close();
}
{ // CONTROL: in the morning, with nothing seen, there is no log question (the afternoon rule is real).
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.clock.setFixedTime(new Date("2026-12-08T08:00:00"));
  await open(browser, 390, [], { page: await (async () => { await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false } }); await page.addInitScript({ content: "window.__feed = [];" }); await page.addInitScript({ content: `(${rpcs.toString()})();` }); return page; })() });
  await page.evaluate(async () => { const d = new Date(); d.setDate(d.getDate() - 1); await window.dbPut({ id: "m-1", ts: Date.now() - 86400000, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 60, reps: 5, sets: 1, date: d.toISOString().slice(0, 10), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" }); await window.reloadFromDb(); window.switchAppTab("home"); });
  await page.waitForSelector("[data-week-ring]");
  check("CONTROL: at 08:00 there is no log question", (await cards(page)).length === 0, JSON.stringify(await cards(page)));
  await page.close();
}
await browser.close();
console.log(failed ? "\nhome-next-up: FAILED" : "\nhome-next-up: all checks passed");
process.exit(failed ? 1 : 0);
