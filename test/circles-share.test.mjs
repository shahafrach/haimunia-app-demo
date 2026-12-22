// Logging is sharing (docs/circles/decisions.md, Sharing): a saved workout goes
// to the circles in the member's share settings, a per-workout control changes
// the circles for that workout, hidden fields are never sent, body weight never
// leaves the device, and offline the posts queue and go when the connection
// returns. The PR and medal prompts choose circles and call pr_share/ach_share
// with p_club_id. Real app.js, cloud.js and src/community/*; a stubbed client.
import { test } from "node:test";
import { setLogDaysAgo } from "./helpers/boot.mjs";
import assert from "node:assert";
import { createCirclesMock, bootCommunity, waitFor, tick, click, membership, ME, CIRCLE_A, CIRCLE_B } from "./helpers/circles.mjs";

const FRIENDS = () => membership({ id: CIRCLE_A, name: "החבר'ה", type: "friends" });
const COUPLE = (defaults) => membership({ id: CIRCLE_B, name: "הזוג", type: "couple", emoji: "💞" }, { share_defaults: defaults || {} });

// Spy on the one table write, and give every row an id the way Postgres would.
function spyOnPosts(mock) {
  const upserts = [];
  const from = mock.client.from;
  mock.client.from = (table) => {
    const b = from(table);
    if (table === "workout_posts") {
      const up = b.upsert;
      b.upsert = (payload, opts) => {
        const list = Array.isArray(payload) ? payload : [payload];
        for (const p of list) p.id = p.id || `post-${p.club_id}-${p.source_record_id}`;
        upserts.push({ payload: JSON.parse(JSON.stringify(payload)), opts });
        return up.call(b, payload, opts);
      };
      // A day that already has a live post is written with an update (no 'post_create' token spent):
      // counted here as the same day-row write.
      const upd = b.update;
      b.update = (payload) => {
        const live = (mock.db.workout_posts || []).find((r) => !r.deleted_at && ["author_id", "club_id", "source_type", "source_record_id"].every((k) => r[k] === payload[k]));
        if (live) upserts.push({ payload: Object.assign(JSON.parse(JSON.stringify(payload)), { id: live.id }), via: "update" });
        return upd.call(b, payload);
      };
    }
    return b;
  };
  return upserts;
}

async function ready(mock, opts) {
  const window = await bootCommunity(mock, Object.assign({ syncEnabled: false }, opts || {}));
  await waitFor(() => window.isCommunitySignedIn && window.isCommunitySignedIn(), 3000);
  await waitFor(() => window.communityCircleIds && window.communityCircleIds().length > 0, 3000);
  await waitFor(() => window.communityCircleIds().length === mock.db.circle_members.filter((m) => m.user_id === ME).length, 3000);
  return window;
}
async function logSet(window, weight, reps = 5, sets = 1) {
  window.applyFieldValue("step", "weight", weight);
  window.applyFieldValue("step", "reps", reps);
  window.applyFieldValue("step", "sets", sets);
  await window.saveSet();
}
async function clearDecks(window, ms = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const overlay = window.document.getElementById("celebrationOverlay");
    if (overlay && overlay.classList.contains("open")) { window.closeCelebration(); continue; }
    const answer = window.document.querySelector('[data-community-action="ach-not-now"], [data-community-action="pr-not-now"]');
    if (answer) { answer.click(); continue; }
    await tick(20);
  }
}

test("a saved workout is posted to the circles in the member's share settings, with the new conflict key and a club_id", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Share Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => upserts.length === 2, 4000);
  for (const u of upserts) assert.equal(u.opts.onConflict, "author_id,club_id,source_type,source_record_id");
  const byClub = Object.fromEntries(upserts.map((u) => [u.payload.club_id, u.payload]));
  assert.ok(byClub[CIRCLE_A] && byClub[CIRCLE_B], "one post per circle, each with its own club_id");
  assert.match(byClub[CIRCLE_A].source_record_id, /^day:\d{4}-\d{2}-\d{2}$/, "a workout is a day, so five lifts are one workout");
  assert.equal(byClub[CIRCLE_A].author_id, ME);
});

test("a friends circle gets a count only; a couple circle gets the lift without its kilograms", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Hidden Deadlift", "Deadlift");
  await logSet(window, 123.5, 5, 3);
  await waitFor(() => upserts.length === 2, 4000);
  const friends = upserts.find((u) => u.payload.club_id === CIRCLE_A).payload;
  const couple = upserts.find((u) => u.payload.club_id === CIRCLE_B).payload;
  assert.equal(friends.title, null);
  assert.equal(friends.result_text, null);
  assert.equal(couple.title, "Hidden Deadlift");
  assert.match(couple.result_text, /3×5/); // BL-107: the one set form, sets × reps
  // The member's number is nowhere in what was sent, in any form.
  const wire = JSON.stringify(upserts.map((u) => u.payload));
  assert.ok(!wire.includes("123.5") && !wire.includes("123"), "the absolute weight is not sent where it is not shown");
  assert.ok(!/ק״ג/.test(wire));
  for (const u of upserts) for (const k of ["score_value", "comparison_key", "score_direction", "bodyweight", "body_weight"]) assert.ok(!(k in u.payload), k);
});

test("weights are sent only to a circle where the member chose to show them", async () => {
  const mock = createCirclesMock({ circles: [COUPLE({ show_weights: true })] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Shown Deadlift", "Deadlift");
  await logSet(window, 123.5);
  await waitFor(() => upserts.length === 1, 4000);
  assert.match(upserts[0].payload.result_text, /123\.5 ק״ג/);
});

test("body weight never leaves the device: saving it posts nothing", async () => {
  const mock = createCirclesMock({ circles: [COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  window.applyFieldValue("bw-step", "bwWeight", 81.2);
  await window.saveBodyweight();
  await tick(150);
  assert.equal(upserts.length, 0);
  assert.ok(!JSON.stringify(mock.rpcCalls).includes("81.2"));
  await window.addMovement("Bw Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => upserts.length === 1, 4000);
  assert.ok(!JSON.stringify(upserts).includes("81.2"), "no post carries it");
});

test("a circle that takes neither workouts nor the weekly count gets nothing", async () => {
  const mock = createCirclesMock({ circles: [membership({ id: CIRCLE_A }, { share_defaults: { share_workouts: false, share_weekly_count: false } }), COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Off Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => upserts.length === 1, 4000);
  await tick(100);
  assert.deepEqual(upserts.map((u) => u.payload.club_id), [CIRCLE_B]);
});

test("a second set on the same day updates the day's post instead of making another", async () => {
  const mock = createCirclesMock({ circles: [COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Day Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => upserts.length === 1, 4000);
  await clearDecks(window);
  await logSet(window, 105);
  await waitFor(() => upserts.length === 2, 4000);
  assert.equal(upserts[0].payload.source_record_id, upserts[1].payload.source_record_id);
  assert.equal(mock.db.workout_posts.length, 1, "one row for the day in that circle");
  assert.equal(upserts[1].via, "update", "the second write is an update: no INSERT, so no 'post_create' token, which pr_share needs");
});

test("after a save a bar says where it went, and 'change' opens the circles for this workout", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Bar Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => !!window.document.querySelector("[data-share-bar]"), 4000);
  assert.match(window.document.querySelector("[data-share-bar]").textContent, /האימון שותף ב-2 מעגלים/);
  click(window, '[data-community-action="c-share-bar-change"]');
  await waitFor(() => window.document.querySelectorAll("[data-share-pick]").length === 2, 4000);
  // Both ticked, because both hold it.
  await waitFor(() => [...window.document.querySelectorAll("[data-share-pick]")].every((c) => c.checked), 4000);
  // Take it out of the friends circle only.
  const box = window.document.querySelector(`[data-share-pick="${CIRCLE_A}"]`);
  box.checked = false;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick(20);
  click(window, '[data-community-action="c-share-apply"]');
  await waitFor(() => mock.callsTo("post_delete").length === 1, 4000);
  assert.deepEqual(mock.callsTo("post_delete")[0], { post_id: upserts.find((u) => u.payload.club_id === CIRCLE_A).payload.id });
  // And a later set that day does not put it back: one tap skips one workout.
  await clearDecks(window);
  const before = upserts.length;
  await logSet(window, 105);
  await waitFor(() => upserts.length > before, 4000);
  assert.ok(upserts.slice(before).every((u) => u.payload.club_id === CIRCLE_B), "the skipped circle stays skipped for that day");
});

test("offline, the day's posts queue locally and go out when the connection returns", async () => {
  const mock = createCirclesMock({ circles: [COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Offline Deadlift", "Deadlift");
  Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
  await logSet(window, 100);
  await waitFor(() => !!window.document.querySelector("[data-share-bar]"), 4000);
  assert.equal(upserts.length, 0, "nothing is sent while offline");
  const rows = await window.HaimuniaOutbox.list();
  assert.equal(rows.filter((r) => r.action === "workout_share").length, 1, "it is queued on the device");
  assert.match(window.document.querySelector("[data-share-bar]").textContent, /כשהחיבור יחזור/);
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
  window.dispatchEvent(new window.Event("online"));
  await waitFor(() => upserts.length === 1, 5000);
  assert.equal(upserts[0].payload.club_id, CIRCLE_B);
  assert.equal(upserts[0].opts.onConflict, "author_id,club_id,source_type,source_record_id");
});

test("a queued post from before circles, with no club_id, fails visibly instead of guessing a circle", async () => {
  const mock = createCirclesMock({ circles: [COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.HaimuniaOutbox.enqueue("workout_share", { row: { author_id: ME, source_type: "strength_entry", source_record_id: "x", title: "t" } }, { userId: ME });
  window.dispatchEvent(new window.Event("online"));
  await waitFor(async () => (await window.HaimuniaOutbox.list()).some((r) => r.status === "failed"), 5000);
  assert.equal(upserts.length, 0);
});

// ---- PRs and medals -----------------------------------------------------------------

// BL-103: a record's share prompt is the done screen's circle chips; "סיום" sends it.
// sameDay: a second record on a day whose record sheet already opened. N4 (daily P2-1): the sheet opens at most
// once a day on its own, so this record waits in its toast, and a tap on the toast opens the same done screen.
async function prPrompt(window, mock, name, sameDay = false) {
  await window.addMovement(name, "Deadlift");
  // WP-DAILY-1: a record counts from the second session (MIN_ENTRIES_BEFORE_PR 1), so the baseline
  // goes down, not up, and the only record is the 140.
  for (const [k, kg] of [110, 105, 100].entries()) {
    setLogDaysAgo(window, 21 - 7 * k); /* BL-122: the baseline is on earlier days */ await logSet(window, kg); await clearDecks(window, 150); }
  await logSet(window, 140);
  if (sameDay) {
    await waitFor(() => !!window.document.querySelector('#appToastBar [data-action="toast-open-moment"]'), 4000);
    assert.ok(!window.document.getElementById("momentOverlay").classList.contains("open"), "the second record of the day does not open the sheet by itself");
    click(window, '#appToastBar [data-action="toast-open-moment"]');
  }
  await waitFor(() => window.document.getElementById("momentOverlay").classList.contains("open") && !!window.document.querySelector(".moment-pr"), 4000);
  assert.equal(window.document.getElementById("prPrompt"), null, "no second sheet under the done screen");
}
const finish = (window) => click(window, '#momentActions [data-action="close-moment"]');

test("the done screen lists my circles, and סיום sends one pr_share per circle that takes records, with p_club_id", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), COUPLE({ share_prs: false })] });
  const window = await ready(mock);
  await prPrompt(window, mock, "Pr Deadlift");
  const chips = [...window.document.querySelectorAll(".cchip")];
  assert.equal(chips.length, 2);
  assert.equal(chips.find((b) => b.dataset.id === CIRCLE_A).getAttribute("aria-pressed"), "true");
  finish(window);
  await waitFor(() => mock.callsTo("pr_share").length === 1, 4000);
  const call = mock.callsTo("pr_share")[0];
  assert.equal(call.p_club_id, CIRCLE_A);
  assert.ok(call.record_id);
  assert.ok(!("p_weight" in call), "weights are hidden in this circle, so none is sent");
  assert.ok(!("media" in call), "pr_share lost its media argument");
});

test("p_weight goes only to a circle where weights are shown", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), membership({ id: CIRCLE_B, name: "הזוג", type: "couple" }, { share_defaults: { show_weights: true } })] });
  const window = await ready(mock);
  await prPrompt(window, mock, "Weight Deadlift");
  // A couple circle takes PRs by default, so both are ticked already.
  assert.ok([...window.document.querySelectorAll(".cchip")].every((b) => b.getAttribute("aria-pressed") === "true"));
  finish(window);
  await waitFor(() => mock.callsTo("pr_share").length === 2, 4000);
  const calls = mock.callsTo("pr_share");
  assert.ok(!("p_weight" in calls.find((c) => c.p_club_id === CIRCLE_A)));
  assert.equal(calls.find((c) => c.p_club_id === CIRCLE_B).p_weight, 140);
});

// The done screen's chips mean what they show: untick a circle and the record does not go there,
// tick one and it does. (The click used to hand communityDoneToggle the NEW state as the old one,
// so every tap worked backwards and the record leaked to the circle the member had unticked.)
test("one tick = one pr_share: unticking a circle keeps the record out of it, and the call is the ticked club's alone", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), membership({ id: CIRCLE_B, name: "הזוג", type: "couple" })] });
  const window = await ready(mock);
  await prPrompt(window, mock, "Tick Deadlift");
  const chip = (id) => window.document.querySelector(`.cchip[data-id="${id}"]`);
  assert.equal(chip(CIRCLE_A).getAttribute("aria-pressed"), "true");
  assert.equal(chip(CIRCLE_B).getAttribute("aria-pressed"), "true", "both take records, so both start ticked");
  click(window, `.cchip[data-id="${CIRCLE_B}"]`);
  await waitFor(() => chip(CIRCLE_B) && chip(CIRCLE_B).getAttribute("aria-pressed") === "false", 4000);
  await tick(50);
  finish(window);
  await waitFor(() => mock.callsTo("pr_share").length >= 1, 4000);
  await tick(200);
  const calls = mock.callsTo("pr_share");
  assert.equal(calls.length, 1, "exactly one pr_share");
  assert.equal(calls[0].p_club_id, CIRCLE_A, "to the circle that is ticked");
  assert.ok(typeof calls[0].record_id === "string" && calls[0].record_id.length > 0, "with the record's id");
  assert.deepEqual(Object.keys(calls[0]).filter((k) => !["p_club_id", "record_id", "note", "p_idempotency_key"].includes(k)), [], "and nothing else (no weight in a circle that hides weights)");
});

test("ticking a circle that was off sends the record there and only there", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), membership({ id: CIRCLE_B, name: "הזוג", type: "couple" })] });
  const window = await ready(mock);
  await prPrompt(window, mock, "Swap Deadlift");
  const chip = (id) => window.document.querySelector(`.cchip[data-id="${id}"]`);
  click(window, `.cchip[data-id="${CIRCLE_A}"]`);
  await waitFor(() => chip(CIRCLE_A) && chip(CIRCLE_A).getAttribute("aria-pressed") === "false", 4000);
  click(window, `.cchip[data-id="${CIRCLE_B}"]`);
  await waitFor(() => chip(CIRCLE_B) && chip(CIRCLE_B).getAttribute("aria-pressed") === "false", 4000);
  click(window, `.cchip[data-id="${CIRCLE_B}"]`);
  await waitFor(() => chip(CIRCLE_B) && chip(CIRCLE_B).getAttribute("aria-pressed") === "true", 4000);
  await tick(50);
  finish(window);
  await waitFor(() => mock.callsTo("pr_share").length >= 1, 4000);
  await tick(200);
  assert.deepEqual(mock.callsTo("pr_share").map((c) => c.p_club_id), [CIRCLE_B], "the record goes to the couple only, never to the unticked friends circle");
});

// The e2e privacy sequence (03-privacy steps 9-11): two records the same day. The first goes to the
// couple only (friends unticked); the second goes to the friends only (couple unticked, friends
// ticked again). Each "סיום" sends exactly one pr_share, to that circle.
test("two records on one day, each to one circle: the chips decide, one pr_share each, never the other circle", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), membership({ id: CIRCLE_B, name: "הזוג", type: "couple" })] });
  const window = await ready(mock);
  const chip = (id) => window.document.querySelector(`.cchip[data-id="${id}"]`);
  const setChip = async (id, on) => {
    await waitFor(() => !!chip(id), 4000);
    if ((chip(id).getAttribute("aria-pressed") === "true") === on) return;
    click(window, `.cchip[data-id="${id}"]`);
    await waitFor(() => chip(id) && (chip(id).getAttribute("aria-pressed") === "true") === on, 4000);
    await tick(80);
  };
  await prPrompt(window, mock, "Seq Squat");
  // BL-122: the baseline is on earlier days, so today's day post is written by the record's own save;
  // the chip removes it, so it has to be there first.
  const todayDay = "day:" + window.todayISO();
  await waitFor(() => mock.db.workout_posts.some((r) => r.club_id === CIRCLE_A && r.source_record_id === todayDay), 4000);
  await setChip(CIRCLE_A, false);
  await setChip(CIRCLE_B, true);
  finish(window);
  await waitFor(() => mock.callsTo("pr_share").length === 1, 4000);
  assert.deepEqual(mock.callsTo("pr_share").map((c) => c.p_club_id), [CIRCLE_B], "the first record: the couple only");
  await tick(150);
  // As on the server: the day's post in the friends circle was removed when it was unticked, and it
  // stays there, removed; the chip does not bring it back (BL-109 decision (b)): the record goes alone.
  assert.ok(mock.db.workout_posts.some((r) => r.club_id === CIRCLE_A && r.deleted_at), "the friends' day post was removed");
  await clearDecks(window, 300);
  await prPrompt(window, mock, "Seq Deadlift", true);
  await setChip(CIRCLE_B, false);
  await setChip(CIRCLE_A, true);
  finish(window);
  await waitFor(() => mock.callsTo("pr_share").length === 2, 4000);
  await tick(200);
  const second = mock.callsTo("pr_share").slice(1);
  assert.deepEqual(second.map((c) => c.p_club_id), [CIRCLE_A], "the second record: the friends only");
  assert.ok(second[0].record_id && second[0].record_id !== mock.callsTo("pr_share")[0].record_id, "its own record");
});

// BL-109, decision (b): on the done screen a re-tick means "show this record". Untick a circle (its day
// post removed), tick it again: the day stays out, no day_post_restore, the chip says the record only goes
// there, and סיום sends the record to it.
test("re-ticking a done-screen chip whose day was removed sends the record only and never restores the day", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), membership({ id: CIRCLE_B, name: "הזוג", type: "couple" })] });
  spyOnPosts(mock);
  const window = await ready(mock);
  const chip = (id) => window.document.querySelector(`.cchip[data-id="${id}"]`);
  const setChip = async (id, on) => {
    await waitFor(() => !!chip(id), 4000);
    if ((chip(id).getAttribute("aria-pressed") === "true") === on) return;
    click(window, `.cchip[data-id="${id}"]`);
    await waitFor(() => chip(id) && (chip(id).getAttribute("aria-pressed") === "true") === on, 4000);
    await tick(80);
  };
  await prPrompt(window, mock, "Chip Squat");
  const todayDay = "day:" + window.todayISO();
  const friendsDay = () => mock.db.workout_posts.find((r) => r.club_id === CIRCLE_A && r.source_record_id === todayDay);
  await waitFor(() => !!friendsDay(), 4000);
  await setChip(CIRCLE_A, false);
  await waitFor(() => !!friendsDay().deleted_at, 4000);
  await setChip(CIRCLE_A, true);
  await waitFor(() => !!window.document.querySelector("[data-done-record-only]"), 4000);
  assert.equal(mock.callsTo("day_post_restore").length, 0, "the chip never restores the day");
  assert.ok(friendsDay().deleted_at, "the day stays out of that circle");
  assert.match(window.document.querySelector("[data-done-record-only]").textContent, /יופיע רק השיא/);
  assert.ok(!/לא הושלם/.test(window.document.body.textContent), "no failure message");
  finish(window);
  await waitFor(() => mock.callsTo("pr_share").some((c) => c.p_club_id === CIRCLE_A), 4000);
});

// BL-109: the share sheet is an explicit share of the day. Untick a circle there (post removed), open the
// sheet again and tick it: the day shows in that circle again, through one day_post_restore, as an update.
test("the share sheet brings a removed day back with one day_post_restore", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Sheet Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => upserts.length === 2, 4000);
  await clearDecks(window);
  const day = window.todayISO();
  const friendsDay = () => mock.db.workout_posts.find((r) => r.club_id === CIRCLE_A && r.source_record_id === "day:" + day);
  const pick = async (on) => {
    await window.openCircleShareSheet(day);
    await waitFor(() => !!window.document.querySelector(`[data-share-pick="${CIRCLE_A}"]`), 4000);
    assert.match(window.document.body.textContent, /מקבל את כל האימון של היום, גם אם הוסר ממנו קודם/);
    const box = window.document.querySelector(`[data-share-pick="${CIRCLE_A}"]`);
    if (box.checked !== on) { box.checked = on; box.dispatchEvent(new window.Event("change", { bubbles: true })); }
    await tick(20);
    click(window, '[data-community-action="c-share-apply"]');
  };
  await pick(false);
  await waitFor(() => !!friendsDay().deleted_at, 4000);
  const before = upserts.length;
  await pick(true);
  await waitFor(() => !friendsDay().deleted_at, 4000);
  await tick(100);
  assert.equal(friendsDay().status, "active", "the day shows in that circle again");
  assert.equal(mock.db.workout_posts.filter((r) => r.club_id === CIRCLE_A && r.source_record_id === "day:" + day).length, 1, "the same row, not a second post");
  assert.deepEqual(mock.callsTo("day_post_restore"), [{ p_club_id: CIRCLE_A, p_day: day }], "one call, for that circle and day");
  assert.ok(upserts.slice(before).some((u) => u.via === "update" && u.payload.club_id === CIRCLE_A), "the day's content follows as an update");
});

// BL-109: the automatic post after a save never restores. A day taken out of a circle by deleting
// its post stays out when the next set is saved.
test("a later set does not restore a removed day post on its own", async () => {
  const mock = createCirclesMock({ circles: [membership({ id: CIRCLE_B, name: "הזוג", type: "couple" })] });
  spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Auto Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => mock.db.workout_posts.length === 1, 4000);
  await clearDecks(window);
  mock.db.workout_posts[0].deleted_at = "2026-12-10T00:00:00Z";
  mock.db.workout_posts[0].status = "removed";
  await logSet(window, 105);
  await clearDecks(window, 400);
  assert.equal(mock.callsTo("day_post_restore").length, 0);
  assert.ok(mock.db.workout_posts[0].deleted_at, "still removed");
});

test("a PR share made offline is queued once per circle and drains with p_club_id intact", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS()] });
  const window = await ready(mock);
  await prPrompt(window, mock, "Queue Deadlift");
  Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
  finish(window);
  await waitFor(async () => (await window.HaimuniaOutbox.list()).filter((r) => r.action === "pr_share").length === 1, 4000);
  assert.equal(mock.callsTo("pr_share").length, 0);
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
  window.dispatchEvent(new window.Event("online"));
  await waitFor(() => mock.callsTo("pr_share").length === 1, 5000);
  assert.equal(mock.callsTo("pr_share")[0].p_club_id, CIRCLE_A);
  assert.ok(mock.callsTo("pr_share")[0].p_idempotency_key, "the replay is safe: it carries its key");
});

test("the medal sheet shares to the circles picked with ach_share and p_club_id", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), COUPLE()] });
  const window = await ready(mock);
  window.HaimuniaEvents.emit(window.PRODUCT_EVENTS.ACHIEVEMENT_UNLOCKED, { code: "first_pr", member_achievement_id: "ma-1", visibility: "club" });
  await waitFor(() => !!window.document.getElementById("achUnlock"), 4000);
  const boxes = [...window.document.querySelectorAll("[data-ach-circle]")];
  assert.equal(boxes.length, 2);
  const off = boxes.find((b) => b.dataset.achCircle === CIRCLE_B);
  off.checked = false;
  off.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick(20);
  click(window, '[data-community-action="ach-share"]');
  await waitFor(() => mock.callsTo("ach_share").length === 1, 4000);
  const call = mock.callsTo("ach_share")[0];
  assert.equal(call.p_club_id, CIRCLE_A);
  assert.equal(call.member_achievement_id, "ma-1");
  assert.ok(!("media" in call));
});

test("sharing an offline medal from the log posts a text via post_create with p_club_id", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS()] });
  const window = await ready(mock);
  window.shareAchievementToCommunity("first_pr", "השיא הראשון", "שיא אישי ראשון");
  await waitFor(() => !!window.document.querySelector("[data-medal-circle]"), 4000);
  click(window, '[data-community-action="c-medal-send"]');
  await waitFor(() => mock.callsTo("post_create").length === 1, 4000);
  const call = mock.callsTo("post_create")[0];
  assert.equal(call.p_club_id, CIRCLE_A);
  assert.match(call.body, /השיא הראשון/);
  assert.ok(!("visibility" in call) && !("media" in call) && !("links" in call), "post_create lost visibility, media and links");
});

// BL-31: "משהו להוסיף?" in the share sheet. The line goes on the day's post in every picked circle, the
// counter shows only near the 140 limit, and the sheet opens with the line already there.
test("the share sheet's personal line rides on the day's post, and comes back filled", async () => {
  const mock = createCirclesMock({ circles: [FRIENDS(), COUPLE()] });
  const upserts = spyOnPosts(mock);
  const window = await ready(mock);
  await window.addMovement("Line Deadlift", "Deadlift");
  await logSet(window, 100);
  await waitFor(() => upserts.length === 2, 4000);
  await clearDecks(window);
  const day = window.todayISO();
  await window.openCircleShareSheet(day);
  await waitFor(() => !!window.document.querySelector("[data-share-line]"), 4000);
  const field = window.document.querySelector("[data-share-line]");
  assert.equal(field.maxLength, 140);
  assert.equal(window.document.querySelector("[data-share-line-count]").textContent, "", "no counter far from the limit");
  field.value = "כבד היום, אבל עבר";
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  const before = upserts.length;
  click(window, '[data-community-action="c-share-apply"]');
  await waitFor(() => upserts.length >= before + 2, 4000);
  assert.ok(upserts.slice(before).every((u) => u.payload.body === "כבד היום, אבל עבר"), "the line goes to both circles");
  const rows = mock.db.workout_posts.filter((r) => r.source_record_id === "day:" + day);
  assert.ok(rows.length === 2 && rows.every((r) => r.body === "כבד היום, אבל עבר"));
  await window.openCircleShareSheet(day);
  await waitFor(() => !!window.document.querySelector("[data-share-line]"), 4000);
  assert.equal(window.document.querySelector("[data-share-line]").value, "כבד היום, אבל עבר", "the sheet opens with the line on the post");
  const long = window.document.querySelector("[data-share-line]");
  long.value = "א".repeat(120);
  long.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(window.document.querySelector("[data-share-line-count]").textContent, "120/140");
});
