// COMM-013. The one writer of public.analytics_events. Every tracked action goes through
// analyticsTrack(), so event names are an allow-list in one file. A direct RLS insert: any session
// may insert, no client role reads back, and since BL-15/15b a row carries no user id.
// Every event, its surface and props, and the WCAM definition: docs/community/metrics.md.
// SCHEMA_VERSION: a new prop is additive; removing, renaming or redefining one bumps it.
(function () {
  "use strict";

  const SCHEMA_VERSION = 1;

  // Spec section 77. The migration's CHECK enforces only the name shape; this list is the
  // allow-list, so a new event needs no migration.
  const EVENTS = Object.freeze({
    // A failed community write: action name and a coarse error code only, never arguments or a
    // message (a Postgres error can quote the row).
    WRITE_FAILED: "write_failed",
    CLUB_TAB_VIEWED: "club_tab_viewed",
    FEED_VIEWED: "feed_viewed",
    POST_IMPRESSION: "post_impression",
    POST_OPENED: "post_opened",
    POST_CREATED: "post_created",
    WORKOUT_SHARED: "workout_shared",
    ACHIEVEMENT_SHARED: "achievement_shared",
    REACTION_ADDED: "reaction_added",
    COMMENT_CREATED: "comment_created",
    PROFILE_OPENED: "profile_opened",
    MEMBER_FOLLOWED: "member_followed",
    CHALLENGE_VIEWED: "challenge_viewed",
    CHALLENGE_JOINED: "challenge_joined",
    CHALLENGE_COMPLETED: "challenge_completed",
    LEADERBOARD_VIEWED: "leaderboard_viewed",
    EVENT_VIEWED: "event_viewed",
    EVENT_RSVP: "event_rsvp",
    NOTIFICATION_OPENED: "notification_opened",
    // COMM-233's recap_viewed/recap_shared, under the names spec 77 reserved.
    WEEKLY_RECAP_OPENED: "weekly_recap_opened",
    WEEKLY_RECAP_SHARED: "weekly_recap_shared",
    REPORT_SUBMITTED: "report_submitted",
    // COMM-233. The Phase 2 surfaces.
    SEARCH_PERFORMED: "search_performed",
    PUSH_OPT_IN: "push_opt_in",
    COACH_CONGRATULATE_SENT: "coach_congratulate_sent",
    DIRECTORY_OPENED: "directory_opened",
    // COMM-300: a training day reached the server. The calendar day only.
    ATTENDANCE_RECORDED: "attendance_recorded",
    // COMM-307: the trained-with-you card was shown (its own name, so no existing metric inflates).
    CLASSMATES_CARD_VIEWED: "classmates_card_viewed",

    // ---- The session shape, and push ------------------------------------
    // One row per session: how the app is run (installed or not).
    APP_OPENED: "app_opened",
    // The browser permission as it stands; unlike push_opt_in, it records a denial too.
    PUSH_PERMISSION: "push_permission",
    // The settings self-test notification and whether it came back.
    PUSH_SELF_TEST: "push_self_test",

    // ---- The eleven silent modules --------------------------------------
    // One event per club_features module, at the surface that is its point (a gap in telemetry
    // must not read as disuse).
    ANNOUNCEMENT_VIEWED: "announcement_viewed",
    MEMBER_OF_WEEK_PUBLISHED: "member_of_week_published",
    WELCOME_SENT: "welcome_sent",
    MONTHLY_RECAP_VIEWED: "monthly_recap_viewed",
    CLUB_WOD_RESULT_ATTACHED: "club_wod_result_attached",
    NEW_MEMBER_POST_VIEWED: "new_member_post_viewed",
    POST_PHOTO_ATTACHED: "post_photo_attached",
    MENTION_INSERTED: "mention_inserted",
    OUTWARD_SHARE_COMPLETED: "outward_share_completed",
    STREAK_NUDGE_OPENED: "streak_nudge_opened",
    ENGAGEMENT_FLAG_ACTIONED: "engagement_flag_actioned",

    // ---- The five built after their switches ----------------------------
    // Modules built after their switches (202609220002/4/5, the benchmark tracker).
    COACH_TASK_CLOSED: "coach_task_closed",
    // Either answer; a decline is recorded nowhere else.
    ONBOARDING_CHALLENGE_RESPONDED: "onboarding_challenge_responded",
    // A club leader opened the monthly owner report and it loaded.
    OWNER_REPORT_VIEWED: "owner_report_viewed",
    // A member opened one benchmark's history on the progress screen.
    BENCHMARK_OPENED: "benchmark_opened",
    // A workout post's author saved who trained with them.
    TRAINING_PARTNERS_TAGGED: "training_partners_tagged",

    // ---- N10: uncaught errors -------------------------------------------
    // An uncaught error or unhandled rejection: class, own file and position, and a hash of the
    // message. Never the message or the stack: they can quote input or a URL.
    CLIENT_ERROR: "client_error",
  });
  const KNOWN = new Set(Object.values(EVENTS));

  // The events that make a member active for the week (WCAM, docs/community/metrics.md), as data
  // so a rollup query and this client cannot drift. Each name was reviewed on its own; the rule:
  // a member counts for what they did (post, comment, react, join, attend, open somebody else's
  // item), never for a view, account configuration, staff triage, a composer step before
  // publishing, a share outside the club, or another member's action. attendance_recorded counts:
  // training is the strongest participation and the only one possible without the Community tab.
  // coach_congratulate_sent, welcome_sent and member_of_week_published count for the actor.
  // onboarding_challenge_responded does not, as it also carries the decline (an accept is not yet
  // counted as a join: onboarding_challenge_respond emits no CHALLENGE_JOINED).
  const ACTIVE_MEMBER_EVENTS = Object.freeze([
    EVENTS.POST_CREATED,
    EVENTS.WORKOUT_SHARED,
    EVENTS.ACHIEVEMENT_SHARED,
    EVENTS.COMMENT_CREATED,
    EVENTS.REACTION_ADDED,
    EVENTS.CHALLENGE_JOINED,
    EVENTS.CHALLENGE_COMPLETED,
    EVENTS.EVENT_RSVP,
    EVENTS.POST_OPENED,
    EVENTS.PROFILE_OPENED,
    EVENTS.MEMBER_FOLLOWED,
    EVENTS.NOTIFICATION_OPENED,
    EVENTS.WEEKLY_RECAP_SHARED,
    EVENTS.COACH_CONGRATULATE_SENT,
    EVENTS.ATTENDANCE_RECORDED,
    EVENTS.WELCOME_SENT,
    EVENTS.MEMBER_OF_WEEK_PUBLISHED,
  ]);
  const ACTIVE_MEMBER_EVENT_SET = new Set(ACTIVE_MEMBER_EVENTS);

  // The server rejects props over 4 KB (pg_column_size of the jsonb, not the JSON length), so the
  // client trims against a smaller budget.
  const MAX_PROPS_BYTES = 4096;
  const PROPS_BUDGET_BYTES = 3072;

  // Bus events (COMM-012) with a one-to-one analytics name. Completing a workout or unlocking an
  // achievement is not sharing it, so those are absent. ATTENDANCE_RECORDED is here: flushOutbox()
  // emits it once per member per day.
  const BUS_EVENT_MAP = Object.freeze({
    POST_CREATED: EVENTS.POST_CREATED,
    COMMENT_CREATED: EVENTS.COMMENT_CREATED,
    REACTION_CREATED: EVENTS.REACTION_ADDED,
    CHALLENGE_JOINED: EVENTS.CHALLENGE_JOINED,
    CHALLENGE_COMPLETED: EVENTS.CHALLENGE_COMPLETED,
    EVENT_REGISTERED: EVENTS.EVENT_RSVP,
    ATTENDANCE_RECORDED: EVENTS.ATTENDANCE_RECORDED,
  });

  // COMM-170. The keys each bridged payload may carry; anything else, member text included, is
  // dropped.
  const BUS_PROP_KEYS = Object.freeze({
    POST_CREATED: ["post_id", "post_type", "visibility", "has_media"],
    COMMENT_CREATED: ["post_id", "comment_id", "parent_comment_id"],
    REACTION_CREATED: ["post_id", "reaction_type"],
    CHALLENGE_JOINED: ["challenge_id", "challenge_type"],
    CHALLENGE_COMPLETED: ["challenge_id", "challenge_type"],
    EVENT_REGISTERED: ["event_id", "rsvp_status"],
    // The day only: a workout title or result must never reach this table.
    ATTENDANCE_RECORDED: ["occurred_on"],
  });
  // Counted, not carried: an array prop is stored as its length.
  const BUS_COUNT_KEYS = Object.freeze({ COMMENT_CREATED: { mentions: "mention_count" } });

  // COMM-233. The props each hand-tracked event may carry; other keys are dropped, so no call site
  // can attach free text. Events without an entry (Phase 1, pinned by
  // community-analytics-surfaces.test.mjs) pass their props through unchanged.
  const HAND_PROP_KEYS = Object.freeze({
    [EVENTS.CHALLENGE_VIEWED]: ["challenge_id", "challenge_key", "source"],
    [EVENTS.EVENT_VIEWED]: ["event_id", "source"],
    [EVENTS.LEADERBOARD_VIEWED]: ["board", "rows", "source"],
    [EVENTS.WEEKLY_RECAP_OPENED]: ["source"],
    [EVENTS.WEEKLY_RECAP_SHARED]: ["figure", "post_id"],
    [EVENTS.SEARCH_PERFORMED]: ["source", "query_length", "member_count", "event_count", "challenge_count"],
    [EVENTS.PUSH_OPT_IN]: ["source", "pref_type"],
    [EVENTS.COACH_CONGRATULATE_SENT]: ["kind", "via"],
    [EVENTS.DIRECTORY_OPENED]: ["source"],
    // Counts, enums and surfaces only, never another member's id, a handle, a title or a figure:
    // the table is readable with community.analytics.view.
    [EVENTS.CLASSMATES_CARD_VIEWED]: ["rows", "source"],
    // platform is a coarse bucket, never the user agent (a fingerprint).
    [EVENTS.APP_OPENED]: ["display_mode", "platform"],
    [EVENTS.PUSH_PERMISSION]: ["status", "source", "display_mode"],
    [EVENTS.PUSH_SELF_TEST]: ["result"],
    [EVENTS.ANNOUNCEMENT_VIEWED]: ["rows", "source"],
    [EVENTS.MEMBER_OF_WEEK_PUBLISHED]: ["category", "source"],
    [EVENTS.WELCOME_SENT]: ["source"],
    [EVENTS.MONTHLY_RECAP_VIEWED]: ["source"],
    [EVENTS.CLUB_WOD_RESULT_ATTACHED]: ["source"],
    [EVENTS.NEW_MEMBER_POST_VIEWED]: ["source"],
    [EVENTS.POST_PHOTO_ATTACHED]: ["source", "photo_count"],
    [EVENTS.MENTION_INSERTED]: ["source"],
    [EVENTS.OUTWARD_SHARE_COMPLETED]: ["kind", "result"],
    [EVENTS.STREAK_NUDGE_OPENED]: ["was_unread"],
    [EVENTS.ENGAGEMENT_FLAG_ACTIONED]: ["action", "level"],
    [EVENTS.COACH_TASK_CLOSED]: ["action", "rule", "overdue"],
    [EVENTS.ONBOARDING_CHALLENGE_RESPONDED]: ["accepted"],
    [EVENTS.OWNER_REPORT_VIEWED]: ["months"],
    [EVENTS.BENCHMARK_OPENED]: ["kind", "retest_due", "has_best"],
    [EVENTS.TRAINING_PARTNERS_TAGGED]: ["count"],
    // See installErrorCapture().
    [EVENTS.CLIENT_ERROR]: ["kind", "name", "file", "line", "col", "fp", "app_version"],
  });

  function projectHandProps(eventName, props) {
    const keys = HAND_PROP_KEYS[eventName];
    if (!keys) return props;
    const body = (props && typeof props === "object" && !Array.isArray(props)) ? props : {};
    const out = {};
    for (const key of keys) if (body[key] !== undefined) out[key] = body[key];
    return out;
  }

  function projectBusPayload(productEvent, payload) {
    const body = (payload && typeof payload === "object" && !Array.isArray(payload)) ? payload : {};
    const out = {};
    for (const key of BUS_PROP_KEYS[productEvent] || []) {
      if (body[key] !== undefined && body[key] !== null) out[key] = body[key];
    }
    const counts = BUS_COUNT_KEYS[productEvent];
    for (const key of Object.keys(counts || {})) {
      if (Array.isArray(body[key])) out[counts[key]] = body[key].length;
    }
    return out;
  }

  let getClient = () => null;
  let getUserId = () => null;
  // OFFLINE: queueRow(row), injected by configure(), keeps a row recorded with no connection
  // (attendance_recorded most of all). Best-effort: true if it took the row; a missing or failing
  // queue drops it, never throws.
  let queueRow = null;
  let busUnsubscribes = [];
  // Dev switch: log instead of writing. window.HAIMUNIA_ANALYTICS_DEBUG wins at runtime.
  let debugMode = false;
  function isDebug() {
    if (typeof window.HAIMUNIA_ANALYTICS_DEBUG === "boolean") return window.HAIMUNIA_ANALYTICS_DEBUG;
    return debugMode;
  }

  function byteLength(text) {
    if (typeof TextEncoder === "function") return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }

  // Drop the largest keys until the payload fits, and mark the row _truncated. Losing one prop
  // beats losing the event.
  function fitProps(props) {
    let body = {};
    if (props && typeof props === "object" && !Array.isArray(props)) {
      for (const [key, value] of Object.entries(props)) {
        if (value === undefined || typeof value === "function") continue;
        body[key] = value;
      }
    }
    let serialized;
    try { serialized = JSON.stringify(body); } catch (err) { return { props: { _unserializable: true }, truncated: true }; }
    if (byteLength(serialized) <= PROPS_BUDGET_BYTES) return { props: body, truncated: false };

    const sized = Object.keys(body)
      .map((key) => ({ key, size: byteLength(JSON.stringify(body[key]) || "") }))
      .sort((a, b) => b.size - a.size);
    const trimmed = { ...body, _truncated: true };
    for (const entry of sized) {
      delete trimmed[entry.key];
      if (byteLength(JSON.stringify(trimmed)) <= PROPS_BUDGET_BYTES) return { props: trimmed, truncated: true };
    }
    return { props: { _truncated: true }, truncated: true };
  }

  // Record one event. Resolves true when accepted. Never throws or rejects: analytics is
  // measurement, and a dropped row is acceptable where a broken button is not.
  function analyticsTrack(eventName, props) {
    try {
      if (!KNOWN.has(eventName)) {
        console.warn("[analytics] unknown event name, dropped: " + String(eventName));
        return Promise.resolve(false);
      }
      const fitted = fitProps(projectHandProps(eventName, props));
      let userId = null;
      try { userId = getUserId(); } catch (err) { userId = null; }

      // Before the client check, so it works unconfigured.
      if (isDebug()) {
        console.log("[analytics] " + eventName, { props: fitted.props, schema_version: SCHEMA_VERSION });
        return Promise.resolve(true);
      }
      const client = getClient();
      if (!client || typeof client.from !== "function") return Promise.resolve(false);

      // BL-16: getUserId() decides only whether and when to send, never what is on the row.
      // string/null: send; undefined (profile not known yet): hold; false (no session): drop.
      if (userId === false) return Promise.resolve(false);
      const row = {
        // A client id: a replayed row is the same row (23505 below).
        id: newEventId(),
        event_name: eventName,
        props: fitted.props,
        schema_version: SCHEMA_VERSION,
      };
      if (!row.id) delete row.id;
      if (userId === undefined) return Promise.resolve(holdRow(row));
      return sendRow(client, row);
    } catch (err) {
      return Promise.resolve(false);
    }
  }

  function sendRow(client, row) {
    // Known offline: queue at once. navigator.onLine is trusted only as a NO.
    if (typeof navigator !== "undefined" && navigator.onLine === false && enqueueRow(row)) {
      return Promise.resolve(true);
    }
    return Promise.resolve(client.from("analytics_events").insert(row))
      .then((result) => {
        if (!result || !result.error) return true;
        const code = String(result.error.code || "");
        // BL-16. The same id again: the row is already there. Silent.
        if (code === "23505") return true;
        // Integrity or permission refusal: final, dropped. Anything else goes to the queue,
        // which retries with backoff and drops silently (src/outbox.js).
        if (/^(23|42)/.test(code)) return false;
        return enqueueRow(row);
      })
      // supabase-js rejects when the fetch never left the device.
      .catch(() => enqueueRow(row));
  }

  // BL-16. Rows recorded while the session's profile is not known yet.
  // Memory only and capped: a measurement may be lost, never mis-stamped.
  const HELD_CAP = 20;
  let held = [];
  function holdRow(row) {
    if (held.length >= HELD_CAP) return false;
    held.push(row);
    return true;
  }
  // Called once the profile is known (cloud.js, after loadProfile()). Each
  // held row takes the user id as it is NOW; a row still unknown stays held.
  function release() {
    const client = getClient();
    if (!held.length || !client || typeof client.from !== "function") return 0;
    let userId;
    try { userId = getUserId(); } catch (err) { userId = null; }
    if (userId === undefined) return 0;
    const rows = held;
    held = [];
    if (userId === false) return 0;
    for (const row of rows) { delete row.user_id; sendRow(client, row); }
    return rows.length;
  }
  // Sign-out: held rows belonged to the session that just ended.
  function discardHeld() { const n = held.length; held = []; return n; }

  function newEventId() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    } catch (err) { /* not a secure context */ }
    return null;
  }

  // Never throws: a missing or broken queue drops the row.
  function enqueueRow(row) {
    if (typeof queueRow !== "function") return false;
    try { return queueRow(row) === true; } catch (err) { return false; }
  }

  // Attach the product bus bridge. Idempotent: calling it twice does not
  // double-track, because the previous subscriptions are dropped first.
  function attachToBus() {
    const bus = window.HaimuniaEvents;
    if (!bus || typeof bus.on !== "function") return 0;
    detachFromBus();
    for (const [productEvent, analyticsName] of Object.entries(BUS_EVENT_MAP)) {
      busUnsubscribes.push(bus.on(productEvent, (payload) => analyticsTrack(analyticsName, projectBusPayload(productEvent, payload))));
    }
    return busUnsubscribes.length;
  }

  function detachFromBus() {
    for (const off of busUnsubscribes) { try { off(); } catch (err) { /* already gone */ } }
    busUnsubscribes = [];
  }

  // Hand over a client and a user-id reader. Unconfigured, track() returns false with no request.
  // attachToBus:false skips the bus bridge; debug:true turns on the dev switch.
  function configure(opts) {
    const o = opts || {};
    if (o.client) getClient = () => o.client;
    else if (typeof o.getClient === "function") getClient = o.getClient;
    if (typeof o.getUserId === "function") getUserId = o.getUserId;
    else if ("userId" in o) getUserId = () => o.userId;
    if (typeof o.debug === "boolean") debugMode = o.debug;
    if (typeof o.queueRow === "function") queueRow = o.queueRow;
    if (o.attachToBus !== false) attachToBus();
    flushPendingErrors();
    return true;
  }

  // ---- N10: the global error capture ----------------------------------
  //
  // window "error" and "unhandledrejection" -> one client_error row each, through analyticsTrack()
  // (allow-list, budget, offline queue). Loaded before cloud.js and app.js, so it sees their boot.
  // No member content by construction: the message is hashed (fnv-1a), `file` is the basename of
  // one of our own .js files or "other", `name` only if it looks like a class. Each fingerprint is
  // sent once and at most ERROR_CAP per load; errors before configure() wait for a client.
  const ERROR_CAP = 5;
  let errorsSent = 0;
  const errorSeen = new Set();
  let errorPending = [];
  let errorCaptureInstalled = false;

  function fnv1a(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ("0000000" + h.toString(16)).slice(-8);
  }

  function ownScriptFile(url) {
    if (typeof url !== "string" || !url) return "other";
    let u;
    try { u = new URL(url, window.location.href); } catch (err) { return "other"; }
    if (u.origin !== window.location.origin) return "other";
    const m = /\/((?:src\/(?:[a-z0-9-]+\/)?)?[a-z0-9._-]+\.js)$/i.exec(u.pathname);
    return m ? m[1] : "other";
  }

  function errorClassName(err) {
    let name = "";
    try { name = err && typeof err === "object" ? String(err.name || (err.constructor && err.constructor.name) || "") : typeof err; } catch (e) { name = ""; }
    return /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) ? name : "unknown";
  }

  function errorMessageOf(err, fallback) {
    try {
      if (err && typeof err === "object" && typeof err.message === "string") return err.message;
      if (typeof err === "string") return err;
    } catch (e) { /* a hostile getter */ }
    return typeof fallback === "string" ? fallback : "";
  }

  function toCount(n) { return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null; }

  // Exposed for tests: the privacy argument is this output's shape.
  function describeClientError(kind, err, info) {
    const i = info || {};
    const name = errorClassName(err);
    const file = ownScriptFile(i.filename);
    const line = toCount(i.lineno);
    const col = toCount(i.colno);
    const props = {
      kind: kind === "rejection" ? "rejection" : "error",
      name,
      file,
      fp: fnv1a([kind, name, file, line, errorMessageOf(err, i.message)].join("|")),
    };
    if (line !== null) props.line = line;
    if (col !== null) props.col = col;
    // app.js's top-level const, shared lexical scope; absent before app.js runs.
    try { if (typeof APP_VERSION === "string") props.app_version = APP_VERSION.slice(0, 20); } catch (e) { /* TDZ */ }
    return props;
  }

  function recordClientError(kind, err, info) {
    try {
      if (errorsSent >= ERROR_CAP) return false;
      const props = describeClientError(kind, err, info);
      if (errorSeen.has(props.fp)) return false;
      errorSeen.add(props.fp);
      errorsSent++;
      if (!getClient() && !isDebug()) {
        errorPending.push(props);
        return true;
      }
      analyticsTrack(EVENTS.CLIENT_ERROR, props);
      return true;
    } catch (e) {
      return false;
    }
  }

  function flushPendingErrors() {
    if (!errorPending.length || !getClient()) return;
    const rows = errorPending;
    errorPending = [];
    for (const props of rows) analyticsTrack(EVENTS.CLIENT_ERROR, props);
  }

  function installErrorCapture() {
    if (errorCaptureInstalled || typeof window.addEventListener !== "function") return false;
    errorCaptureInstalled = true;
    // Bubble phase: resource load failures do not reach window (posts.js handles images).
    window.addEventListener("error", (event) => {
      if (!event || typeof event.message !== "string" && !event.error) return;
      recordClientError("error", event.error, { filename: event.filename, lineno: event.lineno, colno: event.colno, message: event.message });
    });
    window.addEventListener("unhandledrejection", (event) => {
      const reason = event ? event.reason : undefined;
      recordClientError("rejection", reason, {});
    });
    return true;
  }

  function reset() {
    detachFromBus();
    getClient = () => null;
    getUserId = () => null;
    queueRow = null;
    debugMode = false;
    errorsSent = 0;
    errorSeen.clear();
    errorPending = [];
    held = [];
  }

  function isActiveMemberEvent(eventName) { return ACTIVE_MEMBER_EVENT_SET.has(eventName); }

  window.HaimuniaAnalytics = {
    EVENTS,
    ACTIVE_MEMBER_EVENTS,
    BUS_EVENT_MAP,
    BUS_PROP_KEYS,
    HAND_PROP_KEYS,
    SCHEMA_VERSION,
    MAX_PROPS_BYTES,
    PROPS_BUDGET_BYTES,
    track: analyticsTrack,
    configure,
    release,
    discardHeld,
    attachToBus,
    detachFromBus,
    reset,
    isActiveMemberEvent,
    isKnown: (name) => KNOWN.has(name),
    isDebug,
    fitProps,
    projectBusPayload,
    projectHandProps,
    describeClientError,
    recordClientError,
    ERROR_CAP,
  };
  window.analyticsTrack = analyticsTrack;
  window.ANALYTICS_EVENTS = EVENTS;
  installErrorCapture();
})();
