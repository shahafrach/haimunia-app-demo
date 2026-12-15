// COMM-130 / COMM-131 / COMM-134. The non-attendance achievement engine.
// The offline app computes session counts, PR counts and week streaks; when
// the member is in the community those crossings are recorded server-side
// through the ach_claim RPC (ach_evaluate is service-role only). A newly
// claimed unlock shows a celebration and offers an optional share through
// ach_share. Nothing here ever auto-posts. Seed content is in
// docs/community/achievement-seed.md.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { cloudSource } from "./helpers/community-src.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VERIFIED = new Date().toISOString();

function def(code, over = {}) {
  return Object.assign({
    id: "d-" + code, code, name: code, description: "", category: "consistency",
    trigger_type: "WORKOUT_COMPLETED", threshold: 1, repeatable: false,
    visibility: "club", icon: "🔥", enabled: true, config: { client_claimable: true },
  }, over);
}

function seededMock(defs, extra = {}) {
  const mock = createMockSupabase(Object.assign({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", is_admin: false, recovery_verified_at: VERIFIED, visible_to_club: true, show_achievements: true }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
    community_feed: [],
    achievement_definitions: defs,
    member_achievements: [],
  }, extra));
  mock.setUser({ id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" });
  return mock;
}

async function bootReady(mock) {
  const window = await bootCommunity(mock, { syncEnabled: false, url: "https://example.test/?tab=add" /* BL-127: drives the log screen */ });
  await waitFor(() => window.isCommunitySignedIn && window.isCommunitySignedIn(), 3000);
  await waitFor(() => window.communityCircleIds && window.communityCircleIds().length > 0, 3000);
  return window;
}

test("ach_claim writes once per non-repeatable definition, honours repeatable, and ignores non-claimable and attendance codes", async () => {
  const mock = seededMock([
    def("first_workout"),
    def("rpt_streak", { repeatable: true }),
    def("first_cheer", { category: "community", trigger_type: "REACTION_CREATED", config: {} }),
    def("attendance_first_class", { trigger_type: "ATTENDANCE_RECORDED", enabled: false, config: { client_claimable: true } }),
  ]);
  const window = await bootReady(mock);

  const first = await window.claimCommunityAchievements(["first_workout", "first_workout", "rpt_streak", "first_cheer", "attendance_first_class"]);
  assert.deepEqual(first.map((r) => r.code).sort(), ["first_workout", "rpt_streak"],
    "only enabled, non-attendance, client_claimable codes are accepted");
  assert.equal(mock.db.member_achievements.filter((r) => r.code === "first_workout").length, 1);

  const second = await window.claimCommunityAchievements(["first_workout", "rpt_streak"]);
  assert.deepEqual(second.map((r) => r.code), ["rpt_streak"], "non-repeatable is idempotent, repeatable writes again");
  assert.equal(mock.db.member_achievements.filter((r) => r.code === "first_workout").length, 1, "still one row");
  assert.equal(mock.db.member_achievements.filter((r) => r.code === "rpt_streak").length, 2);
});

test("consistency counts lifetime weeks met, not a run: four met weeks with a missed week between still claim consistency_weeks_4 (BL-106)", async () => {
  const mock = seededMock([
    def("first_workout"),
    def("sessions_10"),
    def("consistency_weeks_4", { threshold: 4, config: { client_claimable: true, metric: "week_streak" } }),
  ]);
  const window = await bootReady(mock);

  await window.addMovement("Consistency Accessory", "Other"); // "Other" stays out of PR-category counting

  // BL-117: weeks are met only against a target the member chose (no default of 3 counts), so this
  // member chose 3. Three sessions in weeks 1, 2, 4 and 5 before this one; week 3 is missed.
  window.communityWeeklyTarget = () => 3;
  const thisWeek = window.BoxLogProgress.weekStartOf(window.todayISO());
  const plus = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const days = [1, 2, 4, 5].flatMap((k) => [0, 2, 4].map((d) => plus(thisWeek, -7 * k + d)));
  for (const day of days) {
    const input = window.document.getElementById("logDateInput");
    input.value = day;
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
    window.applyFieldValue("step", "weight", 40);
    window.applyFieldValue("step", "reps", 8);
    window.applyFieldValue("step", "sets", 1);
    await window.saveSet();
  }

  assert.equal(typeof window.longestWeekStreak, "undefined", "no run of weeks is counted anywhere");
  assert.ok(window.weeksMetEver() >= 4, `four met weeks, the missed one takes nothing away; got ${window.weeksMetEver()}`);
  assert.ok(window.communityMilestoneCodes().includes("consistency_weeks_4"),
    "the client evaluates the milestone on lifetime weeks met");

  const claimCalls = mock.callsTo("ach_claim");
  assert.ok(claimCalls.some((a) => (a.p_codes || []).includes("consistency_weeks_4")),
    "the crossed weeks-met milestone was sent to ach_claim");
  assert.ok(mock.db.member_achievements.some((r) => r.code === "consistency_weeks_4"),
    "and recorded in member_achievements");
});

test("a claimed unlock shows a celebration and Share creates a POST_ACHIEVEMENT via ach_share, never before", async () => {
  // Security hunt round 6 (202609120001): ach_share() now refuses an
  // unverified claim (member_achievements.verified, computed from the
  // definition's own metric/trigger_type) - config: metric:tenure_days is
  // this test's stand-in for "a genuinely verified achievement", the same
  // shape the real fix's own pgTAP coverage uses. This test is about the
  // Share UI mechanics, not about which metrics are independently
  // checkable, which is exercised elsewhere.
  const mock = seededMock([def("first_pr", { category: "performance", trigger_type: "PR_CREATED", name: "השיא הראשון", config: { client_claimable: true, metric: "tenure_days" } })]);
  const window = await bootReady(mock);

  await window.claimCommunityAchievements(["first_pr"]);
  await waitFor(() => !!window.document.getElementById("achUnlock"), 3000);
  const modal = window.document.getElementById("achUnlock");
  assert.match(modal.textContent, /מדליה חדשה נפתחה/);
  assert.match(modal.textContent, /השיא הראשון/);
  assert.ok(modal.querySelector('[data-community-action="ach-share"]'), "Share to Club offered");
  assert.ok(modal.querySelector('[data-community-action="ach-not-now"]'), "Not now offered");
  assert.equal(mock.callsTo("ach_share").length, 0, "nothing shared just from the unlock");

  window.document.querySelector('[data-community-action="ach-add-note"]').click();
  await waitFor(() => !!window.document.querySelector("[data-ach-note]"), 3000);
  const note = window.document.querySelector("[data-ach-note]");
  note.value = "סוף סוף";
  note.dispatchEvent(new window.Event("input", { bubbles: true }));

  window.document.querySelector('[data-community-action="ach-share"]').click();
  await waitFor(() => mock.callsTo("ach_share").length === 1, 3000);
  const args = mock.callsTo("ach_share")[0];
  assert.ok(args.member_achievement_id, "the member_achievement id from the claim is passed through");
  assert.equal(args.caption, "סוף סוף");
  assert.ok(args.p_club_id, "ach_share is told which circle the post belongs to");
  assert.ok(!("media" in args), "and no longer carries media");
  await waitFor(() => !window.document.getElementById("achUnlock"), 3000);
  assert.ok(mock.db.workout_posts.some((p) => p.post_type === "POST_ACHIEVEMENT"), "a POST_ACHIEVEMENT now exists");
});

test("Not now leaves the achievement earned and unshared", async () => {
  const mock = seededMock([def("sessions_10", { name: "10 אימונים" })]);
  const window = await bootReady(mock);

  await window.claimCommunityAchievements(["sessions_10"]);
  await waitFor(() => !!window.document.getElementById("achUnlock"), 3000);
  window.document.querySelector('[data-community-action="ach-not-now"]').click();
  await waitFor(() => !window.document.getElementById("achUnlock"), 3000);

  assert.equal(mock.callsTo("ach_share").length, 0);
  const row = mock.db.member_achievements.find((r) => r.code === "sessions_10");
  assert.ok(row && !row.shared_at, "row is present and unshared");
});

test("a private-visibility achievement offers no Share", async () => {
  const mock = seededMock([def("sessions_10", { visibility: "only_me" })]);
  const window = await bootReady(mock);

  await window.claimCommunityAchievements(["sessions_10"]);
  await waitFor(() => !!window.document.getElementById("achUnlock"), 3000);
  const modal = window.document.getElementById("achUnlock");
  assert.equal(modal.querySelector('[data-community-action="ach-share"]'), null, "no share for an only_me unlock");
  assert.ok(modal.querySelector('[data-community-action="ach-not-now"]'));
});

test("יומן › מדליות lists an earned badge and offers a later Share for one not yet shared", async () => {
  const mock = seededMock(
    [def("first_pr", { category: "performance", trigger_type: "PR_CREATED", name: "השיא הראשון" })],
    { member_achievements: [{ id: "ma-old", user_id: "u1", achievement_id: "d-first_pr", code: "first_pr", visibility: "club", shared_at: null, unlocked_at: VERIFIED, achievement_definitions: { code: "first_pr" } }] },
  );
  const window = await bootReady(mock);
  window.openAchievements(); // BL-117: medals live in יומן only, the server's with the device's

  await waitFor(() => !!window.document.querySelector('[data-community-action="ach-share-later"]'), 3000);

  window.document.querySelector('[data-community-action="ach-share-later"]').click();
  await waitFor(() => !!window.document.getElementById("achUnlock"), 3000);
  window.document.querySelector('[data-community-action="ach-share"]').click();
  await waitFor(() => mock.callsTo("ach_share").length === 1, 3000);
  assert.equal(mock.callsTo("ach_share")[0].member_achievement_id, "ma-old");
});

test("seed doc covers all six categories, keeps codes snake case, is idempotent, and leaves attendance rows to the earlier migration", () => {
  const seed = readFileSync(path.join(ROOT, "docs", "community", "achievement-seed.md"), "utf8");
  for (const cat of ["consistency", "performance", "progress", "community", "challenge", "club"]) {
    assert.ok(seed.includes(`'${cat}'`), `category ${cat} is represented in the seed`);
  }
  assert.match(seed, /on conflict \(code\) do update/, "re-run is idempotent");
  assert.match(seed, /week[_ ]streak/i, "consistency rows are week-streak based");
  assert.match(seed, /שלוש פעמים|three-times-per-week|3x/i, "the 3x per week tolerance is documented");
  // The four attendance rows stay owned by 202608280007: they are not in the
  // seed INSERT block and 202608280020 must never re-insert them. They ARE
  // documented further down the file since 202609060008 replaced their
  // English placeholder copy, so the check is scoped to the block rather
  // than to the whole document.
  const block = seed.slice(seed.indexOf("insert into public.achievement_definitions"), seed.indexOf("on conflict (code) do update"));
  assert.ok(!/attendance_first_class|attendance_weekly_streak/.test(block),
    "the attendance rows are not in the seed insert block - that block is 202608280020's and they belong to 202608280007");
  // every quoted code literal is lower snake case
  for (const m of seed.matchAll(/\('([a-z0-9_]+)',/g)) {
    assert.match(m[1], /^[a-z][a-z0-9_]{2,63}$/, `${m[1]} is a valid code`);
  }
});

// Launch-readiness audit, finding 9. The four ATTENDANCE_RECORDED codes have
// been live producers since 202608310007 flipped enabled = true, and had
// English placeholder copy, no icon, and no COMMUNITY_ACHIEVEMENT_META entry
// the whole time - so achMeta() fell through to the bare code and the
// celebration sheet literally read "attendance_first_class".
// (The four attendance achievements went with class attendance; their copy test went with them.)

test("achMeta falls back to the definition's own name and icon before the bare code", () => {
  const cloud = cloudSource();
  const fn = cloud.slice(cloud.indexOf("function achMeta(code, row)"), cloud.indexOf("function achCodeOf(row)"));
  assert.match(fn, /COMMUNITY_ACHIEVEMENT_META\[code\]/, "tier 1 is still the hand-written map");
  assert.match(fn, /row\.achievement_definitions/, "tier 2 is the definition row the caller already holds - no round trip");
  assert.match(fn, /code \|\| "מדליה חדשה"/, "tier 3, the bare code, is last rather than second");
});

// Live bug hunt, round 10 (2026-09-11): syncCommunityMilestones() (app.js)
// used to mark a freshly-crossed code claimed - and persist that to disk -
// BEFORE knowing whether ach_claim() actually succeeded, and never awaited
// the call at all. Confirmed live: an achievement crossed while offline
// was permanently marked claimed locally even though the RPC rejected
// (an uncaught "Failed to fetch"), so member_achievements never got the
// row and the next sync never retried it, since the code already looked
// claimed. This test drives the real offline app.js save path
// (window.saveSet(), not a direct claimCommunityAchievements() call) so
// it exercises syncCommunityMilestones() itself, not just the RPC layer.
test("an achievement crossed while offline is not marked claimed, and is retried once the connection is back", async () => {
  const mock = seededMock([def("first_workout")]);
  let achClaimShouldFail = true;
  mock.onRpc("ach_claim", (args) => {
    if (achClaimShouldFail) throw new Error("Failed to fetch");
    const codes = args.p_codes || [];
    const written = codes.map((code) => ({ member_achievement_id: "ma-" + code, code, visibility: "club" }));
    for (const w of written) mock.db.member_achievements.push({ id: w.member_achievement_id, user_id: "u1", achievement_definitions: { code: w.code }, visibility: "club", unlocked_at: new Date().toISOString() });
    return { data: written, error: null };
  });
  const window = await bootReady(mock);

  // A real save through the offline app.js path - the same trigger a real
  // member hits, not a direct RPC call.
  await window.addMovement("Test Offline Achievement Squat", "Squat");
  const movement = window.allMovements().find((m) => m.name === "Test Offline Achievement Squat");
  window.choosePickedMovement(movement.id);
  window.applyFieldValue("step", "weight", 40);
  window.applyFieldValue("step", "reps", 5);
  await window.saveSet();
  await new Promise((r) => setTimeout(r, 50)); // syncCommunityMilestones() fires fire-and-forget from the save path

  assert.equal(mock.db.member_achievements.length, 0, "a failed (offline) claim must not write a Community-side record");

  // Connectivity returns; the next sync must retry the SAME code rather
  // than treating it as already handled.
  achClaimShouldFail = false;
  await window.syncCommunityMilestones();
  await waitFor(() => mock.db.member_achievements.some((m) => m.achievement_definitions.code === "first_workout"), 3000);
});

test("contracts.md documents ach_claim as a needed schema function", () => {
  const contracts = readFileSync(path.join(ROOT, "docs", "community", "contracts.md"), "utf8");
  assert.match(contracts, /ach_claim\(p_codes text\[\]\)/);
  assert.match(contracts, /Needs from schema, achievements/);
  assert.match(contracts, /client_claimable/);
});
