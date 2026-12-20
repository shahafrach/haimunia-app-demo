#!/usr/bin/env node
// BL-21: the accessibility gate. Every screen and sheet a member can reach, in real Chromium:
//
//   * axe WCAG 2.2 AA (wcag2a/2aa/21a/21aa/22aa): ZERO violations of ANY impact (minor and moderate too),
//     in light and in dark;
//   * every control is at least 44x44 CSS px (inline text links inside a sentence are exempt, WCAG 2.5.8);
//   * no sideways scroll;
//   * text at 200% (the root size doubled; every type step is rem) with no sideways scroll and no line of text
//     drawn over another, at 320, 360, 375 and 390;
//   * the desktop layout (1440, the side rail) through the same axe and target checks.
//
// Screens: first run (welcome), the signed-out gate, sign-in, forgot password, join through an invite link,
// Home (empty, with sets, the logging card, the done screen and its share step, a toast), יומן (days, records,
// a lift, medals, WOD), מעגלים with no circle, one and several, the gear sheet, the invite, the switcher, Me's
// index and every Me page, backup, the delete confirm, an app confirm, and the update banner.
//
// The baseline is empty on purpose: anything axe reports is a failure. The one exclusion is the header logo,
// a CSS background photo axe cannot see (it compares the logo's white with the page colour behind it); it was
// checked by eye on a screenshot. The backend is the in-page mock (lib/mockCloud.mjs).
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { switchTab, consoleErrorCollector, dismissWelcomeModal, waitMeVisible } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const MIN = 44;
const ONLY = process.env.A11Y_ONLY || ""; // "phone", "200%" or "desktop": one pass while working
const SHOTS = process.env.A11Y_SHOTS || ""; // a folder: one screenshot per screen and pass (light, and dark where axe runs)
// BL-132: the app has three styles (data-style). Each runs the whole sweep; a11y-axe-scan-poster.mjs and
// a11y-axe-scan-calm.mjs set this for the other two, so each style has run-all's full time limit.
const STYLE = process.env.A11Y_STYLE || "sky";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

// ---- the measurements ---------------------------------------------------------------------
async function axe(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async (tags) => {
    const r = await window.axe.run({ exclude: [[".header-logo"]] }, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, at: v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(", ") }));
  }, TAGS);
}
async function setTheme(page, mode) {
  await page.evaluate((m) => document.documentElement.setAttribute("data-theme", m), mode);
  await page.waitForTimeout(30);
}
/** Visible interactive controls under 44px either way. A control inside a label counts the label's box; an
 *  inline link inside a sentence is exempt (WCAG 2.5.8); a visually hidden input whose label is the target
 *  (1-2px) is the label's business. */
async function smallTargets(page) {
  return page.evaluate((min) => {
    const sel = "button, a[href], select, input:not([type=hidden]), textarea, [role=button], [role=switch], [role=tab], [role=radio], [role=checkbox], summary";
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest("[hidden], [inert], [aria-hidden=true], .modal-overlay:not(.open)")) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) continue;
      let w = r.width, h = r.height;
      const label = el.closest("label");
      if (label) { const lr = label.getBoundingClientRect(); w = Math.max(w, lr.width); h = Math.max(h, lr.height); }
      if (el.tagName === "A" && cs.display === "inline" && el.closest("p, li, span, small")) continue;
      if (w < min - 0.5 || h < min - 0.5) {
        const name = (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 20);
        const act = el.dataset.action || el.dataset.communityAction || "";
        out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${act ? "[" + act + "]" : ""} ${Math.round(w)}x${Math.round(h)} "${name}"`);
      }
    }
    return out;
  }, MIN);
}
/** Lines of text that are drawn over other lines (a box too short for its text at a large size lets the
 *  next block paint on top). Only text a member can see counts: the topmost element at the line's centre
 *  must be the text's own element, so a page under an open sheet is not compared with the sheet. */
async function textOverlaps(page) {
  return page.evaluate(() => {
    const layers = new Map();
    const layer = (e) => {
      if (layers.has(e)) return layers.get(e);
      let l = document.body;
      for (let x = e; x && x !== document.body; x = x.parentElement) { const p = getComputedStyle(x).position; if (p === "fixed" || p === "sticky") { l = x; break; } }
      layers.set(e, l);
      return l;
    };
    const lines = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!el || el.closest("[hidden], [inert], [aria-hidden=true], script, style, svg, .sr-only, .visually-hidden")) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue; // e.g. a closed <details>
      // Visually hidden text (a 1px clipped box, for screen readers) is not drawn.
      let tiny = false;
      for (let x = el; x && x !== document.body && !tiny; x = x.parentElement) { const b = x.getBoundingClientRect(); const c = getComputedStyle(x); tiny = b.width <= 2 || b.height <= 2 || (c.clipPath && c.clipPath !== "none") || (c.clip && c.clip !== "auto"); }
      if (tiny) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
        const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
        const top = document.elementFromPoint(cx, cy);
        // Seen, or covered by something in its own layer (the fault this looks for); text under a sheet,
        // a fixed bar or a toast is in another layer and is not compared.
        if (!top || !(top === el || el.contains(top) || top.contains(el) || layer(top) === layer(el))) continue;
        lines.push({ r, el, t: n.textContent.trim().slice(0, 18) });
      }
    }
    const out = [];
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      if (a.el === b.el) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      // Line boxes of adjacent lines touch; a real overlap covers a good part of the shorter line's height.
      if (w > 6 && h > Math.min(a.r.height, b.r.height) * 0.35) out.push(`"${a.t}" over "${b.t}"`);
    }
    return out;
  });
}
/** Share of the viewport height left between the fixed and sticky bars of the top half and those of the bottom
 *  half (BL-134: the tab bar floats a few pixels above the edge, a save button above it). An open sheet is the
 *  screen itself, so the bars under it do not count. */
async function openRoom(page) {
  return page.evaluate(() => {
    const H = innerHeight;
    const sheet = document.querySelector(".modal-overlay.open");
    let top = 0, bottom = H;
    const bars = [];
    if (!sheet) {
      for (const el of document.querySelectorAll("body *")) {
        const cs = getComputedStyle(el);
        if (cs.position !== "fixed" && cs.position !== "sticky") continue;
        if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0 || el.closest("[hidden], .modal-overlay, [aria-hidden=true]")) continue;
        const r = el.getBoundingClientRect();
        if (r.width < innerWidth * 0.4 || r.height < 8 || r.bottom <= 0 || r.top >= H) continue;
        const name = `${el.id || String(el.className).split(" ")[0] || el.tagName.toLowerCase()}`;
        if (r.top + r.height / 2 < H / 2) { if (r.bottom > top) { top = r.bottom; bars.push(`${name} top ${Math.round(r.bottom)}`); } }
        else if (r.top < bottom) { bottom = r.top; bars.push(`${name} bottom ${Math.round(H - r.top)}`); }
      }
    }
    return { free: Math.max(0, bottom - top) / H, bars };
  });
}
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

let shot = 0;
/** One screen, as a pass measures it. */
function auditor(pass) {
  return async (page, label) => {
    await page.waitForTimeout(120);
    const name = `${pass.name}: ${label}`;
    if (pass.axe) {
      const bad = [];
      for (const mode of ["light", "dark"]) {
        await setTheme(page, mode);
        for (const v of await axe(page)) bad.push(`${mode} ${v.id} [${v.impact}] x${v.n}: ${v.at}`);
      }
      await setTheme(page, "light");
      check(`${name}: axe WCAG 2.2 AA, no violation of any impact, light and dark`, bad.length === 0, bad.slice(0, 4).join(" | "));
    }
    if (pass.targets) {
      const small = await smallTargets(page);
      check(`${name}: every control is at least ${MIN}x${MIN}`, small.length === 0, small.slice(0, 5).join(" | "));
    }
    // One walk measures every width of the pass: the screen is resized in place, as a phone of that width shows it.
    for (const w of pass.widths || [pass.width]) {
      if (w !== pass.width) { await page.setViewportSize({ width: w, height: pass.height || 844 }); await page.waitForTimeout(120); }
      const at = pass.widths ? `${name} at ${w}` : name;
      if (SHOTS) {
        const base = `${SHOTS}/${pass.name.replace(/\W+/g, "-")}-${w}-${String(++shot).padStart(2, "0")}`;
        await page.screenshot({ path: `${base}-light.png` });
        if (pass.axe) { await setTheme(page, "dark"); await page.screenshot({ path: `${base}-dark.png` }); await setTheme(page, "light"); }
      }
      const over = await sideways(page);
      check(`${at}: no sideways scroll`, over <= 1, `${over}px`);
      if (pass.landscape) {
        const room = await openRoom(page);
        check(`${at}: fixed bars leave at least half the height for the screen`, room.free >= 0.5, `${Math.round(room.free * 100)}% free: ${room.bars.join(", ")}`);
      }
      const overlaps = await textOverlaps(page);
      check(`${at}: no text drawn over other text`, overlaps.length === 0, overlaps.slice(0, 4).join(" | "));
    }
    if (pass.widths) { await page.setViewportSize({ width: pass.width, height: pass.height || 844 }); await page.waitForTimeout(80); }
  };
}

// ---- the world the screens are drawn from ---------------------------------------------------
const VERIFIED = new Date().toISOString();
const ME = "11111111-1111-4111-8111-111111111111";
const DANA = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = { id: ME, is_anonymous: false, email: "member_me@members.haimuniya.invalid" };
const club = (over) => Object.assign({ id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME }, over);
const membership = (clubOver, over) => { const c = club(clubOver); return Object.assign({ club_id: c.id, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: c }, over); };
function seed(circles) {
  const members = circles === "none" ? []
    : circles === "one" ? [membership(), membership({}, { user_id: DANA, role: "member", joined_at: "2026-10-02T00:00:00Z" })]
    : [membership(), membership({}, { user_id: DANA, role: "member", joined_at: "2026-10-02T00:00:00Z" }), membership({ id: B, name: "הזוג", type: "couple", emoji: "💞" })];
  return {
    profiles: [
      { id: ME, handle: "member_me", display_name: "אני", emoji: "💪", is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true },
      { id: DANA, handle: "dana_k", display_name: "דנה", emoji: "🦁", recovery_verified_at: VERIFIED },
    ],
    circle_members: members, member_targets: [], circle_targets: [], post_training_partners: [], workout_posts: [], benchmark_results: [],
    blocks: [], reactions: [], notifications: [], notification_preferences: [], reminder_prefs: [], analytics_events: [], invite_redemptions: [], community_feed: [],
  };
}
function rpcs() {
  const m = window.__mock;
  const ok = (d) => () => ({ data: d === undefined ? null : d, error: null });
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const row = (id, n) => ({ post_id: id, author_id: "22222222-2222-4222-8222-222222222222", author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "סקוואט", result_text: null, body: null, metadata: {}, occurred_on: day(n), published_at: day(n) + "T10:00:00Z", reaction_counts: {}, my_reactions: [], unreacted_pr: false });
  m.onRpc("circle_feed", ok([row("a", 0), row("b", 3)]));
  m.onRpc("circle_week", ok([{ user_id: "22222222-2222-4222-8222-222222222222", display_name: "דנה", emoji: "🦁", workouts: 2, target: 3, percent: 66, paused: false, weeks_met: 1 }]));
  for (const n of ["toggle_reaction", "mark_recovery_verified"]) m.onRpc(n, ok(true));
  for (const n of ["set_weekly_target", "set_pause", "set_share_defaults", "update_circle", "leave_circle", "remove_member", "post_delete"]) m.onRpc(n, ok(null));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([]));
  m.onRpc("create_circle_invite", ok("ab".repeat(32)));
  m.onRpc("create_circle_invite_with_code", ok({ token: "ab".repeat(32), code: "BX4M9TQ2" }));
  m.onRpc("join_circle", (args, ctx) => {
    const uid = ctx.currentUser.id;
    m.db.profiles.push({ id: uid, handle: "u" + uid.replace(/[^a-z0-9]/g, ""), display_name: null, emoji: "🙂", recovery_verified_at: null });
    m.db.circle_members.push({ club_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user_id: uid, role: "member", joined_at: "2026-10-02T00:00:00Z", share_defaults: {},
      clubs: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: "x" } });
    return { data: { status: "joined", club_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, error: null };
  });
}

async function open(browser, pass, { user, circles = "one", hash = "" } = {}) {
  const ctx = await browser.newContext({ viewport: { width: pass.width, height: pass.height || 844 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:style",${JSON.stringify(STYLE)})}catch(e){}` });
  await installMockCloud(page, seed(circles), user ? { user } : { user: null });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  if (pass.scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:${pass.scale * 100}% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; }); /* BL-25: a constructed sheet, since the CSP blocks an injected <style> */` });
  await page.goto(target.url + hash, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 30000 });
  return { ctx, page, errors };
}
const click = async (page, sel, wait) => { await page.locator(sel).first().click(); if (wait) await page.waitForSelector(wait, { timeout: 8000 }); };
async function seedSets(page) {
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    let i = 0;
    for (const [ago, w] of [[21, 90], [14, 95], [7, 100]]) { await window.dbPut({ id: "s-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: w * 1.17, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
    await window.dbPut({ id: "s-dl", ts: Date.now() - 2 * 86400000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 120, reps: 3, sets: 1, date: day(2), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb();
  });
}

// ---- the walks ----------------------------------------------------------------------------
async function walkSignedOut(browser, pass, audit) {
  const { ctx, page, errors } = await open(browser, pass, {});
  await page.waitForSelector("#welcomeOverlay.open", { timeout: 15000 });
  await audit(page, "first run (welcome)");
  await dismissWelcomeModal(page);
  await audit(page, "Home, first day, no sets");
  await switchTab(page, "tabCommunityBtn");
  await page.waitForSelector('[data-community-action="start-signup"]', { timeout: 20000 });
  await audit(page, "מעגלים signed out (the gate)");
  await click(page, '[data-community-action="show-login"]', "#communityLogin");
  await audit(page, "sign-in");
  await page.evaluate(() => { state.ui.recovery.view = "form"; state.ui.gateView = "login"; rerender(); });
  await page.waitForSelector("#communityRecover", { timeout: 8000 });
  await audit(page, "forgot password");
  check(`${pass.name}: no console errors signed out`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();

  const j = await open(browser, pass, { hash: "#invite=" + "ab".repeat(32), circles: "none" });
  await dismissWelcomeModal(j.page);
  await j.page.waitForSelector('[data-community-action="start-signup"]', { timeout: 8000 });
  await audit(j.page, "join (invite landing)");
  await click(j.page, '[data-community-action="start-signup"]', "#communityCredentials");
  await audit(j.page, "join: choose a name and password");
  await j.ctx.close();
}

async function walkSignedIn(browser, pass, audit) {
  const { ctx, page, errors } = await open(browser, pass, { user: USER, circles: "one" });
  await dismissWelcomeModal(page);
  await seedSets(page);
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForSelector('[data-action="home-ex"][data-id="back-squat"]', { timeout: 10000 });
  await audit(page, "Home (היום) with sets");
  if (await page.locator('[data-recap-card] [data-action="open-recap"]').count()) {
    await click(page, '[data-recap-card] [data-action="open-recap"]', ".recap-title");
    await audit(page, "monthly recap");
    await page.evaluate(() => window.switchAppTab("home"));
    await page.waitForSelector('[data-action="home-ex"][data-id="back-squat"]', { timeout: 10000 });
  }
  await click(page, '[data-action="home-ex"][data-id="back-squat"]', '[data-home-composer="num"]');
  await audit(page, "Home logging card, number step");
  // WP-B: a plain set is quiet (a tick and the undo toast); the card stays on the numbers with its sets.
  await click(page, '[data-action="home-save"]', "[data-home-set-row]");
  await audit(page, "Home logging card, sets and rest timer");
  // The done sheet is for a record or a met week; opened here as the day's summary, for its audit.
  await page.evaluate(() => { const m = buildMomentModel(todayISO()); m.entry = entries[0]; openWorkoutMoment(m, { manual: true }); }); // eslint-disable-line no-undef
  await page.waitForSelector("#momentOverlay.open", { timeout: 5000 });
  await audit(page, "done screen");
  if (await page.locator('#momentOverlay.open [data-action="done-share"]').count()) {
    await click(page, '#momentOverlay.open [data-action="done-share"]', "#doneShareLine");
    await audit(page, "done screen, share step");
    await click(page, '#momentOverlay.open [data-action="done-share-back"]');
  }
  await click(page, '#momentOverlay.open [data-action="close-moment"]');
  await page.waitForFunction(() => !document.querySelector("#momentOverlay.open"), null, { timeout: 5000 });
  await page.evaluate(() => { window.showToast("נשמר", { label: "בטלו", run: () => {} }); render(); });
  await page.waitForSelector("#appToastDock :is(button, [role=status], div)", { timeout: 4000 }).catch(() => {});
  await audit(page, "toast with an undo");
  await page.evaluate(() => { window.settleToast(true); render(); });
  await page.evaluate(() => { const b = document.getElementById("updateBanner"); if (b) b.style.display = "block"; });
  await audit(page, "update banner");
  await page.evaluate(() => { const b = document.getElementById("updateBanner"); if (b) b.style.display = "none"; });

  await switchTab(page, "tabCalendarBtn");
  await page.waitForSelector(".journal-seg", { timeout: 8000 });
  await audit(page, "יומן: days");
  await switchTab(page, "tabHistoryBtn");
  await audit(page, "יומן: records");
  if (await page.locator('[data-action="select-history"]').count()) {
    await click(page, '[data-action="select-history"]');
    await audit(page, "יומן: a lift");
  }
  await page.evaluate(() => window.switchAppTab("medals"));
  await audit(page, "יומן: medals");
  await switchTab(page, "tabWodBtn");
  await audit(page, "יומן: WOD");
  await page.evaluate(() => window.switchAppTab("add"));
  await audit(page, "the full log");
  await page.evaluate(() => window.askAppConfirm({ title: "מחיקת הסט", message: "למחוק את הסט?", confirmLabel: "מחיקה", destructive: true, onConfirm: () => {} }));
  await page.waitForSelector("#appConfirmOverlay", { timeout: 4000 });
  await audit(page, "app confirm");
  await click(page, '#appConfirmOverlay [data-action="app-confirm-no"]');

  await switchTab(page, "tabCommunityBtn");
  await page.waitForSelector('[data-community-action="c-gear-open"]', { timeout: 10000 });
  await audit(page, "מעגלים: one circle");
  await click(page, '[data-community-action="c-gear-open"]', '[data-cloud-dialog="circleSheet"].open, .modal-overlay.open');
  await audit(page, "the gear sheet");
  await page.evaluate(() => { state.circles.sheet = null; rerender(); });
  await page.evaluate(() => { state.circles.sheet = { kind: "invite", clubId: state.circles.currentId, link: "", copied: false, error: "" }; rerender(); });
  await page.waitForTimeout(300);
  await audit(page, "the invite sheet");
  await page.evaluate(() => { state.circles.sheet = { kind: "switch" }; rerender(); });
  await audit(page, "the circle switcher");
  await page.evaluate(() => { state.circles.sheet = { kind: "create", clubId: "", link: "", copied: false, error: "" }; rerender(); });
  await audit(page, "create a circle");
  await page.evaluate(() => { state.circles.sheet = { kind: "join" }; rerender(); });
  await audit(page, "join with a code");
  await page.evaluate(() => { state.circles.sheet = null; rerender(); });

  await switchTab(page, "tabMeBtn");
  await page.waitForSelector("[data-me-index]", { timeout: 10000 });
  if (!pass.desktop) await audit(page, "Me index");
  const pages = await page.$$eval("[data-me-index] [data-page]", (els) => els.map((e) => e.dataset.page));
  for (const id of pages) {
    await page.evaluate((p) => window.openMePage(p), id);
    await page.waitForSelector(`#mePage-${id}:not([hidden])`, { timeout: 4000 });
    await audit(page, `Me: ${id}`);
  }
  await page.evaluate(() => window.openMePage("backup"));
  if (await page.locator('[data-action="ask-clear"]:visible').count()) {
    await click(page, '[data-action="ask-clear"]', '[data-action="do-clear"]');
    await audit(page, "Me: backup, delete confirm");
    await click(page, '[data-action="cancel-clear"]');
  }
  check(`${pass.name}: no console errors signed in`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();

  for (const circles of ["none", "several"]) {
    const o = await open(browser, pass, { user: USER, circles });
    await dismissWelcomeModal(o.page);
    await switchTab(o.page, "tabCommunityBtn");
    await o.page.waitForSelector(circles === "none" ? '[data-community-action="c-create-open"]' : '[data-community-action="c-switch-open"]', { timeout: 10000 });
    await o.page.waitForTimeout(300);
    await audit(o.page, `מעגלים: ${circles === "none" ? "no circle" : "several circles"}`);
    await switchTab(o.page, "tabHomeBtn");
    await audit(o.page, `Home with ${circles === "none" ? "no circle" : "several circles"}`);
    await o.ctx.close();
  }
}

// ---- the passes ---------------------------------------------------------------------------
const PASSES = [
  { name: "phone 390", width: 390, axe: true, targets: true },
  { name: "text 200%", width: 320, widths: [320, 360, 375, 390], scale: 2, axe: false, targets: false },
  { name: "desktop 1440", width: 1440, height: 900, axe: true, targets: true, desktop: true },
  // BL-134 (audit A-05): the manifest no longer locks portrait, so a phone on its side is a real layout.
  { name: "landscape 844x390", width: 844, height: 390, axe: false, targets: true, landscape: true },
].filter((p) => !ONLY || p.name.includes(ONLY));

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend — see lib/mockCloud.mjs), style ${STYLE}`);
const browser = await chromium.launch();
// The passes run side by side, each in its own contexts, so the whole sweep stays well inside run-all's limit.
await Promise.all(PASSES.map(async (pass) => {
  const t0 = Date.now();
  const audit = auditor({ ...pass, name: `${STYLE} ${pass.name}` });
  await walkSignedOut(browser, pass, audit);
  await walkSignedIn(browser, pass, audit);
  console.log(`      ${pass.name}: ${Math.round((Date.now() - t0) / 1000)}s`);
}));
await browser.close();
process.exit(failed ? 1 : 0);
