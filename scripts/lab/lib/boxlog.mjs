// BL-40: BOX-LOG members and circles on the local stack, made the way the app makes them: sign-up, a profile, the
// owner's bootstrap code redeemed (docs/ops/FIRST_CIRCLE.md), create_circle, create_circle_invite and join_circle
// through the public API with each member's own session. LOCAL ONLY: lib/env.mjs assertLocalOnly runs first.
import { randomBytes } from "node:crypto";
import { api, one, q, sql, userId } from "./stack.mjs";

// The app's own sign-in maps the username to the synthetic address; signUp/signIn here do the same (stack.mjs).
const BOXLOG = "https://box-log.pages.dev";

/** A signed-up member with a profile and a session. Returns { username, password, id, token, display }. */
export async function member(base, display, emoji = "🏋️") {
  const username = `${base}_${randomBytes(3).toString("hex")}`;
  const password = randomBytes(18).toString("base64url");
  const r = await api.signUp(username, password);
  if (r.status >= 300) throw new Error(`sign-up of ${username} answered ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const id = userId(username);
  sql(`insert into public.profiles (id, handle, display_name, emoji) values (${q(id)}, ${q("u" + id.replace(/-/g, "").slice(0, 20))}, ${q(display)}, ${q(emoji)})
       on conflict (id) do update set display_name = excluded.display_name, emoji = excluded.emoji`);
  const login = await api.signIn(username, password);
  if (!login.json || !login.json.access_token) throw new Error(`sign-in of ${username} answered ${login.status}`);
  return { username, password, id, token: login.json.access_token, display };
}

async function rpc(name, args, who) {
  const r = await api.rpc(name, args, who.token);
  if (r.status >= 300) throw new Error(`${name} as ${who.username} answered ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  return r.json;
}

/** The owner's bootstrap code, redeemed: the right to create circles (no public sign-up). */
export async function mayCreate(who) {
  const link = one("select public.bootstrap_owner_invite()") || "";
  const code = (/#invite=([a-f0-9]{64})/.exec(link) || [])[1];
  if (!code) throw new Error("bootstrap_owner_invite() returned " + JSON.stringify(link).slice(0, 120));
  const out = await rpc("redeem_invite_code", { p_code: code, p_actor_key: randomBytes(16).toString("hex") }, who);
  if (out === "invalid" || out === "rate_limited") throw new Error("redeem_invite_code answered " + out);
}

/** A circle of `type` ("couple" | "friends") owned by `owner`, with `others` joined by invite. Returns its id. */
export async function circle(type, name, owner, others = []) {
  await mayCreate(owner);
  const id = await rpc("create_circle", { p_type: type, p_name: name, p_emoji: type === "couple" ? "💞" : "🔥" }, owner);
  for (const o of others) {
    const token = String(await rpc("create_circle_invite", { p_club_id: id }, owner) || "");
    const j = await rpc("join_circle", { p_token: (/([a-f0-9]{64})/.exec(token) || [])[1] || token }, o);
    if (!j || (j.status !== "joined" && j.status !== "already_member")) throw new Error(`join_circle for ${o.username} answered ${JSON.stringify(j).slice(0, 200)}`);
  }
  return id;
}

/** A shared workout post by `who` in `clubId`, as logging with the circle's defaults would leave it. */
export function post(clubId, who, title) {
  return one(`insert into public.workout_posts (author_id, club_id, post_type, title, status, published_at, occurred_on)
              values (${q(who.id)}, ${q(clubId)}, 'POST_WORKOUT', ${q(title)}, 'active', now(), current_date) returning id`);
}

export { BOXLOG, api, one, q, sql };
