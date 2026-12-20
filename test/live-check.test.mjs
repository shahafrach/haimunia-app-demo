// BL-142: the daily live check of the real site. The handler's guards run here with injected dependencies (no
// network); the workflow, config and migration are read as text, so a later edit cannot quietly drop a guard.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { handleLiveCheck, isLiveCheckCaller, isTestMember, newUsername, MAX_TEST_MEMBERS } from "../supabase/functions/_shared/liveCheck.mjs";
import { failureBody, ISSUE_TITLE } from "../scripts/live-check/issue.mjs";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const TOKEN = "t".repeat(64);
const ID = "11111111-2222-4333-8444-555555555555";
const testUser = (over = {}) => ({ id: ID, email: "zz_livecheck_a1b2c3@members.haimuniya.invalid", app_metadata: { live_check: true }, created_at: new Date(Date.now() - 2 * 3600e3).toISOString(), ...over });

function deps(users = [], calls = []) {
  return {
    calls,
    randomHex: (n) => "abcdef0123456789abcdef0123456789abcdef0123456789".slice(0, n),
    listUsers: async () => users,
    getUser: async (id) => users.find((u) => u.id === id) || null,
    createUser: async (p) => { calls.push(["createUser", p]); return { id: ID }; },
    createProfile: async (id, handle) => { calls.push(["createProfile", id, handle]); },
    mintSession: async (email) => { calls.push(["mintSession", email]); return { access_token: "a", refresh_token: "r", expires_at: 1 }; },
    deleteAsMember: async () => { calls.push(["deleteAsMember"]); },
    deleteByAdmin: async (id) => { calls.push(["deleteByAdmin", id]); },
    inspect: async () => ({ strength_entry: 1, wod_entry: 1, reminder_days: [0, 3], profile: true }),
    leftovers: async () => ({}),
  };
}
const call = (body, d, header = TOKEN) => handleLiveCheck({ authorization: header, token: TOKEN, body }, d);

test("only the live-check token is admitted, compared in constant time; an unset or short secret admits nobody", async () => {
  assert.equal(isLiveCheckCaller(TOKEN, TOKEN), true);
  for (const h of [null, "", TOKEN + "x", TOKEN.slice(1), "Bearer " + TOKEN]) assert.equal(isLiveCheckCaller(h, TOKEN), false);
  for (const t of [undefined, "", "short"]) assert.equal(isLiveCheckCaller(t || "", t), false);
  assert.equal((await call({ action: "sweep" }, deps(), "wrong")).status, 401);
  const src = read("supabase/functions/_shared/liveCheck.mjs").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /console\.|===\s*(configured|token|given|header)\b|(given|configured)\s*===/, "no plain comparison, nothing logged");
});

test("a test member needs the service-role flag AND the reserved e-mail", () => {
  assert.equal(isTestMember(testUser()), true);
  assert.equal(isTestMember(testUser({ app_metadata: {} })), false, "the prefix alone");
  assert.equal(isTestMember(testUser({ user_metadata: { live_check: true }, app_metadata: {} })), false, "user_metadata is the member's own, never enough");
  assert.equal(isTestMember(testUser({ email: "dana@members.haimuniya.invalid" })), false, "the flag alone");
  assert.equal(isTestMember(testUser({ email: "zz_livecheck_a1b2c3@example.com" })), false, "another domain");
  assert.match(newUsername("A1B2C3D4"), /^zz_livecheck_a1b2c3$/);
  assert.ok(newUsername("abcdef").length <= 24, "inside the 3 to 24 handle rule");
});

test("create: flagged user, reserved handle, a session; capped at MAX_TEST_MEMBERS", async () => {
  const d = deps();
  const out = await call({ action: "create" }, d);
  assert.equal(out.status, 200);
  assert.equal(out.body.username, "zz_livecheck_abcdef");
  const created = d.calls.find((c) => c[0] === "createUser")[1];
  assert.deepEqual(created.app_metadata, { live_check: true });
  assert.equal(created.email, "zz_livecheck_abcdef@members.haimuniya.invalid");
  assert.deepEqual(d.calls.find((c) => c[0] === "createProfile").slice(1), [ID, "zz_livecheck_abcdef"]);
  const many = Array.from({ length: MAX_TEST_MEMBERS }, (_, i) => testUser({ id: ID.slice(0, -1) + i }));
  assert.equal((await call({ action: "create" }, deps(many))).status, 429);
});

test("a real member is refused for every per-member action; delete of a gone member only reports leftovers", async () => {
  const real = { id: ID, email: "dana@members.haimuniya.invalid", app_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  for (const action of ["inspect", "session", "delete"]) {
    const d = deps([real]);
    const out = await call({ action, user_id: ID }, d);
    assert.equal(out.status, 403, action);
    assert.ok(!d.calls.some((c) => /delete|mintSession/.test(c[0])), `${action} touched nothing`);
  }
  assert.equal((await call({ action: "inspect", user_id: "not-a-uuid" }, deps())).status, 400);
  const gone = await call({ action: "delete", user_id: ID }, deps([]));
  assert.equal(gone.status, 200);
  assert.equal(gone.body.already_gone, true);
});

test("delete goes through the member's own delete_my_account, falls back to the admin path, and reports leftovers", async () => {
  const d = deps([testUser()]);
  const out = await call({ action: "delete", user_id: ID }, d);
  assert.equal(out.body.via, "delete_my_account");
  assert.equal(out.body.clean, true);
  const failing = deps([testUser()]);
  failing.deleteAsMember = async () => { throw new Error("rate_limited"); };
  failing.leftovers = async () => ({ "public.profiles.id": 1 });
  const out2 = await call({ action: "delete", user_id: ID }, failing);
  assert.equal(out2.body.via, "admin");
  assert.equal(out2.body.clean, false);
});

test("sweep deletes only test members older than the cutoff (60 minutes unless asked)", async () => {
  const fresh = testUser({ id: "11111111-2222-4333-8444-000000000001", created_at: new Date().toISOString() });
  const old = testUser();
  const real = { id: "11111111-2222-4333-8444-000000000002", email: "zz_livecheck_ffffff@members.haimuniya.invalid", app_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const out = await call({ action: "sweep" }, deps([fresh, old, real]));
  assert.deepEqual(out.body.results.map((r) => r.user_id), [old.id]);
  const all = await call({ action: "sweep", older_than_minutes: 0 }, deps([fresh, old, real]));
  assert.deepEqual(all.body.results.map((r) => r.user_id).sort(), [fresh.id, old.id].sort());
});

test("the Edge Function is wired: config.toml, deploy list, packaging", () => {
  assert.match(read("supabase/config.toml"), /\[functions\.live-check\]\nverify_jwt = false/);
  assert.match(read(".github/workflows/deploy-edge-functions.yml"), /options: \[all,[^\]]*\blive-check\b/);
  const index = read("supabase/functions/live-check/index.ts");
  assert.match(index, /handleLiveCheck/);
  assert.match(index, /LIVE_CHECK_TOKEN/);
  assert.match(index, /rpc\("delete_my_account"\)/, "the product's own deletion path");
  assert.doesNotMatch(index, /Access-Control-Allow-Origin|console\./i, "no CORS (no browser calls it), no logging");
});

test("the migration: the predicate, three guards and the leftovers count; no client role gets any of them", () => {
  const sql = read("supabase/migrations/202612200001_bl142_live_check.sql");
  for (const fn of ["live_check_member(uuid)", "analytics_events_skip_live_check()", "profiles_reserve_live_check_handle()", "circle_members_live_check_isolation()", "live_check_leftovers(uuid)"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn.replace(/[()]/g, "\\$&")} from public, anon, authenticated;`), fn);
  }
  assert.match(sql, /grant execute on function public\.live_check_leftovers\(uuid\) to service_role;/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated)/);
  assert.equal((sql.match(/security definer set search_path = ''/g) || []).length, 5);
  assert.match(sql, /raw_app_meta_data ->> 'live_check'/, "the flag is app_metadata (service role), never user_metadata");
  assert.ok(fs.existsSync(new URL("../supabase/tests/0173_bl142_live_check_test.sql", import.meta.url)), "pgTAP test");
});

test("the workflow: daily, issues only on the live job, cleanup always, no secret printed", () => {
  const yml = read(".github/workflows/live-check.yml");
  assert.match(yml, /- cron: "37 3 \* \* \*"/);
  assert.match(yml, /^permissions:\n {2}contents: read$/m, "read-only by default");
  assert.equal((yml.match(/issues: write/g) || []).length, 1, "only the live job may write issues");
  assert.match(yml, /name: delete this run's test member again\n\s+if: always\(\)/);
  assert.match(yml, /name: sweep test members older than an hour\n\s+if: always\(\)/);
  assert.match(yml, /if: failure\(\)[\s\S]*node issue\.mjs fail/);
  assert.match(yml, /if: success\(\)[\s\S]*node issue\.mjs pass/);
  assert.match(yml, /!scripts\/live-check\/artifacts\/member\.json/, "the member file is not uploaded");
  assert.doesNotMatch(yml, /echo[^\n]*\$\{?LIVE_CHECK_TOKEN/, "the token is never echoed");
  assert.match(yml, /pr-readonly:[\s\S]*--mode read-only/);
  assert.doesNotMatch(yml.split("pr-readonly:")[1].split("pr-local:")[0], /secrets\./, "the PR jobs use no repository secret");
  assert.doesNotMatch(yml.split("pr-local:")[1], /secrets\./);
});

test("read-only mode blocks every backend request, and analytics is blocked in every mode", () => {
  const run = read("scripts/live-check/run.mjs");
  assert.match(run, /if \(!FULL && u\.host === backendHost\) return route\.abort/);
  assert.match(run, /\/rest\/v1\/analytics_events"\)\) return route\.abort/);
  assert.match(run, /finally \{\n {2}if \(FULL && member\)/, "the member is deleted in finally");
  assert.doesNotMatch(read("scripts/live-check/lib/target.mjs"), /writeFileSync\([^)]*session/, "no session on disk");
});

test("the issue text names the failed step, its screenshot and the log tail", () => {
  assert.equal(ISSUE_TITLE, "Live check failed");
  const body = failureBody({
    results: { site: "https://box-log.pages.dev/", steps: [{ n: 4, id: "wod", title: "Log a WOD", status: "FAIL", error: "boom", checks: [{ ok: false, message: "the server holds the WOD" }], shots: ["04-wod-A.png"] }] },
    log: "line1\nFAIL  04 wod", runUrl: "https://github.com/o/r/actions/runs/1", artifactUrl: "https://github.com/o/r/actions/runs/1/artifacts/2",
  });
  assert.match(body, /Step 4: wod/);
  assert.match(body, /04-wod-A\.png/);
  assert.match(body, /artifacts\/2/);
  assert.match(body, /FAIL {2}04 wod/);
  assert.match(failureBody({ results: null, log: "", runUrl: "u" }), /failed before or outside the check/);
});
