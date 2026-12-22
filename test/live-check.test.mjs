// BL-142: the daily live check of the real site. The handler's guards run here with injected dependencies (no
// network); the workflow, config and migration are read as text, so a later edit cannot quietly drop a guard.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { handleLiveCheck, isAuthorizedLiveCheckCaller, isLiveCheckCaller, isTestMember, newUsername, MAX_TEST_MEMBERS, CALLS_PER_MINUTE } from "../supabase/functions/_shared/liveCheck.mjs";
import { failureBody, ISSUE_TITLE } from "../scripts/live-check/issue.mjs";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const TOKEN = "t".repeat(64);
const ID = "11111111-2222-4333-8444-555555555555";
const testUser = (over = {}) => ({ id: ID, email: "zz_livecheck_a1b2c3@members.haimuniya.invalid", app_metadata: { live_check: true }, created_at: new Date(Date.now() - 2 * 3600e3).toISOString(), ...over });

function deps(users = [], calls = []) {
  return {
    calls,
    randomHex: (n) => "abcdef0123456789abcdef0123456789abcdef0123456789".slice(0, n),
    hit: async () => true,
    reserved: [],
    reserve: async function (u, max) { if (this.reserved.length >= max) throw new Error("too_many_test_members"); this.reserved.push(u); calls.push(["reserve", u, max]); },
    bind: async (u, id) => { calls.push(["bind", u, id]); },
    release: async (u, id) => { calls.push(["release", u, id]); },
    listUsers: async () => users,
    getUser: async (id) => users.find((u) => u.id === id) || null,
    createUser: async (p) => { calls.push(["createUser", p]); return { id: ID }; },
    createProfile: async (id, handle) => { calls.push(["createProfile", id, handle]); },
    mintSession: async (email) => { calls.push(["mintSession", email]); return { access_token: "a", refresh_token: "r", expires_at: 1 }; },
    deleteAsMember: async () => { calls.push(["deleteAsMember"]); },
    deleteByAdmin: async (id) => { calls.push(["deleteByAdmin", id]); },
    inspect: async () => ({ strength_entry: 1, wod_entry: 1, reminder_days: [0, 3], profile: true }),
    leftovers: async (id) => { calls.push(["leftovers", id]); return {}; },
  };
}
const call = async (body, d, header = TOKEN) => handleLiveCheck({ authorized: await isAuthorizedLiveCheckCaller({ header, token: TOKEN }, null), body }, d);

test("only the live-check token is admitted, compared in constant time; an unset or short secret admits nobody", async () => {
  assert.equal(isLiveCheckCaller(TOKEN, TOKEN), true);
  for (const h of [null, "", TOKEN + "x", TOKEN.slice(1), "Bearer " + TOKEN]) assert.equal(isLiveCheckCaller(h, TOKEN), false);
  for (const t of [undefined, "", "short"]) assert.equal(isLiveCheckCaller(t || "", t), false);
  assert.equal((await call({ action: "sweep" }, deps(), "wrong")).status, 401);
  for (const a of [undefined, false, "true", 1, {}]) assert.equal((await handleLiveCheck({ authorized: a, body: { action: "sweep" } }, deps())).status, 401, "only authorized === true");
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

test("create: reserved under the atomic cap, flagged user bound to the registry, reserved handle, a session", async () => {
  const d = deps();
  const out = await call({ action: "create" }, d);
  assert.equal(out.status, 200);
  assert.equal(out.body.username, "zz_livecheck_abcdef");
  assert.deepEqual(d.calls.map((c) => c[0]).slice(0, 4), ["reserve", "createUser", "bind", "createProfile"], "the place is taken before the user exists");
  assert.equal(d.calls.find((c) => c[0] === "reserve")[2], MAX_TEST_MEMBERS);
  const created = d.calls.find((c) => c[0] === "createUser")[1];
  assert.deepEqual(created.app_metadata, { live_check: true });
  assert.equal(created.email, "zz_livecheck_abcdef@members.haimuniya.invalid");
  const full = deps();
  full.reserved = Array(MAX_TEST_MEMBERS).fill("x");
  const capped = await call({ action: "create" }, full);
  assert.equal(capped.status, 429);
  assert.ok(!full.calls.some((c) => c[0] === "createUser"), "no user is made past the cap");
  const half = deps();
  half.createProfile = async () => { throw new Error("boom"); };
  await assert.rejects(call({ action: "create" }, half), /boom/);
  assert.ok(half.calls.some((c) => c[0] === "deleteByAdmin"), "a half-made member is deleted at once");
});

test("at most CALLS_PER_MINUTE calls a minute, counted before any work", async () => {
  const d = deps();
  d.hit = async (max) => { assert.equal(max, CALLS_PER_MINUTE); return false; };
  const out = await call({ action: "create" }, d);
  assert.equal(out.status, 429);
  assert.equal(out.body.error, "rate_limited");
  assert.equal(d.calls.length, 0);
  assert.equal((await call({ action: "sweep" }, d, "wrong")).status, 401, "auth is checked before the count");
});

test("a real member is refused for every per-member action; delete of a gone member only reports leftovers", async () => {
  const real = { id: ID, email: "dana@members.haimuniya.invalid", app_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  for (const action of ["inspect", "session", "delete"]) {
    const d = deps([real]);
    const out = await call({ action, user_id: ID }, d);
    assert.equal(out.status, 403, action);
    assert.ok(!d.calls.some((c) => /delete|mintSession|leftovers/.test(c[0])), `${action} touched nothing and counted nothing`);
  }
  assert.equal((await call({ action: "inspect", user_id: "not-a-uuid" }, deps())).status, 400);
  const goneDeps = deps([]);
  const gone = await call({ action: "delete", user_id: ID }, goneDeps);
  assert.equal(gone.status, 200);
  assert.equal(gone.body.already_gone, true);
  assert.ok(!goneDeps.calls.some((c) => c[0] === "leftovers"), "no scan for a uuid that is not a test member");
});

test("delete goes through the member's own delete_my_account, falls back to the admin path, and reports leftovers", async () => {
  const d = deps([testUser()]);
  const out = await call({ action: "delete", user_id: ID }, d);
  assert.equal(out.body.via, "delete_my_account");
  assert.equal(out.body.clean, true);
  assert.deepEqual(d.calls.slice(-2).map((c) => c[0]), ["leftovers", "release"], "leftovers while the registry row exists, then it is freed");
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
  const auth = index.indexOf("await isAuthorizedLiveCheckCaller(");
  assert.ok(auth > 0 && auth < index.indexOf("req.json()") && auth < index.indexOf("createClient(supabaseUrl"), "auth before the body and before any client");
  assert.match(index, /const verifyOidc = liveCheckOidcVerifier\(\);/, "one verifier per isolate, so GitHub's keys are cached");
  assert.match(index, /authorization: req\.headers\.get\("authorization"\)/);
  assert.match(index, /rpc\("delete_my_account"\)/, "the product's own deletion path");
  assert.doesNotMatch(index, /Access-Control-Allow-Origin|console\./i, "no CORS (no browser calls it), no logging");
});

test("the migration: the predicate, three guards and the leftovers count; no client role gets any of them", () => {
  const sql = read("supabase/migrations/202612200002_bl142_live_check.sql");
  for (const fn of ["live_check_member(uuid)", "analytics_events_skip_live_check()", "profiles_reserve_live_check_handle()", "circle_members_live_check_isolation()", "live_check_leftovers(uuid)",
    "live_check_reserve(text, integer)", "live_check_bind(text, uuid)", "live_check_release(text, uuid)", "live_check_hit(integer)"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn.replace(/[()]/g, "\\$&")} from public, anon, authenticated;`), fn);
  }
  assert.match(sql, /grant execute on function public\.live_check_leftovers\(uuid\) to service_role;/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated)/);
  assert.equal((sql.match(/security definer set search_path = ''/g) || []).length, 9);
  assert.match(sql, /pg_advisory_xact_lock/, "the cap is taken under a lock");
  assert.match(sql, /if not exists \(select 1 from public\.live_check_members m where m\.user_id = p_user\)/, "leftovers only for a registered test member");
  for (const t of ["live_check_members", "live_check_rate"]) {
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security;\\nrevoke all on public\\.${t} from public, anon, authenticated;`), t);
  }
  assert.match(sql, /raw_app_meta_data ->> 'live_check'/, "the flag is app_metadata (service role), never user_metadata");
  assert.ok(fs.existsSync(new URL("../supabase/tests/0174_bl142_live_check_test.sql", import.meta.url)), "pgTAP test");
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
  // BL-152: no secret at all; OIDC on the live job only.
  assert.doesNotMatch(yml, /secrets\./, "no repository secret anywhere in the check");
  assert.equal((yml.match(/id-token: write/g) || []).length, 3, "id-token: write appears in the live job's permissions (and the header comment) only");
  const jobs = (name, next) => yml.split(`\n  ${name}:\n`)[1].split(next ? `\n  ${next}:\n` : "\0")[0];
  assert.match(jobs("live", "pr-readonly"), /\n {6}id-token: write\n/, "the live job may ask for an ID token");
  assert.doesNotMatch(jobs("pr-readonly", "pr-local") + jobs("pr-local"), /^\s+id-token:/m, "the PR jobs may not");
  assert.doesNotMatch(yml.split("\njobs:\n")[0], /^\s+id-token:/m, "not at the workflow level");
  assert.match(jobs("live", "pr-readonly"), /run: npm ci --ignore-scripts\n/, "the job with id-token runs no package scripts at install");
  assert.equal((yml.match(/actions\/checkout@/g) || []).length, (yml.match(/persist-credentials: false/g) || []).length, "no checkout keeps credentials");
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

test("a display name that maps to the reserved prefix is treated as a taken handle, not as a failed save", () => {
  // The database answers 23505 (the taken-handle code), so the client's own candidate walk handles it unchanged.
  assert.match(read("supabase/migrations/202612200002_bl142_live_check.sql"), /raise exception 'handle_reserved' using errcode = '23505';/);
  const auth = read("src/community/auth.js");
  assert.match(auth, /if \(!error \|\| error\.code !== "23505"\) break;/, "the next candidate is tried");
  assert.match(auth, /if \(error\.code === "23505"\) setFieldErrors\(formId, \{ displayName: "השם הזה כבר תפוס/, "and the normal message is shown");
});
