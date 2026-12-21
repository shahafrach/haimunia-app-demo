#!/usr/bin/env node
// Accessibility sweep of the account screens (sign-up explainer, login, forgot password, two-step login gate,
// Me: security panel, notification schedules) and the weekly summary, in real Chromium. Home-port batch 2, feature 5.
//
// For every screen it measures, rather than reads the CSS:
//   * touch targets: every visible interactive control is at least 44x44 CSS px (or sits inside a label row that is);
//   * axe serious/critical WCAG 2.2 AA violations in the default look;
//   * colour contrast (axe, real pixels) in the one brand, Iron Ledger (BL-90; the six palettes retired), light and dark;
//   * no positive tabindex, and the Tab order follows the screen top to bottom;
//   * no horizontal overflow at 320 px (RTL);
//   * with prefers-reduced-motion: no endless animation is running.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { switchTab, consoleErrorCollector, dismissWelcomeModal, waitMeVisible, revealMe } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const PALETTES = ["iron-ledger"]; // one brand since BL-90: the file keeps its name for run-all and the docs
const MODES = ["light", "dark"];
const MIN_TARGET = 44;

let failed = false;
const check = (label, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " - " + detail : ""}`); if (!ok) failed = true; };

const target = await resolveLocalOnlyTarget();
const VERIFIED = new Date().toISOString();
const SEED = {
  profiles: [{ id: "u1", handle: "dana", display_name: "דנה", is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true }],
  invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
  community_feed: [], notification_preferences: [], reminder_prefs: [],
};

// BL-11: Face ID (a passkey) on the login, forgot-password, sign-up code and Me screens. Chrome's own WebAuthn is
// replaced by a stub (no ceremony runs here) and the mock client gets Supabase's split passkey calls, so the
// buttons render as a member with a phone that has Face ID would see them.
async function withPasskeys(page) {
  await page.addInitScript(() => {
    const no = () => Promise.reject(new DOMException("not here", "NotAllowedError"));
    const creds = { get: (o) => (o && o.mediation === "conditional") ? new Promise((res, rej) => o.signal && o.signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")))) : no(), create: no };
    Object.defineProperty(navigator, "credentials", { configurable: true, get: () => creds });
    const a = window.__mock && window.__mock.client.auth;
    if (!a) return;
    a._startPasskeyAuthentication = async () => ({ data: { challenge_id: "c1", options: { challenge: "AAAA" } }, error: null });
    a._verifyPasskeyAuthentication = async () => ({ data: null, error: { message: "not here" } });
    a._startPasskeyRegistration = async () => ({ data: { challenge_id: "r1", options: { challenge: "BBBB", user: { id: "AAAA", name: "x", displayName: "x" } } }, error: null });
    a._verifyPasskeyRegistration = async () => ({ data: null, error: { message: "not here" } });
  });
}

async function setLook(page, palette, mode) {
  void palette;
  await page.evaluate((m) => { document.documentElement.setAttribute("data-theme", m); }, mode);
  await page.waitForTimeout(40);
}
// The header draws the logo over the scene; axe cannot see a CSS background image
// and, in an explicit light theme, compares it with the page colour instead (a false 1.09:1). Checked by eye on
// a screenshot: white on the dark photo. Everything else on the page is measured.
const AXE_CONTEXT = { exclude: [[".header-logo"]] };
async function axe(page, opts) {
  await page.evaluate(axeSource);
  return page.evaluate(async ([ctx, o]) => await window.axe.run(ctx, o), [AXE_CONTEXT, opts]);
}

/** Interactive controls smaller than 44 px in either direction, unless a label row around them is big enough. */
async function smallTargets(page) {
  return page.evaluate((min) => {
    const sel = "button, a[href], select, input:not([type=hidden]), textarea, [role=button], [role=switch], [role=tab], summary";
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (el.closest("[hidden], [aria-hidden=true], .modal-overlay:not(.open)")) continue;
      let w = r.width, h = r.height;
      const label = el.closest("label");
      if (label) { const lr = label.getBoundingClientRect(); w = Math.max(w, lr.width); h = Math.max(h, lr.height); }
      // Inline links inside a sentence are exempt (WCAG 2.5.8 inline exception).
      if (el.tagName === "A" && el.closest("p, li") && cs.display === "inline") continue;
      if (w < min - 0.5 || h < min - 0.5) out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.dataset && el.dataset.communityAction ? "[" + el.dataset.communityAction + "]" : ""} ${Math.round(w)}x${Math.round(h)} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}"`);
    }
    return out;
  }, MIN_TARGET);
}

/** Tab through the page; the visual order must not jump back up the screen. */
async function tabOrderProblems(page) {
  const positive = await page.evaluate(() => [...document.querySelectorAll("[tabindex]")].filter((e) => Number(e.getAttribute("tabindex")) > 0).length);
  const ys = [];
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  // Only the screen's own content (#content) is judged; the header and the bottom bar are fixed furniture.
  for (let i = 0; i < 70; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => { const e = document.activeElement; if (!e || !e.closest("#content")) return null; const r = e.getBoundingClientRect(); const sc = e.closest(".me-sheet__body"); const again = e.__tabSeen === true; e.__tabSeen = true; return { y: r.top + window.scrollY + (sc ? sc.scrollTop : 0), again, name: e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + "[" + (e.dataset.communityAction || e.dataset.action || e.name || "") + "]", pos: getComputedStyle(e).position }; });
    if (!stop) continue;
    // A full lap (the first stop again, even if the screen redrew in between) ends the walk.
    if (stop.again || (ys.length && stop.name === ys[0].name && Math.abs(stop.y - ys[0].y) < 2)) break;
    ys.push(stop);
  }
  let jumps = 0;
  const where = [];
  for (let i = 1; i < ys.length; i++) if (ys[i].y < ys[i - 1].y - 12) { jumps++; where.push(`${ys[i - 1].name}@${Math.round(ys[i - 1].y)} -> ${ys[i].name}@${Math.round(ys[i].y)}`); }
  if (process.env.A11Y_DEBUG && where.length) console.log("      jumps: " + where.join(" ; "));
  return { positive, jumps, count: ys.length };
}

async function auditScreen(page, label, { tabs = true } = {}) {
  await setLook(page, "iron-ledger", "light");
  const small = await smallTargets(page);
  check(`${label}: every control is at least ${MIN_TARGET}px`, small.length === 0, small.slice(0, 4).join(" | "));
  const res = await axe(page, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
  const blocking = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  check(`${label}: axe serious/critical`, blocking.length === 0, blocking.map((v) => `${v.id}×${v.nodes.length}: ${v.nodes[0].target.join(" ")}`).join(" | "));
  const bad = [];
  for (const p of PALETTES) for (const m of MODES) {
    await setLook(page, p, m);
    const r = await axe(page, { runOnly: { type: "rule", values: ["color-contrast"] } });
    if (r.violations.length) bad.push(`${p}/${m}: ${r.violations[0].nodes.length} node(s), e.g. ${r.violations[0].nodes[0].target.join(" ")}`);
  }
  check(`${label}: text contrast in light and dark`, bad.length === 0, bad.slice(0, 3).join(" | "));
  await setLook(page, "iron-ledger", "light");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${label}: no sideways scroll`, overflow <= 1, `${overflow}px`);
  if (tabs) {
    const t = await tabOrderProblems(page);
    check(`${label}: focus order follows the screen`, t.positive === 0 && t.jumps <= 1, `tabindex>0: ${t.positive}, jumps back: ${t.jumps}, stops: ${t.count}`);
  }
  const endless = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.getTiming().iterations === Infinity).length);
  check(`${label}: no endless animation under reduced motion`, endless === 0, `${endless} running`);
}

const browser = await chromium.launch();
for (const [width, name] of [[320, "320px"]]) {
  // ---- signed out ----
  const out = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  const errs = await consoleErrorCollector(out);
  await installMockCloud(out, SEED, { user: null });
  await withPasskeys(out);
  await out.goto(target.url, { waitUntil: "networkidle" });
  await out.waitForSelector("#app", { state: "visible", timeout: 30000 });
  // The welcome sheet, first thing a new member sees (audit M1, M2): measured before it is dismissed.
  await out.waitForSelector("#welcomeOverlay.open", { timeout: 15000 });
  await auditScreen(out, `welcome ${name}`, { tabs: false });
  await out.setViewportSize({ width: 1280, height: 800 });
  const wl = await out.evaluate(() => {
    const r = document.querySelector("#welcomeOverlay .welcome-scene").getBoundingClientRect();
    const t = document.getElementById("welcomeTitle").getBoundingClientRect();
    return { center: r.left + r.width / 2, vw: document.documentElement.clientWidth, titleTop: t.top - r.top };
  });
  check("welcome 1280px: the sheet is centred", Math.abs(wl.center - wl.vw / 2) <= 2, `sheet centre ${Math.round(wl.center)} vs ${wl.vw / 2}`);
  check("welcome 1280px: the title does not touch the top edge", wl.titleTop >= 16, `${Math.round(wl.titleTop)}px`);
  await out.setViewportSize({ width, height: 800 });
  await dismissWelcomeModal(out);
  await switchTab(out, "tabCommunityBtn");
  await out.waitForSelector('[data-community-action="start-signup"]', { timeout: 20000 });
  check("signed-out gate explains sign-up before it starts", (await out.locator("[data-signup-explainer]").count()) === 1);
  await auditScreen(out, `gate ${name}`);
  await out.click('[data-community-action="show-login"]');
  await out.waitForSelector("#communityLogin");
  await out.waitForSelector('[data-passkey-signin="ready"]', { timeout: 8000 });
  check(`login ${name}: Face ID is the first button, before the password form`, await out.evaluate(() => !!(document.querySelector('[data-passkey-signin="ready"]').compareDocumentPosition(document.getElementById("communityLogin")) & Node.DOCUMENT_POSITION_FOLLOWING)));
  await auditScreen(out, `login ${name}`);
  await out.click('[data-community-action="gate-back"]').catch(() => {});
  await out.evaluate(() => { state.ui.recovery.view = "form"; state.ui.gateView = "login"; rerender(); });
  await out.waitForSelector("#communityRecover");
  await out.waitForSelector('[data-passkey-signin="ready"]', { timeout: 8000 });
  check(`forgot password ${name}: the three ways back, Face ID first`, (await out.locator("[data-recovery-ways]").count()) === 1);
  await auditScreen(out, `forgot password ${name}`);
  check("no console errors (signed out)", errs.length === 0, errs.slice(0, 2).join(" | "));
  await out.close();

  // ---- signed in ----
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, SEED, { user: { id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" } });
  await withPasskeys(page);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 30000 });
  await dismissWelcomeModal(page);
  await page.evaluate(() => switchAppTab("me"));
  await waitMeVisible(page, "#communityHead", 20000);
  await page.evaluate(() => {
    state.ui.mfa.has = false; state.ui.recovery.has = true;
    state.notif.prefsLoaded = true;
    state.notif.prefs = { workout_reminder: "in_app", weekly_digest: "in_app" };
    state.notif.reminder = { loaded: true, row: { workout_days: [0, 2], workout_hour: 18, workout_minute: 0 }, saving: false };
    rerender();
  });
  check("Me shows the security panel and both schedules", (await page.locator("#mfaPanel").count()) === 1 && (await page.locator("[data-reminder-schedule]").count()) === 2);
  await revealMe(page, "#mfaPanel"); // BL-116: כניסה ושמירה is its own page
  await auditScreen(page, `Me: security off + schedules ${name}`);
  await revealMe(page, "[data-reminder-schedule]");
  await auditScreen(page, `Me: notifications and schedules ${name}`);
  await revealMe(page, "#mfaPanel");
  // A press that gives the window focus first re-renders (focus -> loadNotifUnread -> rerender) and swallows the
  // click, an older quirk this row leaves alone; a first tap on the heading gives the window focus.
  await page.click("#passkeyPanel h2");
  await page.waitForTimeout(200);
  await page.click('[data-community-action="passkey-reauth-open"]');
  await page.waitForSelector("#communityPasskeyReauth");
  await auditScreen(page, `Me: Face ID, password asked once ${name}`);
  await page.evaluate(() => { markFreshSignIn(); passkeyEnroll.reauthOpen = false; rerender(); });
  await page.waitForSelector('[data-passkey-enroll="ready"]', { timeout: 8000 });
  await auditScreen(page, `Me: Face ID ready to turn on ${name}`);
  await page.evaluate(() => { const r = state.ui.recovery; r.view = "show"; r.source = "signup"; r.code = "ABCD-EFGH-JKLM-NPQR"; r.saved = false; rerender(); });
  await page.waitForSelector('[data-passkey-enroll="ready"]', { timeout: 8000 });
  check(`sign-up code ${name}: the Face ID button comes right after the code, and waits for "שמרתי"`, await page.evaluate(() => { const b = document.querySelector('[data-passkey-enroll="ready"]'); return b.disabled && !!(document.querySelector("[data-recovery-code]").compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }));
  await auditScreen(page, `sign-up code with Face ID ${name}`);
  await page.evaluate(() => { const r = state.ui.recovery; r.view = null; r.source = null; r.code = null; rerender(); });
  await page.evaluate(() => { state.ui.mfa.enroll = { factorId: "f", qr: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>", secret: "JBSWY3DPEHPK3PXP" }; rerender(); });
  await auditScreen(page, `Me: two-step enrol ${name}`);
  await page.evaluate(() => { state.ui.mfa.enroll = null; state.ui.mfa.has = true; state.ui.mfa.disableOpen = true; state.ui.mfa.signOutAllOpen = true; rerender(); });
  await auditScreen(page, `Me: two-step on, confirm forms ${name}`);
  await page.evaluate(() => { state.ui.mfa.challenge = true; rerender(); });
  check("the code gate replaces the account screen", (await page.locator("#communityMfaChallenge").count()) === 1 && (await page.locator("#mfaPanel").count()) === 0);
  await auditScreen(page, `two-step login gate ${name}`);
  await page.evaluate(() => { state.ui.mfa.recover = true; rerender(); });
  await auditScreen(page, `two-step recovery form ${name}`);
  await page.evaluate(() => { state.ui.mfa.challenge = false; state.ui.mfa.recover = false; rerender(); });
  await page.evaluate(() => {
    const d = (n) => window.localISODate(new Date(Date.now() - n * 86400000)); // BL-131: the local day
    for (let i = 0; i < 5; i++) entries.push({ id: "e" + i, exerciseId: "back-squat", date: d(i * 2), ts: Date.now() - i * 2 * 86400000, type: "reps", weight: 100 + (5 - i) * 2.5, reps: 5, sets: 3 });
  });
  await switchTab(page, "tabHistoryBtn");
  // BL-106: שיאים is the records list only (the weekly summary left it).
  await page.waitForSelector("#content .scene-page--progress .li", { timeout: 8000 }).catch(() => {});
  check("records screen shows the records list", (await page.locator("#content .scene-page--progress .li").count()) >= 1);
  await auditScreen(page, `Progress ${name}`);
  check("no console errors (signed in)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
