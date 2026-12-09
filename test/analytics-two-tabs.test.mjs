// BL-16. Two tabs open: POST /rest/v1/analytics_events answered 409 Conflict
// (lab persona R, PR 216), and once 401.
//
// THE CAUSE, read from the lab's own log and the schema, not guessed:
// - analytics_events has no client key at all (id defaults on the server), so
//   the 409 was never a duplicate id. It was a FOREIGN-KEY refusal:
//   user_id references profiles(id), and a guest's first saved set creates an
//   ANONYMOUS session that has no profile row. app_opened in each tab stamped
//   that id; PostgREST answers 23503 with 409.
// - the refused row was then queued in the community outbox, which every tab
//   shares (IndexedDB) and every tab drained on its own: the same refusal again
//   from each tab, 7 to 11 times a run.
// - the 401 is the anon role (no session), which holds no insert grant.
//
// THE FIX: the id is stamped only once loadProfile() has found the row (null
// for a session without one, held while unknown, dropped with no session);
// every row carries a client id, so a replay is the same row and a duplicate
// answer (23505) is silent; an integrity or permission refusal is never queued;
// and the outbox drain is serialised across tabs with the Web Locks API.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outboxSrc = fs.readFileSync(path.join(root, "src", "outbox.js"), "utf8");
const analyticsSrc = fs.readFileSync(path.join(root, "src", "analytics.js"), "utf8");
const VERIFIED = "2026-09-01T00:00:00Z";

// A stand-in for analytics_events that answers the way PostgREST does: the
// primary key (23505) and the profiles foreign key (23503) both give HTTP 409.
function analyticsServer(profileIds) {
  const rows = [];
  const answers = [];
  let auto = 0;
  function insert(row) {
    if (row.user_id && !profileIds.has(row.user_id)) {
      answers.push(409);
      return { error: { code: "23503", message: "insert or update on table \"analytics_events\" violates foreign key constraint" } };
    }
    const id = row.id || "srv-" + (++auto);
    if (rows.some((r) => r.id === id)) {
      answers.push(409);
      return { error: { code: "23505", message: "duplicate key value violates unique constraint \"analytics_events_pkey\"" } };
    }
    rows.push({ ...row, id });
    answers.push(201);
    return { error: null };
  }
  return { rows, answers, insert, conflicts: () => answers.filter((s) => s === 409).length };
}

// One origin's lock manager, shared by the tabs, with the ifAvailable rule.
function sharedLocks() {
  const held = new Set();
  return {
    async request(name, opts, fn) {
      if (held.has(name)) return fn(null);
      held.add(name);
      try { return await fn({ name }); } finally { held.delete(name); }
    },
  };
}

// One tab's outbox engine over the store every tab shares (IndexedDB).
function tab(store, locks) {
  const win = {
    crypto: { randomUUID: () => "k" + Math.random().toString(16).slice(2) },
    async dbPutCommunityOutboxRow(row) { store.set(row.id, JSON.parse(JSON.stringify(row))); },
    async dbLoadCommunityOutbox() { return [...store.values()].map((r) => JSON.parse(JSON.stringify(r))); },
    async dbDeleteCommunityOutbox(id) { store.delete(id); },
  };
  const nav = locks ? { locks } : {};
  return new Function("window", "crypto", "navigator", outboxSrc + "\nreturn window.HaimuniaOutbox;")(win, win.crypto, nav);
}

async function seedQueue(store, locks, n) {
  const writer = tab(store, locks);
  for (let i = 0; i < n; i++) {
    await writer.enqueue("analytics_event", { row: { id: "evt-" + i, event_name: "app_opened", props: {}, schema_version: 1, user_id: "u1" } }, { userId: "u1", silent: true });
  }
}

// The handler's shape in cloud.js: an insert, silent on a duplicate. The two
// tabs answer slowly, so their drains really overlap.
function handlerFor(server) {
  return async (args) => {
    await new Promise((r) => setTimeout(r, 5));
    const { error } = server.insert(args.row);
    if (error && error.code === "23505") return;
    if (error) throw new Error(error.message);
  };
}

test("two tabs flush the same queue: zero 409s and one row per event", async () => {
  const store = new Map();
  const locks = sharedLocks();
  const server = analyticsServer(new Set(["u1"]));
  await seedQueue(store, locks, 6);
  const one = tab(store, locks), two = tab(store, locks);
  one.registerHandler("analytics_event", handlerFor(server));
  two.registerHandler("analytics_event", handlerFor(server));

  const [a, b] = await Promise.all([one.flush({ userId: "u1" }), two.flush({ userId: "u1" })]);
  assert.equal(server.conflicts(), 0, "no request answered 409");
  assert.equal(server.rows.length, 6, "one row per event");
  assert.deepStrictEqual(new Set(server.rows.map((r) => r.id)).size, 6);
  assert.equal(store.size, 0, "the queue is empty");
  assert.equal(a.sent + b.sent, 6);
  assert.ok(a.stopped === "busy" || b.stopped === "busy", "the second tab stepped aside while the first drained");
});

test("the cause, kept as a control: without a shared lock both tabs send the same rows", async () => {
  const store = new Map();
  const server = analyticsServer(new Set(["u1"]));
  await seedQueue(store, null, 6);
  const one = tab(store, null), two = tab(store, null);
  one.registerHandler("analytics_event", handlerFor(server));
  two.registerHandler("analytics_event", handlerFor(server));
  await Promise.all([one.flush({ userId: "u1" }), two.flush({ userId: "u1" })]);
  assert.ok(server.answers.length > 6, "each tab sent the rows the other was sending");
  assert.equal(server.rows.length, 6, "and the client id still kept it to one row per event");
});

test("a drain that throws inside the lock is not run a second time outside it", async () => {
  const store = new Map();
  const locks = sharedLocks();
  await seedQueue(store, locks, 1);
  const t = tab(store, locks);
  let calls = 0;
  t.registerHandler("analytics_event", async () => { calls++; throw new Error("network unreachable"); });
  await t.flush({ userId: "u1" });
  assert.equal(calls, 1);
});

// ---- src/analytics.js: who the row is stamped with --------------------------

function makeAnalytics(getUserId, server) {
  const queued = [];
  const win = { navigator: { onLine: true }, console: { warn() {}, log() {} } };
  const api = new Function("window", "navigator", "TextEncoder", "crypto", analyticsSrc + "\nreturn window.HaimuniaAnalytics;")(win, win.navigator, TextEncoder, globalThis.crypto);
  const client = { from: () => ({ insert: (row) => Promise.resolve(server.insert(row)) }) };
  api.configure({ client, getUserId, attachToBus: false, queueRow: (row) => { queued.push(row); return true; } });
  return { api, queued };
}

test("a session whose profile is not known yet is held, then sent once it is, with no user_id (BL-15)", async () => {
  const server = analyticsServer(new Set(["u1"]));
  let known = undefined;
  const { api, queued } = makeAnalytics(() => known, server);
  assert.equal(await api.track("app_opened", { display_mode: "browser", platform: "other" }), true);
  assert.equal(server.answers.length, 0, "no request while the profile is unknown");
  known = "u1";
  assert.equal(api.release(), 1);
  await waitFor(() => server.rows.length === 1, 1000);
  assert.equal("user_id" in server.rows[0], false, "no user_id on the row (BL-15)");
  assert.match(server.rows[0].id, /^[0-9a-f-]{36}$/, "a client id");
  assert.equal(queued.length, 0);
});

test("a session with no profile row writes user_id null, never the anonymous id", async () => {
  const server = analyticsServer(new Set());
  const { api } = makeAnalytics(() => null, server);
  assert.equal(await api.track("app_opened", {}), true);
  assert.equal(server.conflicts(), 0);
  assert.equal("user_id" in server.rows[0], false, "no user_id on the row (BL-15)");
});

test("no session: nothing is sent (anon has no insert grant, it could only be a 401)", async () => {
  const server = analyticsServer(new Set());
  const { api, queued } = makeAnalytics(() => false, server);
  assert.equal(await api.track("app_opened", {}), false);
  assert.equal(server.answers.length, 0);
  assert.equal(queued.length, 0);
});

test("a duplicate answer is success, and a refusal is never queued for every tab to repeat", async () => {
  const server = analyticsServer(new Set(["u1"]));
  const { api, queued } = makeAnalytics(() => "u1", server);
  const realInsert = server.insert;
  server.insert = (row) => ({ error: { code: "23505", message: "duplicate key" } });
  assert.equal(await api.track("app_opened", {}), true, "the row is already there");
  server.insert = (row) => ({ error: { code: "23503", message: "foreign key" } });
  assert.equal(await api.track("app_opened", {}), false);
  server.insert = (row) => ({ error: { code: "42501", message: "permission denied" } });
  assert.equal(await api.track("app_opened", {}), false);
  assert.equal(queued.length, 0, "neither went to the outbox");
  server.insert = realInsert;
});

test("sign-out discards held rows, so the next session never inherits them", async () => {
  const server = analyticsServer(new Set(["u2"]));
  let known = undefined;
  const { api } = makeAnalytics(() => known, server);
  await api.track("app_opened", {});
  assert.equal(api.discardHeld(), 1);
  known = "u2";
  assert.equal(api.release(), 0);
  assert.equal(server.answers.length, 0);
});

// ---- end to end through cloud.js ------------------------------------------

function guardedMock(seed, user) {
  const mock = createMockSupabase(seed);
  mock.setUser(user);
  const server = { answers: [] };
  const from = mock.client.from.bind(mock.client);
  mock.client.from = (table) => {
    const q = from(table);
    if (table !== "analytics_events") return q;
    const insert = q.insert.bind(q);
    q.insert = (row) => {
      const profiles = mock.db.profiles || [];
      if (row.user_id && !profiles.some((p) => p.id === row.user_id)) {
        server.answers.push(409);
        return { then: (ok) => Promise.resolve({ error: { code: "23503", message: "violates foreign key constraint" } }).then(ok) };
      }
      if (row.id && mock.db.analytics_events.some((r) => r.id === row.id)) {
        server.answers.push(409);
        return { then: (ok) => Promise.resolve({ error: { code: "23505", message: "duplicate key" } }).then(ok) };
      }
      server.answers.push(201);
      return insert(row);
    };
    return q;
  };
  return { mock, server };
}

test("end to end: a guest's anonymous session records app_opened with user_id null and no 409", async () => {
  const { mock, server } = guardedMock({ profiles: [], invite_redemptions: [], analytics_events: [] }, { id: "anon-1", is_anonymous: true });
  const window = await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => mock.db.analytics_events.some((r) => r.event_name === "app_opened"), 4000);
  const row = mock.db.analytics_events.find((r) => r.event_name === "app_opened");
  assert.equal("user_id" in row, false, "no user_id on the row (BL-15)");
  assert.equal(server.answers.filter((s) => s === 409).length, 0);
  assert.equal((await window.HaimuniaOutbox.list()).filter((r) => r.silent).length, 0, "nothing queued to repeat");
});

test("end to end: a member's app_opened is sent once the profile has loaded, with no user_id (BL-15)", async () => {
  const { mock, server } = guardedMock({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", recovery_verified_at: VERIFIED }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
    analytics_events: [],
  }, { id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" });
  await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => mock.db.analytics_events.some((r) => r.event_name === "app_opened"), 4000);
  assert.equal("user_id" in mock.db.analytics_events.find((r) => r.event_name === "app_opened"), false, "no user_id on the row (BL-15)");
  assert.equal(server.answers.filter((s) => s === 409).length, 0);
});

test("end to end: a queued row stamped with a profile-less id is sent with null, and a replayed id is silent", async () => {
  const { mock, server } = guardedMock({ profiles: [], invite_redemptions: [], analytics_events: [{ id: "evt-dup", event_name: "app_opened", props: {}, schema_version: 1, user_id: null }] }, { id: "anon-2", is_anonymous: true });
  const window = await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => mock.db.analytics_events.some((r) => r.event_name === "app_opened" && r.id !== "evt-dup"), 4000);
  await window.HaimuniaOutbox.enqueue("analytics_event", { row: { id: "evt-old", event_name: "attendance_recorded", props: {}, schema_version: 1, user_id: "anon-2" } }, { userId: "anon-2", silent: true });
  await window.HaimuniaOutbox.enqueue("analytics_event", { row: { id: "evt-dup", event_name: "app_opened", props: {}, schema_version: 1, user_id: null } }, { userId: "anon-2", silent: true });
  await window.HaimuniaOutbox.flush({ userId: "anon-2" });
  const old = mock.db.analytics_events.find((r) => r.id === "evt-old");
  assert.ok(old, "the queued row landed");
  assert.equal("user_id" in old, false, "a row queued before BL-15 loses its user_id before it is sent");
  assert.equal(mock.db.analytics_events.filter((r) => r.id === "evt-dup").length, 1, "one row per event");
  assert.equal((await window.HaimuniaOutbox.list()).filter((r) => r.silent).length, 0, "the duplicate left the queue silently");
  assert.equal(server.answers.filter((s) => s === 409).length, 1, "only the deliberate replay of evt-dup met a 409, and it was silent");
});
