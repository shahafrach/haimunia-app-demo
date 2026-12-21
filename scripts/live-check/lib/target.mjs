// Where the live check runs, and the one way it talks to the live-check Edge Function.
//
//   live   https://box-log.pages.dev and the Supabase project named in cloud-config.js (the shipped file).
//   local  the repository served by scripts/e2e/lib/server.mjs (config override, local stack), for the PR test.
//
// LIVE_CHECK_TOKEN is read from the environment only (a GitHub secret in CI). It is sent as a header and never
// printed, written to a file or put in a URL.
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

/** POST one action. Returns the parsed body; throws with the status and the error code (never the token). */
export async function callFunction(target, body, { timeoutMs = 45000 } = {}) {
  const token = process.env.LIVE_CHECK_TOKEN || "";
  if (!token) throw new Error("LIVE_CHECK_TOKEN is not set");
  const headers = { "content-type": "application/json", "x-live-check-token": token };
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
