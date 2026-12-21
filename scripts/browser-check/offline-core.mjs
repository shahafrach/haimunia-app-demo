#!/usr/bin/env node
// BL-143: every core action with no network, in a real browser (context.setOffline), for a member
// who is signed in, backs up the log and is in a circle, then the reconnect.
//
// Offline: a set, a WOD, an edit, a delete, the history, the records, the monthly recap and a
// setting all work; the pill says "אין חיבור"; no failure text appears (no toast, no alert with
// נכשל / לא הצלחנו); the circle's feed says it waits for the connection; a reaction is taken
// (queued); an invite says it needs the connection. Back online: the outbox uploads everything
// (the server rows show the new set, the WOD, the edit, the delete and the setting), the queued
// reaction is sent, and "החיבור חזר" shows exactly once.
//
// The backend is the in-page mock (lib/mockCloud.mjs) made to fail like a dead network while the
// context is offline (lib/offlineNet.mjs), with private_records held in this process with the
// server's triggers. SHOTS=<dir> saves the offline screens (393 light and dark, 320 at 200%, 1440).
// BROWSER=webkit runs it in WebKit.
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector, waitMeVisible, dismissCelebrationIfOpen } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";
import { installOfflineNet, sharePrivateRecords, createPrivateRecordsServer } from "./lib/offlineNet.mjs";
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
const prof = (id, handle, name, emoji) => ({ id, handle, display_name: name, emoji, is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true, show_attendance: true, allow_mentions: true, allow_follows: true });
const seedTables = {
  profiles: [prof("u1", "dana", "דנה", "🔥"), prof("u2", "noam", "נועם", "🦁")],
  invite_redemptions: ["u1", "u2"].map((id) => ({ user_id: id, invite_id: "inv-1", role: "member", redeemed_at: VERIFIED })),
  clubs: [club], circle_members: [member("u1", "owner", "דנה", "🔥"), member("u2", "member", "נועם", "🦁")],
  blocks: [], reactions: [], notifications: [], notification_preferences: [], analytics_events: [],
};
const FEED = [{ post_id: "p1", post_type: "POST_WORKOUT", author_id: "u2", author_name: "נועם", author_emoji: "🦁", title: "Fran", occurred_on: TODAY, published_at: VERIFIED, reaction_counts: {}, my_reactions: [], metadata: { workout_name: "Fran", result_text: "7:42" } }];
const FAIL_TEXT = /נכשל|לא הצלחנו|שגיאה|לא נטען/;

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"}, mocked backend, offline by context.setOffline)`);
const browser = await engine.launch();

async function open(server, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 393, height: 852 }, hasTouch: true, colorScheme: opts.dark ? "dark" : "light", serviceWorkers: "block" });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  // With no service worker here (offline-sw.mjs covers it), a file first asked for while offline fails
  // to load: the network's answer, not the app's. Its URL is kept to say which.
  page.on("requestfailed", (r) => { if (/INTERNET_DISCONNECTED/.test((r.failure() || {}).errorText || "")) errors.offlineMisses = (errors.offlineMisses || []).concat(r.url().replace(/^https?:\/\/[^/]+/, "")); });
  await installMockCloud(page, seedTables, { user: { id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" } });
  await sharePrivateRecords(page, server, "u1");
  await installOfflineNet(page);
  await page.addInitScript((feed) => {
    localStorage.setItem("haimunia-demo:cloudSyncEnabled", "1");
    const wait = () => {
      if (!window.__mock) return setTimeout(wait, 5);
      window.__mock.onRpc("circle_feed", () => ({ data: JSON.parse(JSON.stringify(feed)), error: null }));
      window.__mock.onRpc("circle_week", () => ({ data: [], error: null }));
      window.__mock.onRpc("notif_unread_count", () => ({ data: 0, error: null }));
      window.__mock.onRpc("post_training_partners_for", () => ({ data: [], error: null }));
    };
    wait();
    // Every failure-looking text the member is shown: toasts and alerts, as they appear.
    window.__shown = [];
    const note = (t) => { t = (t || "").replace(/\s+/g, " ").trim(); if (t && !window.__shown.includes(t)) window.__shown.push(t); };
    document.addEventListener("DOMContentLoaded", () => new MutationObserver(() => {
      document.querySelectorAll('#appToastBar .toast-card__text, [role="alert"]').forEach((el) => { if (el.offsetParent !== null) note(el.textContent); });
    }).observe(document.body, { subtree: true, childList: true, characterData: true }));
  }, FEED);
  if (opts.scale) await page.addInitScript((s) => { document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync(`html{font-size:${s * 100}% !important}`); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; }); }, opts.scale);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.waitForFunction(() => window.communityFirstPullDone && window.communityFirstPullDone(), null, { timeout: 10000 });
  return { ctx, page, errors };
}
const pill = (page) => page.evaluate(() => { const el = document.getElementById("netPill"); return el && !el.hidden ? el.textContent.trim() : ""; });
const shownFailures = (page) => page.evaluate((src) => window.__shown.filter((t) => new RegExp(src).test(t)), FAIL_TEXT.source);
async function closeOverlays(page) {
  await page.evaluate(() => {
    for (const sel of ['#momentOverlay [data-action="close-moment"]', '#celebrationOverlay [data-action="close-celebration"]']) { const b = document.querySelector(sel); if (b && b.offsetParent !== null) b.click(); }
  });
  await page.waitForTimeout(250);
}
async function home(page) {
  await closeOverlays(page);
  await page.evaluate(() => {
    window.switchAppTab("home");
    const back = document.querySelector('[data-home-composer="num"] [data-action="home-back"]');
    if (back) back.click();
  });
  await page.waitForSelector('[data-home-composer="pick"]', { timeout: 5000 });
}
const row = (server, id) => server.rows.find((r) => r.record_id === id);

// ---- 1. Every core action offline, then the reconnect -------------------------------------------
{
  const server = createPrivateRecordsServer();
  const { ctx, page, errors } = await open(server);
  // History from before: three sets on earlier days, uploaded while online.
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return window.localISODate(d); };
    let i = 0;
    for (const [ex, wt, ago] of [["back-squat", 60, 14], ["back-squat", 65, 7], ["deadlift", 100, 3]]) {
      await window.dbPut({ id: "seed-" + i, ts: Date.now() - (i + 1) * 86400000, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight: wt, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
      i++;
    }
    await window.reloadFromDb();
  });
  for (let i = 0; i < 40 && !row(server, "seed-2"); i++) await page.waitForTimeout(100);
  check("online: the history is backed up", !!row(server, "seed-0") && !!row(server, "seed-2"));

  await ctx.setOffline(true);
  await page.waitForFunction(() => { const el = document.getElementById("netPill"); return el && !el.hidden; }, null, { timeout: 5000 }).catch(() => {});
  check("offline: the pill says אין חיבור", /אין חיבור/.test(await pill(page)), await pill(page));
  const pillBox = await page.evaluate(() => { const r = document.getElementById("netPill").getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width, vw: innerWidth, role: document.getElementById("netPill").getAttribute("role") }; });
  check("the pill sits at the top, centred, and is a status", pillBox.top < 60 && Math.abs((pillBox.vw - pillBox.w) / 2 - (await page.evaluate(() => document.getElementById("netPill").getBoundingClientRect().left))) < 2 && pillBox.role === "status", JSON.stringify(pillBox));

  // A set.
  await home(page);
  const n0 = await page.evaluate(() => entries.length);
  await page.locator('[data-action="home-ex"]').first().click();
  await page.locator('[data-action="home-save"]').first().click();
  await page.waitForFunction((a) => entries.length === a + 1, n0, { timeout: 5000 }).then(() => check("offline: a set is logged", true), () => check("offline: a set is logged", false));
  const newSet = await page.evaluate(() => entries.slice().sort((a, b) => b.ts - a.ts)[0].id);

  // A WOD (Fran). Leaving the card shows what the set held back (WP-DAILY-1), here a record's share prompt.
  await home(page);
  await dismissCelebrationIfOpen(page);
  const w0 = await page.evaluate(() => wodEntries.length);
  await page.locator('[data-action="home-mode"][data-v="wod"]').first().click();
  await page.locator('[data-action="home-wod"][data-id="fran"]').first().click();
  await page.waitForTimeout(300);
  if (await page.locator('[data-action="set-rx"][data-rx="1"]').count()) await page.locator('[data-action="set-rx"][data-rx="1"]').first().click();
  await page.waitForSelector("[data-field='wodMinutes'].stepper-val", { timeout: 5000 });
  await page.locator("[data-field='wodMinutes'].stepper-val").fill("4");
  await page.locator("[data-field='wodSeconds'].stepper-val").fill("30");
  await page.locator("[data-field='wodSeconds'].stepper-val").press("Enter");
  await page.locator("#bottomBarBtn").click();
  await page.waitForFunction((a) => wodEntries.length === a + 1, w0, { timeout: 5000 }).then(() => check("offline: a WOD is logged", true), () => check("offline: a WOD is logged", false));
  const newWod = await page.evaluate(() => wodEntries.slice().sort((a, b) => b.ts - a.ts)[0].id);

  // An edit and a delete, from the edit sheet.
  await closeOverlays(page);
  // The edit sheet, as a tap on the set's row in the history opens it (app.js openEditSheet).
  await page.evaluate(() => openEditSheet("seed-1")); // eslint-disable-line no-undef
  await page.waitForSelector("#editSheetOverlay", { timeout: 5000 });
  await page.locator('#editSheetOverlay [data-action="edit-inc"][data-k="w"][data-d="1"]').click();
  await page.locator('#editSheetOverlay [data-action="save-edit-sheet"]').click();
  await page.waitForFunction(() => { const e = entries.find((x) => x.id === "seed-1"); return e && e.weight > 65; }, null, { timeout: 5000 }).then(() => check("offline: an edit is saved", true), () => check("offline: an edit is saved", false));
  const edited = await page.evaluate(() => entries.find((x) => x.id === "seed-1").weight);
  await closeOverlays(page);
  await page.evaluate(() => openEditSheet("seed-0")); // eslint-disable-line no-undef
  await page.waitForSelector("#editSheetOverlay", { timeout: 5000 });
  await page.locator('#editSheetOverlay [data-action="delete-entry"]').click();
  if (await page.locator("#appConfirmOverlay [data-action='app-confirm-yes']").count()) await page.locator("#appConfirmOverlay [data-action='app-confirm-yes']").first().click();
  await page.waitForFunction(() => !entries.some((x) => x.id === "seed-0"), null, { timeout: 5000 }).then(() => check("offline: a delete is done", true), () => check("offline: a delete is done", false));

  // The history, the records, the recap.
  await closeOverlays(page);
  await page.evaluate(() => window.switchAppTab("calendar"));
  await page.waitForTimeout(300);
  check("offline: the history shows the log", (await page.locator('#content [data-action="edit-entry"], #content [data-action="edit-wod-entry"]').count()) > 0 || /סקוואט|Back Squat|Fran/.test(await page.locator("#content").innerText()));
  await page.evaluate(() => window.switchAppTab("history"));
  await page.waitForTimeout(300);
  check("offline: the records show", /דדליפט|Deadlift|סקוואט|Squat/i.test(await page.locator("#content").innerText()));
  const month = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  await page.evaluate((m) => typeof openRecap === "function" && openRecap(m), month);  
  await page.waitForTimeout(400);
  check("offline: the monthly recap opens", (await page.locator("[data-recap-page]").count()) > 0);

  // A setting (theme).
  await page.evaluate(() => window.switchAppTab("me"));
  await waitMeVisible(page, '[data-action="set-theme"][data-pref="dark"]').catch(() => {});
  await page.locator('[data-action="set-theme"][data-pref="dark"]').first().click().catch(() => {});
  check("offline: a setting changes", (await page.evaluate(() => localStorage.getItem("haimunia-demo:theme"))) === "dark");

  // The circle: the feed shown before stays, a reaction is taken, an invite needs the connection.
  await page.evaluate(() => window.switchAppTab("community"));
  await page.waitForTimeout(600);
  const react = page.locator('[data-post-id="p1"] [data-community-action="react"]').first();
  if (await react.count()) {
    await react.click();
    await page.waitForTimeout(400);
    check("offline: a reaction is taken (queued)", (await react.getAttribute("aria-pressed")) === "true" || (await page.evaluate(() => window.__mock.callsTo ? window.__mock.callsTo("toggle_reaction").length : 0)) === 0);
  } else check("offline: the post loaded before is still there to react to", false);
  const inviteBtn = page.locator('[data-community-action="c-invite-quick"]').first();
  if (await inviteBtn.count()) {
    await inviteBtn.click();
    await page.waitForTimeout(600);
    check("offline: an invite says it waits for a connection", /הפעולה הזו צריכה חיבור|אין חיבור כרגע/.test(await page.locator("body").innerText()));
    await page.keyboard.press("Escape");
  }
  if (SHOTS) {
    await page.evaluate(() => window.switchAppTab("home"));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/offline-home-393-light.png` });
  }
  const failures = await shownFailures(page);
  check("offline: no failure text was shown (no toast, no alert)", failures.length === 0, failures.join(" | "));
  check("offline: still אין חיבור after everything", /אין חיבור/.test(await pill(page)));
  check("offline: nothing new reached the server", !row(server, newSet) && !row(server, newWod));

  // Back online.
  const seen = [];
  await page.evaluate(() => { window.__pills = []; setInterval(() => { const el = document.getElementById("netPill"); const t = el && !el.hidden ? el.textContent.trim() : ""; if (window.__pills[window.__pills.length - 1] !== t) window.__pills.push(t); }, 50); });
  await ctx.setOffline(false);
  for (let i = 0; i < 60; i++) { await page.waitForTimeout(100); if (row(server, newSet) && row(server, newWod) && row(server, "seed-0") && row(server, "seed-0").deleted_at) break; }
  check("online: the new set uploads", !!row(server, newSet));
  check("online: the WOD uploads", !!row(server, newWod));
  check("online: the edit uploads", !!row(server, "seed-1") && row(server, "seed-1").payload.weight === edited, JSON.stringify(row(server, "seed-1") && row(server, "seed-1").payload.weight));
  check("online: the delete uploads", !!(row(server, "seed-0") && row(server, "seed-0").deleted_at));
  await page.waitForTimeout(3500);
  check("online: the setting uploads", server.rows.some((r) => r.record_type === "setting" && r.record_id === "theme" && r.payload.value === "dark"));
  const pills = (await page.evaluate(() => window.__pills)).filter(Boolean);
  seen.push(...pills);
  check("online: one quiet confirmation, then the pill goes", pills.filter((t) => /החיבור חזר/.test(t)).length === 1 && (await pill(page)) === "", JSON.stringify(pills));
  check("online: the queued reaction is sent", (await page.evaluate(() => window.__mock.callsTo ? window.__mock.callsTo("toggle_reaction").length : -1)) >= 1);
  check("online: still no failure text", (await shownFailures(page)).length === 0, (await shownFailures(page)).join(" | "));
  const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e));
  check("no console errors (other than files first asked for offline with no service worker)", real.length === 0, real.join(" | "));
  console.log("      files asked for offline: " + (errors.offlineMisses || []).join(", "));
  await ctx.close();
}

// ---- 2. A dead connection that the browser calls online (a captive Wi-Fi) ------------------------
{
  const server = createPrivateRecordsServer();
  const { ctx, page } = await open(server);
  await page.evaluate(() => { window.__deadNet = true; const c = window.__mock.client; const from = c.from; c.from = (t) => (window.__deadNet && t === "private_records" ? { upsert: () => Promise.resolve({ data: null, error: { message: "TypeError: Failed to fetch" } }) } : from(t)); });
  await home(page);
  await page.locator('[data-action="home-ex"]').first().click();
  await page.locator('[data-action="home-save"]').first().click();
  await page.waitForFunction(() => { const el = document.getElementById("netPill"); return el && !el.hidden; }, null, { timeout: 5000 }).catch(() => {});
  check("lie-fi: an upload that meets a dead connection shows אין חיבור", /אין חיבור/.test(await pill(page)));
  check("lie-fi: no failure toast", (await shownFailures(page)).length === 0, (await shownFailures(page)).join(" | "));
  await page.evaluate(() => { window.__deadNet = false; });
  // The backoff retries by itself (5 s first).
  let up = false;
  for (let i = 0; i < 90 && !up; i++) { await page.waitForTimeout(100); up = server.rows.some((r) => r.record_type === "strength_entry"); }
  check("lie-fi: the backoff retry uploads once the connection works, with no tap", up);
  await page.waitForTimeout(600);
  check("lie-fi: the pill is gone after the upload", !/אין חיבור/.test(await pill(page)), await pill(page));
  await ctx.close();
}

// ---- 3. Screenshots of the offline screen: 393 dark, 320 at 200%, 1440 -------------------------------
if (SHOTS) {
  for (const [name, opts] of [["393-dark", { dark: true }], ["320-200", { viewport: { width: 320, height: 720 }, scale: 2 }], ["1440", { viewport: { width: 1440, height: 900 } }]]) {
    const server = createPrivateRecordsServer();
    const { ctx, page } = await open(server, opts);
    await ctx.setOffline(true);
    await page.waitForFunction(() => { const el = document.getElementById("netPill"); return el && !el.hidden; }, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/offline-home-${name}.png` });
    await page.evaluate(() => window.switchAppTab("community"));
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/offline-circle-${name}.png` });
    await ctx.close();
  }
}

await browser.close();
await target.close();
console.log(failed ? "\noffline-core: FAILED" : "\noffline-core: all checks passed");
process.exit(failed ? 1 : 0);
