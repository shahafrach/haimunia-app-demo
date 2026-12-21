#!/usr/bin/env node
// BL-121: anyone signed up may create a circle, in a real Chromium, RTL, at 390x844.
// 1. Signed out: Home's "יצירת מעגל" starts sign-up with no invite step and no code, and the
//    sign-up ends on the create-circle sheet; the circle is created.
// 2. A signed-up member in no circle, with no founder code: the no-circle card offers
//    "יצירת מעגל", which opens the sheet; the join field stays for invites.
// The backend is the in-page mock (lib/mockCloud.mjs); nothing here reaches a real project.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal, passRecoveryCode } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const VIEWPORT = { width: 390, height: 844 };
const ME = "11111111-1111-4111-8111-111111111111";
const NEW_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function seed(over) {
  return Object.assign({
    profiles: [], circle_members: [],
    member_targets: [], circle_targets: [], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
    notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
  }, over || {});
}

function rpcs() {
  const m = window.__mock;
  const ok = (data) => () => ({ data: data === undefined ? null : data, error: null });
  m.onRpc("circle_feed", ok([]));
  m.onRpc("circle_week", ok([]));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([]));
  m.onRpc("mark_recovery_verified", (args, ctx) => {
    const p = m.db.profiles.find((x) => x.id === ctx.currentUser.id);
    if (p) p.recovery_verified_at = new Date().toISOString();
    return { data: true, error: null };
  });
  m.onRpc("create_circle", (args, ctx) => {
    const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    m.db.circle_members.push({ club_id: id, user_id: ctx.currentUser.id, role: "owner", joined_at: "2026-12-15T00:00:00Z", share_defaults: {},
      clubs: { id, name: args.p_name, type: args.p_type, emoji: args.p_emoji || "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ctx.currentUser.id } });
    return { data: id, error: null };
  });
}

async function newPage(browser, tables, user) {
  const page = await browser.newPage({ viewport: VIEWPORT });
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, user ? { user } : {});
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  return { page, errors };
}
const calls = (page, name) => page.evaluate((n) => window.__mock.rpcCalls.filter((c) => c.name === n).map((c) => c.args), name);
const sheetBox = (page) => page.evaluate(() => {
  const r = document.querySelector('[data-cloud-dialog="circleSheet"] .modal-sheet').getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth };
});
const fits = (s) => s.top >= 0 && s.bottom <= s.vh + 1 && s.left >= -1 && s.right <= s.vw + 1;

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend — see lib/mockCloud.mjs)`);
const browser = await chromium.launch();

// 1. Signed out: Home "יצירת מעגל" -> sign-up -> the create sheet -> a circle.
{
  const { page, errors } = await newPage(browser, seed(), null);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  // BL-150 (solo first): no circles card on Home; Me's one circles row opens the circles screen.
  await page.evaluate(() => window.switchAppTab("home"));
  check("home: no circles card and two tabs", await page.evaluate(() => !document.querySelector('[data-home-circles="none"]') && [...document.querySelectorAll("#bottomTabBar .tabbtn")].filter((b) => !b.hidden).length === 2));
  await page.click("#meAvatarBtn");
  await page.waitForSelector('[data-me-circles="1"]', { state: "visible", timeout: 8000 });
  await page.click('[data-me-circles="1"]');
  const create = '#content [data-community-action="c-create-open"]';
  await page.waitForSelector(create, { state: "visible", timeout: 8000 });
  const b = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { h: r.height, left: r.left, right: r.right }; }, create);
  check("circles: the create button is on screen", b.left >= -1 && b.right <= VIEWPORT.width + 1, JSON.stringify(b));
  await page.click(create);
  await page.waitForSelector("#communityCredentials", { timeout: 10000 });
  check("signup: no invite step and no code were asked for", (await page.$("#circleJoin")) === null && (await page.$("#communityInviteCode")) === null);
  check("signup: nothing was redeemed", (await calls(page, "redeem_invite_code")).length === 0);
  await page.fill('#communityCredentials input[name="username"]', "tamar_open");
  await page.fill('#communityCredentials input[name="password"]', "Abcdefgh12");
  await page.click('#communityCredentials button[type="submit"]');
  await passRecoveryCode(page);
  await page.waitForSelector("#communityProfile", { timeout: 10000 });
  await page.fill('#communityProfile input[name="displayName"]', "תמר");
  await page.click('#communityProfile button[type="submit"]');
  await page.waitForSelector("#circleCreate", { timeout: 10000 });
  check("signup: it ends on the create-circle sheet", true);
  check("sheet: it fits the phone", fits(await sheetBox(page)));
  await page.fill('#circleCreate input[name="name"]', "המעגל של תמר");
  await page.click('#circleCreate button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector("#circleCreate"), null, { timeout: 8000 });
  const made = await calls(page, "create_circle");
  check("the circle was created, with no code", made.length === 1 && made[0].p_name === "המעגל של תמר", JSON.stringify(made));
  await page.waitForFunction(() => !document.getElementById("tabCommunityBtn").hidden, null, { timeout: 8000 }).catch(() => {});
  check("with a circle, the מעגלים tab appears", await page.evaluate(() => !document.getElementById("tabCommunityBtn").hidden));
  const l = await page.evaluate(() => ({ dir: getComputedStyle(document.documentElement).direction, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  check("right-to-left, no sideways scroll", l.dir === "rtl" && l.sw <= l.cw + 1, JSON.stringify(l));
  check("no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// 2. Signed up, in no circle, no founder code: the card offers create; the join field stays.
{
  const verified = new Date().toISOString();
  const { page, errors } = await newPage(browser, seed({ profiles: [{ id: ME, handle: "me", display_name: "אני", emoji: "💪", recovery_verified_at: verified }] }),
    { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.evaluate(() => window.switchAppTab("community"));
  const btn = '[data-circles-empty="1"] [data-community-action="c-create-open"]';
  await page.waitForSelector(btn, { timeout: 8000 });
  check("no circle: the join field is still there", (await page.$('[data-circles-empty="1"] #circleJoin')) !== null);
  check("no circle: no founder code is asked for", (await page.$('[data-circles-empty="1"] #communityInviteCode')) === null);
  const h = await page.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().height, btn);
  check("no circle: create is a 44px tap target", h >= 44, String(h));
  await page.click(btn);
  await page.waitForSelector("#circleCreate", { timeout: 5000 });
  check("no circle: create opens the sheet", fits(await sheetBox(page)));
  await page.fill('#circleCreate input[name="name"]', "שנינו");
  await page.click('#circleCreate button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector("#circleCreate"), null, { timeout: 8000 });
  check("no circle: the circle was created", (await calls(page, "create_circle")).length === 1);
  check("no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

await browser.close();
await target.close();
console.log(failed ? "\nFAILED" : "\nAll checks passed");
process.exit(failed ? 1 : 0);
