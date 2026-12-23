// A minimal, in-memory mock of the Supabase JS client - just enough
// surface (auth, .from() query chaining, .rpc(), .storage()) to boot
// cloud.js in jsdom and actually execute it under test, the way boot.mjs
// already does for app.js. This is what closes the gap an independent
// architecture review flagged directly: every cloud.js test before this
// one only regex-matched source text, which can prove a string exists
// but can't catch a wrong argument, a broken await chain, or a real
// state-machine bug - exactly the class of bug that let the
// refreshSession()-doesn't-flush-before-pulling regression ship
// undetected (see community-sync-ordering.test.mjs for the source-text
// version of that same guard; test/community-live-*.test.mjs are the
// executing versions this file makes possible).
// supabase/config.toml [api] max_rows.
export const MAX_ROWS = 1000;
// "or(a.gt.1,and(b.eq.\"x,y\",c.lt.2))" -> { or(row), and(row) } over the list's items.
export function parseLogicTree(text) {
  let i = 0;
  function list(end) {
    const items = [];
    while (i < text.length && text[i] !== end) {
      const at = i;
      items.push(item());
      if (text[i] === "," || i === at) i++;
    }
    i++;
    return items;
  }
  function value() {
    if (text[i] !== '"') { const m = /^[^,)]*/.exec(text.slice(i))[0]; i += m.length; return m; }
    let out = "";
    for (i++; i < text.length && text[i] !== '"'; i++) out += text[i] === "\\" ? text[++i] : text[i];
    i++;
    return out;
  }
  function item() {
    const logic = /^(or|and)\(/.exec(text.slice(i));
    if (logic) {
      i += logic[0].length;
      const kids = list(")");
      if (kids.some((k) => !k)) return null;
      return logic[1] === "or" ? (r) => kids.some((k) => k(r)) : (r) => kids.every((k) => k(r));
    }
    const head = /^([a-z_]+)\.(eq|gt|gte|lt|lte)\./.exec(text.slice(i));
    if (!head) { value(); return null; }
    i += head[0].length;
    const v = value();
    const [, col, op] = head;
    return (r) => {
      const x = r[col];
      if (x === null || x === undefined) return false;
      const y = typeof x === "number" ? Number(v) : v;
      return op === "eq" ? x === y : op === "gt" ? x > y : op === "gte" ? x >= y : op === "lt" ? x < y : x <= y;
    };
  }
  i = 0;
  const top = list("\u0000");
  if (!top.length || top.some((k) => !k)) return null;
  return { or: (r) => top.some((k) => k(r)) };
}

export function createMockSupabase(seedTables = {}, mockOpts = {}) {
  const db = {};
  for (const [table, rows] of Object.entries(seedTables)) db[table] = rows;
  // Every member the fixture seeds - or creates, by saving a profile - is in
  // one default circle unless the fixture says otherwise (it names
  // circle_members itself, even as an empty list): the circles screens sit
  // behind "member of at least one circle", and the many tests that are about
  // something else - notifications, the sign-up forms, post cards - should not
  // each have to seed a membership to reach them.
  const defaultCircles = !Object.prototype.hasOwnProperty.call(db, "circle_members");
  function ensureDefaultCircle(profileRows) {
    if (!defaultCircles) return;
    const members = (db.circle_members = db.circle_members || []);
    for (const p of profileRows) {
      if (!p || !p.id || members.some((m) => m.user_id === p.id)) continue;
      members.push({
        club_id: "club-1", user_id: p.id, role: "member", joined_at: "2026-10-01T00:00:00Z", share_defaults: {},
        clubs: { id: "club-1", name: "מעגל הדגמה", type: "friends", emoji: "🔥", mode: "together", benchmark_enabled: false,
          invite_policy: "owner", welcome_line: "", benchmark: null, benchmark_month: null, created_by: p.id },
      });
    }
  }
  if (Array.isArray(db.profiles)) ensureDefaultCircle(db.profiles);

  let currentUser = null;
  let authCb = null;
  let uidCounter = 0;
  const rpcHandlers = {};
  // EDGE FUNCTIONS WERE NOT MOCKED AT ALL until COMM-379, and mgmtDb()
  // has forwarded `functions.invoke` to this client since the management
  // client was introduced - to a `functions` property that did not exist,
  // so any call threw a TypeError inside the caller's own try-less await.
  // adminResetPassword() is the only caller, which is why nothing caught
  // it: every test of the reset stopped at the confirm dialog, and the
  // half that actually reveals a one-time password had never been
  // exercised in jsdom at all.
  //
  // Registered per name like onRpc(), and UNREGISTERED BY DEFAULT: an
  // un-stubbed function returns a named error rather than a plausible
  // success, so a test that forgets to register one fails loudly instead
  // of passing on a fiction.
  // The two recovery functions (supabase/functions/issue-recovery-code,
  // recover-password) are stood in by default, because every sign-up now ends in
  // one: a code is made, shown once, and the next step waits for "שמרתי". The
  // stand-ins keep the same shape as the real thing (a 16-character code, rotated
  // on use, one generic failure) but none of its rules (no rate limit, no HMAC);
  // test/recovery-edge-functions.test.mjs covers those.
  const functionHandlers = {
    "issue-recovery-code": () => {
      const code = Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[01OI]/g, "2").padEnd(4, "2")).join("-");
      const uid = currentUser && currentUser.id;
      rows("__recovery").splice(0, rows("__recovery").length, ...rows("__recovery").filter((r) => r.userId !== uid), { userId: uid, code: code.replace(/-/g, "") });
      return { data: { recovery_code: code }, error: null };
    },
    "recover-password": (body) => {
      const norm = String(body.recovery_code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const rec = rows("__recovery").find((r) => r.code === norm);
      const cred = rec && rows("__credentials").find((c) => c.userId === rec.userId && c.email === `${body.username}@members.haimuniya.invalid`);
      if (!cred) return { data: null, error: { message: "recovery_failed" } };
      cred.password = body.new_password;
      rec.code = Array.from({ length: 16 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");
      return { data: { ok: true, recovery_code: rec.code.replace(/(.{4})/g, "$1-").slice(0, 19) }, error: null };
    },
  };
  const functionCalls = [];
  // COMM-110..114. Every feed_page/club_summary/telemetry call the client
  // made, in order, so a test can assert the arguments it sent rather than
  // only the rows it rendered.
  const rpcCalls = [];

  function rows(table) { return (db[table] = db[table] || []); }
  // COMM-150..156. Shared helpers for the admin-moderation stand-ins below.
  // COMM-370/371/373 (Phase 4) added three permission strings, seeded per
  // contracts.md's "New permissions (Phase 4)" section: community.member.invite
  // to coach/head_coach/staff/admin/owner (the explicit list the real
  // migration seeds - NOT the same tier as community.member.restrict, which
  // stays head_coach/admin/owner only); community.invite.manage_codes to
  // admin/owner only (narrower than community.member.invite on purpose); and
  // community.content.manage_onboarding to the same five roles
  // community.announcement.publish already has.
  const MOCK_ROLE_PERMS = {
    member: ["community.post.create"],
    coach: ["community.post.create", "community.comment.moderate", "community.challenge.create", "community.event.manage", "community.announcement.publish", "community.member.invite", "community.content.manage_onboarding"],
    head_coach: ["community.member.remove", "community.post.create", "community.comment.moderate", "community.challenge.create", "community.event.manage", "community.announcement.publish", "community.post.delete_any", "community.member.restrict", "community.content.pin", "community.member.invite", "community.content.manage_onboarding", "community.invite.manage_codes", "community.analytics.view"],
    staff: ["community.post.create", "community.event.manage", "community.announcement.publish", "community.content.pin", "community.member.invite", "community.content.manage_onboarding"],
    admin: ["community.member.remove", "community.post.create", "community.post.delete_any", "community.comment.moderate", "community.challenge.create", "community.event.manage", "community.analytics.view", "community.member.restrict", "community.announcement.publish", "community.content.pin", "community.member.invite", "community.invite.manage_codes", "community.content.manage_onboarding", "community.club.manage_modules"],
  };
  MOCK_ROLE_PERMS.owner = MOCK_ROLE_PERMS.admin.slice();
  function roleOf(uid) {
    const prof = rows("profiles").find((p) => p.id === uid);
    if (prof && prof.is_admin) return "admin";
    const red = rows("invite_redemptions").find((r) => r.user_id === uid);
    return (red && red.role) || null;
  }
  function permHas(uid, code) {
    const role = roleOf(uid);
    return !!role && (MOCK_ROLE_PERMS[role] || []).indexOf(code) >= 0;
  }
  // 202609220006. public.roles.rank, the same six tiers 202608280001 seeds.
  // Named here rather than inlined so is_management_account's cut (>= staff)
  // and is_staff's (>= coach) are both readable as ranks instead of as lists
  // of role codes, exactly as they are in the schema.
  const MOCK_ROLE_RANK = { member: 10, coach: 20, head_coach: 30, staff: 40, admin: 50, owner: 60 };
  function rankOf(uid) { return MOCK_ROLE_RANK[roleOf(uid)] || 0; }
  // public.is_management_account(uuid): rank staff-or-above, or the legacy
  // profiles.is_admin flag (which roleOf already folds in as 'admin').
  function isManagementAccount(uid) {
    const prof = rows("profiles").find((p) => p.id === uid);
    if (!prof || prof.deleted_at) return false;
    return rankOf(uid) >= MOCK_ROLE_RANK.staff;
  }
  // public.hide_management_from_member(uuid): the rule - management AND the
  // caller is not staff. One definition here too, read by
  // management_user_ids(), community_search() and people_suggestions()
  // below, so the mock cannot disagree with itself about it any more than
  // the schema can.
  function hideManagementFromMember(callerId, uid) {
    return isManagementAccount(uid) && rankOf(callerId) < MOCK_ROLE_RANK.coach;
  }
  function auditRow(adminId, actionType, targetType, targetId, before, after) {
    return {
      id: `aa-${++uidCounter}`, admin_id: adminId, action_type: actionType,
      target_type: targetType, target_id: targetId, before_data: before || null,
      after_data: after || null, created_at: new Date().toISOString(),
    };
  }
  // The real cursor carries the session anchor so every page of one session
  // scores against the same now(). The mock has no scoring, but it carries
  // the same field so a test reading a cursor sees the same shape.
  const anchor = new Date().toISOString();
  function tokenAnchor() { return anchor; }

  // COMM-201..207. A faithful-enough stand-in for the two challenge_progress
  // triggers (202608290003/202608290004): challenge_progress_stamp_team
  // (BEFORE INSERT, snapshots the contributor's current team_id) and
  // challenge_progress_apply (AFTER INSERT, bumps
  // challenge_participants.progress_value, flips individual_target/
  // individual_performance to completed at target_value, and - cooperative
  // only - posts one authorless POST_CHALLENGE milestone the first time the
  // running club_total crosses 25/50/75/100% of target_value). Every
  // challenge_progress write in cloud.js is a direct RLS insert (never an
  // RPC), so this is the one place in the mock that has to run the trigger
  // logic, the same way the real table's triggers would.
  function applyChallengeProgressInserts(insertedRows) {
    let seq = 0;
    for (const row of insertedRows) {
      if (!row || row.delta == null) continue;
      row.id = row.id || `cp-${++uidCounter}-${++seq}`;
      row.created_at = row.created_at || new Date().toISOString();
      const challenge = rows("challenges").find((c) => c.id === row.challenge_id);
      const participant = rows("challenge_participants").find((p) => p.challenge_id === row.challenge_id && p.user_id === row.user_id);
      if (row.team_id === undefined || row.team_id === null) row.team_id = participant ? (participant.team_id || null) : null;
      if (!challenge) continue;
      if (participant) {
        const newTotal = Number(participant.progress_value || 0) + Number(row.delta);
        participant.progress_value = newTotal;
        const canComplete = participant.status !== "completed"
          && ["individual_target", "individual_performance"].includes(challenge.challenge_type)
          && challenge.target_value != null && newTotal >= Number(challenge.target_value);
        if (canComplete) { participant.status = "completed"; participant.completed_at = new Date().toISOString(); }
      }
      if (challenge.challenge_type === "cooperative" && challenge.target_value) {
        const total = rows("challenge_progress").filter((p) => p.challenge_id === challenge.id).reduce((s, p) => s + Number(p.delta || 0), 0);
        const pct = (total / Number(challenge.target_value)) * 100;
        for (const threshold of [25, 50, 75, 100]) {
          if (pct < threshold) continue;
          const already = rows("workout_posts").some((p) => p.post_type === "POST_CHALLENGE" && p.metadata
            && String(p.metadata.challenge_id) === String(challenge.id) && Number(p.metadata.milestone) === threshold);
          if (already) continue;
          rows("workout_posts").push({
            id: `chpost-${++uidCounter}`, author_id: null, post_type: "POST_CHALLENGE", visibility: "club",
            body: `${threshold}% of the way to ${challenge.title}`,
            metadata: { challenge_id: challenge.id, challenge_title: challenge.title, milestone: threshold, club_total: total, target_value: challenge.target_value },
            status: "active", created_at: new Date().toISOString(), published_at: new Date().toISOString(),
          });
        }
      }
    }
  }

  // COMM-308. Mirrors challenge_teams_release_captain (schema half): a
  // captain who is no longer an active (not withdrawn) participant on the
  // team they captain stops being its captain. Covers every path that can
  // change challenge_participants' team_id/status for a real client
  // session - leave (delete), pickChallengeTeam/autoAssignChallengeTeam
  // (update), coach entry status flips, and chal_reassign_team below - not
  // only the one function this ticket adds, the same "one rule, three
  // paths, one trigger" shape the schema comment describes.
  function releaseInvalidCaptains(challengeId) {
    if (!challengeId) return;
    for (const t of rows("challenge_teams").filter((x) => x.challenge_id === challengeId)) {
      if (!t.captain_id) continue;
      const stillActive = rows("challenge_participants").some((p) => p.challenge_id === challengeId && p.user_id === t.captain_id && p.team_id === t.id && p.status !== "withdrawn");
      if (!stillActive) t.captain_id = null;
    }
  }

  function chain(table) {
    let filters = [];
    let mode = "select";
    let pendingPayload = null;
    const api = {
      select() { return api; },
      eq(col, val) { filters.push((r) => r[col] === val); return api; },
      neq(col, val) { filters.push((r) => r[col] !== val); return api; },
      // COMM-229. push_subscriptions' own `where revoked_at is null` reads
      // and writes need real IS NULL semantics - a real Postgrest client
      // treats .eq(col, null) differently (it never matches), so this is
      // its own method rather than reusing eq() for it.
      is(col, val) { filters.push((r) => (val === null ? (r[col] === null || r[col] === undefined) : r[col] === val)); return api; },
      // COMM-309. Monthly club recap's member-facing read needs the real
      // Postgrest `.not(col, "is", null)` negation - "published_at IS NOT
      // NULL" - which is what actually enforces "no draft ever appears on
      // the member surface" in the mock, since (unlike the RPC stand-ins
      // above) plain `.from()` reads here carry no RLS simulation at all.
      // Only the "is" operator is implemented, the one caller in this file
      // needs; any other operator falls back to a plain inequality.
      not(col, op, val) {
        filters.push((r) => {
          if (op === "is") return val === null ? !(r[col] === null || r[col] === undefined) : r[col] !== val;
          return r[col] !== val;
        });
        return api;
      },
      gt(col, val) { filters.push((r) => r[col] > val); return api; },
      // COMM-221. Recap week browsing needs the "strictly before/after"
      // and "on or after/before" pairs a real Postgrest client has -
      // added alongside gt() rather than duplicating its shape.
      lt(col, val) { filters.push((r) => r[col] < val); return api; },
      gte(col, val) { filters.push((r) => r[col] >= val); return api; },
      lte(col, val) { filters.push((r) => r[col] <= val); return api; },
      in(col, vals) { const set = new Set(vals || []); filters.push((r) => set.has(r[col])); return api; },
      // A PostgREST logic tree: "a.gt.x,b.eq.\"y\"", nested or(...) / and(...) (the private_records
      // pull and every paged read's keyset). eq, gt, gte, lt, lte; any other tree stays a no-op.
      or(text) {
        const pred = parseLogicTree(String(text || ""));
        if (pred) filters.push((r) => pred.or(r));
        return api;
      },
      // Every call adds a sort key, as postgrest-js does (it appends to the order parameter).
      order(col, opts) { (api._order = api._order || []).push([col, !opts || opts.ascending !== false]); return api; },
      // COMM-231. Was a no-op until the members directory needed a real
      // page-size cap on a direct .from("profiles") read to test against
      // (rather than an RPC, which every other paginated surface here
      // already used and which the mock has always been able to cap
      // per-call). Verified against the full suite before this change
      // landed: nothing relied on the old no-op behavior.
      limit(n) { api._limit = n; return api; },
      insert(payload) { mode = "insert"; pendingPayload = payload; return api; },
      upsert(payload, opts) { mode = "upsert"; pendingPayload = payload; api._onConflict = opts && opts.onConflict; return api; },
      update(payload) { mode = "update"; pendingPayload = payload; return api; },
      delete() { mode = "delete"; return api; },
      maybeSingle() {
        const matched = rows(table).filter((r) => filters.every((f) => f(r)));
        return Promise.resolve({ data: matched[0] || null, error: null });
      },
      // The real @supabase/postgrest-js builder is only a thenable - it
      // defines .then() and nothing else, so app code must never chain
      // .catch()/.finally() directly on one (wrap it in Promise.resolve()
      // first, as feed_record_impressions/feed_record_interaction do).
      // This mock's own catch()/finally() below are a convenience for
      // test code, delegating to a real Promise so every Promise method
      // works - but that convenience is exactly what let pingActivity()
      // and dismissOnboardingStep() ship with a direct .catch() that threw
      // "is not a function" against the real client while every test here
      // passed. Don't take this mock's shape as a spec for what the real
      // builder supports.
      _resolve() {
        if (mode === "insert") {
          const list = Array.isArray(pendingPayload) ? pendingPayload : [pendingPayload];
          for (const p of list) rows(table).push(p);
          if (table === "profiles") ensureDefaultCircle(list);
          // COMM-201..207. See applyChallengeProgressInserts() above - the
          // one table whose direct-insert write path has a real trigger
          // behind it in production.
          if (table === "challenge_progress") applyChallengeProgressInserts(list);
          return { error: null, data: list };
        }
        if (mode === "update") {
          const matched = rows(table).filter((r) => filters.every((f) => f(r)));
          for (const r of matched) Object.assign(r, pendingPayload);
          // COMM-308. See releaseInvalidCaptains() above.
          if (table === "challenge_participants") {
            const cids = new Set(matched.map((r) => r.challenge_id));
            for (const cid of cids) releaseInvalidCaptains(cid);
          }
          return { error: null, data: matched };
        }
        if (mode === "upsert") {
          const list = Array.isArray(pendingPayload) ? pendingPayload : [pendingPayload];
          const keyCols = (api._onConflict || "id").split(",");
          for (const p of list) {
            const idx = rows(table).findIndex((r) => keyCols.every((k) => r[k] === p[k]));
            // Postgres: ON CONFLICT DO UPDATE must see the existing row through the SELECT policy, and
            // a removed post is not visible, so the write is refused (42501), not merged.
            if (idx >= 0 && table === "workout_posts" && rows(table)[idx].deleted_at) {
              return { error: { code: "42501", message: 'new row violates row-level security policy (USING expression) for table "workout_posts"' } };
            }
            if (idx >= 0) rows(table)[idx] = { ...rows(table)[idx], ...p };
            else rows(table).push(table === "workout_posts" && !p.id ? { id: "wp-" + (rows(table).length + 1), ...p } : p);
          }
          if (table === "profiles") ensureDefaultCircle(list);
          return { error: null };
        }
        if (mode === "delete") {
          const matched = rows(table).filter((r) => filters.every((f) => f(r)));
          db[table] = rows(table).filter((r) => !filters.every((f) => f(r)));
          // COMM-308. See releaseInvalidCaptains() above - a captain who
          // leaves the challenge (challenge_participants_leave_self) stops
          // captaining their old team, same as a reassignment or a
          // withdrawal.
          if (table === "challenge_participants") {
            const cids = new Set(matched.map((r) => r.challenge_id));
            for (const cid of cids) releaseInvalidCaptains(cid);
          }
          return { error: null };
        }
        let matched = rows(table).filter((r) => filters.every((f) => f(r)));
        if (api._order) {
          matched = matched.slice().sort((a, b) => {
            for (const [col, asc] of api._order) if (a[col] !== b[col]) return (a[col] > b[col] ? 1 : -1) * (asc ? 1 : -1);
            // A full tie keeps the order this mock always gave one sort key (tests rely on it).
            return api._order[0][1] ? -1 : 1;
          });
        }
        if (api._limit != null) matched = matched.slice(0, api._limit);
        // tech P1-2: PostgREST answers at most max_rows rows (supabase/config.toml: 1000), whatever
        // limit() asked for. A read that needs more has to page.
        matched = matched.slice(0, MAX_ROWS);
        return { data: matched, error: null };
      },
      then(onFulfilled, onRejected) { return Promise.resolve(api._resolve()).then(onFulfilled, onRejected); },
      catch(onRejected) { return Promise.resolve(api._resolve()).catch(onRejected); },
      finally(onFinally) { return Promise.resolve(api._resolve()).finally(onFinally);
      },
    };
    return api;
  }

  // COMM-014. A minimal Realtime surface: channel(), removeChannel() and
  // getChannels(), plus the bits of a RealtimeChannel the harness in
  // src/realtime.js actually touches (on/subscribe/unsubscribe). Enough
  // to observe that a subscription was opened, that a handler receives a
  // payload, and - the part that matters - that teardown really removed
  // the channel rather than only forgetting about it.
  const channels = [];
  function makeChannel(name) {
    const ch = {
      topic: name,
      bindings: [],
      subscribeCalls: 0,
      statusCallback: null,
      removed: false,
      on(kind, filter, cb) { ch.bindings.push({ kind, filter, cb }); return ch; },
      subscribe(cb) {
        ch.subscribeCalls++;
        ch.statusCallback = cb || null;
        // The real client answers asynchronously; a microtask keeps the
        // ordering honest without making every test await a timer.
        if (cb) queueMicrotask(() => { if (!ch.removed) cb("SUBSCRIBED", null); });
        return ch;
      },
      unsubscribe() { ch.removed = true; return Promise.resolve("ok"); },
    };
    return ch;
  }

  const mock = {
    db,
    channels,
    // Deliver one payload to every binding on a channel whose kind
    // matches, the way the server would push a postgres_changes row.
    emitRealtime(name, payload, kind = "postgres_changes") {
      const ch = channels.find((c) => c.topic === name && !c.removed);
      if (!ch) return 0;
      let delivered = 0;
      for (const b of ch.bindings) if (b.kind === kind) { delivered++; b.cb(payload); }
      return delivered;
    },
    // Drive a status callback by hand, for the reconnect and CLOSED paths.
    pushRealtimeStatus(name, status, err = null) {
      const ch = channels.find((c) => c.topic === name);
      if (ch && ch.statusCallback) ch.statusCallback(status, err);
      return !!ch;
    },
    openChannels() { return channels.filter((c) => !c.removed).map((c) => c.topic); },
    rpcCalls,
    callsTo(name) { return rpcCalls.filter((c) => c.name === name).map((c) => c.args); },
    setUser(u) { currentUser = u; },
    getUser() { return currentUser; },
    // COMM-362. gotrue-js fires the exact same SIGNED_OUT event both when a
    // caller signs out on purpose and when its own background access-token
    // refresh fails (expired/revoked refresh token) - cloud.js's
    // onAuthStateChange handler makes no distinction, by design, so this
    // reuses that one code path rather than inventing a second one. Named
    // separately from client.auth.signOut() purely so a test reads as "the
    // session died out from under the app" rather than "the user clicked
    // sign out" - the mechanics are identical on purpose.
    expireSession() {
      currentUser = null;
      queueMicrotask(() => authCb && authCb("SIGNED_OUT", null));
    },
    // Register how a given RPC name should behave: (args, ctx) => ({ data, error }).
    // ctx exposes { db, currentUser } so a handler can read/write mock
    // tables the same way the real Postgres function would.
    onRpc(name, handler) { rpcHandlers[name] = handler; },
    // Same contract for a Supabase Edge Function: (body, ctx) => ({ data, error }).
    onFunction(name, handler) { functionHandlers[name] = handler; },
    functionCalls,
    client: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: currentUser ? { user: currentUser } : null } }),
        // Real Supabase issues a new access token for the CURRENT user state; the mock's session is just the user.
        refreshSession: () => Promise.resolve({ data: { session: currentUser ? { user: currentUser } : null }, error: null }),
        signInAnonymously: () => {
          currentUser = { id: `anon-${++uidCounter}`, is_anonymous: true };
          queueMicrotask(() => authCb && authCb("SIGNED_IN", { user: currentUser }));
          return Promise.resolve({ data: {}, error: null });
        },
        updateUser: ({ email, password }) => {
          if (!currentUser) return Promise.resolve({ data: null, error: { message: "no session" } });
          if (rows("__credentials").some((c) => c.email === email)) return Promise.resolve({ data: null, error: { message: "email already registered" } });
          currentUser = { ...currentUser, is_anonymous: false, email };
          // Real Supabase persists the new credential for later sign-ins -
          // register it here too, instead of requiring every test to call
          // seedCredentials() by hand after going through the real upgrade
          // flow (that helper is for tests that want to skip straight to
          // "already has an account", not ones exercising setCredentials()
          // itself).
          rows("__credentials").push({ userId: currentUser.id, email, password });
          return Promise.resolve({ data: { user: currentUser }, error: null });
        },
        signInWithPassword: ({ email, password }) => {
          const found = rows("__credentials").find((c) => c.email === email && c.password === password);
          if (!found) return Promise.resolve({ error: { message: "invalid" } });
          currentUser = { id: found.userId, is_anonymous: false, email };
          queueMicrotask(() => authCb && authCb("SIGNED_IN", { user: currentUser }));
          return Promise.resolve({ error: null });
        },
        signOut: (opts) => {
          // scope "others" (Q-41) ends the account's other sessions; this one stays signed in, as in Supabase.
          if (opts && opts.scope === "others") { db.__othersSignedOut = (db.__othersSignedOut || 0) + 1; return Promise.resolve({ error: null }); }
          currentUser = null;
          queueMicrotask(() => authCb && authCb("SIGNED_OUT", null));
          return Promise.resolve({ error: null });
        },
        onAuthStateChange: (cb) => { authCb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      },
      from: (table) => chain(table),
      channel: (name) => { const ch = makeChannel(name); channels.push(ch); return ch; },
      removeChannel: (ch) => { if (ch) ch.removed = true; return Promise.resolve("ok"); },
      getChannels: () => channels.filter((c) => !c.removed),
      rpc: (name, args) => {
        rpcCalls.push({ name, args });
        // A registered onRpc() handler wins over every built-in, so a test
        // can make redeem_invite_code return "rate_limited" (COMM-017) or
        // make mark_recovery_verified fail (COMM-016) without the built-in
        // shortcut masking it.
        const handler = rpcHandlers[name];
        if (handler) return Promise.resolve(handler(args, { db, currentUser }));
        // The circle reads are answered only by a fixture that registers them
        // (test/helpers/circles.mjs). Everywhere else they fail like any
        // unreachable server, so a test that hands posts to the screen
        // directly (holdPosts) is not wiped by an empty page.
        if (name === "circle_feed" || name === "circle_week") return Promise.resolve({ data: null, error: { message: "not mocked in this fixture" } });
        // N2 (202609230007). The client reads club features through
        // club_features_for_caller() now, because SELECT (config) is revoked
        // from authenticated. Served from the SAME club_features fixture the 27
        // files that seed it already use, so none of them had to change: a test
        // seeds rows and the client sees them, exactly as before.
        //
        // The staff mask is modelled too, using the same rank table as
        // is_management_account above - is_staff() is rank >= coach. A test that
        // seeds a coach-task threshold and then asserts an ordinary member
        // cannot read it should be able to say that here rather than only in
        // pgTAP.
        if (name === "club_features_for_caller") {
          const callerIsStaff = rankOf(currentUser && currentUser.id) >= MOCK_ROLE_RANK.coach;
          const out = rows("club_features").map((r) => ({
            module_key: r.module_key,
            enabled: r.enabled,
            config: callerIsStaff ? (r.config || {}) : {},
          }));
          out.sort((a, b) => String(a.module_key).localeCompare(String(b.module_key)));
          return Promise.resolve({ data: out, error: null });
        }
        // COMM-110..113. A stand-in for public.feed_page() that is honest
        // about what it is: it serves fixture rows in the order the fixture
        // Post-Phase-3 fix. loadMemberRoles() used to read invite_redemptions
        // directly; that read only ever worked under real RLS for the
        // caller's own row (202608270003's own-row-only policy was never
        // widened), so it moved to member_roles(uuid[]) (202609010011), a
        // definer function returning only {user_id, role} for the requested
        // ids. This mock has no RLS to get wrong, so it can just answer from
        // the seeded table directly - the real privacy boundary (own row
        // only under RLS, any row through the function) is Postgres and is
        // asserted in pgTAP, not here; this only proves the client calls the
        // RPC with the right ids and reads the response shape it returns.
        // 202609220006. management_user_ids() - the ids THIS caller must not
        // be shown. Empty for a staff caller by construction, because the
        // staff exemption lives in hideManagementFromMember() and not at the
        // call site, exactly as it does in the schema.
        if (name === "management_user_ids") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          return Promise.resolve({
            data: rows("profiles").filter((p) => hideManagementFromMember(uid, p.id)).map((p) => p.id),
            error: null,
          });
        }
        if (name === "member_roles") {
          const ids = new Set((args && Array.isArray(args.p_ids) ? args.p_ids : []).map(String));
          const data = rows("invite_redemptions")
            .filter((r) => ids.has(String(r.user_id)))
            .map((r) => ({ user_id: r.user_id, role: r.role }));
          return Promise.resolve({ data, error: null });
        }
        // coach_new_members / coach_activity_signal_status (202609060020).
        //
        // loadCoachWelcome() used to read public.profiles directly and join
        // member_contact_log in a second query. It cannot any more: the
        // "sessions logged" figure comes from attendance_log, whose staff
        // read is admin-rank only (202609060013), so the count has to be
        // handed over by a SECURITY DEFINER function. Same reasoning as
        // member_roles above - this mock has no RLS to get wrong, so it
        // answers from the seeded tables directly, and the real boundary is
        // asserted in pgTAP rather than here.
        //
        // Derived rather than a fixed fixture so that every existing test
        // seeding `profiles` + `invite_redemptions` keeps describing the
        // club the same way it always did, and does not have to learn a new
        // table to say "this member joined three days ago".
        // Supabase Security Advisor conversion (202609080005):
        // community_streaks moved from a view to a SECURITY DEFINER
        // function. The real privacy boundary (visible_to_club,
        // in_leaderboards, show_attendance, blocks, deleted_at) is
        // Postgres and is asserted in pgTAP (0093), not here - every
        // existing test already seeds community_streaks as flat fixture
        // rows, so this answers straight from them, sorted and capped the
        // same way the real function is.
        if (name === "community_streaks") {
          const limit = Math.max(1, Math.min(Number((args && args.p_limit) != null ? args.p_limit : 50), 100));
          const data = rows("community_streaks")
            .slice()
            .sort((a, b) => Number(b.current_streak || 0) - Number(a.current_streak || 0))
            .slice(0, limit);
          return Promise.resolve({ data, error: null });
        }
        // Security hunt round 10 (202609120012). loadMyRestriction() used to
        // read public.posting_restrictions directly, filtered to the
        // caller's own unlifted rows - RLS's self-read branch was the only
        // thing stopping a direct read from also returning moderator_id/
        // lifted_by/source_report_id/lift_reason, which RLS (row-level, not
        // column-level) could never actually hide. The scoping moved
        // server-side into this definer function, which now returns only
        // the six safe columns loadMyRestriction() already asked for. Same
        // reasoning as member_roles/community_streaks above - this mock has
        // no RLS to get wrong, so it answers from the seeded table
        // directly, own-uid-only, and the real boundary is asserted in
        // pgTAP (0109), not here.
        if (name === "my_posting_restrictions") {
          const data = rows("posting_restrictions")
            .filter((r) => currentUser && r.user_id === currentUser.id && r.lifted_at == null)
            .slice()
            .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
            .slice(0, 5)
            .map((r) => ({
              id: r.id, restriction_type: r.restriction_type, expires_at: r.expires_at,
              reason: r.reason, created_at: r.created_at, lifted_at: r.lifted_at,
            }));
          return Promise.resolve({ data, error: null });
        }
        if (name === "coach_new_members") {
          const within = Math.min(Math.max(Number((args && args.p_within_days) || 14), 1), 365);
          const dayMs = 86400000;
          const contacted = rows("member_contact_log");
          const data = rows("profiles")
            .filter((p) => !p.deleted_at)
            .map((p) => {
              const red = rows("invite_redemptions").find((r) => String(r.user_id) === String(p.id));
              // The function's own coalesce(redeemed_at, created_at).
              const joinedAt = new Date(red && red.redeemed_at ? red.redeemed_at : (p.created_at || Date.now()));
              const days = Math.max(0, Math.floor((Date.now() - joinedAt.getTime()) / dayMs));
              const mine = contacted.filter((c) => String(c.user_id) === String(p.id));
              const pings = rows("activity_pings").filter((a) => String(a.user_id) === String(p.id));
              return {
                user_id: p.id,
                handle: p.handle,
                display_name: p.display_name || p.handle,
                avatar_url: p.avatar_url || null,
                joined_on: joinedAt.toISOString().slice(0, 10),
                days_since_join: days,
                sessions_logged: rows("attendance_log").filter((a) => String(a.user_id) === String(p.id)).length,
                has_opened_app: pings.length > 0,
                last_seen_on: pings.length ? pings.map((a) => a.activity_date).sort().slice(-1)[0] : null,
                contacted: mine.length > 0,
                contacted_at: mine.length ? mine.map((c) => c.contacted_at).sort().slice(-1)[0] || null : null,
                assigned_coach_id: p.assigned_coach_id || null,
              };
            })
            .filter((r) => r.days_since_join <= within)
            .sort((a, b) => (a.joined_on < b.joined_on ? 1 : a.joined_on > b.joined_on ? -1 : 0));
          return Promise.resolve({ data, error: null });
        }
        if (name === "coach_activity_signal_status") {
          const live = rows("profiles").filter((p) => !p.deleted_at);
          const withPing = live.filter((p) => rows("activity_pings").some((a) => String(a.user_id) === String(p.id)));
          const withSession = live.filter((p) => rows("attendance_log").some((a) => String(a.user_id) === String(p.id)));
          return Promise.resolve({
            data: [{
              members_total: live.length,
              members_with_app_activity: withPing.length,
              members_with_logged_sessions: withSession.length,
              last_app_activity_on: null,
              last_logged_session_on: null,
            }],
            error: null,
          });
        }
        // 202609080002's two board reads, served from a `club_wod_board_rows`
        // fixture in the exact club_wod_board_json shape the migration
        // documents - the same "serve the fixture, do not re-implement the
        // function" choice feed_page_rows below makes, and for the same
        // reason: the interesting behaviour here is the SERVER's (the
        // visible_to_club / show_workout_results split on each row, the
        // attached_at ordering, the viewer block) and it is asserted in
        // pgTAP. What a client test can prove is that the client reads the
        // shape it is handed, which is all this stands in for.
        if (name === "club_wod_boards") {
          // club_wod_boards() with no arguments means TODAY, and it excludes
          // cancelled sessions - both are properties of the real function
          // the client depends on, so the stand-in keeps them.
          const today = new Date().toISOString().slice(0, 10);
          const from = (args && args.p_from) || today;
          const to = (args && args.p_to) || from;
          const data = rows("club_wod_board_rows")
            .filter((b) => b && !b.cancelled_at && String(b.session_date) >= String(from) && String(b.session_date) <= String(to));
          return Promise.resolve({ data, error: null });
        }
        if (name === "club_wod_board") {
          const b = rows("club_wod_board_rows").find((x) => x && x.session_id === (args && args.p_session_id));
          // The real function raises 'session not found' rather than
          // returning null for an unknown id.
          return Promise.resolve(b ? { data: b, error: null } : { data: null, error: { message: "session not found" } });
        }
        if (name === "feed_page") {
          const all = rows("feed_page_rows").length ? rows("feed_page_rows") : rows("community_feed");
          const scope = (args && args.p_scope) || "for_you";
          const limit = Math.min(Math.max(Number((args && args.p_limit) || 20), 1), 40);
          const following = new Set(rows("follows").filter((f) => currentUser && f.follower_id === currentUser.id).map((f) => f.followed_id));
          const hidden = new Set(rows("hidden_posts").filter((h) => currentUser && h.user_id === currentUser.id).map((h) => h.post_id));
          const inScope = (r) => {
            if (hidden.has(r.id)) return false;
            if (scope === "following") return following.has(r.author_id);
            if (scope === "achievements") return ["POST_PR", "POST_ACHIEVEMENT", "POST_ATTENDANCE_MILESTONE"].includes(r.post_type);
            if (scope === "coach") return ["POST_COACH", "POST_ANNOUNCEMENT"].includes(r.post_type);
            if (scope === "my_classes") return false; // COMM-P01, parked server-side too
            return true;
          };
          const pool = all.filter(inScope);
          let start = 0;
          if (args && args.p_cursor) {
            try {
              // btoa/atob, not Buffer. This exact source is injected into a
              // REAL Chromium page by scripts/browser-check/lib/mockCloud.mjs,
              // where Buffer does not exist - so the instant a scenario paged
              // past the feed's first 20 items the mock threw
              // "ReferenceError: Buffer is not defined". No browser scenario
              // currently exercises feed-load-more, which is consistent with
              // that: it would have hit this immediately. Live bug hunt, fresh
              // round 3 (2026-09-15) - a harness defect that silently made a
              // whole area untestable in the browser rather than failing
              // loudly in one place.
              const tok = JSON.parse(decodeURIComponent(escape(atob(String(args.p_cursor)))));
              // Same property the real cursor has: the boundary is a row
              // identity, not an offset, so a row inserted at the top while
              // paginating cannot shift a later page.
              const at = pool.findIndex((r) => String(r.id) === String(tok.i));
              start = at < 0 ? pool.length : at + 1;
            } catch (e) { start = 0; }
          }
          const page = pool.slice(start, start + limit);
          const more = start + limit < pool.length;
          const next = more && page.length
            ? btoa(unescape(encodeURIComponent(JSON.stringify({ a: tokenAnchor(), i: page[page.length - 1].id }))))
            : null;
          return Promise.resolve({ data: page.map((r) => ({ ...r, next_cursor: next })), error: null });
        }
        if (name === "club_summary") {
          const club = rows("clubs")[0] || null;
          if (!club) return Promise.resolve({ data: null, error: null });
          return Promise.resolve({
            data: {
              name: club.name || "",
              image_url: club.image_url || null,
              member_count: rows("profiles").filter((p) => !p.deleted_at).length,
              active_challenge: club.active_challenge || null,
              unread_notifications: rows("notifications").filter((n) => currentUser && n.user_id === currentUser.id && !n.read_at).length,
            },
            error: null,
          });
        }
        // COMM-003 telemetry. The real functions are definer-side; these
        // record what the client actually sent, including the de-dupe the
        // unique (user_id, feed_session_id, post_id) gives for free.
        if (name === "feed_record_impressions") {
          const payload = (args && args.p_rows) || [];
          if (payload.length > 50) return Promise.resolve({ data: null, error: { message: "at most 50 impressions per call" } });
          for (const r of payload) {
            if (!r || !r.post_id || !r.feed_session_id) continue;
            const dupe = rows("feed_impressions").some((x) => x.user_id === (currentUser && currentUser.id) && x.feed_session_id === r.feed_session_id && x.post_id === r.post_id);
            if (dupe) continue;
            rows("feed_impressions").push({ user_id: currentUser && currentUser.id, post_id: r.post_id, position: r.position, feed_session_id: r.feed_session_id, shown_at: r.shown_at, opened: false, engaged: false });
          }
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "feed_record_interaction") {
          const kind = args && args.p_kind;
          const postId = args && args.p_post_id;
          // 202609060010 (bug fix: the opened/engaged back-stamp used to fan
          // out across every impression that member ever had for the post,
          // instead of just the one from the session the interaction
          // actually happened in). p_feed_session_id is a required
          // parameter server-side, no default - PostgREST refuses to
          // resolve a call missing it, so a mock caller omitting it entirely
          // is a real bug in the caller, not something to paper over here.
          if (!("p_feed_session_id" in (args || {}))) {
            return Promise.resolve({ data: null, error: { message: "PGRST202: could not find the function" } });
          }
          const sessionId = args.p_feed_session_id;
          if (!["open", "react", "comment", "share", "hide", "save", "profile_open"].includes(kind)) {
            return Promise.resolve({ data: null, error: { message: `unknown interaction kind ${kind}` } });
          }
          rows("feed_interactions").push({ user_id: currentUser && currentUser.id, post_id: postId, kind });
          // A null session id (server: no exception, just no row to match)
          // skips the update entirely rather than falling back to every
          // session, which is exactly the bug this migration fixed.
          if (sessionId != null) {
            for (const imp of rows("feed_impressions")) {
              if (imp.user_id !== (currentUser && currentUser.id) || imp.post_id !== postId || imp.feed_session_id !== sessionId) continue;
              if (kind === "open") imp.opened = true;
              if (["react", "comment", "share", "save"].includes(kind)) imp.engaged = true;
            }
          }
          return Promise.resolve({ data: null, error: null });
        }
        // THE SHARED JOIN CODE. Absent from this mock until 2026-09-16, which
        // meant the one path every member's access depends on - an admin
        // pressing "יצירת קוד" - had no end-to-end coverage at all. The gap
        // surfaced the way gaps like this always do: the owner could not find
        // the screen, and the harness could not tell him whether it worked.
        //
        // Mirrors admin_invite_code_create()'s real contract: member or coach
        // only (an invite may never hand out an elevated tier), the plaintext
        // returned EXACTLY ONCE at creation and never stored - the table keeps
        // only code_hash - and use_count starting at zero.
        if (name === "admin_invite_code_create") {
          const role = (args && args.p_role) || "member";
          if (!["member", "coach"].includes(role)) {
            return Promise.resolve({ data: null, error: { message: "invalid role" } });
          }
          const code = "mockcode" + String(rows("invite_codes").length + 1).padStart(40, "0");
          const row = {
            id: "ic-" + (rows("invite_codes").length + 1),
            role,
            active: true,
            max_uses: (args && args.p_max_uses) || 100,
            use_count: 0,
            expires_at: (args && args.p_expires_at) || null,
            revoked_at: null,
            created_at: new Date().toISOString(),
          };
          rows("invite_codes").push(row);
          return Promise.resolve({ data: Object.assign({ code }, row), error: null });
        }
        if (name === "admin_invite_code_list") {
          return Promise.resolve({ data: rows("invite_codes").slice(), error: null });
        }
        if (name === "admin_invite_code_set_active") {
          const row = rows("invite_codes").find((c) => c.id === (args && args.p_code_id));
          if (row) row.active = !!(args && args.p_active);
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "redeem_invite_code") {
          const redeemedAt = new Date().toISOString();
          rows("invite_redemptions").push({ user_id: currentUser.id, invite_id: "inv-1", role: "member", redeemed_at: redeemedAt });
          // Fresh-eyes audit: this mock used to only write invite_redemptions,
          // so any mock-driven session (a browser-check scenario, a manual
          // Playwright pass against installMockCloud) could never find a
          // POST_NEW_MEMBER post - even though the real producer trigger
          // (202608290014_new_member_post.sql, pgTAP-verified) has existed
          // and worked in real Postgres since before this comment was
          // written. A coach-persona review reported "Welcome" as dead on
          // arrival on exactly this gap. Mirrors post_new_member_on_join()'s
          // own logic: one post per member ever, name omitted (not a
          // placeholder) when no profile exists yet at redemption time.
          const wp = rows("workout_posts");
          if (!wp.some((p) => p.post_type === "POST_NEW_MEMBER" && p.metadata && p.metadata.member_id === currentUser.id)) {
            const prof = rows("profiles").find((p) => p.id === currentUser.id);
            const name = prof ? (prof.display_name || prof.handle) : null;
            wp.push({
              id: `new-member-${++uidCounter}`, author_id: null, post_type: "POST_NEW_MEMBER", visibility: "club",
              body: `${name || "חבר/ה חדש/ה"} הצטרפ/ה למועדון`,
              metadata: name ? { member_id: currentUser.id, joined_on: redeemedAt, member_name: name } : { member_id: currentUser.id, joined_on: redeemedAt },
              status: "active", published_at: redeemedAt, created_at: redeemedAt,
            });
          }
          return Promise.resolve({ data: "member", error: null });
        }
        // COMM-016. The real RPC refuses unless Auth confirms a real email
        // plus password; the mock stamps whenever the current user has a
        // registered credential pair, which is the same precondition the
        // app enforces before it ever calls this.
        // COMM-120..125 engagement cluster. In-memory stand-ins for the
        // definer functions so an engagement test does not have to re-register
        // each one. A test-supplied onRpc() still wins over all of these.
        if (name === "toggle_reaction") {
          const pid = args && args.p_post_id;
          const uid = currentUser && currentUser.id;
          const rs = rows("reactions");
          const idx = rs.findIndex((r) => r.post_id === pid && r.user_id === uid && (r.kind || "cheer") === "cheer");
          if (idx >= 0) { rs.splice(idx, 1); return Promise.resolve({ data: false, error: null }); }
          rs.push({ post_id: pid, user_id: uid, kind: "cheer", created_at: new Date().toISOString() });
          return Promise.resolve({ data: true, error: null });
        }
        if (name === "add_post_comment") {
          const pid = args && args.p_post_id;
          const parent = (args && args.p_parent_comment_id) || null;
          const body = String((args && args.p_body) || "").slice(0, 1000);
          const cs = rows("post_comments");
          if (parent) {
            const p = cs.find((c) => c.id === parent);
            if (!p) return Promise.resolve({ data: null, error: { message: "parent comment not found" } });
            if (p.post_id !== pid) return Promise.resolve({ data: null, error: { message: "parent comment is on another post" } });
            if (p.parent_comment_id) return Promise.resolve({ data: null, error: { message: "reply depth is capped at 2" } });
          }
          const id = `c-${++uidCounter}`;
          cs.push({ id, post_id: pid, author_id: currentUser && currentUser.id, body, parent_comment_id: parent, created_at: new Date().toISOString(), edited_at: null, deleted_at: null, status: "active" });
          // Bug fix (real regression: the client used to call the 3-arg
          // overload, so this was never exercised at all). Mirrors
          // 202608280021's own shape closely enough for a client test: cap
          // at 10, drop the caller's own id, write one comment_mentions row
          // per remaining target. Real per-target allow_mentions/block
          // filtering already happened client-side in
          // resolveCommentMentions() before this call, so the mock does not
          // re-derive it.
          const mentions = Array.isArray(args && args.p_mentions) ? args.p_mentions : [];
          if (mentions.length > 10) return Promise.resolve({ data: null, error: { message: "at most 10 mentions per comment" } });
          const targets = [...new Set(mentions)].filter((t) => t && t !== (currentUser && currentUser.id));
          const cm = rows("comment_mentions");
          for (const target of targets) cm.push({ comment_id: id, mentioned_user_id: target });
          return Promise.resolve({ data: id, error: null });
        }
        // Security hunt round 2 (202609110002). congratulateCelebrateItem()
        // (cloud.js) now calls this instead of add_post_comment/post_create
        // directly - the real RPC claims a unique (coach, kind, target
        // member, occurred_at) row before writing anything, so a mock that
        // just delegated straight to add_post_comment/post_create would
        // silently drop the one behaviour every "congratulate twice"
        // test in community-coach-tools.test.mjs exists to check.
        if (name === "coach_congratulate") {
          if (!currentUser) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const kind = args && args.p_kind;
          const targetUserId = args && args.p_target_user_id;
          const occurredAt = args && args.p_occurred_at;
          if (!kind || !targetUserId || !occurredAt) return Promise.resolve({ data: null, error: { message: "invalid item" } });
          const claims = rows("coach_congratulations");
          const already = claims.some((c) => c.coach_id === currentUser.id && c.kind === kind && c.target_user_id === targetUserId && c.occurred_at === occurredAt);
          if (already) return Promise.resolve({ data: null, error: null });
          claims.push({ coach_id: currentUser.id, kind, target_user_id: targetUserId, occurred_at: occurredAt });
          const postId = args && args.p_post_id;
          const body = (args && args.p_body) || "";
          if (postId) {
            const id = `c-${++uidCounter}`;
            rows("post_comments").push({ id, post_id: postId, author_id: currentUser.id, body, parent_comment_id: (args && args.p_parent_comment_id) || null, created_at: new Date().toISOString(), edited_at: null, deleted_at: null, status: "active" });
            return Promise.resolve({ data: id, error: null });
          }
          const id = `coachpost-${++uidCounter}`;
          rows("workout_posts").push({ id, author_id: currentUser.id, post_type: "POST_COACH", body, visibility: "club", metadata: {}, status: "active", created_at: new Date().toISOString() });
          return Promise.resolve({ data: id, error: null });
        }
        // Bug fix: deleteComment() used to hard-DELETE the row directly;
        // now it calls this real soft-delete RPC
        // (202608280021_comment_mentions_and_self_delete.sql), which keeps
        // the row (and any reply's parent_comment_id) intact.
        if (name === "comment_delete") {
          const c = rows("post_comments").find((x) => x.id === (args && args.p_comment_id));
          if (!c) return Promise.resolve({ data: null, error: { message: "comment not found" } });
          if (c.author_id !== (currentUser && currentUser.id)) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          if (c.deleted_at || c.status !== "active") return Promise.resolve({ data: null, error: null });
          c.status = "removed";
          c.deleted_at = new Date().toISOString();
          c.deleted_by = currentUser && currentUser.id;
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "comment_edit") {
          const c = rows("post_comments").find((x) => x.id === (args && args.p_comment_id));
          if (!c) return Promise.resolve({ data: null, error: { message: "comment not found" } });
          if (c.author_id !== (currentUser && currentUser.id)) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const body = String((args && args.p_body) || "").slice(0, 1000);
          if (!body.trim()) return Promise.resolve({ data: null, error: { message: "comment body required" } });
          c.body = body;
          c.edited_at = new Date().toISOString();
          return Promise.resolve({ data: null, error: null });
        }
        // COMM-213..217. A faithful stand-in for public.event_rsvp()
        // (202608280010): capacity and deadline are enforced here exactly
        // as the real enforce_event_capacity() trigger enforces them - the
        // going count excludes the row being written (so a going->going
        // update on a full event stays idempotent, per COMM-214), and
        // deadline/capacity are both real-time checks against the mock's
        // clock, not a precomputed flag. This is a built-in (not a
        // per-test onRpc(), unlike post_create) because the capacity race
        // and deadline enforcement tests need the real branching logic,
        // not a canned response.
        if (name === "event_rsvp") {
          if (!currentUser) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const eventId = args && args.p_event_id;
          const response = args && args.p_response;
          if (!["going", "interested", "not_going"].includes(response)) {
            return Promise.resolve({ data: null, error: { message: `unknown rsvp response ${response}` } });
          }
          const event = rows("events").find((e) => e.id === eventId);
          if (!event || event.status !== "published") {
            return Promise.resolve({ data: null, error: { message: "event not open for rsvp" } });
          }
          if (response === "going") {
            if (event.registration_deadline && new Date() > new Date(event.registration_deadline)) {
              return Promise.resolve({ data: null, error: { message: "registration_closed" } });
            }
            if (event.capacity != null) {
              const going = rows("event_attendees").filter((a) => a.event_id === eventId && a.response === "going" && a.user_id !== currentUser.id).length;
              if (going >= event.capacity) return Promise.resolve({ data: null, error: { message: "event_full" } });
            }
          }
          const existing = rows("event_attendees").find((a) => a.event_id === eventId && a.user_id === currentUser.id);
          if (existing) { existing.response = response; existing.registered_at = new Date().toISOString(); }
          else rows("event_attendees").push({ event_id: eventId, user_id: currentUser.id, response, registered_at: new Date().toISOString() });
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "can_view_profile_field") {
          const target = args && args.p_target;
          const field = args && args.p_field;
          const me = currentUser && currentUser.id;
          if (!target || target === me) return Promise.resolve({ data: true, error: null });
          const blocked = rows("blocks").some((b) => (b.blocker_id === me && b.blocked_id === target) || (b.blocker_id === target && b.blocked_id === me));
          if (blocked) return Promise.resolve({ data: false, error: null });
          const prof = rows("profiles").find((p) => p.id === target);
          if (prof && field in prof && prof[field] === false) return Promise.resolve({ data: false, error: null });
          return Promise.resolve({ data: true, error: null });
        }
        // COMM-130. Client-trust claim path for non-attendance milestones.
        // Honours enabled + non-attendance + client_claimable when
        // achievement_definitions is seeded; accepts any code as a
        // non-repeatable unlock when it is not, so a test can skip seeding.
        if (name === "ach_claim") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "auth required" } });
          const codes = Array.isArray(args && args.p_codes) ? args.p_codes.map(String) : [];
          if (codes.length > 50) return Promise.resolve({ data: null, error: { message: "at most 50 codes per call" } });
          const defs = rows("achievement_definitions");
          const ma = rows("member_achievements");
          const out = [];
          for (const code of codes) {
            const def = defs.length ? defs.find((d) => d.code === code) : null;
            if (defs.length) {
              if (!def || def.enabled === false) continue;
              if (def.trigger_type === "ATTENDANCE_RECORDED") continue;
              if (!(def.config && def.config.client_claimable === true)) continue;
            }
            const repeatable = def ? !!def.repeatable : false;
            if (!repeatable && ma.some((r) => r.user_id === uid && r.code === code)) continue;
            const id = `ma-${++uidCounter}`;
            const visibility = (def && def.visibility) || "club";
            // Security hunt round 6 (202609120001): member_achievements.verified
            // is now computed server-side (member_achievements_verified_trg),
            // true only for an ATTENDANCE_RECORDED-triggered or
            // metric:tenure_days definition - mirrored here so a node test
            // exercising ach_claim()->ach_share() sees the same refusal a real
            // client would. Unseeded (defs.length === 0) calls default to
            // verified, matching this mock's existing "skip seeding" shortcut.
            const verified = !defs.length || !def
              ? true
              : def.trigger_type === "ATTENDANCE_RECORDED" || (def.config && def.config.metric === "tenure_days");
            ma.push({ id, user_id: uid, achievement_id: def ? def.id : null, code, visibility, verified, shared_at: null, unlocked_at: new Date().toISOString(), repeatable, achievement_definitions: { code, name: def ? def.name : code, icon: def ? def.icon : null } });
            out.push({ code, member_achievement_id: id, visibility });
          }
          return Promise.resolve({ data: out, error: null });
        }
        if (name === "ach_share") {
          const uid = currentUser && currentUser.id;
          const rec = rows("member_achievements").find((r) => r.id === (args && args.member_achievement_id));
          if (!rec) return Promise.resolve({ data: null, error: { message: "achievement not found" } });
          if (rec.user_id !== uid) return Promise.resolve({ data: null, error: { message: "not the owner" } });
          if (rec.visibility === "only_me") return Promise.resolve({ data: null, error: { message: "private achievement" } });
          // Security hunt round 6 (202609120001).
          if (rec.verified === false) return Promise.resolve({ data: null, error: { message: "achievement not verified" } });
          rec.shared_at = new Date().toISOString();
          const id = `ach-post-${++uidCounter}`;
          rows("workout_posts").push({ id, author_id: uid, post_type: "POST_ACHIEVEMENT", source_type: "achievement", source_id: rec.achievement_id, created_at: rec.shared_at });
          return Promise.resolve({ data: id, error: null });
        }
        // COMM-140..144. The three notification RPCs. Notification rows
        // are created only server-side (the table has no insert grant), so
        // a test seeds `notifications` directly; these read and mark-read
        // the caller's own rows the way the shipped functions do.
        if (name === "notif_list") {
          const uid = currentUser && currentUser.id;
          const limit = Math.min(Math.max(Number((args && args.p_limit) || 20), 1), 40);
          let list = rows("notifications").filter((n) => n.user_id === uid);
          list = list.slice().sort((a, b) => (a.created_at > b.created_at ? -1 : a.created_at < b.created_at ? 1 : 0));
          if (args && args.p_cursor) list = list.filter((n) => n.created_at < args.p_cursor);
          return Promise.resolve({ data: list.slice(0, limit), error: null });
        }
        if (name === "notif_mark_read") {
          const uid = currentUser && currentUser.id;
          const ids = (args && args.p_ids) || [];
          if (ids.length > 100) return Promise.resolve({ data: null, error: { message: "at most 100 ids per call" } });
          const stamp = new Date().toISOString();
          for (const n of rows("notifications")) {
            if (n.user_id === uid && ids.indexOf(n.id) >= 0 && !n.read_at) n.read_at = stamp;
          }
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "notif_unread_count") {
          const uid = currentUser && currentUser.id;
          return Promise.resolve({ data: rows("notifications").filter((n) => n.user_id === uid && !n.read_at).length, error: null });
        }
        // COMM-150..156 admin-moderation cluster. In-memory stand-ins for
        // the trusted functions the client calls. A test-supplied onRpc()
        // still wins over every one of these.
        //
        // The role -> permission mapping mirrors migration 202608280001.
        // owner short-circuits to every permission the same way has_perm()
        // does server-side.
        if (name === "my_permissions") {
          const role = roleOf(currentUser && currentUser.id);
          return Promise.resolve({ data: role ? (MOCK_ROLE_PERMS[role] || []).slice() : [], error: null });
        }
        if (name === "report") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const tt = args && args.p_target_type;
          const tid = args && args.p_target_id;
          const reason = args && args.p_reason;
          if (!["post", "comment"].includes(tt)) return Promise.resolve({ data: null, error: { message: "unknown target type" } });
          if (!["harassment", "spam", "inappropriate", "privacy", "unsafe_advice", "other"].includes(reason)) {
            return Promise.resolve({ data: null, error: { message: "unknown reason" } });
          }
          const rs = rows("reports");
          const existing = rs.find((r) => r.reporter_id === uid && r.target_type === tt && r.target_id === tid);
          if (existing) {
            // Duplicate by the same reporter collapses - reason/note refresh,
            // reporter_count does not move. Live bug hunt round 4
            // (202609110001, mirrored here from the real report() SQL): a
            // genuinely different resubmission (reason or note actually
            // changed) reopens an already-closed report, clearing the prior
            // review - an exact repeat of the identical complaint does not.
            const newNote = String((args && args.p_note) || "").slice(0, 500);
            const changed = existing.reason !== reason || existing.note !== newNote;
            if (existing.status !== "open" && changed) {
              existing.status = "open";
              existing.reviewed_by = null;
              existing.reviewed_at = null;
              existing.review_note = "";
            }
            existing.reason = reason;
            existing.note = newNote;
            return Promise.resolve({ data: null, error: null });
          }
          rs.push({
            id: `rep-${++uidCounter}`, reporter_id: uid, target_type: tt, target_id: tid,
            reason, note: String((args && args.p_note) || "").slice(0, 500),
            status: "open", created_at: new Date().toISOString(),
          });
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "mod_queue") {
          const uid = currentUser && currentUser.id;
          const prof = rows("profiles").find((p) => p.id === uid);
          const red = rows("invite_redemptions").find((r) => r.user_id === uid);
          const role = (prof && prof.is_admin) ? "admin" : (red && red.role) || null;
          const canModerate = ["coach", "head_coach", "admin", "owner"].includes(role);
          if (!canModerate) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const status = (args && args.p_status) || "open";
          const limit = Math.min(Number((args && args.p_limit) || 50), 50);
          // Group the raw report rows by target, the way the real function
          // returns one queue row per reported item.
          const byTarget = {};
          for (const r of rows("reports")) {
            const key = `${r.target_type}:${r.target_id}`;
            if (!byTarget[key]) byTarget[key] = { rows: [], reporters: new Set() };
            byTarget[key].rows.push(r);
            byTarget[key].reporters.add(r.reporter_id);
          }
          let items = Object.keys(byTarget).map((key) => {
            const g = byTarget[key];
            const first = g.rows[0];
            const content = first.target_type === "post"
              ? rows("workout_posts").find((p) => p.id === first.target_id)
              : rows("post_comments").find((c) => c.id === first.target_id);
            const authorId = content && (content.author_id);
            const authorProf = rows("profiles").find((p) => p.id === authorId);
            const qStatus = g.rows.some((x) => x.status === "open") ? "open"
              : g.rows.some((x) => x.status === "reviewing") ? "reviewing"
              : g.rows.some((x) => x.status === "dismissed") ? "dismissed" : "action_taken";
            return {
              report_id: first.id,
              target_type: first.target_type,
              target_id: first.target_id,
              content_excerpt: content ? (content.body || content.title || "") : "",
              content_author_id: authorId || null,
              content_author_name: authorProf ? (authorProf.display_name || "@" + authorProf.handle) : null,
              reporter_count: g.reporters.size,
              reasons: Array.from(new Set(g.rows.map((x) => x.reason))),
              latest_reason: g.rows[g.rows.length - 1].reason,
              note: g.rows.map((x) => x.note).filter(Boolean).slice(-1)[0] || "",
              status: qStatus,
              created_at: first.created_at,
              reporters: Array.from(g.reporters).map((id) => {
                const rp = rows("profiles").find((p) => p.id === id);
                return { id, name: rp ? (rp.display_name || "@" + rp.handle) : id };
              }),
            };
          });
          if (status !== "all") items = items.filter((it) => it.status === status);
          items.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
          return Promise.resolve({ data: items.slice(0, limit), error: null });
        }
        // The other half of the moderation pair. mod_review can CREATE a
        // posting restriction, so a mock without a lift path could only ever
        // prove a member gets silenced, never that they can be let back in.
        if (name === "mod_lift_restriction") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const row = rows("posting_restrictions").find((r) => r.id === args.p_restriction_id);
          if (!row) return Promise.resolve({ data: null, error: { message: "restriction not found" } });
          row.lifted_at = new Date().toISOString();
          row.lifted_by = uid;
          row.lift_reason = args.p_reason || "";
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "mod_review") {
          const uid = currentUser && currentUser.id;
          const prof = rows("profiles").find((p) => p.id === uid);
          const red = rows("invite_redemptions").find((r) => r.user_id === uid);
          const role = (prof && prof.is_admin) ? "admin" : (red && red.role) || null;
          if (!["coach", "head_coach", "admin", "owner"].includes(role)) {
            return Promise.resolve({ data: null, error: { message: "not authorized" } });
          }
          const decision = args && args.p_decision;
          if (!["remove", "warn", "restrict_temp", "restrict_permanent", "dismiss"].includes(decision)) {
            return Promise.resolve({ data: null, error: { message: "unknown decision" } });
          }
          const report = rows("reports").find((r) => r.id === (args && args.p_report_id));
          if (!report) return Promise.resolve({ data: null, error: { message: "report not found" } });
          const before = { status: report.status };
          // browser-check audit (dialog-back-button.mjs / mock-vs-real
          // cross-check): the REAL public.mod_review() (see the migration)
          // updates every row in `reports` matching this target_type +
          // target_id, not only the one p_report_id it was called with -
          // "Applies one decision to the WHOLE group of reports on the
          // target", per that function's own comment (COMM-152/153). This
          // mock used to close ONLY the single row found above, so a target
          // reported by two different members would leave the SECOND
          // reporter's row stuck at 'open' forever after review - exactly
          // the class of bug a mock-driven test can't catch because the
          // mock silently diverges from the real trigger it stands in for.
          // The group is resolved before deciding on `report` again below,
          // since report_review's own audit row still keys off the
          // ORIGINALLY passed p_report_id, matching log_admin_action's own
          // call in the real function.
          const reportGroup = rows("reports").filter(
            (r) => r.target_type === report.target_type && r.target_id === report.target_id
          );
          // Content removal.
          if (decision === "remove") {
            if (report.target_type === "post") {
              const p = rows("workout_posts").find((x) => x.id === report.target_id);
              if (p) { p.status = "removed"; p.deleted_at = new Date().toISOString(); }
              rows("admin_actions").push(auditRow(uid, "content_delete", "post", report.target_id, null, { via: "mod_review" }));
            } else {
              const c = rows("post_comments").find((x) => x.id === report.target_id);
              if (c) { c.status = "removed"; c.deleted_at = new Date().toISOString(); }
              rows("admin_actions").push(auditRow(uid, "content_delete", "comment", report.target_id, null, { via: "comment_moderate" }));
            }
          }
          // Posting restriction.
          if (decision === "restrict_temp" || decision === "restrict_permanent") {
            const content = report.target_type === "post"
              ? rows("workout_posts").find((x) => x.id === report.target_id)
              : rows("post_comments").find((x) => x.id === report.target_id);
            const targetUser = content && content.author_id;
            rows("posting_restrictions").push({
              id: `pr-${++uidCounter}`, user_id: targetUser,
              restriction_type: decision === "restrict_temp" ? "temporary" : "permanent",
              expires_at: decision === "restrict_temp" ? (args && args.p_expires_at) || null : null,
              reason: String((args && args.p_note) || "").slice(0, 500),
              moderator_id: uid, source_report_id: report.id, created_at: new Date().toISOString(), lifted_at: null,
            });
            rows("admin_actions").push(auditRow(uid, "member_restrict", "member", targetUser, null, { decision }));
          }
          // Every decision records the trusted transition and one audit row.
          // Applied to the WHOLE group (see reportGroup's own comment above),
          // not just `report` - the fix for the single-row bug this comment
          // documents.
          const newStatus = decision === "dismiss" ? "dismissed" : "action_taken";
          const reviewedAt = new Date().toISOString();
          const reviewNote = String((args && args.p_note) || "").slice(0, 500);
          for (const r of reportGroup) {
            r.status = newStatus;
            r.reviewed_by = uid;
            r.reviewed_at = reviewedAt;
            r.review_note = reviewNote;
          }
          rows("admin_actions").push(auditRow(uid, "report_review", "report", report.id, before, { status: newStatus, decision }));
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "pin_set") {
          const uid = currentUser && currentUser.id;
          if (!permHas(uid, "community.content.pin")) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const tt = args && args.p_target_type;
          const tid = args && args.p_target_id;
          if (!["announcement", "challenge", "event", "post"].includes(tt)) {
            return Promise.resolve({ data: null, error: { message: "unknown pin target type" } });
          }
          const ps = rows("pins");
          if (ps.some((p) => p.target_type === tt && p.target_id === tid)) return Promise.resolve({ data: null, error: null });
          const used = new Set(ps.map((p) => p.slot));
          let slot = null;
          for (let s = 0; s <= 2; s++) if (!used.has(s)) { slot = s; break; }
          if (slot === null) return Promise.resolve({ data: null, error: { message: "pin_limit_reached" } });
          ps.push({ id: `pin-${++uidCounter}`, target_type: tt, target_id: tid, slot, note: String((args && args.p_note) || "").slice(0, 200), pinned_by: uid, created_at: new Date().toISOString() });
          rows("admin_actions").push(auditRow(uid, "content_pin", tt, tid, null, { slot }));
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "pin_clear") {
          const uid = currentUser && currentUser.id;
          if (!permHas(uid, "community.content.pin")) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const tt = args && args.p_target_type;
          const tid = args && args.p_target_id;
          const ps = rows("pins");
          const idx = ps.findIndex((p) => p.target_type === tt && p.target_id === tid);
          if (idx < 0) return Promise.resolve({ data: null, error: null });
          const [removed] = ps.splice(idx, 1);
          rows("admin_actions").push(auditRow(uid, "content_unpin", tt, tid, { slot: removed.slot }, null));
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "admin_actions_page") {
          const uid = currentUser && currentUser.id;
          if (!permHas(uid, "community.analytics.view")) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const limit = Math.min(Math.max(Number((args && args.p_limit) || 25), 1), 100);
          const filters = (args && args.p_filters) || {};
          let list = rows("admin_actions").slice().sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
          if (args && args.p_cursor) list = list.filter((a) => a.created_at < args.p_cursor);
          if (filters.action_type) list = list.filter((a) => a.action_type === filters.action_type);
          if (filters.admin_id) list = list.filter((a) => a.admin_id === filters.admin_id);
          return Promise.resolve({ data: list.slice(0, limit), error: null });
        }
        if (name === "admin_grant_coach") {
          const uid = currentUser && currentUser.id;
          const prof = rows("profiles").find((p) => p.id === uid);
          if (!prof || !prof.is_admin) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const role = (args && args.p_role) || "coach";
          const target = args && args.p_user_id;
          const red = rows("invite_redemptions").find((r) => r.user_id === target);
          const before = red ? { role: red.role } : null;
          if (red) red.role = role; else rows("invite_redemptions").push({ user_id: target, invite_id: "inv-x", role, redeemed_at: new Date().toISOString() });
          rows("admin_actions").push(auditRow(uid, "role_change", "member", target, before, { role }));
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "admin_revoke_coach") {
          const uid = currentUser && currentUser.id;
          const prof = rows("profiles").find((p) => p.id === uid);
          if (!prof || !prof.is_admin) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const target = args && args.p_user_id;
          const red = rows("invite_redemptions").find((r) => r.user_id === target);
          const before = red ? { role: red.role } : null;
          if (red) red.role = "member";
          rows("admin_actions").push(auditRow(uid, "role_change", "member", target, before, { role: "member" }));
          return Promise.resolve({ data: null, error: null });
        }
        // COMM-201..207. chal_progress(challenge_id) - the one read shape
        // every challenge_type shares (202608290003). Mirrors the real
        // function's null-vs-zero rule: a field that does not apply to this
        // challenge_type is left null/undefined, never zeroed.
        if (name === "chal_progress") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const cid = args && args.challenge_id;
          const challenge = rows("challenges").find((c) => c.id === cid);
          if (!challenge) return Promise.resolve({ data: null, error: { message: "challenge not found" } });
          if (challenge.status === "draft" && challenge.created_by !== uid && !permHas(uid, "community.challenge.create")) {
            return Promise.resolve({ data: null, error: { message: "challenge not found" } });
          }
          const result = {
            challenge_id: challenge.id, challenge_type: challenge.challenge_type, title: challenge.title,
            ends_at: challenge.end_at, target_value: challenge.target_value != null ? challenge.target_value : null,
            my_progress: null, my_status: null, participant_count: 0,
            club_total: null, team_totals: null, leaderboard: null,
          };
          const myP = rows("challenge_participants").find((p) => p.challenge_id === cid && p.user_id === uid);
          if (myP) { result.my_progress = myP.progress_value; result.my_status = myP.status; }
          result.participant_count = rows("challenge_participants").filter((p) => p.challenge_id === cid && p.status !== "withdrawn").length;
          if (challenge.challenge_type === "cooperative") {
            result.club_total = rows("challenge_progress").filter((p) => p.challenge_id === cid).reduce((s, p) => s + Number(p.delta || 0), 0);
          }
          if (challenge.challenge_type === "team") {
            const teams = rows("challenge_teams").filter((t) => t.challenge_id === cid);
            result.team_totals = teams.map((t) => ({
              team_id: t.id, name: t.name,
              total: rows("challenge_progress").filter((p) => p.challenge_id === cid && p.team_id === t.id).reduce((s, p) => s + Number(p.delta || 0), 0),
            })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
          }
          if (["individual_performance", "coach"].includes(challenge.challenge_type)) {
            const ranked = rows("challenge_participants").filter((p) => p.challenge_id === cid && p.status !== "withdrawn")
              .slice().sort((a, b) => Number(b.progress_value || 0) - Number(a.progress_value || 0)).slice(0, 20);
            result.leaderboard = ranked.map((p) => {
              const prof = rows("profiles").find((pr) => pr.id === p.user_id) || {};
              return { user_id: p.user_id, name: prof.display_name || prof.handle || null, handle: prof.handle || null, avatar_url: prof.avatar_url || null, value: p.progress_value };
            });
          }
          return Promise.resolve({ data: result, error: null });
        }
        // COMM-206. chal_record_progress - the coach-entry write path
        // (202608290005). Mirrors the real function's error text exactly,
        // since the client keys its own message off a generic failure, not
        // this string, but a test may still want to assert it.
        if (name === "chal_record_progress") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          if (!permHas(uid, "community.challenge.create")) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const cid = args && args.p_challenge_id;
          const targetUser = args && args.p_user_id;
          const delta = args && args.p_delta;
          if (!cid || !targetUser) return Promise.resolve({ data: null, error: { message: "challenge and target participant are required" } });
          if (delta == null) return Promise.resolve({ data: null, error: { message: "delta is required" } });
          const participant = rows("challenge_participants").find((p) => p.challenge_id === cid && p.user_id === targetUser && p.status === "active");
          if (!participant) return Promise.resolve({ data: null, error: { message: "not an active participant" } });
          const note = String((args && args.p_note) || "").trim().slice(0, 500) || null;
          const id = `cp-${++uidCounter}`;
          const row = { id, challenge_id: cid, user_id: targetUser, delta: Number(delta), source_type: "coach_entry", note, entered_by: uid, created_at: new Date().toISOString() };
          rows("challenge_progress").push(row);
          applyChallengeProgressInserts([row]);
          return Promise.resolve({ data: id, error: null });
        }
        // COMM-308. chal_reassign_team(p_challenge_id, p_user_id, p_team_id)
        // - the coach moves a member between teams (202609010005). Mirrors
        // the real function's checks in the same order (auth, required
        // args, challenge exists, challenge_type = 'team', target is an
        // active participant, target team belongs to this challenge) and
        // its one side effect: challenge_participants.team_id changes and
        // nothing else - no challenge_progress row is touched, so a
        // member's historical team_totals contribution stays with their old
        // team exactly as chal_progress already sums it. p_team_id null
        // clears the participant's team. releaseInvalidCaptains() then
        // mirrors challenge_teams_release_captain firing in the same
        // transaction.
        if (name === "chal_reassign_team") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          if (!permHas(uid, "community.challenge.create")) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const cid = args && args.p_challenge_id;
          const targetUser = args && args.p_user_id;
          if (!cid || !targetUser) return Promise.resolve({ data: null, error: { message: "challenge and target participant are required" } });
          const challenge = rows("challenges").find((c) => c.id === cid);
          if (!challenge) return Promise.resolve({ data: null, error: { message: "challenge not found" } });
          if (challenge.challenge_type !== "team") return Promise.resolve({ data: null, error: { message: "not a team challenge" } });
          const participant = rows("challenge_participants").find((p) => p.challenge_id === cid && p.user_id === targetUser);
          if (!participant || participant.status === "withdrawn") return Promise.resolve({ data: null, error: { message: "not an active participant" } });
          const teamId = (args && args.p_team_id) || null;
          if (teamId != null && !rows("challenge_teams").some((t) => t.id === teamId && t.challenge_id === cid)) {
            return Promise.resolve({ data: null, error: { message: "team does not belong to this challenge" } });
          }
          const before = participant.team_id;
          participant.team_id = teamId;
          rows("admin_actions").push(auditRow(uid, "challenge_edit", "challenge_participant", targetUser, { challenge_id: cid, team_id: before }, { challenge_id: cid, team_id: teamId }));
          releaseInvalidCaptains(cid);
          return Promise.resolve({ data: null, error: null });
        }
        // COMM-308. chal_set_captain(p_team_id, p_user_id) - names or clears
        // a team's captain (202609010005). Mirrors the real function's
        // checks in order (auth, team required, team exists, and - for a
        // non-null p_user_id - the target must be an active participant on
        // this exact team). p_user_id null always clears the captain.
        if (name === "chal_set_captain") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          if (!permHas(uid, "community.challenge.create")) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const teamId = args && args.p_team_id;
          if (!teamId) return Promise.resolve({ data: null, error: { message: "team is required" } });
          const team = rows("challenge_teams").find((t) => t.id === teamId);
          if (!team) return Promise.resolve({ data: null, error: { message: "team not found" } });
          const userId = (args && args.p_user_id) || null;
          if (userId != null) {
            const active = rows("challenge_participants").some((p) => p.challenge_id === team.challenge_id && p.user_id === userId && p.team_id === teamId && p.status !== "withdrawn");
            if (!active) return Promise.resolve({ data: null, error: { message: "captain must be an active participant on this team" } });
          }
          const before = team.captain_id;
          team.captain_id = userId;
          rows("admin_actions").push(auditRow(uid, "challenge_edit", "challenge_team", teamId, { challenge_id: team.challenge_id, captain_id: before }, { challenge_id: team.challenge_id, captain_id: userId }));
          return Promise.resolve({ data: null, error: null });
        }
        // COMM-228. community_search(p_query, p_limit) - the grouped search
        // the UI calls once per keystroke (202608290008). Mirrors the real
        // function's sanitization (%_,() stripped), its under-2-characters
        // short circuit, its per-group cap, and each group's visibility
        // rule. The one deliberate difference: a fixture profile that never
        // set visible_to_club is treated as visible, the same leniency
        // can_view_profile_field above already applies, so a test does not
        // have to spell out every privacy column to search for a member.
        if (name === "community_search") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const q = String((args && args.p_query) || "").replace(/[%_,()]/g, "").trim();
          const limit = Math.max(1, Math.min(Number((args && args.p_limit) != null ? args.p_limit : 10), 50));
          const empty = { members: [], events: [], challenges: [] };
          if (q.length < 2) return Promise.resolve({ data: empty, error: null });
          const needle = q.toLowerCase();
          const like = (v) => String(v || "").toLowerCase().includes(needle);
          const isAdminCaller = !!(rows("profiles").find((p) => p.id === uid) || {}).is_admin;
          const members = rows("profiles").filter((p) => {
            if (p.deleted_at || p.id === uid) return false;
            if (!like(p.handle) && !like(p.display_name)) return false;
            const blocked = rows("blocks").some((b) => (b.blocker_id === uid && b.blocked_id === p.id) || (b.blocker_id === p.id && b.blocked_id === uid));
            if (blocked) return false;
            // 202609220006: a management account is not offered to a member.
            if (hideManagementFromMember(uid, p.id)) return false;
            return p.visible_to_club !== false || isAdminCaller;
          }).slice(0, limit).map((p) => ({
            id: p.id, handle: p.handle, display_name: p.display_name,
            bio: p.bio || null, avatar_url: p.avatar_url || null,
            allow_follows: p.allow_follows !== undefined ? p.allow_follows : null,
          }));
          const events = rows("events").filter((e) => like(e.title)
            && (e.status !== "draft" || e.created_by === uid || permHas(uid, "community.event.manage")))
            .slice(0, limit)
            .map((e) => ({ id: e.id, title: e.title, event_type: e.event_type || null, status: e.status || null, start_at: e.start_at || null }));
          const challenges = rows("challenges").filter((c) => like(c.title)
            && (c.status !== "draft" || c.created_by === uid || permHas(uid, "community.challenge.create")))
            .slice(0, limit)
            .map((c) => ({ id: c.id, title: c.title, challenge_type: c.challenge_type || null, status: c.status || null, start_at: c.start_at || null, end_at: c.end_at || null }));
          return Promise.resolve({ data: { members, events, challenges }, error: null });
        }
        // COMM-210/211/212. feed_leaderboard(p_mode, p_challenge_id, p_scope,
        // p_limit) - the one ranked board both modes and both scopes share
        // (202608290015). Mirrors the four behaviours the client actually
        // depends on, because getting any of them wrong changes what the UI
        // renders: (1) rank is a real, contiguous, tie-broken position, never
        // an array index; (2) zero is a ranked value, so a club of members who
        // have logged nothing comes back as rows-with-value-0, not as no rows;
        // (3) the caller's own row is always present, appended AFTER the top
        // p_limit rows with its real rank when it fell outside them; (4) the
        // in_leaderboards / visible_to_club / block filtering happens here, so
        // the client never re-filters. The consistency value is read off the
        // community_streaks fixture rows - the streak arithmetic itself is
        // Postgres (consistency_week_streaks) and is pinned there by pgTAP; a
        // JS re-implementation would only ever assert itself.
        if (name === "feed_leaderboard") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const mode = String((args && args.p_mode) || "").trim().toLowerCase();
          const scopeRaw = String((args && args.p_scope) == null ? "club" : args.p_scope).trim().toLowerCase();
          const scope = scopeRaw || "club";
          if (!["consistency", "progress"].includes(mode)) {
            return Promise.resolve({ data: null, error: { message: `unknown leaderboard mode ${args && args.p_mode}` } });
          }
          if (!["club", "friends"].includes(scope)) {
            return Promise.resolve({ data: null, error: { message: `unknown leaderboard scope ${args && args.p_scope}` } });
          }
          const cid = (args && args.p_challenge_id) || null;
          if (mode === "progress") {
            if (!cid) return Promise.resolve({ data: null, error: { message: "challenge required" } });
            const ch = rows("challenges").find((c) => c.id === cid);
            if (!ch) return Promise.resolve({ data: null, error: { message: "challenge not found" } });
            if (ch.status === "draft" && ch.created_by !== uid && !permHas(uid, "community.challenge.create")) {
              return Promise.resolve({ data: null, error: { message: "challenge not found" } });
            }
          }
          const limit = Math.max(1, Math.min(Number((args && args.p_limit) != null ? args.p_limit : 50), 100));
          const isAdminCaller = !!(rows("profiles").find((p) => p.id === uid) || {}).is_admin;
          const mutual = (other) => rows("follows").some((f) => f.follower_id === uid && f.followed_id === other)
            && rows("follows").some((f) => f.follower_id === other && f.followed_id === uid);
          const cand = rows("profiles").filter((p) => {
            if (p.deleted_at) return false;
            if (scope === "friends" && p.id !== uid && !mutual(p.id)) return false;
            if (p.id === uid) return true;
            // can_view_profile_field settles a block edge in either direction
            // before it looks at any toggle; the is_admin short-circuit is the
            // module-wide behaviour of that resolution point.
            if (isAdminCaller) return true;
            const blocked = rows("blocks").some((b) => (b.blocker_id === uid && b.blocked_id === p.id) || (b.blocker_id === p.id && b.blocked_id === uid));
            if (blocked) return false;
            return p.visible_to_club !== false && p.in_leaderboards !== false;
          }).map((p) => {
            const red = rows("invite_redemptions").find((r) => r.user_id === p.id);
            return {
              user_id: p.id, display_name: p.display_name || null, handle: p.handle || null,
              avatar_url: p.avatar_url || null, is_self: p.id === uid,
              joined_at: (red && red.redeemed_at) || p.created_at || "",
            };
          });
          let valued;
          if (mode === "consistency") {
            const streaks = rows("community_streaks");
            valued = cand.map((c) => {
              const s = streaks.find((r) => r.user_id === c.user_id);
              return Object.assign({}, c, { value: Number((s && s.current_streak) || 0) });
            });
          } else {
            valued = cand.map((c) => {
              const p = rows("challenge_participants").find((r) => r.challenge_id === cid && r.user_id === c.user_id && r.status !== "withdrawn");
              return p ? Object.assign({}, c, { value: Number(p.progress_value || 0) }) : null;
            }).filter(Boolean);
          }
          const nameKey = (r) => String(r.display_name || "").trim() || String(r.handle || "");
          valued.sort((a, b) => (b.value - a.value)
            || String(a.joined_at).localeCompare(String(b.joined_at))
            || nameKey(a).localeCompare(nameKey(b))
            || String(a.user_id).localeCompare(String(b.user_id)));
          const ranked = valued.map((r, i) => ({
            user_id: r.user_id, display_name: r.display_name, handle: r.handle,
            avatar_url: r.avatar_url, rank: i + 1, value: r.value, is_self: r.is_self,
          }));
          const top = ranked.filter((r) => r.rank <= limit);
          const self = ranked.find((r) => r.is_self && r.rank > limit);
          return Promise.resolve({ data: self ? top.concat([self]) : top, error: null });
        }
        // COMM-232. people_suggestions(p_limit) - the non-attendance
        // "people you may know" fallback (202608290015). Mirrors the real
        // function's exclusions (self, a follow edge in either direction, a
        // block edge in either direction, visible_to_club / allow_follows) and
        // its lexicographic priority: one shared live challenge outranks any
        // number of shared interactions, which outrank shared events. A
        // candidate with no signal at all is never returned, so a brand new
        // member gets a genuinely empty strip.
        if (name === "people_suggestions") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const limit = Math.max(1, Math.min(Number((args && args.p_limit) != null ? args.p_limit : 10), 20));
          const since = Date.now() - 60 * 86400000;
          const fresh = (v) => !!v && new Date(v).getTime() >= since;
          const myChallenges = rows("challenge_participants").filter((p) => p.user_id === uid && p.status !== "withdrawn");
          const liveChallenge = (id) => {
            const c = rows("challenges").find((x) => x.id === id);
            return !!c && c.status === "active" && (!c.end_at || new Date(c.end_at).getTime() >= Date.now());
          };
          const myPosts = new Set(rows("feed_interactions")
            .filter((i) => i.user_id === uid && ["react", "comment"].includes(i.kind) && fresh(i.created_at))
            .map((i) => i.post_id));
          const myEvents = new Set(rows("event_attendees")
            .filter((a) => a.user_id === uid && a.response === "going" && fresh(a.registered_at))
            .map((a) => a.event_id));
          const out = [];
          for (const p of rows("profiles")) {
            if (p.deleted_at || p.id === uid) continue;
            if (rows("follows").some((f) => (f.follower_id === uid && f.followed_id === p.id) || (f.follower_id === p.id && f.followed_id === uid))) continue;
            if (rows("blocks").some((b) => (b.blocker_id === uid && b.blocked_id === p.id) || (b.blocker_id === p.id && b.blocked_id === uid))) continue;
            if (p.visible_to_club === false || p.allow_follows === false) continue;
            // 202609220006, same rule as community_search above.
            if (hideManagementFromMember(uid, p.id)) continue;
            const sharedChallenges = new Set(rows("challenge_participants")
              .filter((r) => r.user_id === p.id && r.status !== "withdrawn"
                && myChallenges.some((m) => m.challenge_id === r.challenge_id) && liveChallenge(r.challenge_id))
              .map((r) => r.challenge_id)).size;
            const sharedInteractions = new Set(rows("feed_interactions")
              .filter((i) => i.user_id === p.id && ["react", "comment"].includes(i.kind) && fresh(i.created_at) && myPosts.has(i.post_id))
              .map((i) => i.post_id)).size;
            const sharedEvents = new Set(rows("event_attendees")
              .filter((a) => a.user_id === p.id && a.response === "going" && fresh(a.registered_at) && myEvents.has(a.event_id))
              .map((a) => a.event_id)).size;
            if (!sharedChallenges && !sharedInteractions && !sharedEvents) continue;
            out.push({
              user_id: p.id, display_name: p.display_name || null, handle: p.handle || null,
              avatar_url: p.avatar_url || null,
              reason: sharedChallenges ? "challenge" : sharedInteractions ? "interaction" : "event",
              signals: { shared_challenges: sharedChallenges, shared_interactions: sharedInteractions, shared_events: sharedEvents },
            });
          }
          const nameOf = (r) => String(r.display_name || "").trim() || String(r.handle || "");
          out.sort((a, b) => (b.signals.shared_challenges - a.signals.shared_challenges)
            || (b.signals.shared_interactions - a.signals.shared_interactions)
            || (b.signals.shared_events - a.signals.shared_events)
            || nameOf(a).localeCompare(nameOf(b))
            || String(a.user_id).localeCompare(String(b.user_id)));
          return Promise.resolve({ data: out.slice(0, limit), error: null });
        }
        // COMM-307. attendance_classmates_today(p_limit) - "who else trained
        // today" (202608310005). A stand-in for the four behaviours the client
        // half actually depends on, and no more: (1) the returned rows carry
        // exactly the four documented keys, so a card that renders a fifth
        // would have nothing to render it from; (2) the ORDER is the server's
        // (recorded_at desc, then display name falling back to handle, then
        // id) and the cut at p_limit happens after it, so a test can prove the
        // client never re-sorts; (3) an empty set is the one answer for all
        // three server-side empties - the caller did not train today, the
        // caller trained alone, or the CALLER's own show_attendance is off -
        // because the whole card hangs on those being indistinguishable; and
        // (4) p_limit clamps 1..20 with null meaning 6.
        //
        // "Today" is the mock's own current date, matching the real function's
        // current_date, so a fixture seeds attendance_log rows with an
        // occurred_on of today to be on the card at all.
        //
        // The per-candidate privacy gate is spelled out here rather than
        // delegated, because it is what makes the empty-card fixtures honest -
        // but it is NOT what this file is proving. The gate, the block edges,
        // the deleted/visible_to_club fallout, the admin short-circuit and the
        // ordering itself are Postgres and are pinned by 35 assertions in
        // supabase/tests/0041_attendance_classmates_today_test.sql.
        if (name === "attendance_classmates_today") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const limit = Math.max(1, Math.min(Number((args && args.p_limit) != null ? args.p_limit : 6), 20));
          const today = new Date().toISOString().slice(0, 10);
          const me = rows("profiles").find((p) => p.id === uid && !p.deleted_at);
          // The caller's own toggle, a direct column read the way the real
          // function does it - can_view_profile_field answers true for the
          // caller before it reads any toggle, so it cannot express this.
          if (!me || me.show_attendance !== true) return Promise.resolve({ data: [], error: null });
          const mine = rows("attendance_log").find((r) => r.user_id === uid && r.occurred_on === today);
          if (!mine) return Promise.resolve({ data: [], error: null });
          const isAdminCaller = !!me.is_admin;
          const out = [];
          for (const row of rows("attendance_log")) {
            if (row.occurred_on !== today || row.user_id === uid) continue;
            const p = rows("profiles").find((x) => x.id === row.user_id);
            if (!p || p.deleted_at) continue;
            if (!isAdminCaller) {
              const blocked = rows("blocks").some((b) => (b.blocker_id === uid && b.blocked_id === p.id) || (b.blocker_id === p.id && b.blocked_id === uid));
              if (blocked) continue;
              if (p.visible_to_club === false) continue;
              if (p.show_attendance !== true) continue;
            }
            out.push({
              user_id: p.id, display_name: p.display_name || null,
              handle: p.handle || null, avatar_url: p.avatar_url || null,
              _at: row.recorded_at || "",
            });
          }
          const nameOf = (r) => String(r.display_name || "").trim() || String(r.handle || "");
          out.sort((a, b) => String(b._at).localeCompare(String(a._at))
            || nameOf(a).localeCompare(nameOf(b))
            || String(a.user_id).localeCompare(String(b.user_id)));
          return Promise.resolve({
            data: out.slice(0, limit).map((r) => ({ user_id: r.user_id, display_name: r.display_name, handle: r.handle, avatar_url: r.avatar_url })),
            error: null,
          });
        }
        // 202609220005. attendance_classmates_on(p_day, p_limit) - the
        // classmates signal for one named day. The real function IS the body
        // attendance_classmates_today() now delegates to, so the stand-in is
        // written the same way round: this arm holds the algorithm and the
        // `attendance_classmates_today` arm above stays as it was, calling
        // through with today's date. Same four documented keys, same order,
        // same caller-own-show_attendance gate, same empty-not-raise answer -
        // see that arm's header for why each of those is what the client
        // depends on. Postgres and supabase/tests/0122 are what prove the
        // privacy gate itself.
        if (name === "attendance_classmates_on") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const limit = Math.max(1, Math.min(Number((args && args.p_limit) != null ? args.p_limit : 6), 20));
          const day = (args && args.p_day) ? String(args.p_day).slice(0, 10) : new Date().toISOString().slice(0, 10);
          const me = rows("profiles").find((p) => p.id === uid && !p.deleted_at);
          if (!me || me.show_attendance !== true) return Promise.resolve({ data: [], error: null });
          const mine = rows("attendance_log").find((r) => r.user_id === uid && r.occurred_on === day);
          if (!mine) return Promise.resolve({ data: [], error: null });
          const isAdminCaller = !!me.is_admin;
          const out = [];
          for (const row of rows("attendance_log")) {
            if (row.occurred_on !== day || row.user_id === uid) continue;
            const p = rows("profiles").find((x) => x.id === row.user_id);
            if (!p || p.deleted_at) continue;
            if (!isAdminCaller) {
              const blocked = rows("blocks").some((b) => (b.blocker_id === uid && b.blocked_id === p.id) || (b.blocker_id === p.id && b.blocked_id === uid));
              if (blocked) continue;
              if (p.visible_to_club === false) continue;
              if (p.show_attendance !== true) continue;
            }
            out.push({ user_id: p.id, display_name: p.display_name || null, handle: p.handle || null, avatar_url: p.avatar_url || null, _at: row.recorded_at || "" });
          }
          const nameOf = (r) => String(r.display_name || "").trim() || String(r.handle || "");
          out.sort((a, b) => String(b._at).localeCompare(String(a._at))
            || nameOf(a).localeCompare(nameOf(b))
            || String(a.user_id).localeCompare(String(b.user_id)));
          return Promise.resolve({
            data: out.slice(0, limit).map((r) => ({ user_id: r.user_id, display_name: r.display_name, handle: r.handle, avatar_url: r.avatar_url })),
            error: null,
          });
        }
        // 202609220005 "התאמנו יחד". Three arms, standing in for what the
        // client half actually depends on and no more:
        //   * post_tag_training_partners is a SET write, author-only,
        //     POST_WORKOUT-only, capped at 10, that SKIPS a target whose
        //     allow_mentions is off or who sits behind a block edge rather
        //     than raising - the skip is the behaviour the sheet's
        //     re-read-after-save exists for, so it has to be here.
        //   * post_training_partner_remove defaults p_user_id to the caller
        //     and is idempotent.
        //   * post_training_partners_for returns the card's row shape in the
        //     server's order, filtered by the same visibility facts.
        // The RLS policy, the module gate, the notification trigger and the
        // real block/visible_to_club resolution are Postgres, pinned by
        // supabase/tests/0122 - this file does not re-implement them as a
        // claim, only far enough that the client renders what it would.
        if (name === "post_tag_training_partners") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const postId = args && args.p_post_id;
          const post = rows("workout_posts").find((p) => p.id === postId);
          if (!post || post.deleted_at) return Promise.resolve({ data: null, error: { message: "post not found" } });
          if (post.author_id !== uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          if (post.post_type !== "POST_WORKOUT") return Promise.resolve({ data: null, error: { message: "training partners are for workout posts" } });
          const asked = Array.from(new Set((args && args.p_members) || [])).filter((id) => id && id !== uid);
          if (asked.length > 10) return Promise.resolve({ data: null, error: { message: "at most 10 training partners per post" } });
          const table = rows("post_training_partners");
          for (let i = table.length - 1; i >= 0; i--) {
            if (table[i].post_id === postId && asked.indexOf(table[i].tagged_user_id) < 0) table.splice(i, 1);
          }
          for (const target of asked) {
            if (table.some((r) => r.post_id === postId && r.tagged_user_id === target)) continue;
            const p = rows("profiles").find((x) => x.id === target && !x.deleted_at);
            if (!p) continue;
            const blocked = rows("blocks").some((b) => (b.blocker_id === uid && b.blocked_id === target) || (b.blocker_id === target && b.blocked_id === uid));
            if (blocked) continue;
            if (p.visible_to_club === false) continue;
            if (p.allow_mentions === false) continue;
            table.push({ post_id: postId, tagged_user_id: target, tagged_by: uid, created_at: new Date().toISOString() });
            // The AFTER INSERT trigger's one visible effect.
            rows("notifications").push({
              id: `notif-tt-${table.length}`, user_id: target, type: "trained_together", category: "community",
              title: "You were tagged as a training partner", body: post.title || "",
              source_type: "post", source_id: postId, deep_link: `/community/feed?post=${postId}`,
              created_at: new Date().toISOString(), read_at: null,
            });
          }
          return Promise.resolve({ data: table.filter((r) => r.post_id === postId).length, error: null });
        }
        if (name === "post_training_partner_remove") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const postId = args && args.p_post_id;
          const target = (args && args.p_user_id) || uid;
          const post = rows("workout_posts").find((p) => p.id === postId);
          if (target !== uid && (!post || post.author_id !== uid)) {
            return Promise.resolve({ data: null, error: { message: "not authorized" } });
          }
          const table = rows("post_training_partners");
          for (let i = table.length - 1; i >= 0; i--) {
            if (table[i].post_id === postId && table[i].tagged_user_id === target) table.splice(i, 1);
          }
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "post_training_partners_for") {
          const uid = currentUser && currentUser.id;
          if (!uid) return Promise.resolve({ data: null, error: { message: "not authorized" } });
          const ids = (args && args.p_post_ids) || [];
          const out = [];
          for (const r of rows("post_training_partners")) {
            if (ids.indexOf(r.post_id) < 0) continue;
            const p = rows("profiles").find((x) => x.id === r.tagged_user_id && !x.deleted_at);
            if (!p) continue;
            if (r.tagged_user_id !== uid) {
              const blocked = rows("blocks").some((b) => (b.blocker_id === uid && b.blocked_id === p.id) || (b.blocker_id === p.id && b.blocked_id === uid));
              if (blocked) continue;
              if (p.visible_to_club === false) continue;
            }
            out.push({ post_id: r.post_id, user_id: p.id, display_name: p.display_name || null, handle: p.handle || null, avatar_url: p.avatar_url || null, _at: r.created_at || "" });
          }
          const nameOf = (r) => String(r.display_name || "").trim() || String(r.handle || "");
          out.sort((a, b) => String(a.post_id).localeCompare(String(b.post_id))
            || String(a._at).localeCompare(String(b._at))
            || nameOf(a).localeCompare(nameOf(b))
            || String(a.user_id).localeCompare(String(b.user_id)));
          return Promise.resolve({
            data: out.slice(0, 200).map((r) => ({ post_id: r.post_id, user_id: r.user_id, display_name: r.display_name, handle: r.handle, avatar_url: r.avatar_url })),
            error: null,
          });
        }
        if (name === "my_recovery_code_created_at") {
          const mine = currentUser && rows("__recovery").some((r) => r.userId === currentUser.id);
          return Promise.resolve({ data: mine ? "2026-10-30T09:00:00Z" : null, error: null });
        }
        if (name === "mark_recovery_verified") {
          const prof = rows("profiles").find((r) => currentUser && r.id === currentUser.id);
          const hasCreds = currentUser && (currentUser.email || rows("__credentials").some((c) => c.userId === currentUser.id));
          if (!prof || !hasCreds) return Promise.resolve({ data: null, error: { message: "recovery method not verified" } });
          prof.recovery_verified_at = prof.recovery_verified_at || new Date().toISOString();
          return Promise.resolve({ data: prof.recovery_verified_at, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      functions: {
        invoke: (name, opts) => {
          const body = (opts && opts.body) || {};
          functionCalls.push({ name, body });
          const handler = functionHandlers[name];
          if (handler) return Promise.resolve(handler(body, { db, currentUser }));
          return Promise.resolve({ data: null, error: { message: `no stand-in registered for edge function ${name}` } });
        },
      },
      storage: {
        from: (bucket) => ({
          // Echoes the bucket and path rather than returning one constant, so
          // a test can tell WHICH object was signed. Both buckets are private
          // now (202609060003 flipped avatar-photos), so this is the read
          // path for a feed photo and for an avatar alike.
          createSignedUrl: (path) => Promise.resolve({ data: { signedUrl: `https://mock/signed/${bucket}/${path}` }, error: null }),
          upload: () => Promise.resolve({ error: null }),
          // Still used for avatar-photos, on a bucket that is no longer
          // public: profiles.avatar_url stores this form as a stable
          // IDENTIFIER for the object (and as the carrier for the client's
          // own ?t= cache-bust), and the bytes are fetched through
          // createSignedUrl above. See uploadAvatarPhoto() in cloud.js.
          getPublicUrl: (path) => ({ data: { publicUrl: `https://mock/public/${bucket}/${path}` } }),
          remove: () => Promise.resolve({ error: null }),
        }),
      },
    },
    // Test-only helper: registers a username+password pair as if
    // setCredentials() had already run for this user, so a test can
    // exercise signInWithPassword() without going through the full
    // anonymous->credentials upgrade flow first.
    seedCredentials(userId, email, password) { rows("__credentials").push({ userId, email, password }); },
    // Does this user hold this permission, by the same rule my_permissions()
    // answers with? Exposed (2026-09-15) so a scenario's RPC stand-in can
    // MIRROR a real function's authorization instead of restating it.
    //
    // Restating it is what went wrong: community-monthly-recap-publish.mjs
    // wrote its gate as `isAdmin || role === "admin"`, which matched the real
    // `has_perm('community.analytics.view') or is_admin()` right up until
    // 202609150004 granted head_coach analytics. After that the stand-in
    // refused a caller the real database would have allowed, and the scenario
    // failed against correct code. A stand-in that derives the answer cannot
    // drift the way a stand-in that hardcodes it does.
    hasPerm(userId, code) { return permHas(userId, code); },
    // THE SECOND CLIENT (2026-09-15). cloud.js now creates a separate,
    // memory-only Supabase client to hold the management session, so that
    // signing into a management panel does not disturb the member session the
    // app is training on - see makeMgmtClient() there.
    //
    // A test cannot prove that with one shared client: signing in on it would
    // move `currentUser` and fire authCb, which is the exact regression the
    // separation exists to prevent, and the assertion would pass while the
    // app was broken. So this returns a genuinely independent client.
    //
    // What makes it independent, and what does not:
    //   - Its own `secUser`. Nothing here ever assigns the outer currentUser
    //     except transiently inside as(), so the member's session is
    //     structurally untouchable from this object.
    //   - It NEVER fires authCb. That mirrors the real thing exactly: a second
    //     supabase-js client with its own storage key raises no auth event on
    //     the first, which is precisely why the app's onAuthStateChange does
    //     not reload the member's profile as the management account.
    //   - Data is SHARED, deliberately - it is one database. Reads and writes
    //     land in the same tables; only the identity differs.
    //
    // as() swaps the identity for the duration of a call. That is sound here
    // because rpc() reads currentUser synchronously when it dispatches to a
    // handler, and .from() chains carry no identity at all in this mock (they
    // have no RLS simulation - the real boundary is Postgres, asserted in
    // pgTAP). If a future stand-in ever defers its currentUser read past the
    // synchronous call, this swap would stop covering it.
    secondaryClient() {
      let secUser = null;
      const as = (fn) => {
        const saved = currentUser;
        currentUser = secUser;
        try { return fn(); } finally { currentUser = saved; }
      };
      return {
        __secondary: true,
        get currentUser() { return secUser; },
        auth: {
          signInWithPassword: ({ email, password }) => {
            const found = rows("__credentials").find((c) => c.email === email && c.password === password);
            if (!found) return Promise.resolve({ data: null, error: { message: "invalid" } });
            secUser = { id: found.userId, is_anonymous: false, email };
            return Promise.resolve({ data: { user: secUser }, error: null });
          },
          // PASSWORD-ONLY, unlike the primary client's updateUser() above,
          // which is the account-CREATION step (it attaches an email as well).
          // A management account changing its own password is the only thing
          // that calls this, and every credential row for that account has to
          // move - the account may be reachable by more than one address (the
          // head coach's synthetic one and a management alias, say), and
          // leaving an old row behind would keep the previous password working
          // through the other address.
          updateUser: ({ password }) => {
            if (!secUser) return Promise.resolve({ data: null, error: { message: "no session" } });
            const mine = rows("__credentials").filter((c) => c.userId === secUser.id);
            if (!mine.length) return Promise.resolve({ data: null, error: { message: "no credentials" } });
            if (mine.every((c) => c.password === password)) {
              // Real Supabase refuses a password identical to the current one.
              return Promise.resolve({ data: null, error: { message: "New password should be different from the old password." } });
            }
            for (const c of mine) c.password = password;
            return Promise.resolve({ data: { user: secUser }, error: null });
          },
          signOut: () => { secUser = null; return Promise.resolve({ error: null }); },
          getSession: () => Promise.resolve({ data: { session: secUser ? { user: secUser } : null }, error: null }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        },
        from: (table) => mock.client.from(table),
        rpc: (name, args) => as(() => mock.client.rpc(name, args)),
        functions: { invoke: (name, opts) => as(() => mock.client.functions.invoke(name, opts)) },
        storage: mock.client.storage,
        channel: (name) => mock.client.channel(name),
        removeChannel: (ch) => mock.client.removeChannel(ch),
      };
    },
  };
  // BL-139: the server's CAPTCHA rule, mirrored. With mockOpts.captcha (the browser checks set it, since the
  // shipped config has a Turnstile site key), every auth call that GoTrue puts behind verifyCaptcha answers
  // like production when it carries no token: 400 "captcha protection: request disallowed (no captcha_token
  // found)". A token is single use, as Turnstile's siteverify treats it, so a reused one is refused too.
  // The rule is installed with accessors, so a test that swaps in its own stub (auth._startPasskeyAuthentication
  // = async () => ...) still gets the rule in front of it. Unprotected on the server, and so here: refresh,
  // updateUser (PUT /user), MFA, passkey registration and verify, recovery codes, signOut.
  mock.captchaRejections = [];
  if (mockOpts.captcha) {
    installCaptchaRule(mock.client.auth, mock.captchaRejections);
    const makeSecondary = mock.secondaryClient;
    mock.secondaryClient = () => { const c = makeSecondary(); installCaptchaRule(c.auth, mock.captchaRejections); return c; };
  }
  return mock;
}

// GoTrue routes behind verifyCaptcha (supabase/auth internal/api/api.go): /signup (signUp, signInAnonymously),
// /token with grant_type=password (signInWithPassword), /otp, /magiclink, /recover, /resend, /sso and
// /passkeys/authentication/options. Each entry reads the token where supabase-js puts it in that call.
export const CAPTCHA_PROTECTED_AUTH = {
  signUp: (a) => a && a.options && a.options.captchaToken,
  signInAnonymously: (a) => a && a.options && a.options.captchaToken,
  signInWithPassword: (a) => a && a.options && a.options.captchaToken,
  signInWithOtp: (a) => a && a.options && a.options.captchaToken,
  resetPasswordForEmail: (_email, o) => o && o.captchaToken,
  resend: (a) => a && a.options && a.options.captchaToken,
  signInWithSSO: (a) => a && a.options && a.options.captchaToken,
  _startPasskeyAuthentication: (a) => a && a.options && a.options.captchaToken,
};
export const CAPTCHA_MISSING_MESSAGE = "captcha protection: request disallowed (no captcha_token found)";

function installCaptchaRule(auth, rejections) {
  const used = new Set();
  for (const [name, tokenOf] of Object.entries(CAPTCHA_PROTECTED_AUTH)) {
    let impl = auth[name];
    Object.defineProperty(auth, name, {
      configurable: true,
      enumerable: true,
      get: () => (impl ? guarded : undefined),
      set: (fn) => { impl = fn; },
    });
    function guarded(...args) {
      const token = tokenOf(...args);
      let message = "";
      if (!token) message = CAPTCHA_MISSING_MESSAGE;
      else if (used.has(token)) message = "captcha protection: request disallowed (timeout-or-duplicate)";
      if (message) {
        rejections.push({ call: name, message });
        return Promise.resolve({ data: null, error: { message, status: 400, code: "captcha_failed" } });
      }
      used.add(token);
      return impl.apply(this, args);
    }
  }
}
