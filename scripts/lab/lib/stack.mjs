// The local Supabase stack, from the runner's side: SQL as postgres (as the owner does in the SQL editor,
// docs/ops/CLUB_OWNERSHIP.md) and the public REST/Auth API with the local publishable key. LOCAL ONLY:
// lib/env.mjs assertLocalOnly runs first.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { API_URL, ANON_KEY, DB_URL } from "./env.mjs";

const SEP = "\u001f";
function runPsql(query) {
  try {
    return execFileSync("psql", [DB_URL, "-X", "-A", "-t", "-F", SEP, "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    if (e.code !== "ENOENT") throw new Error("psql failed: " + String(e.stderr || e.message).trim().slice(0, 400));
  }
  const id = execFileSync("docker", ["ps", "--filter", "name=supabase_db_", "--format", "{{.ID}}"], { encoding: "utf8" }).trim().split("\n")[0];
  if (!id) throw new Error("no psql and no supabase_db container");
  return execFileSync("docker", ["exec", "-i", id, "psql", "-U", "postgres", "-X", "-A", "-t", "-F", SEP, "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" });
}
export function sql(query) { return runPsql(query).split("\n").filter((l) => l.length).map((l) => l.split(SEP)); }
export function one(query) { const r = sql(query); return r.length ? r[0][0] : null; }
export const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
export const emailOf = (username) => `${username}@members.haimuniya.invalid`;
export const userId = (username) => one(`select id from auth.users where email = ${q(emailOf(username))}`);

/** A unique documentation-range address per caller, so per-IP limits are each persona's own. */
let ipSeq = 0;
export function nextIp() { ipSeq += 1; return `198.51.100.${(ipSeq % 250) + 1}`; }

async function call(method, pathAndQuery, { body, token, ip, origin = "https://haimunia.pages.dev" } = {}) {
  const res = await fetch(API_URL.replace(/\/$/, "") + pathAndQuery, {
    method,
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token || ANON_KEY}`, "Content-Type": "application/json", Origin: origin, ...(ip ? { "cf-connecting-ip": ip } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch (e) { /* not JSON */ }
  return { status: res.status, json };
}
// BL-139: /signup and /token are CAPTCHA-protected on BOX-LOG's stack, as on production; Cloudflare's test token
// passes the stack's test secret (config.toml). A stack without CAPTCHA ignores it.
const captcha = { gotrue_meta_security: { captcha_token: "XXXX.DUMMY.TOKEN.XXXX" } };
export const api = {
  signUp: (username, password) => call("POST", "/auth/v1/signup", { body: { email: emailOf(username), password, ...captcha } }),
  signIn: (username, password) => call("POST", "/auth/v1/token?grant_type=password", { body: { email: emailOf(username), password, ...captcha } }),
  anon: (ip) => call("POST", "/auth/v1/signup", { body: { ...captcha }, ip }),
  rpc: (name, args, token, ip) => call("POST", "/rest/v1/rpc/" + name, { body: args || {}, token, ip }),
  select: (pathAndQuery, token) => call("GET", "/rest/v1/" + pathAndQuery, { token }),
  fn: (name, body, opts) => call("POST", "/functions/v1/" + name, { body, ...(opts || {}) }),
};

/**
 * One club, its owner and its coach, and the join code - the state a real club is in on day one.
 * Returns { clubId, owner, coach, code, token }; owner and coach are { username, password, id }.
 */
export async function seed() {
  const mk = async (username, display) => {
    const password = randomBytes(18).toString("base64url");
    const r = await api.signUp(username, password);
    if (r.status >= 300) throw new Error(`sign-up of ${username} answered ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    const id = userId(username);
    sql(`insert into public.profiles (id, handle, display_name, emoji) values (${q(id)}, ${q("u" + id.replace(/-/g, "").slice(0, 20))}, ${q(display)}, '💪')
         on conflict (id) do update set display_name = excluded.display_name`);
    return { username, password, id };
  };
  const owner = await mk("lab_owner", "בעלת המועדון");
  const coach = await mk("lab_coach", "המאמן");
  const made = one(`select public.owner_create_club('lab_owner', 'האימוניה')`);
  if (made !== "created") throw new Error("owner_create_club answered " + made);
  const clubId = one(`select id from public.clubs where type = 'club'`);
  sql(`insert into public.circle_members (club_id, user_id, role) values (${q(clubId)}, ${q(coach.id)}, 'member') on conflict do nothing`);
  const set = one(`select public.owner_set_coach('lab_coach')`);
  if (set !== "set") throw new Error("owner_set_coach answered " + set);
  const login = await api.signIn("lab_coach", coach.password);
  if (!login.json || !login.json.access_token) throw new Error("coach sign-in answered " + login.status);
  coach.token = login.json.access_token;
  const rot = await api.rpc("rotate_club_invite", { p_club_id: clubId }, coach.token);
  if (!rot.json || !rot.json.code) throw new Error("rotate_club_invite answered " + rot.status + " " + JSON.stringify(rot.json).slice(0, 200));
  return { clubId, owner, coach, code: rot.json.code, token: rot.json.token };
}

/** A post in the club by `authorId`, as a member's shared workout would be. Returns its id. */
export function seedPost(clubId, authorId, title) {
  return one(`insert into public.workout_posts (author_id, club_id, post_type, title, status, published_at, occurred_on)
              values (${q(authorId)}, ${q(clubId)}, 'POST_WORKOUT', ${q(title)}, 'active', now(), current_date) returning id`);
}
