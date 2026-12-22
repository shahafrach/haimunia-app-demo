// BL-152: the live-check Edge Function admits GitHub Actions OIDC ID tokens of the live job on main, and nothing
// else. Keys are made here (Web Crypto, RSA 2048) and served by a mocked JWKS, so no network is used.
import { test } from "node:test";
import assert from "node:assert";
import { createGithubOidcVerifier, createJwksCache, GITHUB_OIDC_ISSUER, JWKS_MIN_REFETCH_MS, JWKS_TTL_MS } from "../supabase/functions/_shared/githubOidc.mjs";
import { LIVE_CHECK_AUDIENCE, LIVE_CHECK_PINNED_CLAIMS, bearerOf, isAuthorizedLiveCheckCaller, liveCheckOidcVerifier } from "../supabase/functions/_shared/liveCheck.mjs";
import { LIVE_CHECK_AUDIENCE as SCRIPT_AUDIENCE, authHeaders, hasCredential, oidcToken } from "../scripts/live-check/lib/target.mjs";

const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const NOW = Date.UTC(2026, 11, 22, 3, 37, 0);
const T = Math.floor(NOW / 1000);
const WF = "shahafrach/haimunia-app-demo/.github/workflows/live-check.yml@refs/heads/main";
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

async function keyPair(kid) {
  const kp = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return { kid, privateKey: kp.privateKey, jwk: { kty: "RSA", n: jwk.n, e: jwk.e, kid, use: "sig", alg: "RS256" } };
}
const goodClaims = (over = {}) => ({
  iss: GITHUB_OIDC_ISSUER, aud: LIVE_CHECK_AUDIENCE, iat: T - 10, nbf: T - 610, exp: T + 290, sub: "repo:shahafrach/haimunia-app-demo:ref:refs/heads/main",
  repository: "shahafrach/haimunia-app-demo", repository_id: "1346927480", repository_owner: "shahafrach", repository_owner_id: "105151935",
  ref: "refs/heads/main", workflow_ref: WF, job_workflow_ref: WF, event_name: "schedule", ...over,
});
async function jwt(key, claims, header = {}) {
  const h = b64({ alg: "RS256", typ: "JWT", kid: key.kid, ...header });
  const p = b64(claims);
  const sig = new Uint8Array(await crypto.subtle.sign(RSA, key.privateKey, new TextEncoder().encode(`${h}.${p}`)));
  return `${h}.${p}.${Buffer.from(sig).toString("base64url")}`;
}

const github = await keyPair("gh-1");
const other = await keyPair("gh-1"); // same kid, a key GitHub never published
const rotated = await keyPair("gh-2");

function setup({ keys = [github.jwk], now = () => NOW } = {}) {
  const served = { keys: [...keys] };
  const fetches = [];
  const fetchJwks = async () => { fetches.push(now()); return JSON.parse(JSON.stringify(served)); };
  const verify = liveCheckOidcVerifier({ fetchJwks, now });
  return { verify, served, fetches };
}

test("the pins are the live job on main: repository, owner, ids, ref, workflow, schedule or dispatch", () => {
  assert.equal(LIVE_CHECK_AUDIENCE, "box-log-live-check");
  assert.equal(SCRIPT_AUDIENCE, LIVE_CHECK_AUDIENCE, "the script asks for the audience the function checks");
  assert.deepEqual({ ...LIVE_CHECK_PINNED_CLAIMS, event_name: [...LIVE_CHECK_PINNED_CLAIMS.event_name] }, {
    repository: "shahafrach/haimunia-app-demo", repository_id: "1346927480", repository_owner: "shahafrach", repository_owner_id: "105151935",
    ref: "refs/heads/main", workflow_ref: WF, job_workflow_ref: WF, event_name: ["schedule", "workflow_dispatch"],
  });
  assert.throws(() => createGithubOidcVerifier({ audience: "", pins: { a: "b" }, keys: {} }));
  assert.throws(() => createGithubOidcVerifier({ audience: "x", pins: {}, keys: {} }), "a verifier with no pins is refused");
});

test("a valid token of the scheduled or dispatched live job passes", async () => {
  const { verify } = setup();
  const out = await verify(await jwt(github, goodClaims()));
  assert.equal(out.ok, true, out.reason);
  assert.equal((await verify(await jwt(github, goodClaims({ event_name: "workflow_dispatch" })))).ok, true);
  assert.equal((await verify(await jwt(github, goodClaims({ aud: [LIVE_CHECK_AUDIENCE] })))).ok, true, "aud as a one-item list");
});

const bad = [
  ["wrong audience", { aud: "sts.amazonaws.com" }, "aud"],
  ["two audiences", { aud: [LIVE_CHECK_AUDIENCE, "other"] }, "aud"],
  ["wrong issuer", { iss: "https://token.actions.githubusercontent.com.evil.example" }, "iss"],
  ["another repository", { repository: "someone/haimunia-app-demo" }, "claim:repository"],
  ["a fork's owner", { repository_owner: "someone" }, "claim:repository_owner"],
  ["a recreated repository (other id)", { repository_id: "1" }, "claim:repository_id"],
  ["another branch", { ref: "refs/heads/feature" }, "claim:ref"],
  ["a pull request ref", { ref: "refs/pull/12/merge" }, "claim:ref"],
  ["another workflow", { workflow_ref: "shahafrach/haimunia-app-demo/.github/workflows/test.yml@refs/heads/main", job_workflow_ref: "shahafrach/haimunia-app-demo/.github/workflows/test.yml@refs/heads/main" }, "claim:workflow_ref"],
  ["a reusable workflow elsewhere", { job_workflow_ref: "someone/x/.github/workflows/live-check.yml@refs/heads/main" }, "claim:job_workflow_ref"],
  ["this workflow from another branch", { workflow_ref: WF.replace("main", "dev"), job_workflow_ref: WF.replace("main", "dev") }, "claim:workflow_ref"],
  ["a pull_request event", { event_name: "pull_request" }, "claim:event_name"],
  ["a pull_request_target event", { event_name: "pull_request_target" }, "claim:event_name"],
  ["a push event", { event_name: "push" }, "claim:event_name"],
  ["a missing pinned claim", { job_workflow_ref: undefined }, "claim:job_workflow_ref"],
  ["a pinned claim of another type", { repository_id: 1346927480 }, "claim:repository_id"],
  ["expired", { iat: T - 400, nbf: T - 400, exp: T - 61 }, "expired"],
  ["not yet valid", { nbf: T + 120 }, "nbf"],
  ["issued in the future", { iat: T + 120, exp: T + 400 }, "iat"],
  ["no exp", { exp: undefined }, "time"],
  ["a lifetime no GitHub token has", { iat: T - 10, exp: T + 2 * 3600 }, "lifetime"],
];
for (const [name, over, reason] of bad) {
  test(`refused: ${name}`, async () => {
    const { verify } = setup();
    const out = await verify(await jwt(github, goodClaims(over)));
    assert.equal(out.ok, false);
    assert.equal(out.reason, reason);
  });
}

test("refused: a bad signature, a tampered payload, an unknown kid, alg none, HS256, junk", async () => {
  const { verify } = setup();
  assert.equal((await verify(await jwt(other, goodClaims()))).reason, "signature", "signed by a key GitHub never published");
  const good = await jwt(github, goodClaims());
  const [h, , s] = good.split(".");
  assert.equal((await verify(`${h}.${b64(goodClaims({ repository: "shahafrach/haimunia-app-demo", event_name: "workflow_dispatch" }))}.${s}`)).reason, "signature", "payload swapped under a real signature");
  assert.equal((await verify(await jwt(rotated, goodClaims()))).reason, "unknown_kid");
  assert.equal((await verify(`${b64({ alg: "none", typ: "JWT" })}.${b64(goodClaims())}.`)).reason, "malformed");
  assert.equal((await verify(`${b64({ alg: "none", typ: "JWT", kid: "gh-1" })}.${b64(goodClaims())}.${s}`)).reason, "alg");
  assert.equal((await verify(await jwt(github, goodClaims(), { alg: "HS256" }))).reason, "alg");
  assert.equal((await verify(await jwt(github, goodClaims(), { alg: "RS512" }))).reason, "alg");
  assert.equal((await verify(await jwt(github, goodClaims(), { kid: undefined }))).reason, "kid");
  assert.equal((await verify(await jwt(github, goodClaims(), { crit: ["exp"] }))).reason, "crit");
  for (const junk of [undefined, null, "", "a.b", "a.b.c.d", "!!!.###.$$$", "x".repeat(9000), `${h}.${b64("[1]")}.${s}`]) {
    assert.equal((await verify(junk)).ok, false, String(junk).slice(0, 20));
  }
});

test("the JWKS is cached; an unknown kid refetches, at most once a minute; the set is refreshed after the TTL", async () => {
  let now = NOW;
  const { verify, served, fetches } = setup({ now: () => now });
  for (let i = 0; i < 3; i++) assert.equal((await verify(await jwt(github, goodClaims()))).ok, true);
  assert.equal(fetches.length, 1, "one fetch for three tokens");

  assert.equal((await verify(await jwt(rotated, goodClaims()))).reason, "unknown_kid");
  assert.equal(fetches.length, 1, "no refetch inside the minute");
  now += JWKS_MIN_REFETCH_MS;
  served.keys.push(rotated.jwk);
  const claims = goodClaims({ iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 290 });
  assert.equal((await verify(await jwt(rotated, claims))).ok, true, "GitHub rotated: the new kid is fetched");
  assert.equal(fetches.length, 2);
  assert.equal((await verify(await jwt(rotated, claims))).reason, undefined);
  assert.equal(fetches.length, 2, "and then cached");

  served.keys = [rotated.jwk];
  now += JWKS_TTL_MS;
  const later = goodClaims({ iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 290 });
  assert.equal((await verify(await jwt(github, later))).reason, "unknown_kid", "a withdrawn key stops being trusted after the TTL");
});

test("a JWKS outage or junk keys admit nobody", async () => {
  const keys = createJwksCache({ fetchJwks: async () => { throw new Error("down"); }, now: () => NOW });
  const verify = createGithubOidcVerifier({ audience: LIVE_CHECK_AUDIENCE, pins: LIVE_CHECK_PINNED_CLAIMS, keys, now: () => NOW });
  assert.equal((await verify(await jwt(github, goodClaims()))).reason, "unknown_kid");
  const { verify: v2 } = setup({ keys: [{ ...github.jwk, kty: "EC" }, { ...github.jwk, use: "enc" }, { ...github.jwk, alg: "HS256" }, { kid: "gh-1", kty: "RSA", n: "AA", e: "AQAB" }] });
  assert.equal((await v2(await jwt(github, goodClaims()))).ok, false);
});

test("the caller check: a valid bearer, or the local token; nothing else, and errors refuse", async () => {
  const { verify } = setup();
  const token = await jwt(github, goodClaims());
  assert.equal(bearerOf(`Bearer ${token}`), token);
  for (const h of [null, "", token, `bearer ${token}`, `Bearer  ${token}`, `Basic ${token}`, `Bearer ${token} x`]) assert.equal(bearerOf(h), "", String(h).slice(0, 12));
  assert.equal(await isAuthorizedLiveCheckCaller({ authorization: `Bearer ${token}` }, verify), true);
  assert.equal(await isAuthorizedLiveCheckCaller({ authorization: `Bearer ${await jwt(github, goodClaims({ event_name: "pull_request" }))}` }, verify), false);
  assert.equal(await isAuthorizedLiveCheckCaller({ authorization: null }, verify), false);
  assert.equal(await isAuthorizedLiveCheckCaller({ authorization: `Bearer ${token}` }, async () => { throw new Error("x"); }), false);
  assert.equal(await isAuthorizedLiveCheckCaller({ authorization: `Bearer ${token}`, header: "", token: "" }, null), false, "no verifier, no token: nobody");
  const local = "l".repeat(64);
  assert.equal(await isAuthorizedLiveCheckCaller({ header: local, token: local }, verify), true, "the PR job's local stack");
  assert.equal(await isAuthorizedLiveCheckCaller({ header: "", token: "" }, verify), false, "production holds no LIVE_CHECK_TOKEN: that path admits nobody");
});

test("the script asks GitHub for the live-check audience, reuses the token, and sends it as the bearer", async () => {
  assert.equal(hasCredential({}), false);
  assert.equal(hasCredential({ ACTIONS_ID_TOKEN_REQUEST_URL: "https://x/" }), false);
  assert.equal(hasCredential({ ACTIONS_ID_TOKEN_REQUEST_URL: "https://x/", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "r" }), true);
  assert.deepEqual(await authHeaders({ LIVE_CHECK_TOKEN: "l".repeat(64) }), { "x-live-check-token": "l".repeat(64) });
  await assert.rejects(authHeaders({}), /no credential/);

  const env = { ACTIONS_ID_TOKEN_REQUEST_URL: "https://pipelines.example/idtoken?api-version=2.0", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "req" };
  const asked = [];
  const value = await jwt(github, goodClaims({ exp: Math.floor(Date.now() / 1000) + 300 }));
  const fetchImpl = async (url, init) => { asked.push([url, init.headers.authorization]); return { ok: true, json: async () => ({ value }) }; };
  assert.equal(await oidcToken({ env, fetchImpl }), value);
  assert.equal(await oidcToken({ env, fetchImpl }), value);
  assert.equal(asked.length, 1, "reused while it has more than a minute left");
  const u = new URL(asked[0][0]);
  assert.equal(u.searchParams.get("audience"), "box-log-live-check");
  assert.equal(u.searchParams.get("api-version"), "2.0", "the runner's own query is kept");
  assert.equal(asked[0][1], "bearer req");
  assert.equal(await oidcToken({ env, fetchImpl, now: () => Date.now() + 250e3 }), value);
  assert.equal(asked.length, 2, "asked again inside the last minute");
});
