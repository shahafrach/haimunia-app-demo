// BL-62 (lab persona R, R-webkit-100-light): two tabs share one IndexedDB. Tab 2 deletes a set; tab 1, still showing
// its stale copy, edits it. The rule is DELETE WINS: the stale edit must not recreate the set, on disk or in the
// cloud outbox. On main the edit path fell back to the in-memory copy when the disk no longer had the row, and the
// full-record put brought it back; the lab usually missed it only because tab 1 often reloaded from disk first.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp, bootCommunity, sharedIndexedDB, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

async function twoTabsWithOneSet() {
  const idb = sharedIndexedDB();
  const one = await bootApp({ indexedDB: idb });
  await one.addMovement("BL62 Press", "Press");
  const mov = one.allMovements().find((m) => m.name === "BL62 Press");
  one.applyFieldValue("step", "weight", 40);
  one.applyFieldValue("step", "reps", 5);
  one.applyFieldValue("step", "sets", 1);
  await one.saveSet();
  const [entry] = one.entriesFor(mov.id);
  assert.ok(entry, "tab 1 logged a set");
  const two = await bootApp({ indexedDB: idb });
  assert.equal(two.entriesFor(mov.id).length, 1, "tab 2 sees it (one IndexedDB)");
  return { idb, one, two, mov, entry };
}

async function diskIds(window) {
  return (await window.dbLoadAll()).map((e) => e.id);
}

test("delete in tab 2, then tab 1 opens its stale copy for editing: nothing is edited, the set stays gone", async () => {
  const { idb, one, two, mov, entry } = await twoTabsWithOneSet();
  await two.deleteEntry(entry.id);
  assert.deepEqual(await diskIds(two), [], "deleted on disk");
  assert.equal(one.entriesFor(mov.id).length, 1, "tab 1 still shows its stale copy");

  await one.startEditEntry(entry.id);
  assert.equal(one.document.querySelector("[data-action='cancel-edit-entry']"), null, "no edit was opened");
  assert.equal(one.entriesFor(mov.id).length, 0, "tab 1 dropped its stale copy");
  assert.deepEqual(await diskIds(one), [], "and nothing was written");

  const fresh = await bootApp({ indexedDB: idb });
  assert.equal(fresh.entriesFor(mov.id).length, 0, "a reload shows the set gone");
});

test("tab 1 opened the edit before tab 2 deleted; saving the stale edit does not recreate the set", async () => {
  const { idb, one, two, mov, entry } = await twoTabsWithOneSet();
  await one.startEditEntry(entry.id);
  assert.ok(one.document.querySelector("[data-action='cancel-edit-entry']"), "tab 1 is editing");
  await two.deleteEntry(entry.id);

  one.applyFieldValue("step", "weight", 42);
  await one.saveSet();
  assert.deepEqual(await diskIds(one), [], "the stale edit wrote nothing (delete wins)");
  assert.equal(one.entriesFor(mov.id).length, 0, "and tab 1 no longer shows it");
  const queued = (await one.dbLoadSyncOutbox()).filter((r) => r.recordId === entry.id && !r.deleted);
  assert.deepEqual(queued, [], "nothing was queued that would bring it back in the cloud");

  for (const w of [one, two]) await w.reloadFromDb();
  const fresh = await bootApp({ indexedDB: idb });
  assert.equal(one.entriesFor(mov.id).length + two.entriesFor(mov.id).length + fresh.entriesFor(mov.id).length, 0,
    "reload both tabs (and a third): the set is gone everywhere");
});

test("a normal edit, with the row still on disk, still saves", async () => {
  const { one, mov, entry } = await twoTabsWithOneSet();
  await one.startEditEntry(entry.id);
  one.applyFieldValue("step", "weight", 45);
  await one.saveSet();
  const onDisk = (await one.dbLoadAll()).find((e) => e.id === entry.id);
  assert.equal(onDisk && onDisk.weight, 45);
  assert.equal(one.entriesFor(mov.id).length, 1);
});

test("sync merge: a set deleted here and still waiting in the outbox is not brought back by the server's older copy", async () => {
  const { one, mov, entry } = await twoTabsWithOneSet();
  await one.deleteEntry(entry.id);
  await one.dbPutSyncOutboxRow({ id: `strength_entry:${entry.id}`, recordType: "strength_entry", recordId: entry.id, payload: {}, deleted: true, queuedAt: Date.now(), userId: null });
  const pending = new Set((await one.dbLoadSyncOutbox()).filter((r) => r.deleted).map((r) => r.id));
  assert.ok(pending.has(`strength_entry:${entry.id}`), "the delete waits in the outbox");
  await one.applyRemotePrivateRecord({ record_type: "strength_entry", record_id: entry.id, payload: { ...entry }, deleted_at: null, updated_at: new Date().toISOString() }, pending);
  assert.deepEqual(await diskIds(one), [], "the server's undeleted copy did not recreate it (delete wins)");
  await one.applyRemotePrivateRecord({ record_type: "strength_entry", record_id: entry.id, payload: { ...entry }, deleted_at: null, updated_at: new Date().toISOString() });
  assert.deepEqual(await diskIds(one), [entry.id], "without a pending delete the same remote row is applied, as before");
  void mov;
});

// Lab run 48274756755: the set still came back after reload in 5 R runs. Two tabs share the sync outbox. Tab 1's
// flush read the set's upsert row; while it was uploading, tab 2's delete replaced that row; tab 1 then removed the
// row by id after its upload, so the delete never went up and the server kept the set.

test("flush: a delete written by another tab while an upsert of the same set is uploading is kept and sent next", async () => {
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", recovery_verified_at: "2026-09-01T00:00:00Z" }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: "2026-09-01T00:00:00Z" }],
    private_records: [],
  });
  mock.setUser({ id: "u1", is_anonymous: false });
  const sent = [];
  let hold = null;
  const from = mock.client.from;
  mock.client.from = (t) => {
    const q = from(t);
    if (t !== "private_records") return q;
    const upsert = q.upsert.bind(q);
    q.upsert = (payload, opts) => {
      if (payload.record_id !== "set-bl62") return upsert(payload, opts);
      sent.push({ deleted: !!payload.deleted_at });
      if (!hold) return upsert(payload, opts);
      const gate = hold;
      return { then: (ok, bad) => gate.then(() => upsert(payload, opts)).then(ok, bad) };
    };
    return q;
  };
  const window = await bootCommunity(mock, { syncEnabled: true });
  await waitFor(() => window.cloudSyncActive && window.cloudSyncActive(), 4000);
  let release;
  hold = new Promise((r) => { release = r; });
  const key = "strength_entry:set-bl62";
  await window.dbPutSyncOutboxRow({ id: key, recordType: "strength_entry", recordId: "set-bl62", payload: { id: "set-bl62" }, deleted: false, queuedAt: 1000, userId: "u1" });
  window.dispatchEvent(new window.Event("haimunia-sync-needed"));
  await waitFor(() => sent.length === 1, 4000);
  // Tab 2 deletes the set while tab 1's upload of it is in flight.
  await window.dbPutSyncOutboxRow({ id: key, recordType: "strength_entry", recordId: "set-bl62", payload: {}, deleted: true, queuedAt: 2000, userId: "u1" });
  hold = null;
  release();
  await waitFor(() => (mock.db.private_records || []).some((r) => r.record_id === "set-bl62"), 4000);
  await new Promise((r) => setTimeout(r, 50)); // the flush's own clean-up after the upload
  const left = await window.dbGetSyncOutboxRow(key);
  assert.ok(left && left.deleted, "the newer delete is still in the outbox, not removed by the older upload");
  window.dispatchEvent(new window.Event("haimunia-sync-needed"));
  await waitFor(() => sent.some((s) => s.deleted), 4000);
  assert.ok(sent.some((s) => s.deleted), "the delete reached the server");
  const row = (mock.db.private_records || []).find((r) => r.record_id === "set-bl62");
  assert.ok(row && row.deleted_at, "and the server's row ends deleted");
});
