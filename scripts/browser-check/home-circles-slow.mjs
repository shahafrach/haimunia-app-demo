#!/usr/bin/env node
// BL-07 (club Q-79): a signed-in member whose circles take 3 s to load never sees the create/join card on Home.
// Every state the Home circles card passes through is recorded from the first frame (a MutationObserver installed
// before the app runs), so a one-frame flash counts. Three runs, in real Chromium at 390 and 320 px:
//   1. first open on this device (no hint): the card's place is kept empty, then the list;
//   2. the next open (the hint from run 1's load): the last known list, then the live list;
//   3. a member with no circle: the "no circle" card, only after the load. BL-102 (S4): the pending place is the
//      week strip, and the invitation is the "next" card at the end of Home, so the check is that the strip keeps
//      its height from pending to the answer (nothing above the invitation jumps).
// The backend is the in-page mock (lib/mockCloud.mjs); nothing here reaches a real project.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const ME = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SLOW_MS = 3000;
const club = { id: A, name: "החבר'ה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const seed = (inCircle) => ({
  profiles: [{ id: ME, handle: "member_me", display_name: "אני", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: inCircle ? [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club }] : [],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [], post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
});

// Runs in the page before the app. The circle list answers SLOW_MS late; everything else at once.
function slowCircles(ms) {
  const m = window.__mock;
  const realFrom = m.client.from.bind(m.client);
  m.client.from = (table) => {
    const q = realFrom(table);
    if (table !== "circle_members") return q;
    const then = q.then.bind(q);
    q.then = (ok, bad) => new Promise((r) => setTimeout(r, ms)).then(() => then(ok, bad));
    return q;
  };
  const ok = (data) => () => ({ data, error: null });
  m.onRpc("circle_feed", ok([]));
  m.onRpc("circle_week", ok([]));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("mark_recovery_verified", ok(true));
}
// Runs in the page before the app: every state of the card, and any moment it offered create/join.
function watchCard() {
  window.__seen = [];
  window.__doors = [];
  const look = () => {
    const c = document.querySelector("[data-home-circles]");
    if (!c) return;
    const s = c.getAttribute("data-home-circles");
    if (window.__seen[window.__seen.length - 1] !== s) window.__seen.push(s);
    const live = [...c.querySelectorAll('[data-community-action="c-create-open"], [data-community-action="c-join-open"], [data-tab="community"]')].filter((b) => !b.disabled);
    if (s === "none" || /עוד אין לכם מעגל|מעגל הוא זוג או כמה חברים/.test(c.textContent) || (s !== "list" && s !== "hint" && live.length)) window.__doors.push(`${s} at ${Math.round(performance.now())}ms`);
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true });
}

async function run(browser, width, inCircle, storage) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, seed(inCircle), { user: { id: ME, is_anonymous: false } });
  await page.addInitScript({ content: `(${slowCircles.toString()})(${SLOW_MS});(${watchCard.toString()})();` });
  if (storage) await page.addInitScript({ content: `for (const [k, v] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(k, v);` });
  const t0 = Date.now();
  await page.goto(target.url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForSelector("[data-home-circles]", { timeout: 8000 });
  const early = await page.evaluate(() => {
    const c = document.querySelector("[data-home-circles]");
    return { state: c ? c.getAttribute("data-home-circles") : "absent", strip: document.querySelector("[data-week-ring]").getBoundingClientRect().height };
  });
  const atEarly = Date.now() - t0;
  if (inCircle) await page.waitForSelector('[data-home-circles="list"]', { timeout: SLOW_MS + 6000 });
  // BL-150 (solo first): with no circle, the pending card goes away once the list loads; no create/join card.
  else await page.waitForFunction(() => !document.querySelector("[data-home-circles]"), null, { timeout: SLOW_MS + 6000 });
  const late = await page.evaluate(() => {
    const c = document.querySelector("[data-home-circles]");
    return { state: c ? c.getAttribute("data-home-circles") : "absent", tabs: [...document.querySelectorAll("#bottomTabBar .tabbtn")].filter((b) => !b.hidden).length, strip: document.querySelector("[data-week-ring]").getBoundingClientRect().height, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
  });
  const seen = await page.evaluate(() => window.__seen);
  const doors = await page.evaluate(() => window.__doors);
  const hint = await page.evaluate(() => localStorage.getItem("haimunia-demo:homeCirclesHint"));
  await page.close();
  return { early, atEarly, late, seen, doors, hint, errors };
}

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend, circle list ${SLOW_MS} ms late)`);
const browser = await chromium.launch();
for (const width of [390, 320]) {
  const first = await run(browser, width, true, null);
  check(`${width}px first open: the card waits (pending) while the list loads`, first.early.state === "pending" && first.atEarly < SLOW_MS, `${first.early.state} at ${first.atEarly} ms`);
  check(`${width}px first open: never the create/join card before the list`, first.doors.length === 0, `seen ${first.seen.join(" > ")}; doors ${first.doors.join(", ")}`);
  check(`${width}px first open: pending, then the list, and three tabs`, first.seen.join(">") === "pending>list" && first.late.tabs === 3, `${first.seen.join(" > ")}; tabs ${first.late.tabs}`);
  check(`${width}px first open: no sideways scroll`, first.late.sw <= first.late.cw + 1, `${first.late.sw} vs ${first.late.cw}`);
  check(`${width}px first open: no console errors`, first.errors.length === 0, first.errors.join(" | ").slice(0, 200));

  const next = await run(browser, width, true, { "haimunia-demo:homeCirclesHint": first.hint });
  check(`${width}px next open: the last known list at once, then the live one`, next.seen.join(">") === "hint>list", next.seen.join(" > "));
  check(`${width}px next open: never the create/join card`, next.doors.length === 0, next.doors.join(", "));

  const none = await run(browser, width, false, null);
  check(`${width}px member with no circle: pending, then no circles card after the load, two tabs`, none.seen.join(">") === "pending" && none.doors.length === 0 && none.late.state === "absent" && none.late.tabs === 2, `seen ${none.seen.join(" > ")}; tabs ${none.late.tabs}`);
  check(`${width}px the week strip keeps its height through the load (within 8 px)`, Math.abs(none.early.strip - none.late.strip) <= 8, `${Math.round(none.early.strip)} vs ${Math.round(none.late.strip)}`);
}
await browser.close();
process.exit(failed ? 1 : 0);
