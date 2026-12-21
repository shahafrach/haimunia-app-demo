// COMM-132 / COMM-133. The offline save path detects a strength or rep PR and,
// only when the community layer reports a signed-in session, announces it on
// the product event bus as PR_CREATED with the exact keys the posts-cluster
// PR share prompt reads. Detection still runs offline and nothing is ever
// auto-posted. This file boots the real app.js (and, for the end-to-end
// check, the real cloud.js) rather than re-implementing any of it.
import { test } from "node:test";
import { setLogDaysAgo } from "./helpers/boot.mjs";
import assert from "node:assert";
import { bootApp, bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const VERIFIED = new Date().toISOString();

function logReps(window, weight, reps = 5) {
  window.applyFieldValue("step", "weight", weight);
  window.applyFieldValue("step", "reps", reps);
  window.applyFieldValue("step", "sets", 1);
  return window.saveSet();
}

test("a detected rep PR emits PR_CREATED with record_id, movement and new_result once community is signed in", async () => {
  const window = await bootApp();
  window.isCommunitySignedIn = () => true;
  const seen = [];
  window.HaimuniaEvents.on(window.PRODUCT_EVENTS.PR_CREATED, (p) => seen.push(p));

  await window.addMovement("PR Hook Deadlift", "Deadlift");
  await logReps(window, 100);

  assert.equal(seen.length, 1, "the first ever set on a movement is a PR and should emit once");
  const rec = seen[0].record;
  assert.ok(rec, "payload carries a record object");
  assert.ok(rec.record_id, "record_id is set so the prompt can de-dupe");
  assert.equal(rec.movement, "PR Hook Deadlift");
  assert.match(rec.new_result, /100/);
});

test("a heavier set at the same reps emits a second event carrying previous_result and improvement", async () => {
  const window = await bootApp();
  window.isCommunitySignedIn = () => true;
  const seen = [];
  window.HaimuniaEvents.on(window.PRODUCT_EVENTS.PR_CREATED, (p) => seen.push(p));

  await window.addMovement("PR Hook Squat", "Squat");
  setLogDaysAgo(window, 7); // BL-122: one record a lift a day, so the earlier record is on an earlier day
  await logReps(window, 80);
  await logReps(window, 90);

  assert.equal(seen.length, 2);
  assert.notEqual(seen[0].record.record_id, seen[1].record.record_id, "each saved record is its own event");
  assert.match(seen[1].record.previous_result, /80/);
  assert.match(seen[1].record.improvement, /\+/);
});

test("a lighter set after a PR is not a PR and emits nothing new", async () => {
  const window = await bootApp();
  window.isCommunitySignedIn = () => true;
  const seen = [];
  window.HaimuniaEvents.on(window.PRODUCT_EVENTS.PR_CREATED, (p) => seen.push(p));

  await window.addMovement("PR Hook Press", "Press");
  await logReps(window, 60);
  assert.equal(seen.length, 1);
  await logReps(window, 50);
  assert.equal(seen.length, 1, "a value below the best is not inferred as a PR");
});

test("no PR_CREATED and no behaviour change when the community is not signed in", async () => {
  const window = await bootApp();
  // window.isCommunitySignedIn is undefined here - cloud.js never loaded.
  const seen = [];
  window.HaimuniaEvents.on(window.PRODUCT_EVENTS.PR_CREATED, (p) => seen.push(p));

  await window.addMovement("PR Hook Offline", "Deadlift");
  // UX-audit recalibration (design spec 5.3.1, MIN_ENTRIES_BEFORE_PR): the
  // local celebration now needs 3 prior entries for the exercise to beat, so
  // a baseline is logged before the set under test. PR_CREATED itself is
  // deliberately NOT subject to that gate (it also feeds challenge progress
  // and only ever offers a share) - which is why the "nothing is announced
  // offline" assertion below still covers every one of these saves.
  for (const [k, kg] of [100, 105, 110].entries()) {
    setLogDaysAgo(window, 21 - 7 * k); /* BL-122: the baseline is on earlier days */
    await logReps(window, kg);
    window.closeCelebration();
    window.closeMoment();
  }
  await logReps(window, 120);

  assert.equal(seen.length, 0, "detection still runs but nothing is announced offline");
  assert.equal(window.document.getElementById("momentOverlay").classList.contains("open"), true,
    "the local PR moment is unchanged by the community layer being absent");
});

test("end to end: a logged lift drives the done screen's share question, posts nothing on its own, and סיום shares it", async () => {
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
    community_feed: [],
  });
  mock.setUser({ id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" });

  const window = await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => window.isCommunitySignedIn && window.isCommunitySignedIn(), 3000);
  await waitFor(() => window.communityCircleIds && window.communityCircleIds().length > 0, 3000);

  await window.addMovement("Prompt Deadlift", "Deadlift");
  // Fresh-eyes audit fix: the share prompt only opens for a record with
  // something real to beat (record.trivial === false, MIN_ENTRIES_BEFORE_PR
  // in app.js) — a baseline is logged first, same pattern as the
  // "not signed in" test above. See the new test below this one for the
  // trivial-record case the fix actually closes.
  // WP-DAILY-1: a record counts from the second session (MIN_ENTRIES_BEFORE_PR 1); the baseline goes
  // down so no done screen opens before the record this test is about.
  for (const [k, kg] of [110, 105, 100].entries()) {
    setLogDaysAgo(window, 21 - 7 * k); /* BL-122: the baseline is on earlier days */
    await logReps(window, kg);
    window.closeCelebration();
    // The share-prompt coordinator (src/community/share-prompt.js) shows ONE
    // prompt per moment and parks the rest, so the "האימון הראשון" medal the
    // first save unlocks is now answered BEFORE anything else is offered
    // rather than painted on top of the PR prompt - which is the "stacked
    // right behind the achievement-unlock celebration" complaint
    // onPrCreated's own comment records, and answering them in turn is that
    // complaint's fix rather than a new hoop. ach_claim is a round trip, so
    // the medal arrives a tick or two after the save resolves.
    const until = Date.now() + 500;
    while (Date.now() < until) {
      const medal = window.document.querySelector('[data-community-action="ach-not-now"]');
      if (medal) { medal.click(); break; }
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  await logReps(window, 140);

  // BL-103: the record's question is the done screen (its circle chips), not a second sheet.
  await waitFor(() => window.document.getElementById("momentOverlay").classList.contains("open") && !!window.document.querySelector(".moment-pr"), 3000);
  const done = window.document.getElementById("momentOverlay");
  assert.match(done.textContent, /שיא אישי חדש/);
  assert.match(done.textContent, /Prompt Deadlift/);
  assert.match(done.textContent, /140/);
  assert.equal(window.document.getElementById("prPrompt"), null, "no stacked PR sheet");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(mock.callsTo("pr_share").length, 0, "the event alone never publishes");
  window.document.querySelector('#momentActions [data-action="close-moment"]').click();
  await waitFor(() => mock.callsTo("pr_share").length === 1, 3000);
});

test("fresh-eyes audit: a brand-new movement's first-ever set still emits PR_CREATED but never opens the share prompt", async () => {
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
    community_feed: [],
  });
  mock.setUser({ id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" });

  const window = await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => window.isCommunitySignedIn && window.isCommunitySignedIn(), 3000);
  await waitFor(() => window.communityCircleIds && window.communityCircleIds().length > 0, 3000);

  const seen = [];
  window.HaimuniaEvents.on(window.PRODUCT_EVENTS.PR_CREATED, (p) => seen.push(p));

  await window.addMovement("Trivial Deadlift", "Deadlift");
  await logReps(window, 100);

  // The event itself still fires — onPrCreatedForChallenges needs it
  // regardless of how many prior sets exist for this exercise.
  assert.equal(seen.length, 1, "PR_CREATED still fires for challenge progress");
  assert.equal(seen[0].record.trivial, true, "a first-ever entry is marked trivial");

  // But nothing invites a share for it: give the dialog every chance to
  // have opened, then confirm it didn't.
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(window.document.getElementById("prPrompt"), null,
    "a member's literal first-ever set must not prompt to share it as a PR");
});
