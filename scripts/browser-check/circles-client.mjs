#!/usr/bin/env node
// The circles client in a real Chromium, in RTL, at phone width (390x844): join
// through an invite link, create a circle, log and share a workout, react, and
// the week view. The node suite (test/circles-*.test.mjs) proves the logic in
// jsdom; this proves what jsdom cannot see - that the sheets fit a phone, that
// every control is a real tap target, that the two weeks of a couple sit side
// by side in the right reading order, and that the page never scrolls sideways.
//
// ONE SCRIPT, TEN SECTIONS (six to nine are the sharing pipeline, ten the late and offline invite QR), and deliberately not nine scripts:
// scripts/browser-check/ is enumerated from disk by run-all.mjs (CLAUDE.md,
// "Parallel work"), so every file added here is a merge hazard for every other
// open branch.
//
// The backend is the in-page mock (lib/mockCloud.mjs); nothing here can reach a
// real project. The Circles RPCs are stood in for with small handlers below.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { switchTab, consoleErrorCollector, dismissWelcomeModal, dismissFirstLogArrival, selectMovement, passRecoveryCode } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const VIEWPORT = { width: 390, height: 844 };
const VERIFIED = new Date().toISOString();
const ME = "11111111-1111-4111-8111-111111111111";
const DANA = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN = "ab".repeat(32);

function club(over) {
  return Object.assign({ id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME }, over);
}
function membership(clubOver, over) {
  const c = club(clubOver);
  return Object.assign({ club_id: c.id, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: c }, over);
}
function seed(over) {
  return Object.assign({
    profiles: [
      { id: ME, handle: "member_me", display_name: "אני", emoji: "💪", recovery_verified_at: VERIFIED },
      { id: DANA, handle: "dana_k", display_name: "דנה", emoji: "🦁", recovery_verified_at: VERIFIED },
    ],
    // A circle with a friend in it (BL-116: alone, the screen is the invite instead of the shared week).
    circle_members: [membership(), membership({}, { user_id: DANA, role: "member", joined_at: "2026-10-02T00:00:00Z" })],
    member_targets: [], circle_targets: [], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
    notifications: [], notification_preferences: [], analytics_events: [],
  }, over || {});
}

// Stand-ins for the Circles RPCs, registered in the page before the app boots.
// They take the same arguments rpcs.md lists and answer with the same shapes.
function circleRpcs() {
  return () => {
    const m = window.__mock;
    const ok = (data) => () => ({ data: data === undefined ? null : data, error: null });
    m.onRpc("circle_feed", () => ({ data: window.__feed || [], error: null }));
    m.onRpc("circle_week", () => ({ data: window.__week || [], error: null }));
    for (const n of ["toggle_reaction", "mark_recovery_verified"]) m.onRpc(n, ok(true));
    for (const n of ["set_weekly_target", "set_pause", "set_share_defaults", "update_circle", "leave_circle", "remove_member", "post_delete"]) m.onRpc(n, ok(null));
    m.onRpc("notif_unread_count", ok(0));
    m.onRpc("post_training_partners_for", ok([]));
    m.onRpc("create_circle_invite", ok("ab".repeat(32)));
    m.onRpc("create_circle_invite_with_code", ok({ token: "ab".repeat(32), code: "BX4M9TQ2" }));
    m.onRpc("create_circle", (args, ctx) => {
      m.db.circle_members.push({ club_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", user_id: ctx.currentUser.id, role: "owner", joined_at: "2026-10-02T00:00:00Z", share_defaults: {},
        clubs: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: args.p_name, type: args.p_type, emoji: args.p_emoji || "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ctx.currentUser.id } });
      return { data: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", error: null };
    });
    m.onRpc("join_circle", (args, ctx) => {
      const uid = ctx.currentUser.id;
      m.db.profiles.push({ id: uid, handle: "u" + uid.replace(/[^a-z0-9]/g, ""), display_name: null, emoji: "🙂", recovery_verified_at: null });
      m.db.circle_members.push({ club_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user_id: uid, role: "member", joined_at: "2026-10-02T00:00:00Z", share_defaults: {},
        clubs: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: "x" } });
      return { data: { status: "joined", club_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, error: null };
    });
    m.onRpc("mark_recovery_verified", (args, ctx) => {
      const p = m.db.profiles.find((x) => x.id === ctx.currentUser.id);
      if (p) p.recovery_verified_at = new Date().toISOString();
      return { data: true, error: null };
    });
  };
}

async function newPage(browser, tables, user, init) {
  const page = await browser.newPage({ viewport: VIEWPORT });
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, user ? { user } : {});
  await page.addInitScript({ content: `(${circleRpcs().toString()})();` });
  if (init) await page.addInitScript({ content: init });
  return { page, errors };
}

// Layout facts about the page as it is right now.
const layout = (page) => page.evaluate(() => ({
  dir: getComputedStyle(document.documentElement).direction,
  scrollWidth: document.documentElement.scrollWidth,
  clientWidth: document.documentElement.clientWidth,
}));
const tapSize = (page, selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { w: r.width, h: r.height, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}, selector);

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend — see lib/mockCloud.mjs)`);
const browser = await chromium.launch();

// ===========================================================================
// 1. Join through an invite link
// ===========================================================================
{
  const { page, errors } = await newPage(browser, seed({ profiles: [], circle_members: [] }), null);
  await page.goto(target.url + "#invite=" + TOKEN, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.waitForSelector('[data-community-action="start-signup"]', { timeout: 8000 });
  const url = page.url();
  check("join: the token is not left in the address bar", !url.includes(TOKEN) && !url.includes("#invite"), url);
  const l = await layout(page);
  check("join: the page is right-to-left", l.dir === "rtl", l.dir);
  check("join: no sideways scroll at 390px", l.scrollWidth <= l.clientWidth + 1, `${l.scrollWidth} vs ${l.clientWidth}`);
  const body = await page.textContent("#content");
  check("join: the invite landing says what the member was invited to", body.includes("הוזמנת להצטרף למעגל"));
  const calls0 = await page.evaluate(() => window.__mock.rpcCalls.map((c) => c.name));
  check("join: opening the link calls the server for nothing", calls0.every((n) => n === "notif_unread_count") , calls0.join(","));
  const btn = await tapSize(page, '[data-community-action="start-signup"]');
  check("join: the primary button is a 44px tap target", btn && btn.h >= 44, JSON.stringify(btn));

  await page.click('[data-community-action="start-signup"]');
  await page.waitForSelector("#communityCredentials", { timeout: 10000 });
  const joinCall = await page.evaluate(() => window.__mock.rpcCalls.filter((c) => c.name === "join_circle").map((c) => c.args));
  check("join: join_circle got the token from the fragment, once", joinCall.length === 1 && joinCall[0].p_token === TOKEN, JSON.stringify(joinCall));
  await page.fill('#communityCredentials input[name="username"]', "dana_k");
  await page.fill('#communityCredentials input[name="password"]', "Abcdefgh12");
  await page.click('#communityCredentials button[type="submit"]');
  await passRecoveryCode(page);
  await page.waitForSelector("#communityProfile", { timeout: 10000 });
  const fields = await page.$$eval("#communityProfile input[name], #communityProfile textarea[name]", (els) => els.map((e) => e.name));
  check("join: the profile asks for a name and an emoji and nothing else", JSON.stringify(fields) === JSON.stringify(["displayName", "emoji"]), fields.join(","));
  await page.fill('#communityProfile input[name="displayName"]', "דנה כהן");
  await page.click('#communityProfile [data-community-action="c-emoji-pick"][data-emoji="🦁"]');
  await page.click('#communityProfile button[type="submit"]');
  await page.waitForSelector('[data-community-action="c-gear-open"]', { timeout: 10000 });
  check("join: the member lands in the circle they were invited to", (await page.textContent("#content")).includes("החבר'ה"));
  const l2 = await layout(page);
  check("join: still no sideways scroll", l2.scrollWidth <= l2.clientWidth + 1);
  check("join: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// ===========================================================================
// 2. Create a circle
// ===========================================================================
{
  const { page, errors } = await newPage(browser, seed(), { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await switchTab(page, "tabCommunityBtn");
  // מעגלים (BL-105): the circle's name opens the switcher, which has "מעגל חדש".
  await page.waitForSelector('[data-community-action="c-switch-open"]', { timeout: 8000 });
  await page.click('[data-community-action="c-switch-open"]');
  await page.waitForSelector('[data-community-action="c-create-open"]', { timeout: 5000 });
  await page.click('[data-community-action="c-create-open"]');
  await page.waitForSelector("#circleCreate", { timeout: 5000 });
  const sheet = await page.evaluate(() => {
    const s = document.querySelector('[data-cloud-dialog="circleSheet"] .modal-sheet');
    const r = s.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth };
  });
  check("create: the sheet fits the phone", sheet.top >= 0 && sheet.bottom <= sheet.vh + 1 && sheet.left >= -1 && sheet.right <= sheet.vw + 1, JSON.stringify(sheet));
  const submitBtn = await tapSize(page, '#circleCreate button[type="submit"]');
  check("create: the submit button is a 44px tap target and on screen", submitBtn && submitBtn.h >= 44 && submitBtn.bottom <= VIEWPORT.height, JSON.stringify(submitBtn));
  await page.click('#circleCreate label:has(input[value="couple"])');
  await page.fill('#circleCreate input[name="name"]', "אני והיא");
  await page.click('#circleCreate [data-community-action="c-emoji-pick"][data-emoji="🌟"]');
  await page.click('#circleCreate button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector("#circleCreate"), { timeout: 8000 });
  const call = await page.evaluate(() => window.__mock.rpcCalls.filter((c) => c.name === "create_circle").map((c) => c.args));
  check("create: create_circle got the type, name and emoji", call.length === 1 && call[0].p_type === "couple" && call[0].p_name === "אני והיא" && call[0].p_emoji === "🌟", JSON.stringify(call));
  check("create: the new circle is the one on screen", ((await page.textContent('[data-community-action="c-switch-open"]')) || "").includes("אני והיא"));
  await page.click('[data-community-action="c-switch-open"]');
  await page.waitForSelector('[data-community-action="c-pick"]', { timeout: 5000 });
  const chips = await page.$$eval('[data-community-action="c-pick"]', (els) => els.map((e) => e.textContent.trim()));
  check("create: the switcher now lists both circles", chips.length === 2 && chips[1].includes("אני והיא"), chips.join(" | "));
  const rowTaps = await page.$$eval('[data-community-action="c-pick"]', (els) => els.map((e) => e.getBoundingClientRect().height));
  check("create: every circle in the switcher is a 44px tap target", rowTaps.every((h) => h >= 44), rowTaps.join(","));
  const l = await layout(page);
  check("create: the switcher does not widen the page", l.scrollWidth <= l.clientWidth + 1, `${l.scrollWidth} vs ${l.clientWidth}`);
  await page.click('[data-community-action="c-sheet-close"]');
  await page.waitForFunction(() => !document.querySelector('[data-cloud-dialog="circleSheet"]'), { timeout: 5000 });
  // The gear sheet: the invite (code, QR, short link), the target, the members, leave.
  await page.click('[data-community-action="c-gear-open"]');
  // BL-107b: the code shows at once, no extra tap.
  const SHEET = '[data-cloud-dialog="circleSheet"] ';
  await page.waitForSelector(SHEET + "[data-invite-link]", { timeout: 5000 });
  const link = await page.getAttribute(SHEET + "[data-invite-link]", "data-invite-link");
  check("invite: no raw link field (BL-116)", !(await page.$("#circleInviteLink")));
  const u = new URL(link);
  check("invite: the short link carries the code after #, never in the query (BL-12b)", u.hash === "#j=BX4M9TQ2" && u.search === "" && !link.includes(TOKEN), link);
  check("invite: the code in large type", (await page.textContent(SHEET + "[data-invite-code]")) === "BX4M-9TQ2");
  const qr = await page.evaluate(() => { const q = document.querySelector('[data-cloud-dialog="circleSheet"] [data-invite-qr]'); if (!q) return null; const r = q.getBoundingClientRect(); return { w: r.width, h: r.height, modules: q.querySelector("path").getAttribute("d").split("M").length - 1 }; });
  check("invite: a QR of the link, 180px, drawn by the vendored generator", qr && Math.round(qr.w) === 180 && qr.modules > 100, JSON.stringify(qr));
  const copy = await tapSize(page, SHEET + '[data-community-action="c-invite-copy"]');
  check("invite: copy is a 44px tap target", copy && copy.h >= 44, JSON.stringify(copy));
  const steps = await page.$$eval('[data-community-action="c-target-step"]', (els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  check("gear: the target stepper's buttons are 52px", steps.length === 2 && steps.every((h) => h >= 52), steps.join(","));
  check("create: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// ===========================================================================
// 3. Log a workout and share it
// ===========================================================================
{
  const tables = seed({ circle_members: [membership(), membership({ id: B, name: "הזוג", type: "couple", emoji: "💞" })] });
  const { page, errors } = await newPage(browser, tables, { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.waitForFunction(() => window.communityCircleIds && window.communityCircleIds().length === 2, { timeout: 8000 });
  await switchTab(page, "tabAddBtn");
  await selectMovement(page, "Back Squat");
  await page.click("#bottomBarBtn");
  await dismissFirstLogArrival(page);
  await page.waitForSelector("[data-share-bar]", { timeout: 8000 });
  const bar = await page.evaluate(() => {
    const b = document.querySelector("[data-share-bar] > div").getBoundingClientRect();
    const nav = document.getElementById("bottomTabBar").getBoundingClientRect();
    return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, navTop: nav.top, vw: innerWidth, text: document.querySelector("[data-share-bar]").textContent.replace(/\s+/g, " ").trim() };
  });
  check("share: the bar says where the workout went", bar.text.includes("האימון שותף ב-2 מעגלים"), bar.text);
  check("share: the bar sits inside the screen and above the tab bar", bar.left >= 0 && bar.right <= bar.vw + 1 && bar.bottom <= bar.navTop + 1, JSON.stringify(bar));
  const posts = await page.evaluate(() => window.__mock.db.workout_posts.map((p) => ({ club: p.club_id, title: p.title, result: p.result_text, src: p.source_record_id })));
  const friends = posts.find((p) => p.club === "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  const couple = posts.find((p) => p.club === "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  check("share: one post per circle, each with its club_id", posts.length === 2 && friends && couple, JSON.stringify(posts));
  check("share: the friends circle got a count only", friends && friends.title === null && friends.result === null, JSON.stringify(friends));
  check("share: the couple circle got the lift without its kilograms", couple && /Squat/.test(couple.title || "") && !/ק״ג/.test(couple.result || ""), JSON.stringify(couple));
  await page.click('[data-community-action="c-share-bar-change"]');
  await page.waitForSelector("[data-share-pick]", { timeout: 5000 });
  const picks = await page.$$eval("[data-share-pick]", (els) => els.map((e) => e.checked));
  check("share: the per-workout control shows both circles ticked", picks.length === 2 && picks.every(Boolean), picks.join(","));
  const apply = await tapSize(page, '[data-community-action="c-share-apply"]');
  check("share: the save button is a 44px tap target", apply && apply.h >= 44, JSON.stringify(apply));
  await page.click('[data-community-action="c-sheet-close"]');
  const l = await layout(page);
  check("share: no sideways scroll", l.scrollWidth <= l.clientWidth + 1);
  check("share: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// ===========================================================================
// 4. React
// ===========================================================================
const FEED = [
  { post_id: "p1", author_id: DANA, author_name: "דנה", author_emoji: "🦁", post_type: "POST_PR", title: "דדליפט", result_text: null, body: null,
    metadata: { movement: "דדליפט", improvement: "+5.0%" }, occurred_on: "2026-10-26", published_at: "2026-10-24T10:00:00Z", reaction_counts: {}, my_reactions: [], unreacted_pr: true },
  { post_id: "p2", author_id: DANA, author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "סקוואט", result_text: "סקוואט 5 × 3", body: null,
    metadata: {}, occurred_on: "2026-10-26", published_at: "2026-10-26T10:00:00Z", reaction_counts: { fist_bump: 1 }, my_reactions: [], unreacted_pr: false },
];
{
  const { page, errors } = await newPage(browser, seed(), { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" },
    `window.__feed = ${JSON.stringify(FEED)};`);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await switchTab(page, "tabCommunityBtn");
  await page.waitForSelector('article.post-card[data-post-id="p1"]', { timeout: 8000 });
  const order = await page.$$eval("article.post-card", (els) => els.map((e) => e.dataset.postId));
  check("react: the PR nobody reacted to is lifted above the newer post", order[0] === "p1", order.join(","));
  const lift = await page.evaluate(() => {
    const el = document.querySelector('[data-post-id="p1"]');
    return { cls: el.classList.contains("post-card--lift"), border: getComputedStyle(el).borderTopColor };
  });
  check("react: and drawn with the quiet highlight", lift.cls, JSON.stringify(lift));
  const kinds = await page.$$eval('[data-post-id="p2"] [data-community-action="react"]', (els) => els.map((e) => e.dataset.kind));
  check("react: exactly three reactions", JSON.stringify(kinds) === JSON.stringify(["fist_bump", "fire", "clap"]), kinds.join(","));
  const sizes = await page.$$eval('[data-post-id="p2"] [data-community-action="react"]', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), left: Math.round(r.left) }; }));
  check("react: each one is a 44px tap target", sizes.every((s) => s.h >= 44 && s.w >= 44), JSON.stringify(sizes));
  check("react: the row reads right to left, fist bump first (rightmost)", sizes[0].right > sizes[1].right && sizes[1].right > sizes[2].right, JSON.stringify(sizes));
  for (const k of ["fist_bump", "fire", "clap"]) {
    await page.click(`[data-post-id="p2"] [data-community-action="react"][data-kind="${k}"]`);
    await page.waitForTimeout(40);
  }
  const pressed = await page.$$eval('[data-post-id="p2"] [data-community-action="react"]', (els) => els.map((e) => e.getAttribute("aria-pressed")));
  check("react: a member can hold all three at once", pressed.join(",") === "true,true,true", pressed.join(","));
  const sent = await page.evaluate(() => window.__mock.rpcCalls.filter((c) => c.name === "toggle_reaction").map((c) => c.args.p_kind));
  check("react: toggle_reaction got each kind", JSON.stringify(sent) === JSON.stringify(["fist_bump", "fire", "clap"]), sent.join(","));
  const l = await layout(page);
  check("react: no sideways scroll", l.scrollWidth <= l.clientWidth + 1, `${l.scrollWidth} vs ${l.clientWidth}`);
  check("react: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// ===========================================================================
// 5. The week
// ===========================================================================
const WEEK = [
  { user_id: DANA, display_name: "דנה", emoji: "🦁", workouts: 2, target: null, percent: 67, paused: false, weeks_met: 3 },
  { user_id: ME, display_name: "אני", emoji: "💪", workouts: 4, target: 3, percent: 133, paused: false, weeks_met: 1 },
  { user_id: "33333333-3333-4333-8333-333333333333", display_name: "גל", emoji: "🌿", workouts: null, target: null, percent: null, paused: true, weeks_met: null },
];
// "השבוע שלנו" (BL-105): seven columns, who trained on each day from the feed, joined when
// together, my three numbers. No percent per member, no ranking.
function isoDay(n = 0) { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
{
  const FEED = [
    { post_id: "w1", author_id: DANA, author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "Fran", result_text: "4:12", body: null, metadata: {}, occurred_on: isoDay(0), published_at: new Date().toISOString(), reaction_counts: {}, my_reactions: [], unreacted_pr: false },
  ];
  const { page, errors } = await newPage(browser, seed(), { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" },
    `window.__week = ${JSON.stringify(WEEK)}; window.__feed = ${JSON.stringify(FEED)};`);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await switchTab(page, "tabCommunityBtn");
  await page.waitForSelector('[data-circle-week="ours"] .c4-day.is-today .av', { timeout: 8000 });
  const wk = await page.evaluate(() => {
    const cols = [...document.querySelectorAll('[data-circle-week="ours"] .c4-day')].map((d) => { const r = d.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; });
    const hero = document.querySelector('[data-circle-week="ours"]');
    return { n: cols.length, sameRow: cols.every((c) => Math.abs(c.top - cols[0].top) < 2), rtl: cols[0].right > cols[6].right, inside: cols.every((c) => c.left >= 0 && c.right <= innerWidth), today: hero.querySelector(".c4-day.is-today").getAttribute("aria-label"), text: hero.textContent };
  });
  check("week: seven columns on one row, Sunday on the right", wk.n === 7 && wk.sameRow && wk.rtl && wk.inside, JSON.stringify(wk).slice(0, 200));
  check("week: today names who trained", /דנה/.test(wk.today), wk.today);
  check("week: no percent and no ranking in the hero", !/%|מקום|דירוג/.test(wk.text));
  const l = await layout(page);
  check("week: no sideways scroll", l.scrollWidth <= l.clientWidth + 1);
  check("week: no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// ===========================================================================
// 6-9. The sharing pipeline: PR card, week card, in-app browser, install steps
// ===========================================================================
const IOS_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IOS_WHATSAPP = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/24.10.80";
// Records every share the page makes: Chromium on Linux has no file sharing, so
// this stands in for a phone's share sheet and keeps the real File it was given.
const SHARE_SPY = `window.__shares = [];
  navigator.canShare = (d) => !!(d && d.files && d.files.length);
  navigator.share = async (d) => { window.__shares.push(d.files.map((f) => ({ name: f.name, type: f.type, size: f.size }))); };`;
async function newPageUA(userAgent, tables, user, init) {
  const context = await browser.newContext({ viewport: VIEWPORT, userAgent, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, user ? { user } : {});
  await page.addInitScript({ content: `(${circleRpcs().toString()})();` });
  if (init) await page.addInitScript({ content: init });
  return { page, errors };
}
const MEMBER = { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" };

// 6. The PR card: built before the tap, shared as one PNG file.
{
  const { page, errors } = await newPageUA(IOS_SAFARI, seed(), MEMBER, SHARE_SPY);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await switchTab(page, "tabCommunityBtn");
  await page.waitForSelector('[data-community-action="c-gear-open"]', { timeout: 8000 });
  await page.evaluate(() => window.HaimuniaEvents.emit(window.PRODUCT_EVENTS.PR_CREATED, { record: {
    record_id: "rec-1", movement: "סקוואט", new_result: "105 ק״ג × 5", previous_result: "100 ק״ג × 5", improvement: "+5 ק״ג", new_value_numeric: 105, previous_value_numeric: 100 } }));
  await page.waitForSelector('[data-cloud-dialog="prPrompt"]', { timeout: 8000 });
  await page.waitForSelector('[data-pr-card="ready"]', { timeout: 10000 });
  const btn = await tapSize(page, '[data-pr-card="ready"]');
  check("pr card: the share button is a 44px tap target", btn && btn.h >= 44, JSON.stringify(btn));
  const sheet = await page.evaluate(() => { const r = document.querySelector("#prPrompt").getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth }; });
  check("pr card: the prompt fits the phone", sheet.top >= 0 && sheet.bottom <= sheet.vh + 1 && sheet.left >= -1 && sheet.right <= sheet.vw + 1, JSON.stringify(sheet));
  const l = await layout(page);
  check("pr card: right-to-left, no sideways scroll", l.dir === "rtl" && l.scrollWidth <= l.clientWidth + 1, JSON.stringify(l));
  check("pr card: nothing was shared by opening the prompt", (await page.evaluate(() => window.__shares.length)) === 0);
  await page.click('[data-pr-card="ready"]');
  await page.waitForFunction(() => window.__shares.length === 1, null, { timeout: 8000 });
  const shared = await page.evaluate(() => window.__shares[0]);
  check("pr card: one PNG file was handed to the share sheet", shared.length === 1 && shared[0].type === "image/png" && shared[0].size > 5000, JSON.stringify(shared));
  check("pr card: no console errors", errors.length === 0, errors.join(" | "));
  await page.context().close();
}

// 7. The week card button on the circle's week view.
{
  const { page, errors } = await newPageUA(IOS_SAFARI, seed(), MEMBER, SHARE_SPY + `window.__week = ${JSON.stringify(WEEK)};`);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await switchTab(page, "tabCommunityBtn");
  await page.waitForSelector('[data-week-card="ready"]', { timeout: 10000 });
  const btn = await tapSize(page, '[data-week-card="ready"]');
  check("week card: the button is a 44px tap target inside the page width", btn && btn.h >= 44 && btn.left >= 0 && btn.right <= VIEWPORT.width, JSON.stringify(btn));
  const l = await layout(page);
  check("week card: right-to-left, no sideways scroll", l.dir === "rtl" && l.scrollWidth <= l.clientWidth + 1, JSON.stringify(l));
  await page.click('[data-week-card="ready"]');
  await page.waitForFunction(() => window.__shares.length === 1, null, { timeout: 8000 });
  const shared = await page.evaluate(() => window.__shares[0]);
  check("week card: one PNG file was handed to the share sheet", shared.length === 1 && shared[0].type === "image/png" && shared[0].size > 5000, JSON.stringify(shared));
  check("week card: no console errors", errors.length === 0, errors.join(" | "));
  await page.context().close();
}

// 8. An invite opened inside the WhatsApp browser.
{
  const { page, errors } = await newPageUA(IOS_WHATSAPP, seed({ profiles: [], circle_members: [] }), null);
  await page.goto(target.url + "#invite=" + TOKEN, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.waitForSelector('[data-inapp-browser="whatsapp"]', { timeout: 8000 });
  const body = await page.textContent("#content");
  check("in-app: Hebrew steps naming Safari and WhatsApp", body.includes("Safari") && body.includes("WhatsApp") && body.includes("פתיחה ב-Safari"), body.slice(0, 160));
  check("in-app: three numbered steps", (await page.$$eval("[data-inapp-browser] li", (els) => els.length)) === 3);
  check("in-app: the token is still in the fragment, so it survives the switch", page.url().endsWith("#invite=" + TOKEN), page.url());
  const calls = await page.evaluate(() => window.__mock.rpcCalls.map((c) => c.name).filter((n) => n !== "notif_unread_count"));
  check("in-app: no session is started and nothing is joined", calls.length === 0, calls.join(","));
  const l = await layout(page);
  check("in-app: right-to-left, no sideways scroll at 390px", l.dir === "rtl" && l.scrollWidth <= l.clientWidth + 1, JSON.stringify(l));
  const copy = await tapSize(page, '[data-community-action="sh-inapp-copy"]');
  check("in-app: copy-link is a 44px tap target on screen", copy && copy.h >= 44 && copy.bottom <= VIEWPORT.height, JSON.stringify(copy));
  check("in-app: no console errors", errors.length === 0, errors.join(" | "));
  await page.context().close();
}

// 9. Add to Home Screen steps after the first circle (iOS Safari), shown once.
{
  const { page, errors } = await newPageUA(IOS_SAFARI, seed({ circle_members: [] }), MEMBER);
  await page.goto(target.url + "#invite=" + TOKEN, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  // The seeded first-run path: the app's welcome sheet opens as the member joins.
  // The steps must never sit under it, and closing it must not count as a "no".
  await page.waitForSelector("#welcomeOverlay.open", { timeout: 10000 });
  await page.waitForTimeout(1200);
  check("install: not shown under the welcome sheet", (await page.$('[data-install-steps]')) === null);
  check("install: waiting is not dismissing", (await page.evaluate(() => localStorage.getItem("haimunia-demo:circleInstallDone"))) === null);
  await dismissWelcomeModal(page);
  await page.waitForSelector('[data-install-steps="ios"]', { timeout: 10000 });
  check("install: shown once the welcome sheet is closed", true);
  check("install: closing the welcome sheet did not dismiss the steps", (await page.evaluate(() => localStorage.getItem("haimunia-demo:circleInstallDone"))) === null);
  const steps = await page.$$eval('[data-install-steps="ios"] li', (els) => els.map((e) => ({ svg: !!e.querySelector("svg"), text: e.textContent.trim() })));
  check("install: three illustrated steps in Hebrew", steps.length === 3 && steps.every((s) => s.svg && /[א-ת]/.test(s.text)), JSON.stringify(steps));
  const sheet = await page.evaluate(() => { const r = document.querySelector('[data-cloud-dialog="sharingSheet"] .modal-sheet').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth }; });
  check("install: the sheet fits the phone", sheet.top >= 0 && sheet.bottom <= sheet.vh + 1 && sheet.left >= -1 && sheet.right <= sheet.vw + 1, JSON.stringify(sheet));
  const l = await layout(page);
  check("install: right-to-left, no sideways scroll", l.dir === "rtl" && l.scrollWidth <= l.clientWidth + 1, JSON.stringify(l));
  const ok = await tapSize(page, '[data-install-steps="ios"] [data-community-action="sh-close"]');
  check("install: the dismiss button is a 44px tap target", ok && ok.h >= 44, JSON.stringify(ok));
  await page.click('[data-install-steps="ios"] [data-community-action="sh-close"]');
  await page.waitForFunction(() => !document.querySelector("[data-install-steps]"), null, { timeout: 5000 });
  check("install: dismissing it is remembered", (await page.evaluate(() => localStorage.getItem("haimunia-demo:circleInstallDone"))) === "1");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await page.waitForTimeout(500);
  check("install: it does not come back", (await page.$('[data-install-steps]')) === null);
  check("install: no console errors", errors.length === 0, errors.join(" | "));
  await page.context().close();
}

// ===========================================================================
// 10. The invite QR when vendor/qrcode.js arrives late, and offline (BL-124)
// ===========================================================================
// qrcode.js is no longer loaded at boot: the first invite drawn on a fresh load asks for it, shows
// a hidden placeholder, and the SVG replaces it once the script lands. Then the same from the
// service worker's cache with the network gone.
{
  const ALONE = '#content [data-circle-alone="1"] ';
  const qrFacts = (page, scope) => page.evaluate((sel) => {
    const q = document.querySelector(sel + "[data-invite-qr]");
    if (!q) return null;
    const r = q.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), modules: (q.querySelector("path").getAttribute("d") || "").split("M").length - 1, pending: document.querySelectorAll("[data-qr-pending]").length };
  }, scope);
  const alone = () => seed({ circle_members: [membership()] });
  const ME_USER = { id: ME, is_anonymous: false, email: "me@members.haimuniya.invalid" };

  // Late: the worker is blocked so page.route sees the script request; it is held until released.
  {
    const ctx = await browser.newContext({ viewport: VIEWPORT, serviceWorkers: "block" });
    const page = await ctx.newPage();
    const errors = await consoleErrorCollector(page);
    await installMockCloud(page, alone(), { user: ME_USER });
    await page.addInitScript({ content: `(${circleRpcs().toString()})();` });
    let release, asked = 0;
    const gate = new Promise((r) => { release = r; });
    await page.route("**/vendor/qrcode.js", async (route) => { asked++; await gate; await route.continue(); });
    await page.goto(target.url, { waitUntil: "load" });
    await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
    await dismissWelcomeModal(page);
    await switchTab(page, "tabCommunityBtn");
    await page.waitForSelector('#content [data-circle-alone="1"][data-invite-ready="1"]', { timeout: 10000 });
    const before = await page.evaluate(() => ({ qr: !!document.querySelector("[data-invite-qr]"), pending: document.querySelectorAll("[data-qr-pending]").length, lib: typeof window.qrcode }));
    check("late QR: the invite shows before qrcode.js arrives, with a hidden placeholder", asked >= 1 && !before.qr && before.pending >= 1 && before.lib !== "function", JSON.stringify({ asked, ...before }));
    release();
    await page.waitForSelector(ALONE + "[data-invite-qr]", { timeout: 10000 });
    const qr = await qrFacts(page, ALONE);
    check("late QR: drawn in place once the script lands, square, non-empty, no placeholder left", qr && qr.w >= 120 && qr.w === qr.h && qr.modules > 100 && qr.pending === 0, JSON.stringify(qr));
    await page.click('[data-community-action="c-gear-open"]');
    await page.waitForSelector('[data-cloud-dialog="circleSheet"] [data-invite-qr]', { timeout: 5000 });
    const gear = await qrFacts(page, '[data-cloud-dialog="circleSheet"] ');
    check("late QR: the gear sheet's QR is 180px", gear && gear.w === 180 && gear.h === 180, JSON.stringify(gear));
    check("late QR: qrcode.js was asked for once", asked === 1, String(asked));
    check("late QR: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // Offline: the worker installs online, then the network goes and the page reloads from the worker. The invite card itself cannot be
  // shown here: under an active worker the page's vendor/supabase.js stub is bypassed (see
  // lib/mockCloud.mjs), so there is no mocked circle to invite to. What is checked is the request
  // loadQrLib() makes, the same <script src="./vendor/qrcode.js"> element, answered by the worker.
  {
    const ctx = await browser.newContext({ viewport: VIEWPORT });
    const page = await ctx.newPage();
    const errors = await consoleErrorCollector(page);
    await installMockCloud(page, alone(), { user: ME_USER });
    await page.goto(target.url, { waitUntil: "load" });
    await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
    await page.waitForFunction(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller.state === "activated", null, { timeout: 20000 });
    const precached = await page.evaluate(async () => {
      for (const k of await caches.keys()) if (await (await caches.open(k)).match("./vendor/qrcode.js")) return true;
      return false;
    });
    check("offline QR: the worker precached qrcode.js", precached);
    // One load under the active worker first, as circles-offline-config.mjs does.
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
    const scriptFrom = [];
    page.on("response", (r) => { if (r.url().endsWith("/vendor/qrcode.js")) scriptFrom.push({ status: r.status(), sw: r.fromServiceWorker() }); });
    await ctx.setOffline(true);
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
    check("offline QR: the app boots from the worker offline, and qrcode.js is not loaded at boot", (await page.evaluate(() => typeof window.qrcode)) === "undefined" && scriptFrom.length === 0, JSON.stringify(scriptFrom));
    const drawn = await page.evaluate(() => new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "./vendor/qrcode.js";
      s.async = true;
      s.onload = () => { const q = window.qrcode(0, "M"); q.addData(location.origin + "/#j=BX4M9TQ2"); q.make(); resolve(q.getModuleCount()); };
      s.onerror = () => resolve(0);
      document.head.appendChild(s);
    }));
    check("offline QR: the loader's request is answered by the worker, and the generator draws", drawn >= 21 && scriptFrom.length === 1 && scriptFrom[0].status === 200 && scriptFrom[0].sw, JSON.stringify({ drawn, scriptFrom }));
    check("offline QR: no console errors", errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)).length === 0, errors.join(" | "));
    await ctx.close();
  }
}

await browser.close();
await target.close();
console.log(failed ? "\nFAILED" : "\nAll checks passed");
process.exit(failed ? 1 : 0);
