#!/usr/bin/env node
// WP-C (iOS audit I-03, I-06, I-07, I-09, I-16, I-18, I-19, I-30): the layout every screen shares, measured.
// An installed iPhone 393x852 with safe areas 59/34 (env() written into the served CSS, so it runs the same in
// Chromium and WebKit), in the three styles, on every screen:
//   - nothing sits under the tab bar: the last control of each screen, scrolled to the end, ends above the bottom
//     stack, and so does every field the browser scrolls into view (the WOD time fields, I-06), and Home's
//     שמירה at rest (I-03);
//   - the large title takes at most 25% of the screen, and once it has scrolled away the nav bar shows it small
//     (and is hidden at rest);
//   - one geometry in every style: the tab bar's height and each screen's header height match across styles;
//   - the bar paints at its final place: no layout shift at boot (I-19);
// then 320x568 at 200% text (header under 25%, nothing clipped sideways) and landscape 844x390.
// BROWSER=webkit runs it in WebKit (the lab on GitHub Actions); the default is Chromium.
// The backend is the in-page mock (lib/mockCloud.mjs); every request off 127.0.0.1 is answered with 204.
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`); if (!ok) failed = true; }
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ME = "11111111-1111-4111-8111-111111111111", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const SEED = {
  profiles: [{ id: ME, handle: "member_me", display_name: "שחף", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 3 }], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
function rpcs() { const m = window.__mock; const ok = (d) => () => ({ data: d, error: null }); m.onRpc("circle_feed", ok([])); m.onRpc("circle_week", ok([])); m.onRpc("notif_unread_count", ok(0)); m.onRpc("post_training_partners_for", ok([])); m.onRpc("mark_recovery_verified", ok(true)); }
// WP-D (I-24): Me is a sheet, not a screen with a large title; me-sheet.mjs measures it.
const SCREENS = ["home", "add", "calendar", "history", "medals", "wod", "community"];
const STYLES = ["sky", "poster", "calm"];

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local, installed-iPhone emulation, ${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"})`);
const browser = await engine.launch();

async function open({ style = "sky", theme = "light", w = 393, h = 852, top = 59, bottom = 34, side = 0 }) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, screen: { width: w, height: h }, isMobile: engine === chromium, hasTouch: true, userAgent: UA, locale: "he-IL", colorScheme: theme, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = await consoleErrorCollector(page);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.fulfill({ status: 204, body: "" }));
  const safe = (t) => t.replace(/env\(\s*safe-area-inset-(top|bottom|left|right)\s*(,\s*0(px)?)?\s*\)/g, (_, k) => ({ top, bottom, left: side, right: side })[k] + "px")
    .replace(/\(display-mode:\s*standalone\)/g, "(min-width: 1px)");
  await page.route(/\/(tokens|app|app-styles)\.css(\?[^/]*)?$/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: safe(await res.text()), headers: { ...res.headers(), "content-type": "text/css; charset=utf-8" } });
  });
  await page.addInitScript(({ style, theme }) => {
    localStorage.setItem("haimunia-demo:theme", theme); localStorage.setItem("haimunia-demo:style", style);
    Object.defineProperty(navigator, "standalone", { get: () => true });
    window.__cls = 0; window.__shifts = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push((e.sources || []).map((x) => x.node && (x.node.id || x.node.className || x.node.nodeName)).join("|")); } }).observe({ type: "layout-shift", buffered: true }); } catch (e) {}
  }, { style, theme });
  await installMockCloud(page, SEED, { user: { id: ME } });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  const cls = await page.evaluate(() => [window.__cls, window.__shifts.join(", ")]);
  await dismissWelcomeModal(page);
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return window.localISODate(d); };
    let i = 0;
    for (const [ex, wt, ago] of [["back-squat", 60, 14], ["back-squat", 65, 7], ["back-squat", 70, 1], ["deadlift", 100, 3], ["bench-press", 52.5, 2]]) {
      await window.dbPut({ id: "seed-" + i, ts: Date.now() - i * 1000 - ago * 86400000, updatedAt: Date.now(), exerciseId: ex, type: "reps", weight: wt, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" }); i++;
    }
    await window.reloadFromDb(); window.switchAppTab("home");
  });
  await page.waitForFunction(() => !!document.querySelector(".navbar"), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(300);
  return { context, page, errors, cls };
}
async function go(page, t) {
  await page.evaluate((t) => { document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open")); window.switchAppTab(t); }, t);
  await page.waitForTimeout(250);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
}
// The header (the large title's box) and the bars, at rest.
const measure = (page) => page.evaluate(() => {
  const head = document.querySelector("#content > .scene-page > :is(.home-intro, .journal-head, .scene-page__intro)");
  const wrap = document.getElementById("bottomNavWrap").getBoundingClientRect();
  const bar = document.getElementById("bottomTabBar").getBoundingClientRect();
  const nav = document.querySelector(".navbar");
  const hr = head && head.getBoundingClientRect();
  return { head: hr ? Math.round(hr.bottom) : 0, headH: hr ? Math.round(hr.height) : 0, vh: innerHeight, barH: Math.round(bar.height), barTop: Math.round(wrap.top),
    nav: nav ? +getComputedStyle(nav).opacity : -1, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
    clipped: [...document.querySelectorAll("#content *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden" && !e.closest(".ill-slot, [aria-hidden=true], .sr-only") && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.className.toString().slice(0, 30)).slice(0, 3) };
});
// Scrolled to the end: the last visible control of #content ends above the bottom stack.
const lastControl = (page) => page.evaluate(async () => {
  window.scrollTo(0, document.documentElement.scrollHeight);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const top = document.getElementById("bottomNavWrap").getBoundingClientRect().top;
  const els = [...document.querySelectorAll("#content :is(button, a[href], input, select, textarea, [role=button])")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; });
  const last = els.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
  return last ? { bottom: Math.round(last.getBoundingClientRect().bottom), top: Math.round(top), what: (last.dataset.action || last.id || last.tagName).slice(0, 30) } : null;
});
// Every field, scrolled into view the way focus does, lands above the bottom stack.
const fieldsClear = (page) => page.evaluate(async () => {
  const bad = [];
  for (const f of [...document.querySelectorAll("#content :is(input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select)")].filter((e) => e.offsetParent)) {
    window.scrollTo(0, 0);
    f.scrollIntoView({ block: "nearest" });
    await new Promise((r) => requestAnimationFrame(r));
    const top = document.getElementById("bottomNavWrap").getBoundingClientRect().top;
    const r = f.getBoundingClientRect();
    if (r.bottom > top + 1) bad.push(`${f.id || f.name || f.dataset.field || f.type}:${Math.round(r.bottom)}>${Math.round(top)}`);
  }
  window.scrollTo(0, 0);
  return bad;
});

const byStyle = {};
for (const style of STYLES) {
  const { context, page, errors, cls } = await open({ style });
  check(`${style}: no layout shift at boot (the bar reserves its height)`, cls[0] < 0.01, cls[0].toFixed(4) + " " + cls[1]);
  byStyle[style] = {};
  for (const t of SCREENS) {
    await go(page, t);
    const m = await measure(page);
    byStyle[style][t] = m;
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${style}-${t}.png` });
    check(`${style} ${t}: the large title takes at most 25% of the screen`, m.head > 0 && m.head <= m.vh * 0.25, `${m.head}/${m.vh}`);
    check(`${style} ${t}: the nav bar is hidden at rest`, m.nav === 0, String(m.nav));
    check(`${style} ${t}: no sideways scroll`, m.sw <= m.cw + 1 && m.clipped.length === 0, `${m.sw}/${m.cw} ${m.clipped.join(",")}`);
    const last = await lastControl(page);
    check(`${style} ${t}: the last control ends above the tab bar`, !last || last.bottom <= last.top, JSON.stringify(last));
    if (t === "home" || t === "add") {
      const bad = await fieldsClear(page);
      check(`${style} ${t}: every field scrolled into view lands above the tab bar`, bad.length === 0, bad.join(" "));
    }
  }
  // The nav bar: the title, small, once it has scrolled away.
  await go(page, "wod");
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForTimeout(400);
  const nav = await page.evaluate(() => { const n = document.querySelector(".navbar"); const h = document.querySelector("#content > .scene-page h1"); return { o: n ? +getComputedStyle(n).opacity : -1, text: n ? n.textContent.trim() : "", h1: h ? h.textContent.replace(/\s+/g, " ").trim() : "", hidden: n && n.getAttribute("aria-hidden") }; });
  check(`${style}: scrolled, the nav bar shows the large title's text, hidden from VoiceOver`, nav.o > 0.9 && nav.text === nav.h1 && nav.hidden === "true", JSON.stringify(nav));
  // Home's שמירה at rest (I-03): above the bar on the first screen.
  await go(page, "home");
  if (await page.locator('[data-action="home-ex"]').count()) {
    await page.locator('[data-action="home-ex"]').first().click();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollTo(0, 0));
    const s = await page.evaluate(() => { const b = document.querySelector('[data-action="home-save"]'); const r = b && b.getBoundingClientRect(); return r ? { bottom: Math.round(r.bottom), top: Math.round(document.getElementById("bottomNavWrap").getBoundingClientRect().top) } : null; });
    check(`${style}: Home's שמירה sits above the tab bar at rest`, s && s.bottom <= s.top, JSON.stringify(s));
  }
  check(`${style}: no console errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}
// One geometry: the bar and each header match across the styles.
for (const t of SCREENS) {
  const hs = STYLES.map((s) => byStyle[s][t].headH), bs = STYLES.map((s) => byStyle[s][t].barH);
  check(`${t}: one header height in every style`, Math.max(...hs) - Math.min(...hs) <= 2, hs.join("/"));
  check(`${t}: one tab bar height in every style`, Math.max(...bs) - Math.min(...bs) <= 1, bs.join("/"));
}

// 320x568 at 200% text, and landscape.
for (const [label, opts, pct] of [["320 at 200%", { w: 320, h: 568, top: 20, bottom: 0 }, "200%"], ["landscape", { w: 844, h: 390, top: 0, bottom: 21, side: 59 }, null]]) {
  const { context, page, errors } = await open(opts);
  if (pct) await page.evaluate((p) => document.documentElement.style.setProperty("font-size", p, "important"), pct);
  for (const t of SCREENS) {
    await go(page, t);
    const m = await measure(page);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${label.replace(/\W+/g, "")}-${t}.png` });
    check(`${label} ${t}: the large title takes at most 25% of the screen`, m.head > 0 && m.head <= m.vh * 0.25, `${m.head}/${m.vh}`);
    check(`${label} ${t}: nothing clipped sideways`, m.sw <= m.cw + 1 && m.clipped.length === 0, `${m.sw}/${m.cw} ${m.clipped.join(",")}`);
    const last = await lastControl(page);
    check(`${label} ${t}: the last control ends above the tab bar`, !last || last.bottom <= last.top, JSON.stringify(last));
  }
  check(`${label}: no console errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}
await browser.close();
await target.close?.();
process.exit(failed ? 1 : 0);
