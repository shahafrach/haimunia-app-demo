// COMM-012. The product event bus: producers emit(), consumers on(), so no feature reaches into
// another's internals. A classic script before cloud.js and app.js; everything is on
// window.HaimuniaEvents.
(function () {
  "use strict";

  // The full typed list. ATTENDANCE_RECORDED ({occurred_on}) comes from flushOutbox() in cloud.js,
  // but only as a courtesy: the attendance_log row is written by a server trigger on
  // private_records, so nothing may depend on this event firing.
  const EVENTS = Object.freeze({
    WORKOUT_COMPLETED: "WORKOUT_COMPLETED",
    PR_CREATED: "PR_CREATED",
    ATTENDANCE_RECORDED: "ATTENDANCE_RECORDED",
    ACHIEVEMENT_UNLOCKED: "ACHIEVEMENT_UNLOCKED",
    CHALLENGE_JOINED: "CHALLENGE_JOINED",
    CHALLENGE_COMPLETED: "CHALLENGE_COMPLETED",
    EVENT_REGISTERED: "EVENT_REGISTERED",
    POST_CREATED: "POST_CREATED",
    COMMENT_CREATED: "COMMENT_CREATED",
    REACTION_CREATED: "REACTION_CREATED",
    MEMBER_JOINED: "MEMBER_JOINED",
  });
  const KNOWN = new Set(Object.keys(EVENTS));

  // type -> Set of handlers (a double subscribe is idempotent).
  const handlers = new Map();

  // An unknown type throws in development (HAIMUNIA_DEV, or a local origin) and warns elsewhere.
  function isDev() {
    if (typeof window.HAIMUNIA_DEV === "boolean") return window.HAIMUNIA_DEV;
    const host = (window.location && window.location.hostname) || "";
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "" || host.endsWith(".local");
  }

  function reject(message) {
    if (isDev()) throw new Error("[eventbus] " + message);
    console.warn("[eventbus] " + message);
    return false;
  }

  function isPlainPayload(payload) {
    return payload !== null && typeof payload === "object" && !Array.isArray(payload);
  }

  // Returns an unsubscribe function that removes only this handler, once.
  function on(type, handler) {
    if (!KNOWN.has(type)) {
      reject("unknown event type on subscribe: " + String(type));
      return function noop() {};
    }
    if (typeof handler !== "function") {
      reject("handler for " + type + " is not a function");
      return function noop() {};
    }
    let set = handlers.get(type);
    if (!set) { set = new Set(); handlers.set(type, set); }
    set.add(handler);
    let live = true;
    return function unsubscribe() {
      if (!live) return false;
      live = false;
      const current = handlers.get(type);
      if (!current) return false;
      const removed = current.delete(handler);
      if (current.size === 0) handlers.delete(type);
      return removed;
    };
  }

  // Returns the number of handlers invoked (0 if dropped). No deep clone, no await: a consumer
  // owns its own failure and never makes a producer wait.
  function emit(type, payload) {
    if (!KNOWN.has(type)) {
      reject("unknown event type on emit: " + String(type));
      return 0;
    }
    const body = payload === undefined ? {} : payload;
    if (!isPlainPayload(body)) {
      reject("payload for " + type + " must be a plain object");
      return 0;
    }
    const set = handlers.get(type);
    if (!set || set.size === 0) return 0;
    // Snapshot before dispatch. A handler is allowed to subscribe or
    // unsubscribe while it runs, and neither should change who this
    // particular emit delivers to.
    const snapshot = Array.from(set);
    let delivered = 0;
    for (const handler of snapshot) {
      delivered++;
      // Handlers are isolated. One consumer throwing must not stop the
      // rest: an achievements bug must not silently cost a member their
      // notification.
      try {
        const result = handler(body, type);
        if (result && typeof result.catch === "function") {
          result.catch((err) => console.error("[eventbus] async handler failed for " + type, err));
        }
      } catch (err) {
        console.error("[eventbus] handler failed for " + type, err);
      }
    }
    return delivered;
  }

  // Drops every subscription (tests, full sign-out).
  function reset() {
    handlers.clear();
  }

  // Read-only, for tests and for bridges checking whether they are attached.
  function handlerCount(type) {
    const set = handlers.get(type);
    return set ? set.size : 0;
  }

  window.HaimuniaEvents = { EVENTS, on, emit, reset, handlerCount, isKnown: (t) => KNOWN.has(t) };
  // Flat alias: HaimuniaEvents.emit(PRODUCT_EVENTS.POST_CREATED, {...}).
  window.PRODUCT_EVENTS = EVENTS;
})();
