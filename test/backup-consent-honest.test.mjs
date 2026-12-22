// daily P1-1: a member who installed yesterday was grandfathered on the second open (they had a
// name and a log, so the boot took them for a device from before the backup question), and the
// next save opened an anonymous backup without anyone asking. Grandfathering is now only for a
// device with no firstOpenDate, which every install since the question stamps.
// daily P1-2: an anonymous backup opens only in this browser, so it is never "מגובה" or
// "מסונכרן". The line says where the log really is and the one action that makes it real.
import { test } from "node:test";
import assert from "node:assert";
import FDBFactory from "fake-indexeddb/lib/FDBFactory";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { bootApp, bootCommunity, waitFor } from "./helpers/boot.mjs";

const DAY1 = "2026-11-16T18:05:00+02:00";
const DAY2 = "2026-11-17T18:05:00+02:00";
const SET = (id, date) => ({ id, exerciseId: "back-squat", weight: 60, reps: 5, sets: 1, date, type: "reps", ts: Date.parse(DAY1) });

test("a member from yesterday is asked on day two, and nothing leaves the device before the answer", async () => {
  const idb = new FDBFactory();
  const d1 = await bootApp({ indexedDB: idb, now: DAY1 });
  await d1.dbSetSetting("haimunia-demo:userName", "שחף");
  await d1.dbPut(SET("d1", "2026-11-16"));
  assert.equal(await d1.dbGetSetting("haimunia-demo:firstOpenDate"), "2026-11-16", "a fresh install stamps its first day");
  d1.close();

  const mock = createMockSupabase();
  const w = await bootCommunity(mock, { indexedDB: idb, now: DAY2 });
  assert.equal(w.haimuniaBackupConsentPending(), true, "not grandfathered");
  assert.match(w.renderBackupConsentCard(), /data-action="backup-consent-yes"/, "the question is on the screen");
  await w.dbPut(SET("d2", "2026-11-17"));
  w.dispatchEvent(new w.Event("haimunia-sync-needed"));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(mock.getUser(), null, "no anonymous account was opened");
  assert.equal((mock.db.private_records || []).length, 0, "no record left the device");
});

test("a device from before the question (no first-open date) is grandfathered once", async () => {
  const idb = new FDBFactory();
  const old = await bootApp({ indexedDB: idb });
  await old.dbPut(SET("old", "2026-01-01"));
  await old.dbSetSetting("haimunia-demo:userName", "ותיק");
  await old.dbSetSetting("haimunia-demo:firstOpenDate", null);
  await old.dbSetSetting("haimunia-demo:backupConsent", null);
  old.close();
  const w = await bootApp({ indexedDB: idb });
  assert.equal(w.haimuniaBackupConsentPending(), false);
  assert.equal(await w.dbGetSetting("haimunia-demo:backupConsent"), "grandfathered");
});

test("an anonymous backup is never called backed up or synced, on every surface", async () => {
  const mock = createMockSupabase();
  mock.setUser({ id: "anon-1", is_anonymous: true });
  const w = await bootCommunity(mock, { syncEnabled: true });
  await w.dbPut(SET("a1", new Date().toLocaleDateString("en-CA")));
  await w.reloadFromDb();
  await waitFor(() => w.cloudSyncActive(), 3000, 5, "the anonymous backup runs");
  assert.equal(w.cloudBackupReal(), false);
  assert.equal(w.cloudBackupStatusLine(), "במכשיר הזה בלבד", "Me's backup row");
  assert.match(w.cloudStorageStatusText(), /שמור במכשיר הזה\. כדי לשמור בחשבון ולראות בכל מכשיר: יצירת חשבון/);
  const panel = w.renderBackupSettingsPanel();
  assert.doesNotMatch(panel, /מגובה|מסונכרן/, "the backup page");
  assert.match(panel, /id="backupCredentials"/, "with the one action that makes it real");
  assert.doesNotMatch(w.renderJournalHeader("t"), /מסונכרן/, "the journal header");
});

test("no account and the question answered: the page offers an account, not a promise", async () => {
  const mock = createMockSupabase();
  const w = await bootCommunity(mock);
  await w.dbSetSetting("haimunia-demo:backupConsent", "yes");
  w.haimuniaSetBackupConsent("yes");
  assert.equal(w.cloudBackupStatusLine(), "במכשיר הזה בלבד");
  assert.match(w.renderBackupSettingsPanel(), /data-community-action="start-signup"/);
});

test("a signed-up account that syncs is backed up and synced", async () => {
  const mock = createMockSupabase();
  mock.setUser({ id: "u-real", is_anonymous: false, email: "real@members.haimuniya.invalid" });
  const w = await bootCommunity(mock, { syncEnabled: true });
  await waitFor(() => w.cloudBackupReal(), 3000, 5, "the account syncs");
  assert.match(w.cloudBackupStatusLine(), /^מגובה/);
  assert.match(w.renderJournalHeader("t"), /מסונכרן/);
});
