// BL-62 step 1: what a 4xx from the Supabase origin was about, for the "backend answered" line. Measure before fixing:
// persona R (two tabs) gets one 401 on GET invite_redemptions, and only the answer's own text says why.
//
// Recorded: the status, method and path, the first 300 characters of the body, and what the Authorization bearer was:
// the publishable key, no bearer, something that is not a JWT, or a user JWT. For a JWT only its role claim and its
// exp minus now (seconds; negative means expired) are kept. The token itself is never logged.

/** The claims of a JWT, or null. The signature is not checked: this only describes what was sent. */
function jwtClaims(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const claims = JSON.parse(json);
    return claims && typeof claims === "object" ? claims : null;
  } catch (e) {
    return null;
  }
}

/**
 * What the request carried as its bearer, without the token.
 * @param {string|undefined} authorization the Authorization header
 * @param {string} publishableKey the stack's publishable (anon) key
 * @param {number} nowMs
 */
export function describeBearer(authorization, publishableKey, nowMs = Date.now()) {
  const m = /^Bearer\s+(.+)$/i.exec(String(authorization || "").trim());
  if (!m) return "bearer=none";
  const token = m[1].trim();
  if (publishableKey && token === publishableKey) return "bearer=publishable-key";
  if (/^sb_(publishable|secret)_/.test(token)) return "bearer=other-api-key";
  const claims = jwtClaims(token);
  if (!claims) return "bearer=not-a-jwt";
  const role = typeof claims.role === "string" ? claims.role.replace(/[^a-z_]/gi, "").slice(0, 20) : "?";
  const left = typeof claims.exp === "number" ? Math.round(claims.exp - nowMs / 1000) : null;
  const anon = claims.is_anonymous === true ? " anonymous" : "";
  return `bearer=jwt role=${role}${anon} exp-now=${left === null ? "none" : (left >= 0 ? "+" : "") + left + "s"}`;
}

/**
 * One "backend answered" line. For a 4xx it carries the bearer description and the start of the body.
 * @param {{ status: number, method: string, path: string, authorization?: string, publishableKey?: string, body?: string, nowMs?: number }} r
 */
export function httpLine(r) {
  const head = `${r.status} ${r.method} ${r.path}`;
  if (!(r.status >= 400 && r.status < 500)) return head;
  const body = String(r.body || "").replace(/\s+/g, " ").trim().slice(0, 300);
  return `${head} | ${describeBearer(r.authorization, r.publishableKey || "", r.nowMs)} | body: ${body || "(empty)"}`;
}
