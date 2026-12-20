#!/usr/bin/env node
// WP-E (iOS audit I-20, I-21, I-22): the circle screen against an iOS bar, in a real browser on the
// in-page mock backend. A post's long-press menu (a touch hold, then the keyboard way in: Shift+F10,
// arrows, Escape back to the row), the reaction that answers at once and whose second tap is its undo,
// pull to refresh, the invite in two taps from the tab bar, and the signed-out empty state with one
// line and one primary. BROWSER=webkit runs it in WebKit (CI); Chromium by default.
// SHOTS=<dir> writes screenshots of the circle screen and the open menu.
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { switchTab, consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";
import { localDaysAgo } from "./lib/clock.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const SHOTS = process.env.SHOTS || "";
const VERIFIED = new Date().toISOString();
const TODAY = localDaysAgo(0);
const club = { id: "club-1", name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null };
const member = (user_id, role, name, emoji) => ({ club_id: "club-1", user_id, role, joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club, profiles: { display_name: name, emoji } });
const seedTables = {
  profiles: [
    { id: "u1", handle: "dana", display_name: "דנה", emoji: "🔥", is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true, show_attendance: true, allow_mentions: true, allow_follows: true },
    { id: "u2", handle: "noam", display_name: "נועם", emoji: "🦁", is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true, show_attendance: true, allow_mentions: true, allow_follows: true },
  ],
  invite_redemptions: ["u1", "u2"].map((id) => ({ user_id: id, invite_id: "inv-1", role: "member", redeemed_at: VERIFIED })),
  clubs: [club],
  circle_members: [member("u1", "owner", "דנה", "🔥"), member("u2", "member", "נועם", "🦁")],
  blocks: [], reactions: [], notifications: [], notification_preferences: [], analytics_events: [],
};
const FEED = [{ post_id: "p1", post_type: "POST_WORKOUT", author_id: "u2", author_name: "נועם", author_emoji: "🦁", title: "Fran", occurred_on: TODAY, published_at: VERIFIED, reaction_counts: {}, my_reactions: [], metadata: { workout_name: "Fran", result_text: "7:42" } }];

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"}, mocked backend)`);
const browser = await engine.launch();

async function openCircle(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 393, height: 852 }, hasTouch: true, isMobile: engine === chromium, colorScheme: opts.dark ? "dark" : "light", deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, seedTables, opts.signedOut ? {} : { user: { id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" } });
  await page.addInitScript((feed) => {
    const wait = () => {
      if (!window.__mock) return setTimeout(wait, 5);
      window.__mock.onRpc("circle_feed", () => ({ data: JSON.parse(JSON.stringify(feed)), error: null }));
      window.__mock.onRpc("circle_week", () => ({ data: [], error: null }));
      window.__mock.onRpc("create_circle_invite_with_code", () => ({ data: { token: "t".repeat(43), code: "ABCD2345" }, error: null }));
      window.__shared = [];
      navigator.share = (d) => { window.__shared.push(d); return Promise.resolve(); };
    };
    wait();
  }, FEED);
  if (opts.textScale) await page.addInitScript((s) => { document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = s; }); }, opts.textScale);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await switchTab(page, "tabCommunityBtn");
  return { ctx, page, errors };
}

// ---- 1. the circle: feed, menu, reactions, refresh, invite ----------------------------------------
{
  const { ctx, page, errors } = await openCircle();
  await page.waitForSelector('.c4-feed [data-post-id="p1"]', { timeout: 10000 });
  await page.waitForFunction(() => !!window.EntryMenu, null, { timeout: 10000 });
  check("the long-press module loads after the first screen", true);

  // Invite: one tap on the tab bar (done), one on "הזמנה": the code was made while the screen was shown.
  await page.waitForFunction(() => !!document.querySelector('[data-community-action="c-invite-quick"]'), null, { timeout: 5000 });
  await page.waitForTimeout(300);
  await page.click('[data-community-action="c-invite-quick"]');
  const shared = await page.waitForFunction(() => window.__shared.length > 0 && window.__shared[0].url, null, { timeout: 5000 }).then((h) => h.jsonValue(), () => "");
  check("invite in 2 taps: מעגלים, then הזמנה opens the share sheet with the link", /#j=ABCD2345|ABCD2345/.test(String(shared)), String(shared));

  // A touch hold on the post opens the menu, with the post as its preview.
  const head = page.locator('#content [data-post-id="p1"] .post-head');
  const box = await head.boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await head.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, clientX: at.x, clientY: at.y });
  await page.waitForTimeout(600);
  await head.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true, clientX: at.x, clientY: at.y });
  const menu = await page.waitForSelector('[data-entry-menu="post"]', { timeout: 3000 }).then(() => true, () => false);
  check("a 450 ms touch hold on a post opens its menu", menu);
  const m = await page.evaluate(() => {
    const root = document.querySelector("[data-entry-menu]");
    if (!root) return null;
    const panel = root.querySelector(".em__panel").getBoundingClientRect();
    return {
      preview: !!root.querySelector('.em__preview [data-post-id="p1"]'),
      items: [...root.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent),
      reactions: root.querySelectorAll(".em__emoji").length,
      focus: document.activeElement && document.activeElement.getAttribute("role"),
      inside: panel.top >= 0 && panel.bottom <= innerHeight && panel.left >= 0 && panel.right <= innerWidth,
      modal: root.querySelector('[role="dialog"]').getAttribute("aria-modal"),
    };
  });
  check("the menu lifts the post as its preview", !!(m && m.preview));
  check("its actions are the post's own (block, for a friend's post)", !!(m && m.items.join() === "חסימת החבר/ה"), m && m.items.join());
  check("and the three reactions above it", !!(m && m.reactions === 3));
  check("focus is on the first action, the dialog is modal", !!(m && m.focus === "menuitem" && m.modal === "true"));
  check("the menu stays inside the screen", !!(m && m.inside));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/menu-390.png` });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-entry-menu].is-open"), null, { timeout: 2000 });
  const back = await page.evaluate(() => document.activeElement && document.activeElement.id);
  check("Escape closes it and focus goes back to the post's ⋯", back === "postMenuBtn-p1", back);
  check("the finger's lift did not open anything else", !(await page.$(".post-menu")));
  // A tap right after the menu closed is a tap: only the opening finger's lift is swallowed.
  const quick = '#content [data-post-id="p1"] [data-community-action="react"]';
  await page.locator(quick).first().click();
  const flipped = await page.waitForFunction((q) => document.querySelector(q).getAttribute("aria-pressed") === "true", quick, { timeout: 1000 }).then(() => true, () => false);
  check("a tap right after closing the menu still reacts", flipped);
  await page.locator(quick).first().click();
  await page.waitForTimeout(600);

  // Keyboard way in: Shift+F10 on the focused ⋯ opens the same menu.
  await page.focus("#postMenuBtn-p1");
  await page.keyboard.press("Shift+F10");
  const kb = await page.waitForSelector("[data-entry-menu].is-open", { timeout: 2000 }).then(() => true, () => false);
  check("Shift+F10 on a post opens the same menu", kb);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);

  // A reaction answers at once; a second tap while the first is in flight is its undo.
  const pill = '#content [data-post-id="p1"] [data-community-action="react"]';
  const t0 = Date.now();
  await page.locator(pill).first().click();
  const fast = await page.waitForFunction((s) => document.querySelector(s).getAttribute("aria-pressed") === "true", pill, { timeout: 1000, polling: 10 }).then(() => Date.now() - t0, () => -1);
  check("a reaction is pressed at once (optimistic)", fast >= 0 && fast < 400, `${fast} ms including the click`);
  await page.locator(pill).first().click();
  await page.waitForTimeout(600);
  const after = await page.evaluate((s) => ({ pressed: document.querySelector(s).getAttribute("aria-pressed"), calls: window.__mock.callsTo("toggle_reaction").length, rows: window.__mock.db.reactions.length }), pill);
  check("the second tap undoes it, and the server ends where the member did", after.pressed === "false" && after.rows === 0, JSON.stringify(after));

  // Pull to refresh: a pull past 64 px at the top reads the feed again.
  const before = await page.evaluate(() => window.__mock.callsTo("circle_feed").length);
  await page.evaluate(() => window.scrollTo(0, 0));
  if (engine === chromium) {
    const cdp = await ctx.newCDPSession(page);
    const tp = (y) => [{ x: 200, y }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(200) });
    for (let y = 220; y <= 420; y += 20) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(y) });
    const ring = await page.evaluate(() => { const r = document.querySelector(".c4-ptr"); return r && r.classList.contains("is-on") && getComputedStyle(r).visibility; });
    check("the ring shows while pulling", ring === "visible", String(ring));
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(700);
    const nowCalls = await page.evaluate(() => window.__mock.callsTo("circle_feed").length);
    check("pull to refresh reads the feed again", nowCalls > before, `${before} -> ${nowCalls}`);
  } else {
    console.log("SKIP  pull to refresh: touch events are driven through CDP, Chromium only");
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/circle-390-light.png`, fullPage: false });
  check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

// ---- 2. the member long-press, in the gear sheet ------------------------------------------------
{
  const { ctx, page } = await openCircle({ dark: true });
  await page.waitForSelector('[data-community-action="c-gear-open"]', { timeout: 10000 });
  await page.waitForFunction(() => !!window.EntryMenu, null, { timeout: 10000 });
  if (SHOTS) { await page.waitForSelector('.c4-feed [data-post-id="p1"]'); await page.screenshot({ path: `${SHOTS}/circle-390-dark.png` }); }
  await page.click('[data-community-action="c-gear-open"]');
  const row = page.locator('[data-member="u2"]');
  await row.waitFor({ timeout: 5000 });
  await row.click({ button: "right" });
  const items = await page.waitForSelector('[data-entry-menu="member"]', { timeout: 3000 }).then(() => page.$$eval('[data-entry-menu] [role="menuitem"]', (b) => b.map((x) => x.textContent)), () => []);
  check("a member row has the same menu (owner: remove)", items.join() === "הסרה מהמעגל", items.join());
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/member-menu-390-dark.png` });
  await ctx.close();
}

// ---- 3. signed out: one line, one primary --------------------------------------------------------
{
  const { ctx, page } = await openCircle({ signedOut: true });
  await page.waitForSelector('[data-community-action="start-signup"]', { timeout: 20000 });
  const s = await page.evaluate(() => {
    const card = document.querySelector("[data-gate-pitch]");
    return { lines: card.querySelectorAll(":scope > p").length, primary: document.querySelectorAll("#content .save-btn").length, label: document.querySelector("#content .save-btn").textContent.trim(), week: !!document.querySelector('[data-circle-week="mine"]') };
  });
  check("signed out: one line, one primary (יש לי קוד), no second week card", s.lines === 1 && s.primary === 1 && s.label === "יש לי קוד" && !s.week, JSON.stringify(s));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/signed-out-390.png` });
  await ctx.close();
}

// ---- 4. 320 at 200% text and 1440: nothing off screen --------------------------------------------
for (const v of [{ viewport: { width: 320, height: 640 }, textScale: "200%", tag: "320-200" }, { viewport: { width: 1440, height: 900 }, tag: "1440" }]) {
  const { ctx, page } = await openCircle(v);
  await page.waitForSelector('.c4-feed [data-post-id="p1"]', { timeout: 10000 });
  const off = await page.evaluate(() => [...document.querySelectorAll(".c4-head button, .c4-sub button, .c4-feed button")].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); }).length);
  check(`${v.tag}: the head and feed controls stay on screen`, off === 0, `${off} off screen`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/circle-${v.tag}.png` });
  await ctx.close();
}

await browser.close();
if (failed) { console.log("\nFAILED"); process.exit(1); }
console.log("\nALL PASS");
process.exit(0);
