// S16. A member downloads what the server holds about them, as JSON.
//
// Read with the member's own client, so RLS decides what is readable; the
// client's own job is to keep other members' rows and staff columns out of
// what RLS allows. These drive the real cloud.js against the mock client.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const cloudJs = fs.readFileSync(new URL("../cloud.js", import.meta.url), "utf8");
const ME = "member-1";
const OTHER = "member-2";

function seeded(extra = {}) {
  const mock = createMockSupabase({
    ...extra,
    private_records: [
      { user_id: ME, record_type: "entry", record_id: "e1", payload: { reps: 5 }, deleted_at: null, created_at: "2026-09-01", updated_at: "2026-09-01" },
      { user_id: OTHER, record_type: "entry", record_id: "e2", payload: { reps: 9 }, deleted_at: null, created_at: "2026-09-01", updated_at: "2026-09-01" },
    ],
    workout_posts: [
      { id: "p1", author_id: ME, post_type: "POST_TEXT", body: "mine", status: "active", created_at: "2026-09-01" },
      { id: "p2", author_id: OTHER, post_type: "POST_TEXT", body: "theirs", status: "active", created_at: "2026-09-01" },
    ],
    post_comments: [{ id: "c1", post_id: "p2", author_id: ME, body: "hi", deleted_by: "coach-9", status: "active", created_at: "2026-09-02" }],
    blocks: [
      { blocker_id: ME, blocked_id: "member-3", created_at: "2026-09-03" },
      { blocker_id: "member-4", blocked_id: ME, created_at: "2026-09-03" },
    ],
    challenge_progress: [{ id: "cp1", challenge_id: "ch1", user_id: ME, delta: 1, entered_by: "coach-9", note: "staff note", created_at: "2026-09-04" }],
  });
  mock.setUser({ id: ME, is_anonymous: false, created_at: new Date().toISOString() });
  mock.onRpc("bug_report_list_mine", () => ({ data: [{ id: "b1", body: "broken", status: "open", created_at: "2026-09-05" }], error: null }));
  mock.onRpc("my_posting_restrictions", () => ({ data: [], error: null }));
  return mock;
}

async function boot(mock) {
  const window = await bootCommunity(mock, { syncEnabled: true });
  await waitFor(() => typeof window.communityBuildSelfExport === "function"
    && typeof window.renderSelfExportRow === "function"
    && /self-export/.test(window.renderSelfExportRow()), 3000);
  return window;
}

test("the export holds the member's own rows only, and no staff columns", async () => {
  const window = await boot(seeded());
  const out = JSON.parse(JSON.stringify(await window.communityBuildSelfExport()));
  assert.strictEqual(out.kind, "box-log-account-export");
  assert.strictEqual(out.user_id, ME);
  assert.deepStrictEqual(out.data.private_records.map((r) => r.record_id), ["e1"]);
  assert.deepStrictEqual(out.data.posts.map((r) => r.id), ["p1"]);
  assert.deepStrictEqual(out.data.blocked, [{ blocked_id: "member-3", created_at: "2026-09-03" }], "never who blocked the member");
  assert.deepStrictEqual(out.data.bug_reports.map((r) => r.id), ["b1"]);
  const text = JSON.stringify(out);
  for (const staff of ["deleted_by", "entered_by", "staff note", "coach-9", "member-4", "theirs", "is_admin", "assigned_coach_id"]) {
    assert.ok(!text.includes(staff), `${staff} must not reach the export`);
  }
});

test("a read the server refuses is listed as unavailable, and the rest is still delivered", async () => {
  const mock = seeded();
  mock.onRpc("bug_report_list_mine", () => ({ data: null, error: { message: "denied" } }));
  const window = await boot(mock);
  const out = await window.communityBuildSelfExport();
  assert.ok(out.unavailable.includes("bug_reports"));
  assert.strictEqual(out.data.private_records.length, 1);
});

test("every table select names its columns, filters to the member, and skips staff-only tables", () => {
  const start = cloudJs.indexOf("const SELF_EXPORT_TABLES");
  const block = cloudJs.slice(start, cloudJs.indexOf("]);", start));
  assert.ok(!/cols: "\*"/.test(block), "no select *");
  for (const col of ["is_admin", "assigned_coach_id", "deleted_by", "entered_by", "published_by", "classmates", "keys", "endpoint", "admin_note", "moderator_id"]) {
    assert.ok(!new RegExp(`[",]${col}[",]`).test(block), `${col} is a staff/other-member column`);
  }
  for (const table of ["reports", "analytics_events", "coach_congratulations", "coach_tasks", "member_contact_log", "coach_engagement_flags", "admin_actions"]) {
    assert.ok(!block.includes(`table: "${table}"`), `${table} is not member-exportable`);
  }
  const fn = cloudJs.slice(cloudJs.indexOf("async function buildSelfExport()"));
  assert.match(fn.slice(0, 800), /\.eq\(spec\.owner, uid\)/);
});

test("the row (Me > אודות, BL-118) is a quiet row with plain words, and tapping it downloads a file", async () => {
  const window = await boot(seeded());
  let downloaded = null;
  window.URL.createObjectURL = () => "blob:x";
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () { downloaded = this.download; };
  const row = window.renderSelfExportRow();
  assert.match(row, /class="s4-row"/);
  assert.doesNotMatch(row, /JSON/, "no developer words on screen");
  assert.doesNotMatch(window.renderBackupSettingsPanel(), /self-export/, "not a third export-like action on the backup page");
  window.handleCommunityClick({ dataset: { communityAction: "self-export" } });
  await waitFor(() => downloaded !== null, 3000);
  assert.match(downloaded, /^box-log-my-data-\d{4}-\d{2}-\d{2}\.json$/);
});

// BL-134 (audit A-02). The schema decides what "everything the server holds
// about you" means: the migrations are replayed, and every column that names
// a member must be read by SELF_EXPORT_TABLES or listed in SELF_EXPORT_NOT_READ
// with its reason. A new member table fails here until someone decides.
import { currentPublicTables } from "./helpers/schemaTables.mjs";

function exportSpecs() {
  const start = cloudJs.indexOf("const SELF_EXPORT_TABLES");
  const block = cloudJs.slice(start, cloudJs.indexOf("]);", start));
  return [...block.matchAll(/table: "(\w+)", owner: "(\w+)"/g)].map((m) => `${m[1]}.${m[2]}`);
}
// Every member column in the schema that SELF_EXPORT_TABLES (cloud.js) does
// not read directly, and why. Kept here, not in cloud.js: nothing at run time
// needs it, and every byte of cloud.js loads at start (test/budget.json).
const SELF_EXPORT_NOT_READ = Object.freeze({
  "clubs.created_by": "owned_circles: read by role owner in circle_members",
  "bug_reports.reporter_id": "bug_reports: bug_report_list_mine, without admin_note",
  "bug_reports.handled_by": "staff column: who handled a report",
  "blocks.blocked_id": "who blocked the member is never shown to them",
  "notifications.actor_id": "rows that belong to the other members who were notified",
  "club_staff_actions.actor_id": "the circle's staff audit, no client role reads it",
  "account_activity.user_id": "account: self_export_account",
  "recovery_codes.user_id": "account: self_export_account, dates only",
  "reset_requests.user_id": "account: self_export_account, dates only",
  "rate_limits.user_id": "account: self_export_account",
  "invite_attempts.user_id": "account: self_export_account, without the hashed key",
  "request_idempotency.user_id": "account: self_export_account, action and time only",
  "circle_invites.created_by": "account: self_export_account, without the code or token hash",
  "invites.created_by": "account: self_export_account, without the code hash",
  "invites.redeemed_by": "account: self_export_account",
  "invites.revoked_by": "account: self_export_account",
  "live_check_members.user_id": "BL-142: the daily live check's test members only, never a real member",
});
function notRead() { return new Map(Object.entries(SELF_EXPORT_NOT_READ)); }

test("every member column in the schema is exported or excluded with a reason", () => {
  const tables = currentPublicTables();
  assert.ok(tables.size > 30 && tables.has("circle_members"), "the migration replay sees the schema");
  const read = new Set(exportSpecs());
  const skip = notRead();
  const missing = [];
  const known = new Set();
  for (const [table, cols] of tables) {
    for (const col of cols) {
      const key = `${table}.${col}`;
      known.add(key);
      if (!read.has(key) && !skip.has(key)) missing.push(key);
    }
  }
  assert.deepStrictEqual(missing, [], "add these to SELF_EXPORT_TABLES, or to SELF_EXPORT_NOT_READ with a reason");
  for (const key of [...read, ...skip.keys()]) assert.ok(known.has(key), `${key} is not a member column in the schema any more`);
  for (const [key, reason] of skip) assert.ok(reason.length > 10, `${key} needs a reason`);
});

test("the export carries memberships, targets, results, reminders, owned circles and the account section", async () => {
  const seed = {
    circle_members: [
      { club_id: "c1", user_id: ME, role: "owner", joined_at: "2026-10-01", share_defaults: {} },
      { club_id: "c2", user_id: ME, role: "member", joined_at: "2026-10-02", share_defaults: {} },
      { club_id: "c2", user_id: OTHER, role: "owner", joined_at: "2026-10-02", share_defaults: {} },
    ],
    clubs: [
      { id: "c1", name: "שלנו", type: "friends", created_by: ME, invite_policy: "owner" },
      { id: "c2", name: "שלהם", type: "friends", created_by: OTHER, invite_policy: "owner" },
    ],
    circle_targets: [{ club_id: "c1", user_id: ME, weekly_target: 3 }, { club_id: "c2", user_id: OTHER, weekly_target: 5 }],
    member_targets: [{ user_id: ME, paused_until: null }],
    benchmark_results: [{ club_id: "c1", user_id: ME, benchmark: "fran", month: "2026-12-01", result: "4:10" }, { club_id: "c1", user_id: OTHER, benchmark: "fran", month: "2026-12-01", result: "5:00" }],
    reminder_prefs: [{ user_id: ME, workout_days: [0, 2], workout_hour: 7, workout_minute: 0 }],
  };
  const mock = seeded(seed);
  mock.onRpc("self_export_account", () => ({ data: { passkeys: [{ friendly_name: "iPhone", created_at: "2026-11-01" }], recovery_codes: [{ kind: "recovery", created_at: "2026-10-01" }] }, error: null }));
  const window = await boot(mock);
  const out = JSON.parse(JSON.stringify(await window.communityBuildSelfExport()));
  assert.strictEqual(out.format_version, 2);
  assert.deepStrictEqual(out.data.circle_memberships.map((m) => m.club_id).sort(), ["c1", "c2"]);
  assert.deepStrictEqual(out.data.owned_circles.map((c) => c.id), ["c1"], "only the circle the member owns");
  assert.deepStrictEqual(out.data.circle_targets, [{ club_id: "c1", weekly_target: 3 }]);
  assert.deepStrictEqual(out.data.benchmark_results.map((r) => r.result), ["4:10"]);
  assert.strictEqual(out.data.reminder_prefs.length, 1);
  assert.strictEqual(out.data.member_targets.length, 1);
  assert.strictEqual(out.data.account.passkeys[0].friendly_name, "iPhone");
  const text = JSON.stringify(out);
  for (const leak of ["5:00", "שלהם", "code_hmac", "token_hash", "bodyweight"]) assert.ok(!text.includes(leak), `${leak} must not reach the export`);
});
