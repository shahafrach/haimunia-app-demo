#!/usr/bin/env node
// The Log and the moments in Iron Ledger (BL-94), in a real Chromium at 390 and 320:
//   1. the weight and the reps are big Karantina numbers between two 68px keys, and holding a
//      key repeats it (and the release adds nothing the member did not see);
//   2. an ordinary save slams a plate with chalk, never blocks a tap, and is gone in a second;
//      under reduced motion the plate is still and there is no dust;
//   3. the partner moment: a member whose circle partner trained today logs their first set,
//      and sees "שניכם התאמנתם היום" on the pair photo, once a day; "חזרה לבית" goes Home,
//      where today's plate lands on the bar.
// The backend is the in-page mock (lib/mockCloud.mjs); nothing reaches a real project.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal, selectMovement } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const ME = "11111111-1111-4111-8111-111111111111", DANA = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const club = { id: A, name: "שחף ודנה", type: "couple", emoji: "🔥", mode: "together", benchmark_enabled: false, invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: ME };
const tables = {
  profiles: [{ id: ME, handle: "member_me", display_name: "שחף", emoji: "💪", recovery_verified_at: new Date().toISOString() }],
  circle_members: [{ club_id: A, user_id: ME, role: "owner", joined_at: "2026-10-01T00:00:00Z", share_defaults: {}, clubs: club }],
  member_targets: [{ user_id: ME, paused_until: null }], circle_targets: [{ club_id: A, user_id: ME, weekly_target: 3 }],
  post_training_partners: [], workout_posts: [], benchmark_results: [], blocks: [], reactions: [],
  notifications: [], notification_preferences: [], analytics_events: [], invite_redemptions: [],
};
function rpcs() {
  const m = window.__mock;
  const ok = (data) => () => ({ data, error: null });
  m.onRpc("circle_feed", ok(window.__feed || []));
  m.onRpc("circle_week", ok([]));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([]));
  m.onRpc("mark_recovery_verified", ok(true));
}

const target = await resolveLocalOnlyTarget();
const browser = await chromium.launch();

async function open({ width, reducedMotion = "no-preference", partner = false }) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: "dark", reducedMotion, locale: "he-IL", serviceWorkers: "block" });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false } });
  const today = new Date().toISOString().slice(0, 10);
  const feed = partner ? [{ post_id: "p1", author_id: DANA, author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "אימון", result_text: "", body: "", metadata: { workout_date: today }, occurred_on: today, published_at: new Date().toISOString(), reaction_counts: {}, my_reactions: [] }] : [];
  await page.addInitScript({ content: `window.__feed = ${JSON.stringify(feed)};` });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  // Two earlier sets of the lift, so the next save is neither the first ever nor a PR.
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
    let i = 0;
    for (const ago of [9, 8, 7]) await window.dbPut({ id: "s-" + i++, ts: Date.now() - ago * 86400000, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb();
    window.switchAppTab("home");
  });
  await page.waitForTimeout(400);
  return { ctx, page, errors };
}
const weightOf = (page) => page.evaluate(() => Number(document.querySelector("input.stepper-val[data-field='weight']").value));

for (const width of [390, 320]) {
  // ---- 1 and 2 ----
  for (const reduced of ["no-preference", "reduce"]) {
    const tag = `${width} ${reduced === "reduce" ? "reduced motion" : "motion on"}`;
    const { ctx, page, errors } = await open({ width, reducedMotion: reduced });
    await page.click("#tabAddBtn");
    await selectMovement(page, "Back Squat");
    await page.fill("input.stepper-val[data-field='weight']", "80");
    await page.dispatchEvent("input.stepper-val[data-field='weight']", "change");
    await page.fill("input.stepper-val[data-field='reps']", "3");
    await page.dispatchEvent("input.stepper-val[data-field='reps']", "change");
    const keys = await page.evaluate(() => {
      const val = document.querySelector(".scene-page--add .steppers input.stepper-val[data-field='weight']");
      const btns = [...document.querySelectorAll(".scene-page--add .steppers .stepper-btn")].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), r.left, r.right]; });
      return { font: getComputedStyle(val).fontFamily, size: parseFloat(getComputedStyle(val).fontSize), btns };
    });
    check(`${tag}: the weight is a big Karantina number (${keys.size}px)`, /Karantina/.test(keys.font) && keys.size >= 64, keys.font);
    check(`${tag}: every key is at least 44px and inside the screen`, keys.btns.every(([w, h, l, r]) => w >= 44 && h >= 44 && l >= -1 && r <= width + 1), JSON.stringify(keys.btns.slice(0, 4)));
    // Hold + on the weight for 1.2 s: 450 ms, then a step every 90 ms.
    const before = await weightOf(page);
    const plus = page.locator(".scene-page--add .stepper-btn[data-field='weight'][data-dir='1']");
    const box = await plus.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1200);
    const during = await weightOf(page);
    await page.mouse.up();
    await page.waitForTimeout(250);
    const after = await weightOf(page);
    check(`${tag}: holding + repeats it`, during - before >= 5 * 2.5, `${before} -> ${during}`);
    check(`${tag}: the release adds nothing the member did not see`, after === during, `${during} -> ${after}`);
    await page.click(".scene-page--add .stepper-btn[data-field='weight'][data-dir='1']");
    check(`${tag}: a plain tap still steps once`, (await weightOf(page)) === after + 2.5, String(await weightOf(page)));
    // Save an ordinary set.
    await page.fill("input.stepper-val[data-field='weight']", "80");
    await page.dispatchEvent("input.stepper-val[data-field='weight']", "change");
    await page.click("#bottomBarBtn");
    await page.waitForTimeout(120);
    const slam = await page.evaluate(() => {
      const el = document.getElementById("slam");
      if (!el) return null;
      const disc = el.querySelector(".slam__disc");
      return { text: el.textContent.replace(/\s+/g, " ").trim(), hidden: el.getAttribute("aria-hidden"), events: getComputedStyle(el).pointerEvents, anim: getComputedStyle(disc).animationName, dust: el.querySelectorAll(".slam__dust").length, dustShown: getComputedStyle(el.querySelector(".slam__dust")).display !== "none" };
    });
    check(`${tag}: the saved set slams down as a plate, with "נרשם."`, !!slam && /80/.test(slam.text) && /נרשם/.test(slam.text), JSON.stringify(slam));
    check(`${tag}: the slam is silent and never blocks a tap`, !!slam && slam.hidden === "true" && slam.events === "none");
    if (reduced === "reduce") check(`${tag}: reduced motion: the plate is still and there is no dust`, !!slam && slam.anim === "none" && !slam.dustShown, JSON.stringify(slam));
    else check(`${tag}: the plate slams and the chalk puffs`, !!slam && slam.anim !== "none" && slam.dustShown && slam.dust === 6, JSON.stringify(slam));
    await page.waitForTimeout(1300);
    check(`${tag}: the slam is gone in about a second`, await page.evaluate(() => !document.getElementById("slam")));
    check(`${tag}: no moment for an ordinary set`, await page.evaluate(() => !document.getElementById("momentOverlay").classList.contains("open")));
    check(`${tag}: no console errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }

  // ---- 3: the partner moment ----
  const tag = `${width} partner`;
  const { ctx, page, errors } = await open({ width, partner: true });
  await page.waitForSelector("[data-home-happen]", { timeout: 8000 }).catch(() => {});
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForTimeout(300);
  const platesBefore = await page.evaluate(() => document.querySelectorAll(".home-barbell .il-plate").length / 2);
  await page.click("#tabAddBtn");
  await selectMovement(page, "Back Squat");
  await page.fill("input.stepper-val[data-field='weight']", "80");
  await page.dispatchEvent("input.stepper-val[data-field='weight']", "change");
  await page.click("#bottomBarBtn");
  await page.waitForSelector("#momentOverlay.open", { timeout: 5000 }).catch(() => {});
  const p = await page.evaluate(() => {
    const o = document.getElementById("momentOverlay"), b = document.getElementById("momentBody");
    return { open: o.classList.contains("open"), kind: o.dataset.kind, text: b.textContent.replace(/\s+/g, " "), photo: getComputedStyle(b, "::before").backgroundImage, bars: b.querySelectorAll(".moment-partner__bars .il-bar").length, actions: [...document.querySelectorAll("#momentActions button")].map((x) => x.textContent.trim()) };
  });
  check(`${tag}: the first set on a day the partner trained opens the partner moment`, p.open && p.kind === "partner", JSON.stringify([p.open, p.kind]));
  check(`${tag}: "שניכם התאמנתם היום" with the partner's name, on the pair photo, two bars`, /שניכם התאמנתם היום/.test(p.text) && /דנה/.test(p.text) && /pair-(dark|light)\.webp/.test(p.photo) && p.bars === 2, p.text.slice(0, 120));
  check(`${tag}: one way on: "חזרה לבית"`, p.actions.length === 1 && p.actions[0] === "חזרה לבית", p.actions.join());
  await page.click("[data-action='close-moment']");
  await page.waitForTimeout(300);
  const home = await page.evaluate(() => ({ tab: document.getElementById("tabHomeBtn").classList.contains("active"), plates: document.querySelectorAll(".home-barbell .il-plate").length / 2, landed: !!document.querySelector(".home-barbell .il-plate--new") }));
  check(`${tag}: back on Home, today's plate lands on the bar`, home.tab && home.plates === platesBefore + 1 && home.landed, JSON.stringify({ platesBefore, ...home }));
  // A second set the same day: no second partner moment. (The circle's share prompt may be
  // open over Home after the first save; it is not this check's business, so go by script.)
  await page.evaluate(() => { window.switchAppTab("add"); document.getElementById("bottomBarBtn").click(); });
  await page.waitForTimeout(300);
  check(`${tag}: once a day: the second set gets only the slam`, await page.evaluate(() => !document.getElementById("momentOverlay").classList.contains("open")));
  check(`${tag}: no console errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
await target.close();
console.log(failed ? "\nlog-moments: FAILED" : "\nlog-moments: all checks passed");
process.exit(failed ? 1 : 0);
