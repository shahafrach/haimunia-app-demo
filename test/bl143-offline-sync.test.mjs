// BL-143: full offline use. Two devices of one account, each with its own IndexedDB, against ONE
// private_records table that applies the server's triggers (helpers/privateRecordsServer.mjs).
// Each device goes offline (navigator.onLine false, every request answering "Failed to fetch"),
// changes things, and comes back with the "online" event, the way a phone does.
//
//   1. the outbox uploads in the order things were done, once the connection is back
//   2. two offline edits of one set: the later edit wins on both devices, whichever uploads last
//   3. a delete and an earlier offline edit: the delete wins, and nothing resurrects
//   4. an edit made after the other device's delete wins (last write wins), on both devices
//   5. a set logged offline and uploaded late still reaches a device that pulled in between
//      (the pull cursor was the upload's own queue time; it is server time now)
import { test } from "node:test";
import assert from "node:assert";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createPrivateRecordsServer, attachServer } from "./helpers/privateRecordsServer.mjs";

const UID = "u1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function device(server) {
  const mock = createMockSupabase({
    profiles: [{ id: UID, handle: "dana", display_name: "דנה", emoji: "🔥", recovery_verified_at: "2026-12-20T00:00:00Z" }],
    circle_members: [],
  });
  mock.setUser({ id: UID, is_anonymous: false, email: "dana@members.haimuniya.invalid" });
  const net = { on: true };
  attachServer(mock.client, server, { userId: () => UID, online: () => net.on });
  const w = await bootCommunity(mock, { syncEnabled: true });
  const d = {
    w, net,
    async offline() {
      net.on = false;
      Object.defineProperty(w.navigator, "onLine", { value: false, configurable: true });
      w.dispatchEvent(new w.Event("offline"));
    },
    async online() {
      net.on = true;
      Object.defineProperty(w.navigator, "onLine", { value: true, configurable: true });
      w.dispatchEvent(new w.Event("online"));
    },
    outbox: async () => (await w.dbLoadSyncOutbox()).filter((r) => r.recordType === "strength_entry"),
    async entry(id) { return ((await w.buildBackupPayload()).entries || []).find((e) => e.id === id) || null; },
    async put(rec) { await w.dbPut(rec); await w.reloadFromDb(); },
    async del(id) { await w.dbDelete(id); await w.reloadFromDb(); },
  };
  // Boot pulled and flushed: wait until the first pull is done, so later pulls are the ones under test.
  await waitFor(() => w.communityFirstPullDone(), 4000, 5, "first pull");
  return d;
}
const row = (server, id) => server.rows.find((r) => r.record_type === "strength_entry" && r.record_id === id);
const SET = (id, over) => Object.assign({ id, exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: "2026-12-20", ts: Date.now(), updatedAt: Date.now() }, over || {});
async function outboxIs(d, n) { let got = -1; await waitFor(() => { d.outbox().then((r) => { got = r.length; }); return got === n; }, 4000, 10, `outbox holds ${n}`); }
const synced = (d) => outboxIs(d, 0);
// Waits until the device's copy of a set passes the check (null when the set is gone).
async function entryIs(d, id, ok, label) { let hit = false; await waitFor(() => { d.entry(id).then((e) => { hit = ok(e); }); return hit; }, 3000, 10, label); }

test("offline writes stay queued, then upload in the order they were made", async () => {
  const server = createPrivateRecordsServer();
  const order = [];
  const upsert = server.upsert;
  server.upsert = (p) => { for (const r of [].concat(p)) if (r.record_type === "strength_entry") order.push(r.record_id); return upsert(p); };
  const a = await device(server);
  await a.offline();
  // Ids that sort the other way round from the order they are logged.
  for (const id of ["z-first", "m-second", "a-third"]) { await a.put(SET(id)); await sleep(5); }
  await outboxIs(a, 3);
  assert.equal(order.length, 0, "nothing reached the server while offline");
  assert.ok(await a.entry("a-third"), "the log has the set offline");
  await a.online();
  await synced(a);
  assert.deepEqual(order, ["z-first", "m-second", "a-third"], "uploaded in the order they were made");
  assert.equal(server.rows.filter((r) => r.record_type === "strength_entry").length, 3);
});

test("two offline edits of one set: the later edit wins on the server and on both devices", async () => {
  const server = createPrivateRecordsServer();
  const a = await device(server);
  await a.put(SET("s1", { weight: 100 }));
  await waitFor(() => !!row(server, "s1"), 3000, 5, "s1 uploaded");
  const b = await device(server);
  assert.equal((await b.entry("s1")).weight, 100, "B pulled s1");
  await a.offline(); await b.offline();
  const t = Date.now();
  await a.put(SET("s1", { weight: 105, updatedAt: t + 10 }));   // earlier edit
  await b.put(SET("s1", { weight: 110, updatedAt: t + 20 }));   // later edit
  await outboxIs(a, 1); await outboxIs(b, 1);
  // The later edit reaches the server first, the earlier one last: the earlier must not win.
  await b.online(); await synced(b);
  await a.online(); await synced(a);
  assert.equal(row(server, "s1").payload.weight, 110, "the server keeps the later edit");
  await entryIs(a, "s1", (e) => !!e && e.weight === 110, "A takes the later edit");
  await b.online();
  await sleep(100);
  assert.equal((await b.entry("s1")).weight, 110, "B keeps its edit");
});

test("a delete beats an earlier offline edit, and nothing resurrects", async () => {
  const server = createPrivateRecordsServer();
  const a = await device(server);
  await a.put(SET("s2", { weight: 80 }));
  await waitFor(() => !!row(server, "s2"), 3000, 5, "s2 uploaded");
  const b = await device(server);
  assert.ok(await b.entry("s2"), "B pulled s2");
  await a.offline(); await b.offline();
  await b.put(SET("s2", { weight: 85, updatedAt: Date.now() }));  // B edits first
  await sleep(20);
  await a.del("s2");                                              // A deletes after
  await outboxIs(a, 1); await outboxIs(b, 1);
  // The delete uploads first, then the older edit tries to bring the set back.
  await a.online(); await synced(a);
  assert.ok(row(server, "s2").deleted_at, "the server row is deleted");
  await b.online(); await synced(b);
  assert.ok(row(server, "s2").deleted_at, "the older edit did not undelete it");
  await entryIs(b, "s2", (e) => !e, "B drops s2");
  // A second round trip on both: still gone everywhere.
  await a.online(); await b.online(); await sleep(150);
  assert.equal(await a.entry("s2"), null, "not back on A");
  assert.equal(await b.entry("s2"), null, "not back on B");
  // And the other upload order: the edit first, the delete after.
  await a.put(SET("s3", { weight: 60 }));
  await waitFor(() => !!row(server, "s3"), 3000, 5, "s3 uploaded");
  await b.online();
  await entryIs(b, "s3", (e) => !!e, "B pulled s3");
  await a.offline(); await b.offline();
  await b.put(SET("s3", { weight: 65, updatedAt: Date.now() }));
  await sleep(20);
  await a.del("s3");
  await outboxIs(a, 1); await outboxIs(b, 1);
  await b.online(); await synced(b);
  await a.online(); await synced(a);
  assert.ok(row(server, "s3").deleted_at, "the later delete wins over the edit that arrived first");
  await b.online();
  await entryIs(b, "s3", (e) => !e, "B drops s3");
});

test("an edit made after the other device's delete wins, and both devices keep it", async () => {
  const server = createPrivateRecordsServer();
  const a = await device(server);
  await a.put(SET("s4", { weight: 70 }));
  await waitFor(() => !!row(server, "s4"), 3000, 5, "s4 uploaded");
  const b = await device(server);
  await a.offline(); await b.offline();
  await a.del("s4");
  await sleep(20);
  await b.put(SET("s4", { weight: 72.5, updatedAt: Date.now() }));
  await outboxIs(a, 1); await outboxIs(b, 1);
  await a.online(); await synced(a);
  await b.online(); await synced(b);
  assert.equal(row(server, "s4").deleted_at, null, "the later edit is live on the server");
  assert.equal(row(server, "s4").payload.weight, 72.5);
  await a.online();
  await entryIs(a, "s4", (e) => !!e && e.weight === 72.5, "A takes the later edit back");
});

test("a set logged offline and uploaded late reaches a device that pulled in between", async () => {
  const server = createPrivateRecordsServer();
  const a = await device(server);
  const b = await device(server);
  await a.offline();
  await a.put(SET("late", { weight: 90 }));          // queued now, uploaded much later
  await outboxIs(a, 1);
  await sleep(30);
  await b.put(SET("b-now", { weight: 50 }));          // B uploads and pulls after A's queue time
  await waitFor(() => !!row(server, "b-now"), 3000, 5, "B's set uploaded");
  await b.online(); await sleep(100);
  await a.online(); await synced(a);
  const up = row(server, "late");
  assert.ok(Date.parse(up.updated_at) < Date.parse(row(server, "b-now").updated_at), "the late row carries its older queue time");
  await b.online();
  await entryIs(b, "late", (e) => !!e, "B pulls the late set");
});
