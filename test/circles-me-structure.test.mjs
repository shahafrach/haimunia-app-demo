// The shape of the app (BL-101, S4: three tabs היום, יומן, מעגלים; Me from the avatar in the
// header on every tab) and Me itself: a profile that is a display name
// and an emoji, the personal weekly target and pause, and what the member
// shares in each circle. No bio, no privacy toggles, no dropped column read.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { createCirclesMock, bootCommunity, bootCircle, waitFor, tick, click, membership, ME, FRIEND, CIRCLE_A, CIRCLE_B } from "./helpers/circles.mjs";

const text = (w) => w.document.getElementById("content").textContent;
const has = (w, s) => text(w).includes(s);
const submit = (w, form) => form.dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));

async function bootHome(mock, opts) {
  const window = await bootCommunity(mock, Object.assign({ syncEnabled: false }, opts || {}));
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!window.document.querySelector("[data-home-circles]") && /💪/.test(window.document.getElementById("meAvatarBtn").textContent), 4000);
  return window;
}
async function bootMe(mock, opts) {
  const window = await bootHome(mock, opts);
  click(window, "#meAvatarBtn");
  await waitFor(() => !!window.document.querySelector("#communityProfile"), 4000);
  return window;
}

test("the bottom bar has three tabs in order: היום, יומן, מעגלים; no centre plus (BL-101)", async () => {
  const mock = createCirclesMock();
  const window = await bootCommunity(mock, { syncEnabled: false });
  const tabs = [...window.document.querySelectorAll("#bottomTabBar .tabbtn")];
  assert.deepEqual(tabs.map((t) => t.id), ["tabHomeBtn", "tabJournalBtn", "tabCommunityBtn"]);
  assert.deepEqual(tabs.map((t) => t.querySelector(":scope > span:last-child").textContent.trim()), ["היום", "יומן", "מעגלים"]);
  assert.ok(!window.document.querySelector("#bottomTabBar .tabbtn--log"), "no centre Log button");
  assert.ok(!window.document.querySelector("#bottomTabBar #tabMeBtn"), "Me is not a tab");
  assert.ok(!window.document.querySelector('[data-action="open-nav-menu"], #navMenuBtn, #medalsBtn'), "no hamburger, no header medals button");
});

test("יומן holds days, records, medals and WOD as segments; the log sits under היום (BL-101)", async () => {
  const mock = createCirclesMock();
  const window = await bootCommunity(mock, { syncEnabled: false });
  click(window, "#tabJournalBtn");
  await waitFor(() => !!window.document.getElementById("pageTitle-calendar"), 4000);
  const segs = [...window.document.querySelectorAll(".journal-seg button")];
  assert.deepEqual(segs.map((b) => b.textContent.trim()), ["ימים", "שיאים", "מדליות", "WOD"]);
  assert.ok(window.document.getElementById("tabJournalBtn").classList.contains("active"));
  click(window, '.journal-seg [data-tab="wod"]');
  await waitFor(() => !!window.document.getElementById("pageTitle-wod"), 4000);
  assert.ok(window.document.getElementById("tabJournalBtn").classList.contains("active"), "WOD is under יומן");
  click(window, "#tabHomeBtn");
  click(window, "#tabJournalBtn");
  await waitFor(() => !!window.document.getElementById("pageTitle-wod"), 4000);
  assert.ok(true, "יומן returns to the segment last open");
  click(window, '.journal-seg [data-tab="history"]');
  await waitFor(() => !!window.document.getElementById("pageTitle-history"), 4000);
  window.switchAppTab("add");
  await waitFor(() => !!window.document.getElementById("pageTitle-add"), 4000);
  assert.ok(window.document.getElementById("tabHomeBtn").classList.contains("active"), "the log is under היום");
  // The old ids still name each route (deep links, scripts), outside the tab bar.
  for (const id of ["tabAddBtn", "tabCalendarBtn", "tabHistoryBtn", "tabWodBtn", "tabMeBtn"]) {
    assert.ok(window.document.getElementById(id) && !window.document.querySelector(`#bottomTabBar #${id}`), id);
  }
});

test("Home shows my week with the shown circle, and the avatar that opens Me (BL-102)", async () => {
  const mock = createCirclesMock({ circles: [membership(), membership({ id: CIRCLE_B, name: "הזוג", type: "couple", emoji: "💞" })], targets: [{ user_id: ME, weekly_target: 3, paused_until: null }] });
  const window = await bootHome(mock);
  await waitFor(() => !!window.document.querySelector("[data-week-next]"), 4000); // the week, in kind numbers (BL-73)
  const strip = window.document.querySelector('[data-home-circles="list"]');
  assert.ok(strip, "the week strip names the shown circle (one at a time)");
  assert.match(window.document.getElementById("meAvatarBtn").textContent, /💪/, "the avatar is the member's emoji");
  click(window, '[data-home-circles="list"]');
  await waitFor(() => window.document.getElementById("tabCommunityBtn").classList.contains("active"), 4000);
});

test("Me is a display name and an emoji, and nothing else about the member", async () => {
  const mock = createCirclesMock();
  const window = await bootMe(mock);
  const form = window.document.getElementById("communityProfile");
  assert.deepEqual([...form.elements].filter((e) => e.name).map((e) => e.name), ["displayName", "emoji"]);
  assert.equal(window.document.querySelector("[data-privacy-field]"), null, "no profile privacy toggles");
  assert.ok(!has(window, "קצת עליי"), "no bio");
  form.elements.displayName.value = "אני החדש";
  form.elements.emoji.value = "🐺";
  submit(window, form);
  await waitFor(() => mock.db.profiles.find((p) => p.id === ME).display_name === "אני החדש", 4000);
  const saved = mock.db.profiles.find((p) => p.id === ME);
  assert.equal(saved.emoji, "🐺");
  assert.ok(!("bio" in saved));
  assert.ok(!mock.rpcCalls.some((c) => JSON.stringify(c.args || {}).includes("bio")));
});

test("an emoji is required, and a letter is not an emoji", async () => {
  const mock = createCirclesMock();
  const window = await bootMe(mock);
  const form = window.document.getElementById("communityProfile");
  form.elements.emoji.value = "x";
  submit(window, form);
  await waitFor(() => has(window, "בחרו אימוג'י"), 4000);
  assert.equal(mock.db.profiles.find((p) => p.id === ME).emoji, "💪");
});

test("the weekly target and the pause live in Me and go to set_weekly_target and set_pause", async () => {
  const mock = createCirclesMock({ targets: [] });
  const window = await bootMe(mock);
  // BL-107b: the target is a stepper (S4), not a select. BL-116: with none set it reads "—", and the
  // first tap sets the default it starts from (3), not 3 ± 1.
  assert.equal(window.document.querySelector("select[data-weekly-target]"), null, "no native select");
  const plus = window.document.querySelector('#circleTargetPanel [data-community-action="c-target-step"][data-delta="1"]');
  assert.ok(window.document.querySelector("#circleTargetPanel").textContent.includes("עוד לא נקבע"));
  assert.equal(window.document.querySelector("#circleTargetPanel [data-target-value]").textContent, "—", "no number that was not chosen");
  // The pause: four choices, "בלי הפסקה" first and marked while there is no pause.
  const segs = [...window.document.querySelectorAll('#circleTargetPanel [data-community-action="c-pause"]')];
  assert.deepEqual(segs.map((b) => b.textContent), ["בלי הפסקה", "שבוע", "שבועיים", "חודש"]);
  assert.deepEqual(segs.map((b) => b.getAttribute("aria-pressed")), ["true", "false", "false", "false"]);
  plus.click();
  await waitFor(() => mock.callsTo("set_weekly_target").length === 1, 4000);
  assert.deepEqual(mock.callsTo("set_weekly_target")[0], { p_club_id: plus.dataset.id, p_target: 3 });
  click(window, '[data-community-action="c-pause"][data-days="14"]');
  await waitFor(() => mock.callsTo("set_pause").length === 1, 4000);
  const until = mock.callsTo("set_pause")[0].p_until;
  assert.match(until, /^\d{4}-\d{2}-\d{2}$/);
  const days = (new Date(until + "T00:00:00Z") - new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z")) / 86400000;
  assert.ok(days >= 13 && days <= 15, "two weeks from today");
});

test("resuming from a pause sends a null date", async () => {
  const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const mock = createCirclesMock({ targets: [{ user_id: ME, weekly_target: 3, paused_until: future }] });
  const window = await bootMe(mock);
  await waitFor(() => !!window.document.querySelector('[data-community-action="c-pause"][data-days="0"]'), 4000);
  await waitFor(() => window.document.querySelector('[data-community-action="c-pause"][data-days="7"]').getAttribute("aria-pressed") === "true", 4000);
  assert.equal(window.document.querySelector('[data-community-action="c-pause"][data-days="0"]').getAttribute("aria-pressed"), "false", "the current pause is the one marked");
  click(window, '[data-community-action="c-pause"][data-days="0"]');
  await waitFor(() => mock.callsTo("set_pause").length === 1, 4000);
  assert.deepEqual(mock.callsTo("set_pause")[0], { p_until: null });
});

test("what I share is set per circle with set_share_defaults, merged one key at a time", async () => {
  const mock = createCirclesMock({ circles: [membership({ id: CIRCLE_A }), membership({ id: CIRCLE_B, name: "הזוג", type: "couple" })] });
  const window = await bootMe(mock);
  const box = window.document.querySelector(`[data-share-setting="show_weights"][data-circle="${CIRCLE_B}"]`);
  assert.equal(box.checked, false, "weights are hidden by default");
  box.checked = true;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
  await waitFor(() => mock.callsTo("set_share_defaults").length === 1, 4000);
  assert.deepEqual(mock.callsTo("set_share_defaults")[0], { p_club_id: CIRCLE_B, p_defaults: { show_weights: true } });
  const friendsBox = window.document.querySelector(`[data-share-setting="share_workouts"][data-circle="${CIRCLE_A}"]`);
  assert.equal(friendsBox.checked, false, "a friends circle shares a count, not the workouts, by default");
});

test("nothing in the client reads a dropped profile column", () => {
  const files = ["cloud.js", "app.js", "src/community/auth.js", "src/community/privacy.js", "src/community/posts.js", "src/community/sharing.js", "src/community/share-prompt.js", "src/community/circles.js", "src/community/circles-ui.js", "src/community/circles-sheets.js"];
  const dropped = ["show_workout_results", "visible_to_club", "show_prs", "show_achievements", "show_attendance", "show_upcoming_booking", "show_in_attendee_lists", "in_leaderboards", "allow_follows", "allow_mentions", "allow_messages"];
  for (const f of files) {
    const src = readFileSync(new URL("../" + f, import.meta.url), "utf8")
      .split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    for (const col of dropped) assert.ok(!src.includes(col), `${f} must not read ${col}`);
    assert.ok(!/\bbio\b/.test(src), `${f} must not read the bio`);
  }
});

test("a member in no circle can still reach Me: sign-out and account deletion do not need a circle", async () => {
  const mock = createCirclesMock({ circles: [] });
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!window.document.querySelector('[data-community-action="c-open-me"]'), 4000);
  click(window, '[data-community-action="c-open-me"]');
  await waitFor(() => !!window.document.querySelector('[data-community-action="sign-out"]'), 4000);
  assert.ok(window.document.querySelector('[data-community-action="delete-account"]'));
});
