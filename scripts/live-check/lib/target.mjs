// Where the live check runs, and the one way it talks to the live-check Edge Function.
//
//   live   https://box-log.pages.dev and the Supabase project named in cloud-config.js (the shipped file).
//   local  the repository served by scripts/e2e/lib/server.mjs (config override, local stack), for the PR test.
//
// The credential (BL-152), never printed, written to a file or put in a URL:
//   live   a GitHub Actions OIDC ID token, audience box-log-live-check, asked for fresh from the runner
//          (ACTIONS_ID_TOKEN_REQUEST_URL / _TOKEN, present only in a job with id-token: write) and sent as the
//          bearer. GitHub's tokens live minutes, so one is reused until a minute before it expires.
//   local  LIVE_CHECK_TOKEN, made on the PR runner for its local stack, sent as x-live-check-token.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const LIVE_DIR = path.resolve(here, "..");
export const REPO_ROOT = path.resolve(LIVE_DIR, "../..");
export const OUT_DIR = path.join(LIVE_DIR, "artifacts");
export const MEMBER_FILE = path.join(OUT_DIR, "member.json");
export const LIVE_SITE = process.env.LIVE_SITE_URL || "https://box-log.pages.dev/";

/** The shipped project URL and publishable key (public by design). */
export function shippedConfig() {
  const src = fs.readFileSync(path.join(REPO_ROOT, "cloud-config.js"), "utf8");
  const url = (src.match(/https:\/\/[a-z0-9]{20}\.supabase\.co/) || [])[0] || "";
  const key = (src.match(/supabasePublishableKey:\s*"([^"]+)"/) || [])[1] || "";
  return { url, key };
}

/** The APP_VERSION a file of app.js declares (main's, for the comparison with what the site serves). */
export function appVersionOf(source) {
  return (String(source).match(/\bAPP_VERSION\s*=\s*"([^"]+)"/) || [])[1] || "";
}

export function functionUrl(target) {
  if (target === "local") return (process.env.E2E_API_URL || "http://127.0.0.1:54321").replace(/\/$/, "") + "/functions/v1/live-check";
  return shippedConfig().url + "/functions/v1/live-check";
}

export const LIVE_CHECK_AUDIENCE = "box-log-live-check";

/** True when this process can call the function at all (an OIDC-capable job, or the local token). */
export function hasCredential(env = process.env) {
  return !!env.LIVE_CHECK_TOKEN || !!(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
}

let cachedOidc = null;
/** A GitHub OIDC ID token for the live-check audience, reused until 60 s before its exp. */
export async function oidcToken({ env = process.env, fetchImpl = fetch, now = () => Date.now() } = {}) {
  if (cachedOidc && cachedOidc.exp * 1000 - 60000 > now()) return cachedOidc.value;
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL || "";
  const req = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN || "";
  if (!url || !req) throw new Error("no OIDC token: the job needs permissions id-token: write");
  const u = new URL(url);
  u.searchParams.set("audience", LIVE_CHECK_AUDIENCE);
  const res = await fetchImpl(u.toString(), { headers: { authorization: `bearer ${req}`, accept: "application/json" } });
  if (!res.ok) throw new Error(`OIDC token request: HTTP ${res.status}`);
  const value = String((await res.json()).value || "");
  let exp = 0;
  try { exp = Number(JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8")).exp) || 0; } catch (e) { /* not cached */ }
  cachedOidc = { value, exp };
  return value;
}

/** The headers that prove the caller: the local token when set, otherwise the OIDC bearer. */
export async function authHeaders(env = process.env) {
  if (env.LIVE_CHECK_TOKEN) return { "x-live-check-token": env.LIVE_CHECK_TOKEN };
  if (hasCredential(env)) return { authorization: `Bearer ${await oidcToken({ env })}` };
  throw new Error("no credential: neither an OIDC-capable job nor LIVE_CHECK_TOKEN");
}

/** POST one action. Returns the parsed body; throws with the status and the error code (never the token). */
export async function callFunction(target, body, { timeoutMs = 45000 } = {}) {
  const headers = { "content-type": "application/json", ...(await authHeaders()) };
  // The gateway wants a key even with verify_jwt off on some versions; the publishable one is public.
  const key = target === "local" ? process.env.E2E_ANON_KEY : shippedConfig().key;
  if (key) headers.apikey = key;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(functionUrl(target), { method: "POST", headers, body: JSON.stringify(body), signal: ac.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
    if (!res.ok) throw new Error(`live-check ${body.action}: HTTP ${res.status} ${json ? JSON.stringify(json).slice(0, 240) : text.slice(0, 120)}`);
    return json;
  } finally { clearTimeout(t); }
}

export function writeMember(member) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // The id and the username only: no session is ever written to disk.
  fs.writeFileSync(MEMBER_FILE, JSON.stringify({ user_id: member.user_id, username: member.username }, null, 2));
}
export function readMember() {
  try { return JSON.parse(fs.readFileSync(MEMBER_FILE, "utf8")); } catch (e) { return null; }
}
