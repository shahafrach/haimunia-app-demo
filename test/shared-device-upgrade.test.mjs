// tech P1-1, the update path. A member on 5.9.0, signed in, backup on, the log already uploaded to
// the account, updates: no ownership question, no mixing, sync goes on. The same for a stale owner
// flag on a log that already went up to this account, and for a sign-up that upgrades the
// anonymous session on the same device (same id).
import { test } from "node:test";
import assert from "node:assert";
import FDBFactory from "fake-indexeddb/lib/FDBFactory";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { bootApp, bootCommunity, waitFor } from "./helpers/boot.mjs";

const UID = "u-owner";
const TODAY = new Date().toLocaleDateString("en-CA");
const SETS = ["o-1", "o-2"].map((id, k) => ({ id, exerciseId: "back-squat", weight: 100 + k, reps: 5, sets: 1, date: TODAY, type: "reps", ts: 1765000000000 + k }));

async function device590(owner) {
  const idb = new FDBFactory();
  const w = await bootApp({ indexedDB: idb });
  for (const s of SETS) await w.dbPut(s);
  await w.dbClearSyncOutbox(); // 5.9.0 had uploaded them already
  await w.dbSetSetting("haimunia-demo:backupConsent", "yes");
  await w.dbSetSetting("haimunia-demo:userName", "שחף");
  await w.dbSetSetting("haimunia-demo:logOwnerUserId", owner);
  w.close();
  return idb;
}
function server(uid) {
  const mock = createMockSupabase();
  mock.db.private_records = SETS.map((s) => ({ user_id: uid, record_type: "strength_entry", record_id: s.id, payload: s, deleted_at: null, created_at: "2026-12-01T10:00:00.000Z", updated_at: "2026-12-01T10:00:00.000Z" }));
  mock.setUser({ id: uid, is_anonymous: false, email: `${uid}@members.haimuniya.invalid` });
  return mock;
}
const LS = (uid) => ({ "haimunia-demo:historySyncedFor": uid, "haimunia-demo:backupAnswerFor": JSON.stringify({ uid, answer: "yes" }) });

async function updatesSilently(owner, uid = UID) {
  const idb = await device590(owner);
  const mock = server(uid);
  const w = await bootCommunity(mock, { indexedDB: idb, syncEnabled: true, localStorage: LS(uid) });
  await waitFor(() => w.communityFirstPullDone(), 4000, 5, "the pull ran");
  assert.doesNotMatch(w.renderBackupConsentCard(), /data-log-owner-question|data-account-backup/, "no question");
  assert.equal(await w.haimuniaLogOwnerIs(uid), true);
  assert.deepEqual((await w.dbLoadAll()).map((e) => e.id).sort(), ["o-1", "o-2"], "the same log, no duplicates");
  await w.dbPut({ ...SETS[0], id: "o-3", ts: Date.now() });
  await waitFor(() => mock.db.private_records.some((r) => r.record_id === "o-3" && r.user_id === uid), 3000, 5, "the next save uploads");
}

test("5.9.0, signed in, backup on, log uploaded, no owner flag: silent", () => updatesSilently(null));
test("5.9.0 with the owner flag already this account: silent", () => updatesSilently(UID));
test("a stale owner flag on a log already uploaded to this account: silent", () => updatesSilently("old-deleted-user"));
test("sign-up on the same device upgrades the anonymous session (same id): silent", () => updatesSilently("anon-same", "anon-same"));
