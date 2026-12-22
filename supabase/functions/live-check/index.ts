// live-check: the daily live check's test member, server side (BL-142, docs/ops/LIVE_CHECK.md).
//
// POST { action, user_id?, older_than_minutes? } with Authorization: Bearer <GitHub Actions OIDC ID token> (BL-152).
// Only the live job of live-check.yml on main, run by the schedule or by hand, gets a token that passes: the
// signature is checked against GitHub's keys, and the audience, issuer, times and the pinned repository, ref,
// workflow and event are checked here (../_shared/githubOidc.mjs, ../_shared/liveCheck.mjs). No secret is set by
// anyone. Everyone else gets 401 with no detail. The PR job's local stack alone uses x-live-check-token with a
// LIVE_CHECK_TOKEN made on its runner; production has no such secret, so that path admits nobody there.
//
// The gateway's JWT check is off (supabase/config.toml): the bearer is GitHub's, not a member's, and this function
// verifies it itself.
// SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY are injected by the runtime. No CORS: a browser
// never calls this function.
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { handleLiveCheck, isAuthorizedLiveCheckCaller, liveCheckOidcVerifier } from "../_shared/liveCheck.mjs";

// One per isolate, so GitHub's keys are fetched once and reused.
const verifyOidc = liveCheckOidcVerifier();
const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

function randomHex(n: number): string {
  const bytes = new Uint8Array(Math.ceil(n / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, n);
}

Deno.serve(async (req: Request) => {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  // Auth first, before the body is read or any client is made. Anything short of a valid caller: 401, no detail.
  const authorized = await isAuthorizedLiveCheckCaller({
    authorization: req.headers.get("authorization"),
    header: req.headers.get("x-live-check-token"),
    token: Deno.env.get("LIVE_CHECK_TOKEN") || "",
  }, verifyOidc);
  if (!authorized) return reply(401, { error: "unauthorized" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !serviceRoleKey || !anonKey) return reply(500, { error: "not_configured" });

  const admin = createClient(supabaseUrl, serviceRoleKey, NO_SESSION);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* the handler answers unknown_action */ }

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  };
  const deps = {
    randomHex,
    hit: async (max: number) => (await rpc("live_check_hit", { p_max: max })) === true,
    reserve: (username: string, max: number) => rpc("live_check_reserve", { p_username: username, p_max: max }),
    bind: (username: string, id: string) => rpc("live_check_bind", { p_username: username, p_user: id }),
    release: (username: string | null, id: string | null) => rpc("live_check_release", { p_username: username, p_user: id }),
    async listUsers() {
      const out: unknown[] = [];
      for (let page = 1; page <= 20; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        out.push(...data.users);
        if (data.users.length < 1000) break;
      }
      return out;
    },
    async getUser(id: string) {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error) return null;
      return data.user;
    },
    async createUser(p: { email: string; password: string; app_metadata: Record<string, unknown> }) {
      const { data, error } = await admin.auth.admin.createUser({ email: p.email, password: p.password, email_confirm: true, app_metadata: p.app_metadata });
      if (error || !data.user) throw error || new Error("createUser returned no user");
      return { id: data.user.id };
    },
    async createProfile(id: string, handle: string) {
      const { error } = await admin.from("profiles").insert({ id, handle, display_name: "בדיקה יומית" });
      if (error) throw error;
    },
    // A session without any CAPTCHA route: the service role makes a one-time link token, and it is verified here,
    // on the server. Nothing is e-mailed (the address is .invalid, and there is no SMTP).
    async mintSession(email: string) {
      const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
      if (error || !data?.properties?.hashed_token) throw error || new Error("generateLink returned no token");
      const anon = createClient(supabaseUrl, anonKey, NO_SESSION);
      const v = await anon.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
      if (v.error || !v.data.session) throw v.error || new Error("verifyOtp returned no session");
      const s = v.data.session;
      return { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at };
    },
    async deleteAsMember(session: { access_token: string }) {
      const member = createClient(supabaseUrl, anonKey, { ...NO_SESSION, global: { headers: { Authorization: `Bearer ${session.access_token}` } } });
      const { error } = await member.rpc("delete_my_account");
      if (error) throw error;
    },
    async deleteByAdmin(id: string) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) throw error;
    },
    async inspect(id: string) {
      const count = async (type: string) => {
        const { count, error } = await admin.from("private_records").select("record_id", { count: "exact", head: true })
          .eq("user_id", id).eq("record_type", type).is("deleted_at", null);
        if (error) throw error;
        return count || 0;
      };
      const { data: rem, error: remErr } = await admin.from("reminder_prefs").select("workout_days").eq("user_id", id).maybeSingle();
      if (remErr) throw remErr;
      const { data: prof, error: profErr } = await admin.from("profiles").select("handle").eq("id", id).maybeSingle();
      if (profErr) throw profErr;
      return { strength_entry: await count("strength_entry"), wod_entry: await count("wod_entry"), reminder_days: rem ? rem.workout_days : null, profile: !!prof };
    },
    async leftovers(id: string) {
      const { data, error } = await admin.rpc("live_check_leftovers", { p_user: id });
      if (error) throw error;
      return data || {};
    },
  };

  try {
    const out = await handleLiveCheck({ authorized, body }, deps);
    return reply(out.status, out.body);
  } catch (e) {
    // The message only: never a token or a session.
    return reply(500, { error: "failed", detail: String((e as Error)?.message || e).slice(0, 200) });
  }
});
