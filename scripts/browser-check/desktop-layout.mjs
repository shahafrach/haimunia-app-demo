#!/usr/bin/env node
// BL-127: the desktop layout in a real Chromium. At 1440x900 and 1024x768, light and dark, signed
// in with a circle and a week of training: the tabs are a side rail on the start side (right in
// RTL) with Me, the bottom tab bar is not displayed, every tab shows its two parts side by side
// (היום, יומן ימים and שיאים with a lift open, מעגלים, Me's index and page), nothing scrolls
// sideways, and the app opens on the S4 Home, not the old log. At 390x844 the phone is unchanged:
// the bottom tab bar shows, the rail does not, the parts stack.
// SHOTS_DIR=<dir> also writes a screenshot of every screen (the PR's collage is built from them).
//
// The backend is the in-page mock (lib/mockCloud.mjs); nothing here reaches a real project.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal, switchTab } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";
import { checkNow, localDaysAgo, pageOptions, pinClock } from "./lib/clock.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const SHOTS = process.env.SHOTS_DIR || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ME = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VERIFIED = checkNow().toISOString();
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const tables = {
  profiles: [{ id: ME, handle: "member_me", display_name: "שחר", emoji: "💪", recovery_verified_at: VERIFIED }, { id: "f", handle: "dana", display_name: "דנה", emoji: "🦁", recovery_verified_at: VERIFIED }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club }, { club_id: A, user_id: "f", role: "member", joined_at: "2026-10-02T00:00:00Z", share_defaults: {}, clubs: club }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 3 }], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
const FEED = [1, 2, 3, 4].map((n) => ({ post_id: "p" + n, author_id: "f", author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "אימון " + n, result_text: "", body: "", metadata: {}, occurred_on: localDaysAgo(5 - n), published_at: localDaysAgo(5 - n) + "T10:00:00Z", reaction_counts: {}, my_reactions: [] }));
function rpcs() {
  const m = window.__mock;
  const ok = (data) => () => ({ data, error: null });
  m.onRpc("circle_feed", ok(window.__feed));
  m.onRpc("circle_week", ok([]));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([]));
  m.onRpc("mark_recovery_verified", ok(true));
}

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend)`);
const browser = await chromium.launch();

async function open(viewport, theme) {
  const page = await browser.newPage(pageOptions({ viewport }));
  await pinClock(page);
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" } });
  await page.addInitScript({ content: `try { localStorage.setItem("haimunia-demo:theme", ${JSON.stringify(theme)}); } catch (e) {} window.__feed = ${JSON.stringify(FEED)};` });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.evaluate(async () => {
    // BL-131: the LOCAL day, as the app reads "today" (toISOString gave the UTC day, yesterday from 00:00 to 02:00 in Jerusalem).
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return window.localISODate(d); };
    const rows = [["back-squat", 60, 14], ["back-squat", 65, 7], ["deadlift", 100, 5], ["back-squat", 70, 2], ["deadlift", 110, 0], ["back-squat", 72.5, 0]];
    let i = 0;
    for (const [ex, weight, ago] of rows) {
      await window.dbPut({ id: "seed-" + i, ts: Date.now() - (10 - i) * 1000 - ago * 86400000, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
      i++;
    }
    await window.reloadFromDb();
    window.switchAppTab("home");
  });
  await page.waitForSelector("[data-week-ring]", { timeout: 8000 });
  return { page, errors };
}
const rect = (page, sel) => page.evaluate((s) => {
  const el = Array.from(document.querySelectorAll(s)).find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
}, sel);
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
async function shot(page, name) {
  if (!SHOTS) return;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
// Two parts side by side: both drawn, the first (a) on the start side (right in RTL), no overlap.
async function sideBySide(page, label, a, b) {
  const ra = await rect(page, a), rb = await rect(page, b);
  check(`${label}: two columns, the first on the right`, !!(ra && rb && ra.w > 200 && rb.w > 200 && rb.r <= ra.l + 1), JSON.stringify({ a: ra, b: rb }));
}
async function goRail(page, id) {
  await page.click(`#sideRail [data-rail="${id}"]`);
  await page.waitForTimeout(150);
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  for (const theme of ["light", "dark"]) {
    const tag = `${viewport.width}-${theme}`;
    const label = `${viewport.width}x${viewport.height} ${theme}`;
    const { page, errors } = await open(viewport, theme);
    check(`${label}: the app opens on the S4 Home (BL-127), not the old log`, await page.evaluate(() => window.haimuniaActiveTab === "home" && !document.getElementById("pageTitle-add")));
    const rail = await rect(page, "#sideRail");
    check(`${label}: the side rail is drawn on the right (start side in RTL), full height`, !!(rail && rail.r >= viewport.width - 1 && rail.w >= 80 && rail.w <= 140 && rail.h >= viewport.height - 1), JSON.stringify(rail));
    const btns = await page.$$eval("#sideRail .rail-btn", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { tab: e.dataset.rail, h: r.height, w: r.width }; }));
    check(`${label}: the rail holds the three tabs and Me, each a 44px target`, btns.map((x) => x.tab).join(",") === "home,journal,community,me" && btns.every((x) => x.h >= 44 && x.w >= 44), JSON.stringify(btns));
    check(`${label}: the bottom tab bar is not displayed`, await page.evaluate(() => { const b = document.getElementById("bottomTabBar"); return !b.getClientRects().length; }));
    check(`${label}: the header avatar steps aside for the rail's Me`, await page.evaluate(() => !document.getElementById("meAvatarBtn").getClientRects().length));
    // היום
    await sideBySide(page, `${label} היום`, ".dk-split--home > .dk-col--a", ".dk-split--home > .dk-col--b");
    check(`${label} היום: today's entries sit in the second column`, await page.evaluate(() => !!document.querySelector(".dk-split--home > .dk-col--b [data-home-today-row]")));
    check(`${label} היום: no sideways scroll`, await noSideScroll(page));
    await shot(page, `${tag}-1-today`);
    // יומן: ימים
    await goRail(page, "journal");
    await page.waitForSelector(".dk-split--calendar", { timeout: 5000 });
    await sideBySide(page, `${label} יומן ימים`, ".dk-split--calendar > .dk-col--a", ".dk-split--calendar > .dk-col--b");
    check(`${label} יומן ימים: no sideways scroll`, await noSideScroll(page));
    await shot(page, `${tag}-2-journal`);
    // יומן: שיאים, with a lift open beside the list
    await page.click('.journal-seg [data-tab="history"]');
    await page.waitForSelector(".records .li", { timeout: 5000 });
    await page.click('.records .li[data-id="back-squat"]');
    await page.waitForSelector("#liftPageArea .phead", { timeout: 5000 });
    await sideBySide(page, `${label} יומן שיאים`, ".dk-split--records > .dk-col--a", ".dk-split--records > .dk-col--b");
    check(`${label} יומן שיאים: the list stays, the open lift marked`, await page.evaluate(() => document.querySelectorAll(".records .li").length >= 2 && document.querySelector('.records .li[aria-current="true"]')?.dataset.id === "back-squat"));
    check(`${label} יומן שיאים: no sideways scroll`, await noSideScroll(page));
    await shot(page, `${tag}-3-records`);
    // מעגלים
    await goRail(page, "community");
    await page.waitForSelector(".dk-split--circle", { timeout: 8000 });
    await sideBySide(page, `${label} מעגלים`, ".dk-split--circle > .dk-col--a", ".dk-split--circle > .dk-col--b");
    check(`${label} מעגלים: the week first, the feed second`, await page.evaluate(() => !!document.querySelector(".dk-split--circle > .dk-col--a .c4-ours") && !!document.querySelector(".dk-split--circle > .dk-col--b .c4-feed")));
    check(`${label} מעגלים: no sideways scroll`, await noSideScroll(page));
    await shot(page, `${tag}-4-circles`);
    // Me: the index beside the open page
    await goRail(page, "me");
    await page.waitForSelector("#meAppGroups [data-me-page]:not([hidden])", { timeout: 8000 });
    await sideBySide(page, `${label} Me`, "#meAppGroups .me-index", "#meAppGroups [data-me-page]:not([hidden])");
    await page.click('#meAppGroups .me-index [data-page="display"]');
    check(`${label} Me: a row opens its page beside the index, marked`, await page.evaluate(() => !document.getElementById("mePage-display").hidden && !document.querySelector("[data-me-index]").hidden && document.querySelector('.me-index [data-page="display"]').getAttribute("aria-current") === "true"));
    const line = await page.evaluate(() => { const p = document.querySelector("#mePage-display"); return p ? p.getBoundingClientRect().width / parseFloat(getComputedStyle(p).fontSize) : 0; });
    check(`${label} Me: the page keeps a readable measure (<= ~75ch)`, line > 0 && line <= 75 * 0.62 + 4, `${line.toFixed(1)}em`);
    check(`${label} Me: no sideways scroll`, await noSideScroll(page));
    await shot(page, `${tag}-5-me`);
    // A sheet is a centered dialog.
    await page.evaluate(() => window.openSupport());
    await page.waitForFunction(() => document.getElementById("supportOverlay")?.classList.contains("open"), { timeout: 5000 });
    const sheet = await rect(page, "#supportOverlay .modal-sheet");
    const mid = sheet ? (sheet.l + sheet.r) / 2 : 0;
    check(`${label}: a sheet is a centered dialog with a max width`, !!(sheet && sheet.w <= 600 && Math.abs(mid - viewport.width / 2) <= 2 && sheet.t + sheet.h < viewport.height - 8), JSON.stringify(sheet));
    if (theme === "light" && viewport.width === 1440) await shot(page, `${tag}-6-dialog`);
    await page.evaluate(() => window.closeSupport && window.closeSupport());
    // Keyboard: the rail comes first in the tab order, before the screen.
    check(`${label}: keyboard order starts at the rail`, await page.evaluate(() => {
      const all = Array.from(document.querySelectorAll("#app button, #app a[href], #app input")).filter((e) => e.getClientRects().length);
      return all.length > 0 && !!all[0].closest("#sideRail");
    }));
    check(`${label}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 300));
    await page.close();
  }
}

// The phone is unchanged: the bottom tab bar, no rail, the parts stacked.
for (const theme of ["light", "dark"]) {
  const viewport = { width: 390, height: 844 };
  const label = `390x844 ${theme}`;
  const { page, errors } = await open(viewport, theme);
  check(`${label}: the bottom tab bar is visible`, await page.evaluate(() => { const r = document.getElementById("bottomTabBar").getBoundingClientRect(); return r.height >= 56 && r.bottom >= innerHeight - 1; }));
  check(`${label}: no side rail`, await page.evaluate(() => !document.getElementById("sideRail").getClientRects().length && !document.documentElement.hasAttribute("data-layout")));
  check(`${label}: Home's parts stack in one column`, await page.evaluate(() => getComputedStyle(document.querySelector(".dk-split--home")).display === "contents"));
  check(`${label}: no sideways scroll`, await noSideScroll(page));
  await shot(page, `390-${theme}-1-today`);
  await switchTab(page, "tabCommunityBtn");
  await page.waitForSelector(".dk-split--circle", { timeout: 8000 });
  await shot(page, `390-${theme}-4-circles`);
  check(`${label}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 300));
  await page.close();
}
await browser.close();
console.log(failed ? "\ndesktop-layout: FAILED" : "\ndesktop-layout: all checks passed");
process.exit(failed ? 1 : 0);
