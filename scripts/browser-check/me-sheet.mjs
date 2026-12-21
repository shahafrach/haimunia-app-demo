#!/usr/bin/env node
// WP-D (I-24, I-13, I-14, I-23): Me is a full-height sheet from the avatar, and every Me item is within
// two taps of any tab: the avatar, then a row. Checks, on an iPhone-sized touch screen:
//  - the tab bar has three items and none of them is Me; every route is still reachable;
//  - from היום, יומן and מעגלים the avatar opens #meSheet over the screen, the tab bar is under it;
//  - every row of Me's index opens its page (tap 2), with its title and at least one control in view;
//  - Me closes by סיום, by Escape, by a drag down (src/sheet.js), by a swipe from the leading edge and by
//    the system back, and each time the screen it was opened from is back at its scroll;
//  - the backup row is a status line, the version shows only in אודות, the update notice is a quiet pill.
// Touches are TouchEvent-shaped events; the check runs in Chromium and in WebKit (CI installs both).
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`); if (!ok) failed = true; }
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (Chromium and WebKit, mocked backend)`);
const W = 393, H = 852;
const engines = [["chromium", chromium], ["webkit", webkit]];
// Signed in, in a circle: the account's pages (פרופיל, כניסה ושמירה, התראות) are two taps away too.
const ME = "11111111-1111-4111-8111-111111111111", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SEED = {
  profiles: [{ id: ME, handle: "member_me", display_name: "בדיקה", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME } }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 3 }], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
async function signedIn(name, engine, browser) {
  const context = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true, isMobile: engine === chromium, locale: "he-IL", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, SEED, { user: { id: ME } });
  await page.addInitScript(() => { const m = window.__mock; if (m) { for (const f of ["circle_feed", "circle_week", "post_training_partners_for"]) m.onRpc(f, () => ({ data: [], error: null })); m.onRpc("notif_unread_count", () => ({ data: 0, error: null })); } });
  await page.goto(target.url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  await page.waitForFunction(() => window.BLMe, null, { timeout: 10000 });
  await page.waitForTimeout(800);
  await page.locator("#meAvatarBtn").tap();
  await page.waitForTimeout(700);
  const rows = await page.evaluate(() => [...document.querySelectorAll("#meSheet [data-action=me-open-page]")].map((b) => b.dataset.page));
  check(`${name} signed in, in a circle: three tabs`, await page.evaluate(() => [...document.querySelectorAll("#bottomTabBar .tabbtn")].filter((b) => !b.hidden).length === 3));
  check(`${name} signed in: Me lists the account's pages`, ["profile", "security", "notif", "display", "backup", "about"].every((r) => rows.includes(r)), rows.join(","));
  for (const id of rows) {
    await page.locator(`#meSheet [data-action=me-open-page][data-page="${id}"]`).tap();
    await page.waitForTimeout(450);
    const n = await page.evaluate((id) => { const pg = document.querySelector(`[data-me-page="${id}"]:not([hidden])`); return pg ? [...pg.querySelectorAll("button, a[href], input, select, summary")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.top < innerHeight && r.bottom > 0; }).length : 0; }, id);
    check(`${name} signed in: tap 2 opens "${id}" with its controls in view`, n >= 2, String(n));
    await page.locator(`[data-me-page="${id}"] [data-action="me-close-page"]`).tap();
    await page.waitForTimeout(450);
  }
  // In a circle the מעגלים tab is there, and its avatar opens Me as a sheet with the tab bar under it.
  await page.locator("#meSheet .me-sheet__done").first().tap(); await page.waitForTimeout(700);
  await page.locator("#tabCommunityBtn").tap(); await page.waitForTimeout(700);
  await page.locator("#meAvatarBtn:visible, .journal-head__av:visible").first().tap(); await page.waitForTimeout(700);
  const cg = await page.evaluate(() => {
    const p = document.querySelector("#meSheet.open .me-sheet__panel"); if (!p) return null;
    const r = p.getBoundingClientRect(), bar = document.getElementById("bottomNavWrap").getBoundingClientRect();
    const hit = document.elementFromPoint(bar.left + bar.width / 2, Math.min(innerHeight - 40, bar.top + 20));
    return { h: Math.round(r.height), top: Math.round(r.top), barCovered: !document.getElementById("bottomNavWrap").contains(hit) };
  });
  check(`${name} signed in: #tabCommunityBtn: the avatar opens Me as a full-height sheet over the tab bar`, !!cg && cg.h > 700 && cg.top < 90 && cg.barCovered, JSON.stringify(cg));
  check(`${name} signed in: no console errors`, errors.length === 0, errors.join(" | "));
  await context.close();
}
async function run(name, engine, browser) {
  const context = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true, isMobile: engine === chromium, locale: "he-IL", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page);
  await page.addInitScript(() => { window.__blMotion = true; });
  await page.goto(target.url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  await page.evaluate(async () => {
    document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open"));
    for (let d = 1; d < 30; d++) {
      const date = window.localISODate(new Date(Date.now() - d * 86400000));
      await window.dbPut({ id: "m-" + d, ts: Date.parse(date + "T08:00:00"), updatedAt: Date.now(), exerciseId: d % 2 ? "back-squat" : "deadlift", type: "reps", weight: 60 + d, reps: 5, sets: 1, date, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    }
    await window.reloadFromDb(); window.switchAppTab("home");
  });
  await page.waitForFunction(() => window.BLSheet && window.BLMe, null, { timeout: 10000 });
  await page.waitForTimeout(400);

  const swipe = (page, x0, y0, x1, y1, steps = 10, gap = 16) => page.evaluate(async ({ x0, y0, x1, y1, steps, gap }) => {
    const el = document.elementFromPoint(x0, y0);
    const fire = (type, x, y) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      const t = [{ clientX: x, clientY: y, target: el }];
      Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : t });
      Object.defineProperty(e, "changedTouches", { value: t });
      (el || document.body).dispatchEvent(e);
    };
    fire("touchstart", x0, y0);
    for (let i = 1; i <= steps; i++) { await new Promise((r) => setTimeout(r, gap)); fire("touchmove", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); }
    fire("touchend", x1, y1);
  }, { x0, y0, x1, y1, steps, gap });
  const meOpen = () => page.evaluate(() => !!document.querySelector("#meSheet.open"));
  const settle = () => page.waitForTimeout(700);
  /** Taps the visible avatar of the current screen (the header's, or יומן's own). */
  async function tapAvatar() {
    const sel = await page.evaluate(() => {
      const a = document.getElementById("meAvatarBtn");
      if (a && !a.hidden && a.getBoundingClientRect().width) return "#meAvatarBtn";
      return ".journal-head__av";
    });
    await page.locator(sel).first().tap();
    await settle();
  }

  // The tab bar: BL-150 (solo first), a member in no circle has two items, none of them Me;
  // circles is reached from Me's one row. Every route is reachable.
  const bar = await page.evaluate(() => [...document.querySelectorAll("#bottomTabBar [data-action=switch-tab]")].filter((b) => !b.hidden).map((b) => b.dataset.tab));
  check(`${name}: ` + "with no circle the tab bar has two items and Me is not one of them", bar.length === 2 && !bar.includes("me") && !bar.includes("community"), bar.join(","));
  const routes = [...bar];
  await tapAvatar();
  if (await page.locator('[data-me-circles="1"]').count()) routes.push("community");
  await page.locator("#meSheet .me-sheet__done").first().tap(); await settle();
  // יומן's segments, Home's full-log link and the avatar reach the rest.
  await page.tap("#tabJournalBtn"); await settle();
  const segs = await page.evaluate(() => [...document.querySelectorAll(".journal-seg [data-tab]")].map((b) => b.dataset.tab));
  await page.tap("#tabHomeBtn"); await settle();
  const addLink = await page.evaluate(() => !!document.querySelector('#content [data-action="switch-tab"][data-tab="add"]'));
  const reach = new Set([...routes, ...segs, ...(addLink ? ["add"] : [])]);
  for (const r of ["home", "add", "calendar", "history", "medals", "wod", "community"]) check(`${name}: ` + `route ${r} is reachable${r === "community" ? " (Me's circles row)" : " without Me"}`, reach.has(r));

  // From every tab: the avatar opens the sheet; the tab bar is under it; each row opens its page (2 taps).
  for (const t of ["#tabHomeBtn", "#tabJournalBtn"]) {
    await page.tap(t); await settle();
    await tapAvatar();
    check(`${name}: ` + `${t}: tap 1, the avatar, opens Me as a sheet`, await meOpen());
    const geo = await page.evaluate(() => {
      const p = document.querySelector("#meSheet .me-sheet__panel").getBoundingClientRect();
      const bar = document.getElementById("bottomNavWrap").getBoundingClientRect();
      const hit = document.elementFromPoint(bar.left + bar.width / 2, Math.min(innerHeight - 40, bar.top + 20));
      return { top: Math.round(p.top), h: Math.round(p.height), barCovered: !document.getElementById("bottomNavWrap").contains(hit), under: !!document.querySelector(".me-under[data-in]"), done: !!document.querySelector("#meSheet .me-sheet__done") };
    });
    check(`${name}: ` + `${t}: full height, the tab bar under it, the screen behind, a close control`, geo.h > 700 && geo.top < 90 && geo.barCovered && geo.under && geo.done, JSON.stringify(geo));
    const rows = await page.evaluate(() => [...document.querySelectorAll("#meSheet [data-action=me-open-page]")].map((b) => b.dataset.page));
    check(`${name}: ` + `${t}: Me lists its pages`, rows.length >= 3 && rows.includes("backup") && rows.includes("about"), rows.join(","));
    for (const id of rows) {
      await page.locator(`#meSheet [data-action=me-open-page][data-page="${id}"]`).tap();
      await page.waitForTimeout(450);
      const shown = await page.evaluate((id) => {
        const pg = document.querySelector(`[data-me-page="${id}"]`);
        if (!pg || pg.hidden) return { ok: false };
        const vis = [...pg.querySelectorAll("button, a[href], input, select, summary")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.height && r.top < innerHeight && r.bottom > 0 && !el.closest("[hidden]"); });
        return { ok: true, title: document.getElementById("mePageTitle-" + id).textContent.trim(), controls: vis.length };
      }, id);
      check(`${name}: ` + `${t}: tap 2 opens "${id}" with its controls in view`, shown.ok && shown.controls >= 2, JSON.stringify(shown));
      await page.locator(`[data-me-page="${id}"] [data-action="me-close-page"]`).tap();
      await page.waitForTimeout(450);
    }
    await page.locator("#meSheet .me-sheet__done").tap();
    await settle();
    // The screen comes back where it was: scrolled, then Me opened by a click (a tap would scroll the
    // header's avatar into view first), then closed by סיום.
    await page.evaluate(() => window.scrollTo(0, 120));
    await page.waitForTimeout(300);
    const y0 = await page.evaluate(() => Math.round(window.scrollY));
    await page.evaluate(() => (document.querySelector("#meAvatarBtn:not([hidden])") || document.querySelector(".journal-head__av")).click());
    await settle();
    await page.locator("#meSheet .me-sheet__done").tap();
    await settle();
    const back = await page.evaluate(() => ({ open: !!document.getElementById("meSheet"), under: !!document.querySelector(".me-under"), y: Math.round(window.scrollY), state: history.state }));
    check(`${name}: ` + `${t}: סיום closes Me back to the same screen and scroll`, !back.open && !back.under && Math.abs(back.y - y0) < 4 && !(back.state && back.state.meSheet), JSON.stringify({ ...back, y0 }));
  }

  // The other ways out.
  await page.tap("#tabHomeBtn"); await settle();
  await tapAvatar();
  await page.keyboard.press("Escape"); await settle();
  check(`${name}: ` + "Escape closes Me", !(await meOpen()));
  await tapAvatar();
  await page.evaluate(() => history.back()); await settle();
  check(`${name}: ` + "the system back closes Me", !(await meOpen()));
  await tapAvatar();
  await swipe(page, W - 4, 420, W - 330, 424, 10, 16); await settle();
  check(`${name}: ` + "a swipe from the leading edge closes Me", !(await meOpen()));
  await tapAvatar();
  const top = await page.evaluate(() => Math.round(document.querySelector("#meSheet .me-sheet__panel").getBoundingClientRect().top));
  await swipe(page, W / 2, top + 30, W / 2, top + 520, 12, 16); await settle();
  check(`${name}: ` + "a drag down closes Me (src/sheet.js)", !(await meOpen()));
  check(`${name}: ` + "and leaves no history entry behind", await page.evaluate(() => !(history.state && (history.state.meSheet || history.state.mePage))));

  // What Me says.
  await tapAvatar();
  const facts = await page.evaluate(() => ({
    backupSub: (document.querySelector('#meSheet [data-page="backup"] .s4-row__main span') || {}).textContent || "",
    versions: [...document.querySelectorAll("#meSheet .me-foot__version")].map((v) => v.closest("[data-me-page]") && v.closest("[data-me-page]").dataset.mePage),
  }));
  check(`${name}: ` + "the backup row is a status line, not a list of contents", !/קובץ גיבוי|מחיקה/.test(facts.backupSub), facts.backupSub);
  check(`${name}: ` + "the version shows once, in אודות", facts.versions.length === 1 && facts.versions[0] === "about", facts.versions.join(","));
  await page.locator("#meSheet .me-sheet__done").tap(); await settle();
  const pill = await page.evaluate(() => { const b = document.getElementById("updateBanner"); b.style.display = "block"; const r = b.getBoundingClientRect(); const out = { w: Math.round(r.width), h: Math.round(r.height), text: b.textContent.replace(/\s+/g, " ").trim() }; b.style.display = "none"; return out; });
  check(`${name}: ` + "the update notice is a quiet pill, not a full-width bar", pill.w < W - 40 && pill.h <= 56 && /עדכון/.test(pill.text), JSON.stringify(pill));

  check(`${name}: ` + "no console errors", errors.length === 0, errors.join(" | "));
  await context.close();
}
for (const [name, engine] of engines) {
  let browser;
  try { browser = await engine.launch(); } catch (e) {
    if (process.env.CI) { check(`${name}: the browser launches`, false, String(e.message || e).split("\n")[0]); continue; }
    console.log(`SKIP  ${name}: not installed on this machine (${String(e.message || e).split("\n")[0].slice(0, 80)})`);
    continue;
  }
  await run(name, engine, browser);
  await signedIn(name, engine, browser);
  await browser.close();
}
await target.close();
if (failed) { console.log("\nme-sheet: FAILED"); process.exit(1); }
console.log("\nme-sheet: all checks passed");
process.exit(0);
