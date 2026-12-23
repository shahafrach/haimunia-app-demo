// tech P1-2 and P2-3. PostgREST answers at most max_rows (1,000) rows a request. The first pull
// on a new phone asked for 20,000 in one request, so a member with 2,700 records got the oldest
// 1,000, and "download my data" was cut the same way. The mock now enforces the cap, the pull and
// the export page through a keyset, and each page is written in one IndexedDB transaction.
import { test } from "node:test";
import assert from "node:assert";
import { createMockSupabase, MAX_ROWS } from "./helpers/mockSupabase.mjs";
import { bootApp, bootCommunity, waitFor } from "./helpers/boot.mjs";

const ME = "u-long";
const N = 2700;
// Two years of sets. Some share one updated_at (one upload batch), and every third was queued
// offline, so its created_at is later than the updated_at of rows after it in the order.
function rows() {
  const out = [];
  for (let k = 0; k < N; k++) {
    const day = new Date(Date.UTC(2025, 0, 1) + Math.floor(k / 4) * 86400000);
    const updated = new Date(day.getTime() + (k % 4 === 3 ? 0 : k % 4) * 1000).toISOString();
    const created = k % 3 === 0 ? new Date(day.getTime() + 40 * 86400000).toISOString() : updated;
    const id = "p-" + String(k).padStart(4, "0");
    out.push({ user_id: ME, record_type: "strength_entry", record_id: id, payload: { id, exerciseId: "back-squat", weight: 60 + (k % 40), reps: 5, sets: 1, date: day.toISOString().slice(0, 10), type: "reps", ts: day.getTime() + k }, deleted_at: null, created_at: created, updated_at: updated });
  }
  return out;
}
function signedIn() {
  const mock = createMockSupabase();
  mock.db.private_records = rows();
  mock.setUser({ id: ME, is_anonymous: false, email: "long@members.haimuniya.invalid", created_at: new Date().toISOString() });
  return mock;
}

test("the mock answers at most max_rows rows, as PostgREST does", async () => {
  const mock = signedIn();
  const { data } = await mock.client.from("private_records").select("record_id").limit(20000);
  assert.equal(MAX_ROWS, 1000);
  assert.equal(data.length, 1000);
});

test("a new phone restores all 2,700 records in pages, with no outbox echo and a cursor that skips nothing", async () => {
  const mock = signedIn();
  const w = await bootCommunity(mock, { syncEnabled: true });
  await waitFor(() => w.communityFirstPullDone(), 20000, 20, "first pull");
  const local = await w.dbLoadAll();
  assert.equal(local.length, N, "every record arrived");
  assert.equal(new Set(local.map((e) => e.id)).size, N);
  assert.equal((await w.dbLoadSyncOutbox()).filter((r) => r.recordType === "strength_entry").length, 0, "pulled rows are not queued back up");
  // The cursor sits after the newest server time read, so the next pull reads only what is new.
  const cursor = await w.dbGetSetting(`haimunia-demo:syncCursor2:${ME}`);
  assert.ok(cursor && rows().every((r) => r.created_at < cursor || r.updated_at < cursor), "the cursor is past every row read");
  // A row another device uploads after a time offline: old updated_at, new created_at.
  const late = { ...rows()[5], record_id: "p-late", payload: { ...rows()[5].payload, id: "p-late" }, created_at: new Date(Date.parse(cursor) + 60000).toISOString() };
  mock.db.private_records.push(late);
  w.dispatchEvent(new w.Event("online"));
  let ids = [];
  await waitFor(() => { w.dbLoadAll().then((v) => { ids = v.map((e) => e.id); }); return ids.includes("p-late"); }, 8000, 20, "the late row arrives on the next pull");
});

test("download my data holds all 2,700 records", async () => {
  const mock = signedIn();
  const w = await bootCommunity(mock, { syncEnabled: true });
  const out = await w.communityBuildSelfExport();
  assert.equal(out.data.private_records.length, N);
  assert.equal(new Set(out.data.private_records.map((r) => r.record_id)).size, N);
  assert.ok(!out.unavailable.includes("private_records"));
});

test("one page of pulled rows is written in one transaction", async () => {
  const w = await bootApp();
  let txs = 0;
  const db = await new Promise((r) => { const q = w.indexedDB.open("haimunia-demo-db"); q.onsuccess = () => r(q.result); });
  db.close();
  const proto = Object.getPrototypeOf(db);
  const orig = proto.transaction;
  // Only this window's database: other tests' windows share the prototype.
  proto.transaction = function (names, mode) { if (this._rawDatabase === db._rawDatabase && mode === "readwrite" && [].concat(names).includes("entries")) txs++; return orig.apply(this, arguments); };
  try { await w.applyRemotePrivateRecords(rows().slice(0, 1000)); } finally { proto.transaction = orig; }
  assert.equal((await w.dbLoadAll()).length, 1000);
  assert.equal(txs, 1, "one readwrite transaction for 1,000 rows");
});
