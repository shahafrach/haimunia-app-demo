// COMM-013. The analytics helper.
//
// One place that writes public.analytics_events (migration
// 202608280012). Every tracked product action goes through
// analyticsTrack(), so the event names stay an allow-list in one file
// instead of drifting into free-text strings at each call site.
//
// The table takes a direct RLS insert, not an RPC: the insert policy is
// own-row or a null user_id, and reads are gated on
// community.analytics.view, so a member cannot read back what they wrote.
//
// Phase 0 ships the helper, the constants, and the bus bridge. COMM-170
// in Phase 1 calls configure() from cloud.js and wires the surfaces.
// COMM-233 in Phase 2 wires the surfaces that shipped after it, adds the
// four names those needed, and adds HAND_PROP_KEYS - the same allow-list
// discipline the bus bridge had, for the events that are tracked by hand.
//
// Every tracked event, its trigger surface, its props, and the Weekly
// Community Active Members definition: docs/community/metrics.md.
//
// Schema versioning: adding a prop to an existing event is additive and
// does not move SCHEMA_VERSION. Removing or renaming a prop, or changing
// what an existing prop means, bumps it, so a query can tell the two
// shapes apart.
(function () {
  "use strict";

  const SCHEMA_VERSION = 1;

  // The tracked event names from spec section 77. The migration's CHECK
  // only enforces the name shape (lower snake case, 3 to 64 chars); this
  // list is the real allow-list, and it lives here rather than in a CHECK
  // so adding a tracked event does not need a migration.
  const EVENTS = Object.freeze({
    // A community write that came back with an error. Carries the ACTION NAME
    // and a coarse error code only - never arguments, never a message body,
    // never member content, because a Postgres error string can quote the row
    // that failed and telemetry must not become a data leak.
    //
    // It exists because the app had no way to know it was broken. A policy
    // change silently stopped every profile write for members who had
    // completed account recovery, and the only reason anybody found out was a
    // member photographing their own screen.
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
    // COMM-233 calls these two recap_viewed / recap_shared. The wire names
    // stay the ones spec 77 reserved and docs/community/metrics.md has
    // carried since Phase 1: they were defined-but-unwired for exactly this
    // surface, so wiring them is what the ticket asks for. Minting a second
    // pair of names for the same two actions would split every recap query
    // between two spellings for no gain.
    WEEKLY_RECAP_OPENED: "weekly_recap_opened",
    WEEKLY_RECAP_SHARED: "weekly_recap_shared",
    REPORT_SUBMITTED: "report_submitted",
    // COMM-233. The Phase 2 surfaces.
    SEARCH_PERFORMED: "search_performed",
    PUSH_OPT_IN: "push_opt_in",
    COACH_CONGRATULATE_SENT: "coach_congratulate_sent",
    DIRECTORY_OPENED: "directory_opened",
    // COMM-300, Phase 3. The first tracked event that is not a community
    // action at all: it is a training session, derived from the member's own
    // private log reaching the server. Carries the calendar day and nothing
    // else - never the workout title, never the result.
    ATTENDANCE_RECORDED: "attendance_recorded",
    // COMM-307, Phase 3. The trained-with-you card in the feed top area was
    // shown with at least one classmate on it. A new name rather than a reuse
    // of leaderboard_viewed or event_viewed, which were the two candidates:
    // both of those are "a member looked at a named object" and both feed
    // existing metrics.md queries (leaderboard pull, event pull), so folding a
    // passive feed card into either would silently inflate a number that
    // already means something else. The card is also the only surface in the
    // app whose whole point is that it usually does not exist, which makes
    // "how often did it exist, and how many people were on it" a question no
    // other event can answer.
    CLASSMATES_CARD_VIEWED: "classmates_card_viewed",

    // ---- The session shape, and push ------------------------------------
    // app_opened is the first event that is not about the community at all:
    // it is one row per session saying HOW the app is being run. isStandalone()
    // has been computed in app.js since the install banner shipped and was
    // never sent anywhere, so "how many of our members actually installed it"
    // - the question every other decision on this list depends on - could only
    // be answered by asking members one at a time.
    APP_OPENED: "app_opened",
    // The browser's own notification permission, as it stands when the app
    // asks or when it finds the answer already settled. Distinct from
    // push_opt_in, which fires only on the success path after a subscription
    // row is written: a denial writes no subscription and therefore wrote
    // nothing at all until this name existed, which is exactly the number
    // worth knowing.
    PUSH_PERMISSION: "push_permission",
    // The account-settings self-test: a real notification, shown by this
    // device's own service worker, and whether it came back. The row is
    // written from the service worker's receipt (through the page - a worker
    // has no Supabase client), or from the page when the wait times out.
    PUSH_SELF_TEST: "push_self_test",

    // ---- The eleven silent modules --------------------------------------
    // Every one of these eleven club_features keys had a switch, a surface
    // and no event, so docs/audit/usage-queries.sql could only ever answer
    // "nothing measures it" about them - a telemetry gap that reads exactly
    // like disuse and must never be mistaken for it. One event each, at the
    // surface that is the module's own point.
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
    // 202609190002 added seven club_features keys ahead of their features,
    // and docs/audit/usage-queries.sql rightly reported "no telemetry" for
    // them while there was nothing behind them. Five have been built since
    // (202609220002, 202609220004, 202609220005, and the client-only
    // benchmark tracker) and shipped without an event, which turned that
    // honest answer into a gap. One each, at the surface that is the
    // module's own point.
    //
    // A coach closed a task: made contact, or marked it not relevant.
    COACH_TASK_CLOSED: "coach_task_closed",
    // A new member answered the onboarding challenge offer, either way. The
    // decline is the half no other row records: onboarding_challenge_respond
    // enrols nobody on a no.
    ONBOARDING_CHALLENGE_RESPONDED: "onboarding_challenge_responded",
    // A club leader opened the monthly owner report and it loaded.
    OWNER_REPORT_VIEWED: "owner_report_viewed",
    // A member opened one benchmark's history on the progress screen.
    BENCHMARK_OPENED: "benchmark_opened",
    // A workout post's author saved who trained with them.
    TRAINING_PARTNERS_TAGGED: "training_partners_tagged",

    // ---- N10: uncaught errors -------------------------------------------
    // An exception nobody caught, or a promise rejection nobody handled,
    // anywhere on the page. write_failed's discipline and its reason: the
    // app had no way to know it was broken until a member said so. Carries
    // the error's CLASS, which of our own script files threw and where, and
    // a short hash of the message - never the message itself, never the
    // stack. An error message is not code-authored text: a JSON.parse
    // failure quotes the input, a TypeError can name a value, a rejected
    // fetch can carry a URL with a query string. The hash still groups
    // identical errors together; it cannot be read back into the text.
    CLIENT_ERROR: "client_error",
  });
  const KNOWN = new Set(Object.values(EVENTS));

  // The subset of the above that counts a member as active for the week,
  // per the WCAM definition in docs/community/metrics.md. Kept as data so
  // a rollup query and this client cannot drift apart.
  //
  // COMM-233 reviewed every Phase 2 name against the definition rather than
  // letting a new event default into or out of the set:
  // - challenge_joined, challenge_completed and event_rsvp were already
  //   qualifying activity types under the spec 78 definition, and now have
  //   real producers. No change.
  // - coach_congratulate_sent counts, for the coach who sent it. The row's
  //   user_id is the actor, so the celebrated member is never made active
  //   by somebody else's action - the comment or post it writes reaches
  //   them through post_created / comment_created on their own behalf when
  //   they answer it.
  // - weekly_recap_shared counts, on the same reading as achievement_shared
  //   already in this list: a share is a post the member published.
  // - leaderboard_viewed, weekly_recap_opened, search_performed and
  //   directory_opened do not. Viewing is not the bar the definition sets
  //   (posting, commenting, reacting, joining, attending, or opening a
  //   community item somebody else made); a roster and a search box are
  //   navigation, not participation.
  // - push_opt_in does not. Changing a notification setting is account
  //   configuration, not community activity.
  //
  // COMM-300 adds attendance_recorded, and it counts. "Attending" is named
  // outright in the spec 78 definition this list implements, and training is
  // the strongest participation the club has: a member who showed up and
  // trained is active for that week whether or not they posted about it.
  // This is the one qualifying activity WCAM has been missing since Phase 0,
  // and the only one on this list that can be true for a member who never
  // opened the Community tab.
  //
  // COMM-307 adds classmates_card_viewed and it does NOT count, on exactly
  // the reasoning leaderboard_viewed already uses: viewing is not the bar the
  // definition sets. The card appearing is not something the member did - it
  // is something their training and somebody else's happened to make true -
  // and the training that produced it is already counted, once, as
  // attendance_recorded. Counting the card too would count one member's
  // session twice and would also make a member active for a week on the
  // strength of another member's session. A follow or a profile open from the
  // card counts, through member_followed and profile_opened, because those
  // are the member acting.
  //
  // The eleven-module pass reviewed each of its own new names the same way,
  // one at a time, and added exactly two:
  // - welcome_sent counts. welcomeNewMember() writes a real comment through
  //   add_post_comment, and "created a comment" is the definition's own first
  //   bullet. It bypasses the composer, so no COMMENT_CREATED bus event is
  //   emitted for it - this is a gap in the existing count being closed, not
  //   a new kind of activity being admitted.
  // - member_of_week_published counts, FOR THE PUBLISHING COACH, on exactly
  //   coach_congratulate_sent's reasoning: the row's user_id is the actor,
  //   and recognising a member in front of the club is the same act of
  //   community participation from the same side of it. The recognised
  //   member is never made active by somebody else's action.
  // Everything else the pass added does not count, and each for a stated
  // reason rather than by default:
  // - announcement_viewed, monthly_recap_viewed and new_member_post_viewed
  //   are views, and viewing is not the bar the definition sets - the same
  //   call leaderboard_viewed and classmates_card_viewed already made. NOTE
  //   that the WCAM
  //   definition's "opened an announcement" clause still has no producer:
  //   announcements are rendered inline in an archive and in a feed card,
  //   never opened, so there is no open to record. Recorded here so the
  //   clause is not mistaken for something this event implements.
  // - club_wod_result_attached does not. The member is already counted for
  //   the day they trained, through attendance_recorded, and attaching a
  //   result they already logged is the same session reaching a second
  //   surface, not a second act.
  // - post_photo_attached and mention_inserted do not. Both happen INSIDE a
  //   composer, before anything is published; the publish itself is
  //   post_created / comment_created and already counts. An abandoned draft
  //   must never make anyone active.
  // - outward_share_completed does not. It is a share to somewhere that is
  //   not this club - the same distinction the module map already draws
  //   between workout_shared and outward_share.
  // - streak_nudge_opened does not, because notification_opened fires on the
  //   same tap and already counts that member once.
  // - engagement_flag_actioned does not. It is staff triage of a queue, the
  //   administrative half of coach_tools rather than a community act, and the
  //   coach becomes active through the pfanie they then send.
  // - app_opened, push_permission and push_self_test do not. Opening the app
  //   is not participation, and a permission or a device test is account
  //   configuration - push_opt_in's own reasoning, unchanged.
  //
  // The five built-after-their-switches names, reviewed the same way. NONE
  // of them counts, each for its own reason:
  // - coach_task_closed does not. It is a work queue being cleared, the same
  //   staff triage engagement_flag_actioned is; the coach becomes active
  //   through the congratulation, welcome or post the contact produces.
  // - onboarding_challenge_responded does not, although an ACCEPT enrols the
  //   member in a challenge and challenge_joined counts. WCAM is decided by
  //   name, and this one name carries the decline too - counting it would
  //   make "no thanks" a week of community activity. The accept path emits
  //   no CHALLENGE_JOINED bus event today (onboarding_challenge_respond is a
  //   direct RPC), so an accepted onboarding challenge is not yet counted as
  //   a join: raised, not changed here, because fixing it is a bus emission
  //   in challenges.js and a decision about the challenge module's numbers,
  //   not an analytics allow-list edit.
  // - owner_report_viewed does not. A view, and a leader reading the club's
  //   figures is administration - leaderboard_viewed's reasoning twice over.
  // - benchmark_opened does not. It is a member reading their own private
  //   training log; the training itself is already counted, once, as
  //   attendance_recorded.
  // - training_partners_tagged does not. It happens on a post that already
  //   counted its author through post_created, and the members it names are
  //   never made active by it - the same "somebody else's action" line
  //   member_of_week_published draws.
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

  // The server rejects a props payload over 4 KB (the
  // analytics_events_props_size trigger). It measures pg_column_size()
  // on the stored jsonb, which is not the same number as the length of
  // the JSON text we send, so the client trims against a smaller budget
  // and leaves headroom rather than betting the two measurements agree.
  const MAX_PROPS_BYTES = 4096;
  const PROPS_BUDGET_BYTES = 3072;

  // The one-to-one mappings from the product event bus (COMM-012) to a
  // tracked analytics name. Only genuinely one-to-one entries belong
  // here. WORKOUT_COMPLETED, PR_CREATED, MEMBER_JOINED and
  // ACHIEVEMENT_UNLOCKED are deliberately absent: completing a workout is
  // not sharing one, and unlocking an achievement is not sharing it, so
  // mapping them would inflate WCAM with actions that are not community
  // participation.
  //
  // COMM-300 maps ATTENDANCE_RECORDED, which was on that absent list until
  // Phase 3 for a different reason - it had no producer at all. It has one
  // now (flushOutbox() in cloud.js), and unlike WORKOUT_COMPLETED it is
  // already deduplicated to one emit per member per calendar day, which is
  // what makes it a genuinely one-to-one mapping rather than a per-set
  // firehose. It counts for WCAM; see ACTIVE_MEMBER_EVENTS above for why
  // that is not the same call as mapping WORKOUT_COMPLETED would be.
  const BUS_EVENT_MAP = Object.freeze({
    POST_CREATED: EVENTS.POST_CREATED,
    COMMENT_CREATED: EVENTS.COMMENT_CREATED,
    REACTION_CREATED: EVENTS.REACTION_ADDED,
    CHALLENGE_JOINED: EVENTS.CHALLENGE_JOINED,
    CHALLENGE_COMPLETED: EVENTS.CHALLENGE_COMPLETED,
    EVENT_REGISTERED: EVENTS.EVENT_RSVP,
    ATTENDANCE_RECORDED: EVENTS.ATTENDANCE_RECORDED,
  });

  // COMM-170. What each bridged bus payload contributes to the analytics
  // row, key by key. A bus payload is built for its consumers
  // (notifications needs the mention list, achievements needs the author),
  // not for this table, so it is projected rather than stored whole. Two
  // reasons: the props shape stays a stable, documented contract that a
  // producer cannot widen by accident, and member-authored text (a
  // mention's display name, a caption) never reaches analytics. Anything
  // not listed here is dropped, including a key a future producer adds.
  const BUS_PROP_KEYS = Object.freeze({
    POST_CREATED: ["post_id", "post_type", "visibility", "has_media"],
    COMMENT_CREATED: ["post_id", "comment_id", "parent_comment_id"],
    REACTION_CREATED: ["post_id", "reaction_type"],
    CHALLENGE_JOINED: ["challenge_id", "challenge_type"],
    CHALLENGE_COMPLETED: ["challenge_id", "challenge_type"],
    EVENT_REGISTERED: ["event_id", "rsvp_status"],
    // COMM-300. The calendar day only. The bus payload is already just
    // {occurred_on}, and the allow-list is what keeps it that way if a
    // later producer widens it: a workout title or a result string must
    // never reach this table off a training log entry.
    ATTENDANCE_RECORDED: ["occurred_on"],
  });
  // Counted, not carried: an array prop is stored as its length so the
  // signal survives without the contents. `mentions` is the live case.
  const BUS_COUNT_KEYS = Object.freeze({ COMMENT_CREATED: { mentions: "mention_count" } });

  // COMM-233. The same discipline for the hand-tracked Phase 2 events,
  // which have no bus payload to project: the props each one may carry,
  // by name. A key not listed here is dropped before the row is built, so
  // a call site cannot attach a challenge's rules text, a recap figure's
  // sentence, or what the member typed into the search box - the three
  // free-text leaks this ticket set out to make impossible rather than
  // merely avoided by hand at each call site.
  //
  // Only the Phase 2 names have entries. The Phase 1 events keep passing
  // their props through untouched: their call sites are already pinned by
  // test/community-analytics-surfaces.test.mjs, and retro-fitting an
  // allow-list onto them would be a silent behaviour change on events that
  // are already in the table, which is exactly what SCHEMA_VERSION exists
  // to make visible. An event with no entry is not "unprotected", it is
  // "not narrowed here".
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
    // COMM-307. A count and a surface. Never a user_id, never a handle: the
    // card's whole content is other members' identities, and a props
    // allow-list is the thing that keeps them from riding along into a table
    // whose read grant is community.analytics.view.
    [EVENTS.CLASSMATES_CARD_VIEWED]: ["rows", "source"],
    // The session shape. display_mode is the enum "standalone"/"browser" and
    // platform is a coarse bucket ("ios", "android", "other") derived from the
    // user agent - never the user agent string itself, which is long enough to
    // be a fingerprint and is already carried, deliberately and only, on a
    // support report the member chose to send.
    [EVENTS.APP_OPENED]: ["display_mode", "platform"],
    [EVENTS.PUSH_PERMISSION]: ["status", "source", "display_mode"],
    [EVENTS.PUSH_SELF_TEST]: ["result"],
    // The eleven. Counts, enums and surfaces only. Specifically NOT here, and
    // each for its own reason: the announcement title (member-visible club
    // text, but still text), the recognised member's id on
    // member_of_week_published and the flagged member's id on
    // engagement_flag_actioned (both are a row ABOUT another member, and
    // analytics_events is readable by anyone holding community.analytics.view),
    // and above all the mentioned member on mention_inserted - a table of "who
    // gets tagged by whom" is a social graph nobody asked to publish.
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
    // The five. Never the member the task, report row or tag is ABOUT: a
    // coach task is a named member the club thinks needs a call, and a tag
    // is who trained beside whom - both are rows about other people, in a
    // table community.analytics.view can read. The owner report's figures
    // stay out too; months is how far back it goes, not what it says. And
    // benchmark_opened carries no score, no benchmark name and no exercise
    // id - a custom lift's id is per-device and would fingerprint a member.
    [EVENTS.COACH_TASK_CLOSED]: ["action", "rule", "overdue"],
    [EVENTS.ONBOARDING_CHALLENGE_RESPONDED]: ["accepted"],
    [EVENTS.OWNER_REPORT_VIEWED]: ["months"],
    [EVENTS.BENCHMARK_OPENED]: ["kind", "retest_due", "has_best"],
    [EVENTS.TRAINING_PARTNERS_TAGGED]: ["count"],
    // N10. See installErrorCapture() for how each one is derived. No
    // message, no stack, no URL beyond the basename of one of our own files.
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
  // OFFLINE. Injected by configure(), the same way the client and the user
  // id are, so this file still names no transport and no queue.
  //
  // Until this existed an event recorded with no connection was DROPPED: the
  // insert's fetch rejected, the catch below swallowed it, and the row was
  // gone. That is defensible for a lost packet and indefensible as the
  // offline story of an offline-first app - a member who trains in a
  // basement with no signal, logs the session there, and syncs on the way
  // home was invisible in every number computed from this table, and
  // attendance_recorded (the one event that decides WCAM for somebody who
  // never opens the Community tab) was exactly the event most likely to be
  // recorded with no connection.
  //
  // queueRow(row) returns true if it took ownership of the row. It is
  // best-effort by contract: a queue that is unavailable or throws leaves
  // the old behaviour, which is a dropped row, and never a thrown error at
  // a call site that is only measuring something.
  let queueRow = null;
  let busUnsubscribes = [];
  // The dev switch. When on, a tracked event is logged to the console and
  // nothing is written, so a developer can watch the stream on a real
  // device without polluting the table. Flipping the global at runtime
  // wins over whatever configure() was given, which is what makes it
  // usable from a console on a device that is already running.
  let debugMode = false;
  function isDebug() {
    if (typeof window.HAIMUNIA_ANALYTICS_DEBUG === "boolean") return window.HAIMUNIA_ANALYTICS_DEBUG;
    return debugMode;
  }

  function byteLength(text) {
    if (typeof TextEncoder === "function") return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }

  // Drop keys until the payload fits the budget, largest value first, and
  // mark the row so a query can tell a trimmed payload from a small one.
  // Trimming beats rejecting: losing one oversized prop is better than
  // losing the whole event, and an oversized prop is nearly always a blob
  // somebody attached by accident.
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

  // Record one tracked event. Returns a promise resolving true when the
  // row was accepted, false otherwise.
  //
  // It never throws and never rejects. Analytics is measurement, not a
  // feature: a dropped row is acceptable, a broken compose button is not.
  // Callers are free to ignore the return value, and every caller does.
  function analyticsTrack(eventName, props) {
    try {
      if (!KNOWN.has(eventName)) {
        console.warn("[analytics] unknown event name, dropped: " + String(eventName));
        return Promise.resolve(false);
      }
      const fitted = fitProps(projectHandProps(eventName, props));
      let userId = null;
      try { userId = getUserId(); } catch (err) { userId = null; }

      // The dev switch is checked before the client, so it works on an
      // unconfigured helper too - watching the stream is exactly what a
      // developer wants before the session is ready.
      if (isDebug()) {
        console.log("[analytics] " + eventName, { props: fitted.props, user_id: userId || null, schema_version: SCHEMA_VERSION });
        return Promise.resolve(true);
      }
      const client = getClient();
      if (!client || typeof client.from !== "function") return Promise.resolve(false);

      // BL-16. What getUserId() answers decides whether the row can be
      // written at all, not only what it carries:
      //   a string   - a member with a profile row: stamp it;
      //   null       - a session whose user has NO profile row yet (the
      //                anonymous guest a first saved set creates): send null.
      //                user_id references profiles(id), so stamping that id
      //                is a foreign-key refusal, which PostgREST answers 409;
      //   undefined  - a session whose profile is not known yet: hold the
      //                row in memory until release() says it is;
      //   false      - no session: drop. anon holds no insert grant on the
      //                table, so the request could only be a 401.
      if (userId === false) return Promise.resolve(false);
      const row = {
        // A client id, so a row the outbox replays (two tabs, a send whose
        // answer was lost) is the same row and never a second one.
        id: newEventId(),
        event_name: eventName,
        props: fitted.props,
        schema_version: SCHEMA_VERSION,
        // Null is a legal value under the insert policy, which is what
        // makes a pre-profile event (an invite screen, a failed
        // redemption) recordable at all.
        user_id: userId || null,
      };
      if (!row.id) delete row.id;
      if (userId === undefined) return Promise.resolve(holdRow(row));
      return sendRow(client, row);
    } catch (err) {
      return Promise.resolve(false);
    }
  }

  function sendRow(client, row) {
    // Known-offline: queue without spending a round trip on a request
    // that cannot succeed. Same shape communityRpc() already uses for a
    // member's writes, and the same reason - navigator.onLine is a
    // reliable NO and an unreliable yes, so it is only ever read as the
    // negative.
    if (typeof navigator !== "undefined" && navigator.onLine === false && enqueueRow(row)) {
      return Promise.resolve(true);
    }
    return Promise.resolve(client.from("analytics_events").insert(row))
      .then((result) => {
        if (!result || !result.error) return true;
        const code = String(result.error.code || "");
        // BL-16. The same id again: the row is already there. Silent.
        if (code === "23505") return true;
        // An integrity or permission refusal is the server's final answer
        // about this row; queueing it would only ask the same question
        // again from every tab. Dropped, as a measurement may be.
        if (/^(23|42)/.test(code)) return false;
        // A rejected write is not automatically an offline one. The queue
        // itself decides nothing about that: it retries with backoff and
        // drops the row rather than ever showing a member a failed
        // measurement (see src/outbox.js's silent-row rules).
        return enqueueRow(row);
      })
      // The rejection branch is the offline one in practice: supabase-js
      // rejects rather than resolving with an error when the fetch itself
      // never left the device.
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
    for (const row of rows) { row.user_id = userId || null; sendRow(client, row); }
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

  // Hands one built row to the injected queue. Never throws: a queue that
  // is missing, unavailable or broken degrades to the behaviour this helper
  // had before it existed - the row is dropped - because a measurement must
  // never be able to break the surface it measures.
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

  // Hand the helper a Supabase client and a way to read the current user
  // id. Nothing calls this in Phase 0, which is exactly why the helper is
  // an inert no-op until COMM-170 wires it up: an unconfigured track()
  // returns false without touching the network.
  //
  // Passing attachToBus:false configures the writer without the bus
  // bridge, for a caller that wants to emit analytics by hand. Passing
  // debug:true turns on the console-only dev switch.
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
  // window "error" and "unhandledrejection" -> one client_error row each,
  // through analyticsTrack() above, so it inherits everything that already
  // has: the props allow-list, the 3 KB budget, the offline queue, and the
  // never-throws contract. This file is loaded before cloud.js and app.js,
  // which is what lets it see their boot-time errors at all.
  //
  // Member content cannot reach the row by construction, not by care:
  // - the message is hashed (fnv-1a, 8 hex), never sent;
  // - `file` is the basename only when it is one of this site's own .js
  //   files, and "other" for anything else (an extension, a vendor CDN, an
  //   inline handler) - never a URL, which can carry a query string;
  // - `name` is the error's class, and only when it looks like one;
  // - line and column are numbers.
  //
  // Bounded per page load: each distinct fingerprint is sent once, and at
  // most ERROR_CAP rows in total, so a render loop throwing on every frame
  // is one row and not a flood against the table's rate limits. Errors
  // raised before configure() are held (up to the same cap) and sent once a
  // client exists; a member who never turns on the cloud layer sends none.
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

  // Build the props for one uncaught error. Exposed for tests: the whole
  // privacy argument is this function's output shape.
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
    // app.js's top-level const: classic scripts share one global lexical
    // scope, so it is readable by name once app.js has run (and absent, not
    // wrong, for an error thrown before it has).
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
    // Bubble phase on window only: a failed <img>/<script> load fires a
    // plain Event that does not bubble to window, so it never reaches here
    // (posts.js already handles broken images in the capture phase).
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
