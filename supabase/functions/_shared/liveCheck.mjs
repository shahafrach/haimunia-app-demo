// The live-check Edge Function's rules (BL-142). docs/ops/LIVE_CHECK.md has the why.
//
// The daily live check (.github/workflows/live-check.yml) drives a real browser against box-log.pages.dev with a
// throwaway member. CAPTCHA (Turnstile) guards sign-up and every sign-in on production, and it stays that way:
// this function does not touch the CAPTCHA. It lets ONE caller, the scheduled or dispatched live job of
// live-check.yml on main, proven by a GitHub Actions OIDC ID token (BL-152, ./githubOidc.mjs), ask the server
// (service role, never in the browser or the repository) to:
//
//   create   a test member: auth user + profile, and a session for the browser (no CAPTCHA route is used: the
//            session comes from admin generateLink + verify, server side)
//   session  another session for that member (the "second phone")
//   inspect  counts of the member's synced rows (strength sets, WODs, the reminder setting)
//   delete   the member, through the member's own delete_my_account (the product path), then
//            live_check_leftovers: {} or what is still there
//   sweep    every test member older than the cutoff (default 60 minutes), the same way
//
// It acts ONLY on test members: app_metadata.live_check = true (only the service role can set it) AND the
// reserved e-mail zz_livecheck_<hex>@members.haimuniya.invalid. A real member is refused, by id, every time.
// The database repeats the rule (202612200002): reserved handle, no shared circle, no usage counts.
//
// Plain JavaScript so node --test exercises it (test/live-check.test.mjs). Nothing here logs a token or a session.
import { timingSafeEqualStrings } from "./cronAuth.mjs";
import { createGithubOidcVerifier, createJwksCache, fetchGithubJwks } from "./githubOidc.mjs";

// BL-152: who may call. GitHub signs the live job's ID token; nothing is shared, nothing is set by hand.
// The workflow asks for exactly this audience (core.getIDToken / ACTIONS_ID_TOKEN_REQUEST_URL &audience=).
export const LIVE_CHECK_AUDIENCE = "box-log-live-check";
const REPO = "shahafrach/haimunia-app-demo";
const WORKFLOW = `${REPO}/.github/workflows/live-check.yml@refs/heads/main`;
// Every claim must be present and equal. The numeric ids stop a deleted-and-recreated repository of the same name.
// pull_request is not in the list: a PR run (and a fork, which gets no token at all) is never admitted.
export const LIVE_CHECK_PINNED_CLAIMS = Object.freeze({
  repository: REPO,
  repository_id: "1346927480",
  repository_owner: "shahafrach",
  repository_owner_id: "105151935",
  ref: "refs/heads/main",
  workflow_ref: WORKFLOW,
  job_workflow_ref: WORKFLOW,
  event_name: Object.freeze(["schedule", "workflow_dispatch"]),
});

/** The production verifier: GitHub's JWKS, cached for the life of the isolate. */
export function liveCheckOidcVerifier({ fetchJwks = fetchGithubJwks, now } = {}) {
  return createGithubOidcVerifier({ audience: LIVE_CHECK_AUDIENCE, pins: LIVE_CHECK_PINNED_CLAIMS, keys: createJwksCache({ fetchJwks, now }), now });
}

/** "Bearer <jwt>" -> "<jwt>", anything else -> "". */
export function bearerOf(authorization) {
  const m = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/.exec(typeof authorization === "string" ? authorization : "");
  return m ? m[1] : "";
}

/**
 * The caller is admitted by a valid GitHub OIDC bearer, or (the local stack of the PR job only: production holds
 * no such secret) by x-live-check-token equal to a LIVE_CHECK_TOKEN of 32 characters or more.
 * verify(jwt) -> { ok }. Any error is a refusal.
 */
export async function isAuthorizedLiveCheckCaller({ authorization, header, token }, verify) {
  if (isLiveCheckCaller(header, token)) return true;
  const jwt = bearerOf(authorization);
  if (!jwt || typeof verify !== "function") return false;
  try { return (await verify(jwt))?.ok === true; } catch (e) { return false; }
}

export const LIVE_CHECK_PREFIX = "zz_livecheck_";
export const LIVE_CHECK_DOMAIN = "members.haimuniya.invalid";
export const MIN_TOKEN_LENGTH = 32;
export const MAX_TEST_MEMBERS = 5;
export const SWEEP_DEFAULT_MINUTES = 60;
// Calls a minute, all callers together (a full run makes about 40, most of them inspect polls). Counted in the database.
export const CALLS_PER_MINUTE = 120;
const EMAIL_RE = /^zz_livecheck_[0-9a-f]{6,10}@members\.haimuniya\.invalid$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ACTIONS = Object.freeze(["create", "session", "inspect", "delete", "sweep"]);

/** True when the request carries the local live-check token (constant-time; an unset or short token admits nobody). */
export function isLiveCheckCaller(header, token) {
  const configured = typeof token === "string" && token.length >= MIN_TOKEN_LENGTH ? token : "";
  const given = typeof header === "string" ? header : "";
  return timingSafeEqualStrings(given, configured || "\u0000unset-live-check-token") && configured !== "";
}

/** A test member: both marks, never one alone. */
export function isTestMember(user) {
  return !!user && !!user.app_metadata && user.app_metadata.live_check === true && EMAIL_RE.test(String(user.email || ""));
}

/** A new reserved username: the prefix and 6 hex characters (19 characters, inside the 3 to 24 handle rule). */
export function newUsername(randomHex) {
  const hex = String(randomHex || "").toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, 6);
  if (hex.length !== 6) throw new Error("six hex characters are needed");
  return LIVE_CHECK_PREFIX + hex;
}

function clampMinutes(v) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return SWEEP_DEFAULT_MINUTES;
  return Math.min(Math.max(n, 0), 24 * 60);
}

/**
 * One request. deps (all async, injected so the tests need no network):
 *   hit(max)                          -> true while this minute's calls are within max (live_check_hit)
 *   reserve(username, max)            -> void, throws "too_many_test_members" (live_check_reserve, advisory lock)
 *   bind(username, id) / release(username, id) -> void (the registry, live_check_members)
 *   listUsers()                       -> [{ id, email, app_metadata, created_at }]
 *   getUser(id)                       -> user or null
 *   createUser({ email, password, app_metadata }) -> { id }
 *   createProfile(id, handle)         -> void
 *   mintSession(email)                -> { access_token, refresh_token, expires_at }
 *   deleteAsMember(session)           -> void   (rpc delete_my_account with the member's own session)
 *   deleteByAdmin(id)                 -> void   (fallback when the member path fails)
 *   inspect(id)                       -> { strength_entry, wod_entry, reminder_days, profile }
 *   leftovers(id)                     -> { "schema.table.column": n }, only for a registered test member
 *   randomHex(n)                      -> n hex characters
 * authorized: the result of isAuthorizedLiveCheckCaller, which index.ts runs before the body is read.
 * Returns { status, body }.
 */
export async function handleLiveCheck({ authorized, body }, deps) {
  if (authorized !== true) return { status: 401, body: { error: "unauthorized" } };
  const action = body && typeof body.action === "string" ? body.action : "";
  if (!ACTIONS.includes(action)) return { status: 400, body: { error: "unknown_action" } };
  if (!(await deps.hit(CALLS_PER_MINUTE))) return { status: 429, body: { error: "rate_limited" } };

  if (action === "create") {
    const username = newUsername(deps.randomHex(6));
    try { await deps.reserve(username, MAX_TEST_MEMBERS); }
    catch (e) {
      if (/too_many_test_members/.test(String((e && e.message) || e))) return { status: 429, body: { error: "too_many_test_members" } };
      throw e;
    }
    const email = `${username}@${LIVE_CHECK_DOMAIN}`;
    let created = null;
    try {
      created = await deps.createUser({ email, password: deps.randomHex(48), app_metadata: { live_check: true } });
      await deps.bind(username, created.id);
      await deps.createProfile(created.id, username);
      const session = await deps.mintSession(email);
      return { status: 200, body: { user_id: created.id, username, session } };
    } catch (e) {
      // Half made: undo it, then report.
      if (created) { try { await deps.deleteByAdmin(created.id); } catch (e2) { /* the sweep tries again */ } }
      if (!created) { try { await deps.release(username, null); } catch (e2) { /* freed after an hour */ } }
      throw e;
    }
  }

  if (action === "sweep") {
    const minutes = clampMinutes(body.older_than_minutes ?? SWEEP_DEFAULT_MINUTES);
    const cutoff = Date.now() - minutes * 60 * 1000;
    const due = (await deps.listUsers()).filter((u) => isTestMember(u) && Date.parse(u.created_at) <= cutoff);
    const results = [];
    for (const u of due) results.push(await deleteMember(u, deps));
    return { status: 200, body: { swept: results.length, results } };
  }

  const id = String(body.user_id || "");
  if (!UUID_RE.test(id)) return { status: 400, body: { error: "user_id_required" } };
  const user = await deps.getUser(id);

  if (action === "delete") {
    // Not in auth: nothing to delete, and no scan is run for a uuid that is not a known test member.
    if (!user) return { status: 200, body: { user_id: id, deleted: false, already_gone: true } };
    if (!isTestMember(user)) return { status: 403, body: { error: "not_a_test_member" } };
    return { status: 200, body: await deleteMember(user, deps) };
  }

  if (!user) return { status: 404, body: { error: "not_found" } };
  if (!isTestMember(user)) return { status: 403, body: { error: "not_a_test_member" } };
  if (action === "session") return { status: 200, body: { user_id: id, session: await deps.mintSession(user.email) } };
  return { status: 200, body: { user_id: id, counts: await deps.inspect(id) } };
}

/** The product's own deletion (delete_my_account, as the member), then the admin path if that failed; then leftovers. */
async function deleteMember(user, deps) {
  let via = "delete_my_account";
  let error = "";
  try {
    await deps.deleteAsMember(await deps.mintSession(user.email));
  } catch (e) {
    error = String((e && e.message) || e).slice(0, 160);
    via = "admin";
    try { await deps.deleteByAdmin(user.id); } catch (e2) { error += " | admin: " + String((e2 && e2.message) || e2).slice(0, 160); via = "failed"; }
  }
  // The registry row is what lets live_check_leftovers count this uuid at all; it is freed right after.
  let leftovers = null;
  try { leftovers = await deps.leftovers(user.id); } catch (e) { error += " | leftovers: " + String((e && e.message) || e).slice(0, 160); }
  if (via !== "failed") { try { await deps.release(null, user.id); } catch (e) { /* freed by the next reserve */ } }
  return { user_id: user.id, deleted: via !== "failed", via, error, leftovers, clean: !!leftovers && Object.keys(leftovers).length === 0 };
}
