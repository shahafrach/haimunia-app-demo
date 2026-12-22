// GitHub Actions OIDC ID tokens, verified with Web Crypto only (BL-152, docs/ops/LIVE_CHECK.md).
//
// The daily live check's job (.github/workflows/live-check.yml, job "live", permissions id-token: write) asks
// GitHub for a short-lived ID token with a fixed audience and sends it as the bearer. This module checks it here,
// on the server, with no shared secret anywhere:
//
//   * the header: alg RS256 exactly (never "none", never HS*), a kid
//   * the signature: RSASSA-PKCS1-v1_5 / SHA-256 against GitHub's published keys (JWKS). Keys are cached; an
//     unknown kid refetches the set, at most once a minute, so junk tokens cannot turn into a fetch per request
//   * iss, aud, exp, nbf and iat, with a small clock skew
//   * every pinned claim, compared exactly (repository, owner, ids, ref, workflow, event)
//
// Any failure is a plain false for the caller (401, no detail). The reason string exists for the unit tests only
// (test/github-oidc.test.mjs). Plain JavaScript so node --test runs it; crypto.subtle is the same in Deno and Node.

export const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
export const GITHUB_OIDC_JWKS_URL = GITHUB_OIDC_ISSUER + "/.well-known/jwks";
export const CLOCK_SKEW_SECONDS = 60;
// GitHub's tokens live minutes; anything claiming a far longer life is not one of them.
export const MAX_LIFETIME_SECONDS = 60 * 60;
export const MAX_TOKEN_LENGTH = 8192;
export const JWKS_MIN_REFETCH_MS = 60 * 1000;
export const JWKS_TTL_MS = 6 * 60 * 60 * 1000;

const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

function b64urlToBytes(s) {
  if (typeof s !== "string" || !B64URL_RE.test(s)) throw new Error("bad_base64url");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64urlJson(s) {
  const v = JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("bad_json");
  return v;
}

/**
 * A key cache over a JWKS fetcher. fetchJwks() -> { keys: [jwk, ...] }. now() -> milliseconds.
 * get(kid) -> CryptoKey or null. A kid not in the cache refetches the set, at most once per JWKS_MIN_REFETCH_MS;
 * the whole set is refreshed after JWKS_TTL_MS so a key GitHub withdrew stops being trusted.
 */
export function createJwksCache({ fetchJwks, now = () => Date.now() }) {
  let keys = new Map();
  let fetchedAt = -Infinity;
  let inflight = null;
  async function refresh() {
    if (!inflight) {
      inflight = (async () => {
        try {
          const set = await fetchJwks();
          const next = new Map();
          for (const jwk of (set && Array.isArray(set.keys) ? set.keys : [])) {
            if (!jwk || jwk.kty !== "RSA" || typeof jwk.kid !== "string" || !jwk.n || !jwk.e) continue;
            if (jwk.use !== undefined && jwk.use !== "sig") continue;
            if (jwk.alg !== undefined && jwk.alg !== "RS256") continue;
            try {
              next.set(jwk.kid, await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, RSA, false, ["verify"]));
            } catch (e) { /* a key that does not import is skipped */ }
          }
          keys = next;
        } finally {
          // A failed fetch still counts, so an outage is not hammered.
          fetchedAt = now();
          inflight = null;
        }
      })();
    }
    return inflight;
  }
  return {
    async get(kid) {
      const t = now();
      if (t - fetchedAt >= JWKS_TTL_MS) { try { await refresh(); } catch (e) { return null; } }
      if (keys.has(kid)) return keys.get(kid);
      if (now() - fetchedAt < JWKS_MIN_REFETCH_MS) return null;
      try { await refresh(); } catch (e) { return null; }
      return keys.get(kid) || null;
    },
  };
}

/** The JWKS from GitHub, with a timeout. */
export async function fetchGithubJwks({ timeoutMs = 5000 } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(GITHUB_OIDC_JWKS_URL, { signal: ac.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error("jwks_http_" + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}

/**
 * A verifier for one audience and one set of pinned claims.
 *   audience   the exact aud the workflow asks for
 *   pins       { claim: "exact value" | ["allowed", "values"] }; every one must be present and match
 *   keys       a createJwksCache() (or anything with get(kid) -> CryptoKey | null)
 *   now        () -> milliseconds
 * verify(token) -> { ok: true, claims } or { ok: false, reason }.
 */
export function createGithubOidcVerifier({ audience, pins, keys, now = () => Date.now(), issuer = GITHUB_OIDC_ISSUER }) {
  if (typeof audience !== "string" || !audience) throw new Error("an audience is required");
  if (!pins || typeof pins !== "object" || Object.keys(pins).length === 0) throw new Error("pinned claims are required");
  const fail = (reason) => ({ ok: false, reason });
  return async function verify(token) {
    try {
      if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return fail("malformed");
      const parts = token.split(".");
      if (parts.length !== 3) return fail("malformed");
      const [h, p, s] = parts;
      let header, claims, sig;
      try { header = b64urlJson(h); claims = b64urlJson(p); sig = b64urlToBytes(s); } catch (e) { return fail("malformed"); }
      if (header.alg !== "RS256") return fail("alg");
      if (typeof header.kid !== "string" || !header.kid) return fail("kid");
      if (header.crit !== undefined) return fail("crit");

      if (claims.iss !== issuer) return fail("iss");
      const aud = claims.aud;
      if (!(aud === audience || (Array.isArray(aud) && aud.length === 1 && aud[0] === audience))) return fail("aud");
      const t = Math.floor(now() / 1000);
      const { exp, nbf, iat } = claims;
      if (!Number.isFinite(exp) || !Number.isFinite(iat)) return fail("time");
      if (exp <= t - CLOCK_SKEW_SECONDS) return fail("expired");
      if (iat > t + CLOCK_SKEW_SECONDS) return fail("iat");
      if (nbf !== undefined && (!Number.isFinite(nbf) || nbf > t + CLOCK_SKEW_SECONDS)) return fail("nbf");
      if (exp - iat > MAX_LIFETIME_SECONDS || exp <= iat) return fail("lifetime");
      for (const [name, want] of Object.entries(pins)) {
        const got = claims[name];
        const ok = Array.isArray(want) ? want.includes(got) : got === want;
        if (typeof got !== "string" || !ok) return fail("claim:" + name);
      }

      const key = await keys.get(header.kid);
      if (!key) return fail("unknown_kid");
      const valid = await crypto.subtle.verify(RSA, key, sig, new TextEncoder().encode(h + "." + p));
      if (!valid) return fail("signature");
      return { ok: true, claims };
    } catch (e) {
      return fail("error");
    }
  };
}
