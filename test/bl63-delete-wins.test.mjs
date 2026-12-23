// BL-63: delete wins. Two windows share one IndexedDB (two tabs of one origin). Tab 2 deletes a set; tab 1 still
// holds its stale copy, and its first pull and outbox flush are held (lab persona R delays them by 2 s), so the
// server's older live copy reaches tab 1 only AFTER the delete. Every local delete writes a tombstone in its own
// transaction (src/db.js), and edit open, edit save and applyRemotePrivateRecord refuse an undeleted copy whose last
// change is not newer than it. The deleted set must never come back: not in tab 1, not on disk, not in a third tab.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp, sharedIndexedDB } from "./helpers/boot.mjs";

async function twoTabsWithOneSet() {
  const idb = sharedIndexedDB();
  const one = await bootApp({ indexedDB: idb });
  await one.addMovement("BL63 Press", "Press");
  const mov = one.allMovements().find((m) => m.name === "BL63 Press");
  one.applyFieldValue("step", "weight", 40);
  one.applyFieldValue("step", "reps", 5);
  one.applyFieldValue("step", "sets", 1);
  await one.saveSet();
  const [entry] = one.entriesFor(mov.id);
  assert.ok(entry, "tab 1 logged a set");
  // The held flush: the upsert tab 1 queued for the set, as the server will hold it once it lands.
  const queued = (await one.dbLoadSyncOutbox()).find((r) => r.recordId === entry.id);
  assert.ok(queued && !queued.deleted, "tab 1 queued the set for the cloud");
  const serverRow = { record_type: "strength_entry", record_id: entry.id, payload: queued.payload, deleted_at: null,
    updated_at: new Date(queued.queuedAt).toISOString() };
  const two = await bootApp({ indexedDB: idb });
  assert.equal(two.entriesFor(mov.id).length, 1, "tab 2 sees it (one IndexedDB)");
  return { idb, one, two, mov, entry, serverRow };
}

const diskIds = async (w) => (await w.dbLoadAll()).map((e) => e.id);
const later = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test("held flush: tab 2 deletes, then tab 1's held pull brings the older live copy; the set never comes back", async () => {
  const { idb, one, two, mov, entry, serverRow } = await twoTabsWithOneSet();
  await later();
  await two.deleteEntry(entry.id);
  assert.deepEqual(await diskIds(two), [], "deleted on disk");
  const tomb = await two.dbGetDeletion("strength_entry", entry.id);
  assert.ok(tomb && tomb.deletedAt >= entry.updatedAt, "the delete wrote its tombstone");

  // Tab 1's held boot pull finally runs and applies the server's older live row.
  await one.applyRemotePrivateRecord(serverRow);
  await one.reloadFromDb();
  assert.deepEqual(await diskIds(one), [], "the older server copy was refused: nothing on disk");
  assert.equal(one.entriesFor(mov.id).length, 0, "tab 1 no longer shows it after its pull");

  // Tab 1's held flush: the outbox row for the set is the delete now, never the live copy.
  const rows = (await one.dbLoadSyncOutbox()).filter((r) => r.recordId === entry.id);
  assert.deepEqual(rows.map((r) => r.deleted), [true], "the only queued write for the set is its delete");

  const third = await bootApp({ indexedDB: idb });
  assert.equal(third.entriesFor(mov.id).length, 0, "a third tab, reloaded, shows the set gone");
});

test("delete in tab 2, then tab 1 opens its stale copy: no edit opens, the set stays gone", async () => {
  const { idb, one, two, mov, entry } = await twoTabsWithOneSet();
  await two.deleteEntry(entry.id);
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
  await later();
  await two.deleteEntry(entry.id);
  one.applyFieldValue("step", "weight", 42);
  await one.saveSet();
  assert.deepEqual(await diskIds(one), [], "the stale edit wrote nothing (delete wins)");
  assert.equal(one.entriesFor(mov.id).length, 0, "and tab 1 no longer shows it");
  const live = (await one.dbLoadSyncOutbox()).filter((r) => r.recordId === entry.id && !r.deleted);
  assert.deepEqual(live, [], "nothing was queued that would bring it back in the cloud");
  const fresh = await bootApp({ indexedDB: idb });
  assert.equal(fresh.entriesFor(mov.id).length, 0, "a third tab shows it gone");
});

test("a normal edit, with no delete, still saves", async () => {
  const { one, mov, entry } = await twoTabsWithOneSet();
  await one.startEditEntry(entry.id);
  one.applyFieldValue("step", "weight", 45);
  await one.saveSet();
  const onDisk = (await one.dbLoadAll()).find((e) => e.id === entry.id);
  assert.equal(onDisk && onDisk.weight, 45);
  assert.equal(one.entriesFor(mov.id).length, 1);
});

test("undo removes the tombstone first and restamps the set, so the restore is newer than the delete", async () => {
  const { two, mov, entry } = await twoTabsWithOneSet();
  await later();
  await two.deleteEntry(entry.id);
  const tomb = await two.dbGetDeletion("strength_entry", entry.id);
  await later();
  await two.restoreEntry(entry);
  assert.equal(await two.dbGetDeletion("strength_entry", entry.id), null, "the tombstone is gone");
  const back = (await two.dbLoadAll()).find((e) => e.id === entry.id);
  assert.ok(back && back.updatedAt > tomb.deletedAt, "the restored set is stamped after the delete");
  const q = (await two.dbLoadSyncOutbox()).find((r) => r.recordId === entry.id);
  assert.ok(q && !q.deleted && q.queuedAt > tomb.deletedAt, "the queued restore is newer than the delete (the server accepts it)");
  assert.equal(two.entriesFor(mov.id).length, 1);
});

test("a remote copy changed AFTER the local delete still applies (a real edit elsewhere wins over an older delete)", async () => {
  const { one, two, entry, serverRow } = await twoTabsWithOneSet();
  await two.deleteEntry(entry.id);
  const tomb = await two.dbGetDeletion("strength_entry", entry.id);
  const newer = { ...serverRow, payload: { ...serverRow.payload, weight: 50, updatedAt: tomb.deletedAt + 1000 } };
  await one.applyRemotePrivateRecord(newer);
  const onDisk = (await one.dbLoadAll()).find((e) => e.id === entry.id);
  assert.equal(onDisk && onDisk.weight, 50);
});

test("every local delete path writes its tombstone; types with no stamp are judged by the server's updated_at", async () => {
  const w = await bootApp();
  const del = [
    ["strength_entry", "dbDelete"], ["wod_entry", "dbDeleteWodEntry"], ["bodyweight", "dbDeleteBodyweight"],
    ["measure_type", "dbDeleteMeasureType"], ["measurement", "dbDeleteMeasurement"],
    ["movement", "dbDeleteMovementRecord"], ["custom_wod", "dbDeleteCustomWod"],
  ];
  for (const [type, fn] of del) {
    await w[fn](`x-${type}`);
    assert.ok(await w.dbGetDeletion(type, `x-${type}`), `${fn} writes a ${type} tombstone`);
  }
  const tomb = await w.dbGetDeletion("movement", "x-movement");
  const old = { record_type: "movement", record_id: "x-movement", payload: { id: "x-movement", name: "Old", category: "Press" },
    deleted_at: null, updated_at: new Date(tomb.deletedAt - 60000).toISOString() };
  await w.applyRemotePrivateRecord(old);
  assert.equal((await w.dbLoadMovements()).length, 0, "an older unstamped movement is refused");
  await w.applyRemotePrivateRecord({ ...old, updated_at: new Date(tomb.deletedAt + 60000).toISOString() });
  assert.equal((await w.dbLoadMovements()).length, 1, "a newer one applies");
});

test("tombstones older than 90 days are pruned", async () => {
  const w = await bootApp();
  await w.dbDelete("old-set");
  const day = 24 * 60 * 60 * 1000;
  const t = (await w.dbGetDeletion("strength_entry", "old-set")).deletedAt;
  assert.equal(await w.dbPruneDeletions(t + 89 * day), 0, "kept at 89 days");
  assert.equal(await w.dbPruneDeletions(t + 91 * day), 1, "gone after 90");
  assert.equal(await w.dbGetDeletion("strength_entry", "old-set"), null);
});

// N5 (lab persona R, "click timeout" in step 2): tab 1 has the edit sheet open on the set when tab 2's delete reaches
// it through a reload from the shared IndexedDB (its pull, cloud.js). The sheet has nothing left to show, so it drew
// nothing, but its state stayed open: the page kept its scroll lock and the dialog registry still said "a dialog is
// open", so the back gesture and Escape went to a sheet nobody could see. A reload that drops the entry closes it.
test("the edit sheet is open in tab 1 when tab 2's delete arrives: the sheet closes for real, no scroll lock is left", async () => {
  const { one, two, mov, entry } = await twoTabsWithOneSet();
  // The first set's celebration and whatever follows it: close them, so the edit sheet is the only dialog.
  for (let i = 0; i < 5 && one.currentAppDialog(); i++) one.currentAppDialog().close();
  assert.equal(one.currentAppDialog() && one.currentAppDialog().overlayId, undefined, "nothing open before the edit");
  one.openEditSheet(entry.id);
  assert.ok(one.document.getElementById("editSheetOverlay"), "tab 1 shows the edit sheet");
  assert.equal(one.document.body.style.overflow, "hidden", "the page under the sheet is locked");
  await two.deleteEntry(entry.id);
  await one.reloadFromDb();
  one.render();
  assert.equal(one.entriesFor(mov.id).length, 0, "tab 1 no longer has the set");
  assert.equal(one.document.getElementById("editSheetOverlay"), null, "no edit sheet on the screen");
  const left = one.currentAppDialog(); assert.equal(left, null, "no dialog is left open behind the screen: " + (left && left.overlayId));
  assert.equal(one.document.body.style.overflow, "", "the page scrolls again");
});
