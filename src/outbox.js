// Launch-readiness audit, RELIABILITY: the community write outbox.
//
// THE GAP THIS CLOSES. README.md has always advertised "an IndexedDB outbox
// retries writes after connectivity returns", and that was true - for
// private_records only, the offline training log's own sync channel
// (flushOutbox() in cloud.js). Not one community write went through it: a
// post, comment, cheer, RSVP or coach progress entry made with no
// connection simply failed, showed an error, and was gone. The member
// retyped it or lost it. That is the gap RELIABILITY_AUDIT.md recorded, and
// this file is the queue that closes it.
//
// WHY A SEPARATE QUEUE from the private_records one. They have genuinely
// different semantics and merging them would make both worse:
//   * private_records is a LAST-WRITE-WINS mirror of local state, keyed
//     (user, record_type, record_id). Re-sending it is free, order does not
//     matter, and a superseded row can be dropped.
//   * a community write is an EVENT. Sending it twice creates two posts,
//     order matters (a comment must not precede its post), and a permanent
//     failure has to be shown to the member rather than silently retried.
// So this queue is FIFO, attempt-counted, backed off, and surfaces its own
// failures; the private_records one stays exactly as it is.
//
// TRANSPORT-AGNOSTIC ON PURPOSE. This file never imports the Supabase
// client and never names an RPC. cloud.js registers one handler per action
// via registerHandler(); the queue only knows how to persist, order, retry
// and report. That is what makes it testable in jsdom with no network, and
// it is why the whole engine can be exercised without a backend.
//
// EVERY QUEUED OP CARRIES AN IDEMPOTENCY KEY, generated once at enqueue and
// persisted with the row. That key is what makes retry safe: the server
// side (202609060014) returns the original result for a repeated key
// instead of writing again. A key generated per ATTEMPT would defeat the
// entire mechanism, so it is written once, at enqueue, and never
// regenerated - including across a browser restart, because it lives in
// IndexedDB with the row.
(function () {
  "use strict";

  // Five attempts with exponential backoff: ~1s, 2s, 4s, 8s, 16s. After
  // that the row is `failed` and waits for the member, rather than
  // retrying forever against something that is clearly not going to work.
  var MAX_ATTEMPTS = 5;
  var BASE_DELAY_MS = 1000;
  var MAX_DELAY_MS = 60000;

  // ---- SILENT ROWS -------------------------------------------------------
  //
  // A silent row is a measurement, not a member's action. Analytics is the
  // only caller (cloud.js registers the `analytics_event` handler), and it
  // arrives here because an offline event was being DROPPED outright - the
  // insert rejected, analyticsTrack() swallowed it, and the row was gone. A
  // member who trains in a basement with no signal was invisible in every
  // number this app computes.
  //
  // It rides this queue's persistence, ordering and reconnect drain, and
  // opts out of the three behaviours that exist for member WRITES and would
  // be wrong for telemetry:
  //
  //   1. IT NEVER BECOMES `failed`, so it never reaches the member-visible
  //      outbox surface. src/analytics.js's contract is that a failed
  //      analytics write is invisible and a dropped row is acceptable; a
  //      telemetry row sitting in a member's "these did not send" list with
  //      a Retry button next to it would be a bug in both directions.
  //      A silent row that exhausts its attempts, or hits a permanent
  //      error, is deleted.
  //   2. IT NEVER STOPS THE DRAIN. The FIFO stop-on-first-not-ready rule
  //      exists so a comment cannot land before its post. Analytics has no
  //      such causal chain, and a backed-off telemetry row that held up a
  //      real post would turn a measurement into an outage.
  //   3. IT IS CAPPED. post_impression fires once per card per feed
  //      session, so browsing a cached feed offline can mint rows by the
  //      hundred. Oldest-first trimming keeps the queue bounded, which is
  //      the same trade fitProps() already makes for oversized props:
  //      losing some telemetry beats an unbounded IndexedDB queue on
  //      somebody's phone.
  var SILENT_MAX = 200;

  // Errors that will never succeed on retry, so the row goes straight to
  // `failed` without burning five attempts and ~30 seconds first. Matched
  // against the server's own message text, which this repo's RPCs raise as
  // stable, documented strings (see docs/community/contracts.md).
  var PERMANENT_ERROR_RE = /not authorized|posting_restricted|recovery method required|at most|needs text or at least one photo|too many|invalid|not found|not an active participant/i;
  // Auth expiry is neither transient-and-retryable-right-now nor permanent:
  // the op is fine, the session is not. These pause the queue instead of
  // consuming an attempt, so a member whose token lapsed mid-queue does not
  // burn their retry budget before they have had a chance to sign back in.
  var AUTH_ERROR_RE = /jwt|token|session|expired|refresh/i;

  var handlers = {};
  var listeners = [];
  var flushing = false;
  var seqCounter = 0;

  function now() { return Date.now(); }

  function backoffMs(attempts) {
    var d = BASE_DELAY_MS * Math.pow(2, Math.max(0, attempts - 1));
    return Math.min(d, MAX_DELAY_MS);
  }

  function newKey() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    // Fallback for a jsdom/older environment with no randomUUID. Only ever
    // used as an idempotency key, never as a security token.
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function notify() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](); } catch (e) { /* a listener must not break the queue */ }
    }
  }

  function storeReady() {
    return typeof window.dbPutCommunityOutboxRow === "function"
      && typeof window.dbLoadCommunityOutbox === "function"
      && typeof window.dbDeleteCommunityOutbox === "function";
  }

  // ---------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------

  // registerHandler(action, fn). fn(args, row) -> Promise. It should throw
  // on failure; the thrown message decides transient vs permanent.
  function registerHandler(action, fn) { handlers[action] = fn; }

  function onChange(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  // enqueue(action, args, opts) -> the persisted row.
  //
  // The idempotency key is minted HERE, once. optimisticId lets a caller
  // correlate a queued op with a placeholder it painted in the UI.
  //
  // Security hunt (2026-09-11): opts.userId, new. Confirmed live: this queue
  // carried no notion of who enqueued a row, so a write typed while signed
  // in as one member and still pending when a DIFFERENT member signed in on
  // the same device - a shared coach tablet is the real scenario - drained
  // under the second member's session, attributing the first member's words
  // (or a coach's chal_record_progress entry) to someone who never sent
  // them. cloud.js now passes the enqueuing member's own id here; flush()
  // below refuses to send a row for anyone else.
  async function enqueue(action, args, opts) {
    if (!storeReady()) throw new Error("community outbox store unavailable");
    var options = opts || {};
    seqCounter += 1;
    var row = {
      id: newKey(),
      seq: now() * 1000 + (seqCounter % 1000),
      action: action,
      args: args || {},
      idempotencyKey: newKey(),
      attempts: 0,
      nextAttemptAt: 0,
      status: "pending",
      lastError: "",
      optimisticId: options.optimisticId || null,
      userId: options.userId || null,
      queuedAt: now(),
      silent: !!options.silent
    };
    await window.dbPutCommunityOutboxRow(row);
    if (row.silent) await trimSilent();
    notify();
    return row;
  }

  // Oldest-first, and only ever over SILENT rows: a member's queued post is
  // never trimmed to make room for an impression.
  async function trimSilent() {
    var rows = await list();
    var silent = rows.filter(function (r) { return r.silent; });
    if (silent.length <= SILENT_MAX) return;
    var excess = silent.slice(0, silent.length - SILENT_MAX);
    for (var i = 0; i < excess.length; i++) {
      try { await window.dbDeleteCommunityOutbox(excess[i].id); } catch (e) { /* best effort */ }
    }
  }

  async function list() {
    if (!storeReady()) return [];
    var rows = await window.dbLoadCommunityOutbox();
    // FIFO. IndexedDB getAll() returns key order, which is the random row
    // id here, so ordering is explicit rather than incidental.
    return (rows || []).slice().sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  }

  // Both counts are what the member is shown, so both exclude silent rows.
  // A telemetry row is not something anybody is waiting on.
  async function pendingCount() {
    var rows = await list();
    return rows.filter(function (r) { return r.status === "pending" && !r.silent; }).length;
  }

  async function failedCount() {
    var rows = await list();
    return rows.filter(function (r) { return r.status === "failed" && !r.silent; }).length;
  }

  // The drain. Processes strictly in FIFO order and STOPS at the first row
  // that is not ready or not sendable, so a later op can never overtake an
  // earlier one (a comment must not land before the post it belongs to).
  //
  // Security hunt (2026-09-11): context.userId, and the SKIP branch below.
  // A row enqueued while a DIFFERENT member was signed in (see enqueue()'s
  // own comment) is skipped, not sent and not stopped-on: it stays pending,
  // untouched, for whoever that session's rightful owner is to drain later,
  // and the current member's own rows keep flowing around it. This does not
  // weaken the FIFO ordering guarantee above - that guarantee is about one
  // member's own writes never overtaking each other, and a foreign row
  // never participates in that member's own causal chain.
  //
  // BL-16. One drain at a time ACROSS TABS. The queue lives in IndexedDB,
  // which every tab of the app shares, and `flushing` is per tab: two tabs
  // coming back online both listed the same rows and both sent them. An RPC
  // row carries an idempotency key and survived that; a table insert did
  // not. The Web Locks API serialises the drain per origin; a tab that finds
  // the lock taken skips this round, because the holder is draining the
  // same rows. Without the API (old engines, jsdom) it is per tab, as before.
  var FLUSH_LOCK = "haimunia-community-outbox-flush";
  async function flush(context) {
    if (flushing || !storeReady()) return { sent: 0, failed: 0, stopped: null };
    var locks = (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") ? navigator.locks : null;
    if (!locks) return flushHere(context);
    var entered = false;
    try {
      return await locks.request(FLUSH_LOCK, { ifAvailable: true }, function (lock) {
        entered = true;
        return lock ? flushHere(context) : { sent: 0, failed: 0, stopped: "busy" };
      });
    } catch (err) {
      if (entered) throw err;
      return flushHere(context);   // the lock manager itself refused
    }
  }

  async function flushHere(context) {
    if (flushing) return { sent: 0, failed: 0, stopped: null };
    flushing = true;
    var sent = 0, failed = 0, stopped = null, skipped = 0, dropped = 0;
    var ctxUserId = context && context.userId;
    try {
      var rows = await list();
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (row.status === "failed") continue;         // needs a manual decision
        if (row.userId && ctxUserId && row.userId !== ctxUserId) { skipped += 1; continue; }
        // Rule 2: a backed-off silent row is stepped over, never waited on.
        if (row.nextAttemptAt > now()) {
          if (row.silent) continue;
          stopped = "backoff"; break;
        }
        var handler = handlers[row.action];
        if (!handler && row.silent) {
          // Rule 1: an unsupported silent action is deleted, not surfaced.
          await window.dbDeleteCommunityOutbox(row.id);
          continue;
        }
        if (!handler) {
          // An op whose handler is not registered (an older queued action
          // after an app update that removed it). Not retryable, and not
          // silently droppable either - it becomes visible as failed.
          row.status = "failed";
          row.lastError = "unsupported action: " + row.action;
          await window.dbPutCommunityOutboxRow(row);
          failed += 1;
          continue;
        }
        var outcome = await runOne(handler, row, context);
        if (outcome === "sent") { sent += 1; continue; }
        if (outcome === "failed") { failed += 1; continue; }
        if (outcome === "dropped") { dropped += 1; continue; }
        // "retry" or "auth" - stop the drain to preserve ordering, unless
        // this is a silent row, which has no ordering to preserve (rule 2).
        if (row.silent) continue;
        stopped = outcome;
        break;
      }
    } finally {
      flushing = false;
    }
    notify();
    return { sent: sent, failed: failed, stopped: stopped, skipped: skipped, dropped: dropped };
  }

  async function runOne(handler, row, context) {
    try {
      await handler(row.args, row, context);
      await window.dbDeleteCommunityOutbox(row.id);
      return "sent";
    } catch (err) {
      var msg = (err && err.message) ? String(err.message) : String(err || "unknown error");
      if (AUTH_ERROR_RE.test(msg)) {
        // Do not consume an attempt; the op is fine, the session is not.
        // For a silent row this still returns "auth", and flush() steps over
        // it rather than stopping - the row waits for a real session the
        // same way a member's write does, it just does not hold up the queue.
        row.lastError = msg;
        await window.dbPutCommunityOutboxRow(row);
        return "auth";
      }
      row.attempts = (row.attempts || 0) + 1;
      row.lastError = msg;
      if (PERMANENT_ERROR_RE.test(msg) || row.attempts >= MAX_ATTEMPTS) {
        // Rule 1. A measurement that cannot be sent is a measurement that is
        // lost, which src/analytics.js already treats as acceptable. Putting
        // it in front of the member with a Retry button would not be.
        if (row.silent) {
          await window.dbDeleteCommunityOutbox(row.id);
          return "dropped";
        }
        row.status = "failed";
        row.nextAttemptAt = 0;
        await window.dbPutCommunityOutboxRow(row);
        return "failed";
      }
      row.nextAttemptAt = now() + backoffMs(row.attempts);
      await window.dbPutCommunityOutboxRow(row);
      return "retry";
    }
  }

  // Manual retry of one permanently-failed row: reset the counter and let
  // the drain pick it up again. The idempotency key is deliberately NOT
  // regenerated - if the original attempt actually did land server-side
  // before the response was lost, this retry must be recognised as the same
  // request and de-duplicated, not written a second time.
  async function retry(id) {
    var rows = await list();
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === id) {
        rows[i].status = "pending";
        rows[i].attempts = 0;
        rows[i].nextAttemptAt = 0;
        rows[i].lastError = "";
        await window.dbPutCommunityOutboxRow(rows[i]);
        notify();
        return true;
      }
    }
    return false;
  }

  async function retryAllFailed() {
    var rows = await list();
    var n = 0;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].status === "failed") { await retry(rows[i].id); n += 1; }
    }
    return n;
  }

  // Explicit discard. The ONLY path that removes a failed op, and it exists
  // so "never lose a queued action silently" stays true: nothing else
  // deletes a row the member has not seen succeed.
  async function discard(id) {
    if (!storeReady()) return false;
    await window.dbDeleteCommunityOutbox(id);
    notify();
    return true;
  }

  async function clearAll() {
    var rows = await list();
    for (var i = 0; i < rows.length; i++) await window.dbDeleteCommunityOutbox(rows[i].id);
    notify();
  }

  window.HaimuniaOutbox = {
    registerHandler: registerHandler,
    enqueue: enqueue,
    flush: flush,
    list: list,
    pendingCount: pendingCount,
    failedCount: failedCount,
    retry: retry,
    retryAllFailed: retryAllFailed,
    discard: discard,
    clearAll: clearAll,
    onChange: onChange,
    // Exposed for tests and for the UI's "try again in Ns" copy.
    _backoffMs: backoffMs,
    MAX_ATTEMPTS: MAX_ATTEMPTS
  };
})();
