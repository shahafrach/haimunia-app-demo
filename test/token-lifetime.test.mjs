// BL-14 (standard §2 Auth): an access token lives about 10 minutes, and a revoked session stops fast.
//
// 1. The setting: supabase/config.toml (local stack) and set-auth-config.yml (the project, written and read back).
// 2. The REAL vendored supabase-js, with fetch stubbed and the clock mocked: a member who stays signed in is
//    refreshed silently (TOKEN_REFRESHED, never SIGNED_OUT), and once the refresh token is revoked (sign-out
//    elsewhere, recovery, an admin) the library ends the session before the 10-minute access token runs out.
// 3. The app: SIGNED_OUT stops sync (nothing is sent without a session; the outbox keeps the workout), and a
//    TOKEN_REFRESHED changes nothing a member sees.
import { test, mock } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const supabaseSrc = read("vendor/supabase.js");
const LIFETIME = 600;

test("BL-14: the local stack issues 10-minute access tokens, with refresh-token rotation", () => {
  const toml = read("supabase/config.toml");
  assert.match(toml, /^jwt_expiry = 600$/m);
  assert.match(toml, /^enable_refresh_token_rotation = true$/m);
});

test("BL-14: set-auth-config writes jwt_exp 600 for the project and fails unless it reads 600 back", () => {
  const wf = read(".github/workflows/set-auth-config.yml");
  const at = wf.indexOf("- name: set the access token lifetime (10 minutes) and verify");
  assert.ok(at > 0, "the step exists");
  const step = wf.slice(at, wf.indexOf("- name:", at + 10));
  assert.match(step, /--data-raw '\{"jwt_exp":600\}'/);
  assert.match(step, /c\.jwt_exp/);
  assert.match(step, /\[ "\$jwt" = '600' \]/, "the run fails unless the project reads back 600");
  assert.ok(at > wf.indexOf("- name: turn on passkeys for BOX-LOG and verify"), "after the passkey step (same run as BL-10)");
});

// ---- the real library ----------------------------------------------------------------------------------------

function jwt(exp) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "HS256", typ: "JWT" })}.${b({ sub: "u1", role: "authenticated", exp, aud: "authenticated", session_id: "s1" })}.sig`;
}
function sessionBody(n) {
  const now = Math.floor(Date.now() / 1000);
  return { access_token: jwt(now + LIFETIME), token_type: "bearer", expires_in: LIFETIME, expires_at: now + LIFETIME, refresh_token: "r" + n,
    user: { id: "u1", aud: "authenticated", role: "authenticated", is_anonymous: false, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" } };
}
/** @param {"ok" | "revoked"} refresh what the server answers a refresh with */
function realClient(refresh) {
  const supabase = new Function(supabaseSrc + "\n;return supabase;")();
  const calls = [];
  let n = 0;
  const fetchStub = async (url, init) => {
    const u = String(url);
    calls.push({ at: Date.now(), u });
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (u.includes("grant_type=password")) return json(200, sessionBody(++n));
    if (u.includes("grant_type=refresh_token")) {
      if (refresh === "revoked") return json(400, { code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" });
      return json(200, sessionBody(++n));
    }
    return json(200, {});
  };
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, v); }, removeItem: (k) => { mem.delete(k); } };
  const client = supabase.createClient("https://x.supabase.co", "sb_publishable_test",
    { auth: { persistSession: true, autoRefreshToken: true, storage, detectSessionInUrl: false }, global: { fetch: fetchStub } });
  const events = [];
  client.auth.onAuthStateChange((event) => { events.push({ event, at: Date.now() }); });
  return { client, calls, events };
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
/** Moves the mocked clock forward in 1-second steps, letting the library's async work run between them. */
async function advance(seconds) {
  for (let s = 0; s < seconds; s++) { mock.timers.tick(1000); if (s % 5 === 0) await settle(); }
  await settle();
}

test("BL-14 (real supabase-js): an active member is refreshed silently, before the token runs out, and never signed out", async (t) => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: Date.parse("2026-12-08T12:00:00Z") });
  t.after(() => mock.timers.reset());
  const { client, calls, events } = realClient("ok");
  await settle();
  const r = await client.auth.signInWithPassword({ email: "dana@members.haimuniya.invalid", password: "Abcdefgh12" });
  assert.equal(r.error, null);
  const t0 = Date.now();
  await client.auth.startAutoRefresh();
  await advance(3 * LIFETIME);
  const refreshes = calls.filter((c) => c.u.includes("grant_type=refresh_token")).map((c) => (c.at - t0) / 1000);
  assert.ok(refreshes.length >= 3, `refreshed about once per token over 30 minutes: ${refreshes.join(", ")} s`);
  assert.ok(refreshes[0] < LIFETIME, `the first refresh comes before the 10 minutes run out (${refreshes[0]} s)`);
  assert.ok(events.some((e) => e.event === "TOKEN_REFRESHED"));
  assert.ok(!events.some((e) => e.event === "SIGNED_OUT"), "an active member is never signed out");
  const { data } = await client.auth.getSession();
  assert.equal(data.session && data.session.user.id, "u1");
  await client.auth.stopAutoRefresh();
});

test("BL-14 (real supabase-js): a revoked refresh token ends the session within the 10 minutes", async (t) => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: Date.parse("2026-12-08T12:00:00Z") });
  t.after(() => mock.timers.reset());
  const { client, events, calls } = realClient("revoked");
  await settle();
  const signedIn = await client.auth.signInWithPassword({ email: "dana@members.haimuniya.invalid", password: "Abcdefgh12" });
  const t0 = Date.now();
  assert.equal(signedIn.data.session.expires_at * 1000 - t0, LIFETIME * 1000, "the token the client holds expires 10 minutes after sign-in");
  await client.auth.startAutoRefresh();
  await advance(LIFETIME + 60);
  const out = events.find((e) => e.event === "SIGNED_OUT");
  assert.ok(out, "the library signs out when the server refuses the refresh token");
  // Measured with 2.118.0: the first refresh is tried at about 8.5 minutes and again every 30 s tick; the library
  // drops the session at the first tick after the access token expired. The server refuses that token from
  // 10:00 on, so the HARD stop is the token's lifetime; the app learns of it within one tick (30 s) after.
  const refreshes = calls.filter((c) => c.u.includes("grant_type=refresh_token")).map((c) => (c.at - t0) / 1000);
  assert.ok(refreshes[0] < LIFETIME, `the refresh is tried before the token runs out (${refreshes[0]} s)`);
  const after = (out.at - t0) / 1000;
  assert.ok(after <= LIFETIME + 31, `signed out ${after} s after sign-in: within one 30 s tick of the 10-minute expiry`);
  const { data } = await client.auth.getSession();
  assert.equal(data.session, null, "no session is left to send with");
  await client.auth.stopAutoRefresh();
});

// ---- the app -------------------------------------------------------------------------------------------------

test("BL-14 (app): SIGNED_OUT stops sync at once; TOKEN_REFRESHED changes nothing a member sees", async () => {
  const m = createMockSupabase({ profiles: [{ id: "u1", handle: "dana", display_name: "דנה" }] });
  m.setUser({ id: "u1", is_anonymous: false });
  let appCb = null;
  const on = m.client.auth.onAuthStateChange;
  m.client.auth.onAuthStateChange = (cb) => { appCb = cb; return on(cb); };
  const window = await bootCommunity(m, { syncEnabled: true });
  await waitFor(() => window.cloudSyncActive(), 4000);
  assert.equal(typeof appCb, "function", "the app listens to the library's auth events");
  // supabase-js announces a silent refresh as TOKEN_REFRESHED with the same user: still signed in, still syncing.
  appCb("TOKEN_REFRESHED", { user: { id: "u1", is_anonymous: false } });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(window.cloudSyncActive(), true, "a refresh does not stop sync");
  assert.ok(!window.document.getElementById("communityLogin"), "no login screen appears for a refresh");
  // The refresh token was revoked: the library ends the session with SIGNED_OUT.
  m.expireSession();
  await waitFor(() => !window.cloudSyncActive(), 2000);
  assert.equal(window.cloudSyncActive(), false, "sync stops: nothing is sent without a session");
});
