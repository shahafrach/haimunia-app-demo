#!/usr/bin/env node
// The circle in Iron Ledger (BL-95), in a real Chromium at 390 and 320, light and dark:
//   1. the header stands on the pair photo: the page's h1 is the tab (מעגל), the circle's name
//      the big Karantina h2 under it,
//      and every text on the photo is --color-on-photo;
//   2. "השבוע, ביחד": seven boxes, a tally per person who came, the box filled when both came,
//      today marked, and the week's total with no ranking and no weights;
//   3. the journal: posts are lines, and the three reactions are drawn in one hand with their
//      words (כבוד, כבד, חזק), each a 44px toggle;
//   4. the invite sheet opens on 4px corners with a Karantina title;
//   5. nothing scrolls sideways, no console error.
// The backend is the in-page mock (lib/mockCloud.mjs); nothing reaches a real project.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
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
  m.onRpc("circle_members_list", ok([]));
  m.onRpc("notif_unread_count", ok(0));
  m.onRpc("post_training_partners_for", ok([]));
  m.onRpc("mark_recovery_verified", ok(true));
}
const target = await resolveLocalOnlyTarget();
const browser = await chromium.launch();
const iso = (d) => d.toISOString().slice(0, 10);
const today = new Date();
const yesterday = new Date(today.getTime() - 86400000);
const sameWeek = today.getDay() >= 1; // on Sunday, yesterday is last week
for (const width of [390, 320]) for (const scheme of ["light", "dark"]) {
  const label = `${width} ${scheme}`;
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: scheme, locale: "he-IL", serviceWorkers: "block" });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, tables, { user: { id: ME, is_anonymous: false } });
  const post = (id, day) => ({ post_id: id, author_id: DANA, author_name: "דנה", author_emoji: "🦁", post_type: "POST_WORKOUT", title: "אימון", result_text: "", body: "", metadata: { workout_date: day }, occurred_on: day, published_at: new Date(day + "T08:00:00Z").toISOString(), reaction_counts: { fire: 1 }, my_reactions: [] });
  await page.addInitScript({ content: `window.__feed = ${JSON.stringify([post("p1", iso(today)), post("p2", iso(yesterday))])};` });
  await page.addInitScript({ content: `(${rpcs.toString()})();` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.evaluate(async (day) => {
    await window.dbPut({ id: "me-1", ts: Date.now(), updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: day, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb();
    window.switchAppTab("community");
  }, iso(today));
  await page.waitForSelector(".circle-head", { timeout: 8000 });
  await page.waitForSelector("#communityHeldPosts .post-card", { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(300);
  const m = await page.evaluate(() => {
    const probe = (v) => { const s = document.createElement("span"); s.style.color = `var(${v})`; document.body.appendChild(s); const c = getComputedStyle(s).color; s.remove(); return c; };
    const head = document.querySelector(".circle-head");
    const h1 = head.querySelector("h1");
    const name = head.querySelector("h2.circle-head__name");
    const texts = [...head.querySelectorAll(".circle-head__name, .circle-head__sub")].map((e) => getComputedStyle(e).color);
    const cells = [...document.querySelectorAll(".together__c")].map((c) => ({ cls: c.className, lines: c.querySelectorAll("path").length, label: c.getAttribute("aria-label") }));
    const pills = [...document.querySelectorAll("#communityHeldPosts .reaction-pill")].map((b) => { const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), svg: !!b.querySelector("svg.il-react"), word: (b.querySelector(".reaction-word") || {}).textContent }; });
    const card = document.querySelector("#communityHeldPosts .post-card");
    return {
      h1: h1 && h1.id, h1Text: h1 && h1.textContent.trim(), name: name && name.textContent.trim(), font: name && getComputedStyle(name).fontFamily,
      photo: getComputedStyle(head, "::before").backgroundImage, texts, onPhoto: probe("--color-on-photo"),
      cells, total: (document.querySelector("[data-together-total]") || {}).dataset?.togetherTotal,
      pills, cardBg: card ? getComputedStyle(card).backgroundColor : "", cardBorder: card ? getComputedStyle(card).borderTopWidth : "",
      sw: document.documentElement.scrollWidth,
    };
  });
  check(`${label}: the page's h1 is the tab, "מעגל", and the circle's name stands under it in Karantina`, m.h1 === "pageTitle-community" && /^מעגל/.test(m.h1Text) && /שחף ודנה/.test(m.name) && /Karantina/.test(m.font), JSON.stringify([m.h1, m.h1Text, m.name, m.font]));
  check(`${label}: the header stands on the pair photo`, /pair-(dark|light)\.webp/.test(m.photo), m.photo.slice(0, 80));
  check(`${label}: the text on the photo is --color-on-photo`, m.texts.length === 2 && m.texts.every((c) => c === m.onPhoto), m.texts.join(" | "));
  const di = today.getDay();
  check(`${label}: seven days in the together week`, m.cells.length === 7, String(m.cells.length));
  check(`${label}: today both came: filled, two tally lines`, /is-all/.test(m.cells[di].cls) && /is-today/.test(m.cells[di].cls) && m.cells[di].lines === 2 && /שניכם/.test(m.cells[di].label), JSON.stringify(m.cells[di]));
  if (sameWeek) check(`${label}: yesterday one came: one line, not filled`, /is-some/.test(m.cells[di - 1].cls) && m.cells[di - 1].lines === 1 && /אחד מכם/.test(m.cells[di - 1].label), JSON.stringify(m.cells[di - 1]));
  check(`${label}: the week's total, no ranking`, m.total === String(sameWeek ? 3 : 2), String(m.total));
  check(`${label}: the journal is lines, not cards`, m.cardBorder !== "0px" && /rgba\(0, 0, 0, 0\)|transparent/.test(m.cardBg), `${m.cardBg} ${m.cardBorder}`);
  check(`${label}: three reactions drawn in one hand, with their words, 44px each`, m.pills.length >= 3 && m.pills.slice(0, 3).every((p) => p.svg && p.w >= 44 && p.h >= 44) && m.pills.slice(0, 3).map((p) => p.word).join() === "כבוד,כבד,חזק", JSON.stringify(m.pills.slice(0, 3)));
  check(`${label}: no sideways scroll`, m.sw <= width + 1, String(m.sw));
  await page.click('[data-community-action="c-invite-open"]');
  await page.waitForSelector('[data-cloud-dialog="circleSheet"] .circle-sheet__title', { timeout: 5000 }).catch(() => {});
  const sheet = await page.evaluate(() => {
    const t = document.querySelector('[data-cloud-dialog="circleSheet"] .circle-sheet__title');
    const s = document.querySelector('[data-cloud-dialog="circleSheet"] .circle-sheet');
    return t ? { font: getComputedStyle(t).fontFamily, radius: getComputedStyle(s).borderTopLeftRadius } : null;
  });
  check(`${label}: the invite sheet has a Karantina title on 4px corners`, !!sheet && /Karantina/.test(sheet.font) && sheet.radius === "4px", JSON.stringify(sheet));
  check(`${label}: no console errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
await browser.close();
await target.close();
console.log(failed ? "\ncircle-iron: FAILED" : "\ncircle-iron: all checks passed");
process.exit(failed ? 1 : 0);
