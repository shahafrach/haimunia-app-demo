// tech P1-1. Two members on one phone: B signs in where A's log lives. Before the fix, B's
// records were pulled into A's log, and a yes to backup uploaded A's log under B's account.
// Now B is asked whether the log is theirs. No parks A's log for A, and B starts empty; when A
// signs in again, A's log comes back by itself. Nothing of A's is ever uploaded under B.
import { test } from "node:test";
import assert from "node:assert";
import FDBFactory from "fake-indexeddb/lib/FDBFactory";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { bootApp, bootCommunity, waitFor } from "./helpers/boot.mjs";

const TODAY = new Date().toLocaleDateString("en-CA");
const A_SETS = ["a-1", "a-2", "a-3"].map((id, k) => ({ id, exerciseId: "back-squat", weight: 100 + k, reps: 5, sets: 1, date: TODAY, type: "reps", ts: Date.now() + k }));
const B_ROWS = ["b-1", "b-2", "b-3"].map((id, k) => {
  const at = new Date(Date.UTC(2026, 11, 1 + k)).toISOString();
  return { user_id: "u-b", record_type: "strength_entry", record_id: id, payload: { id, exerciseId: "deadlift", weight: 140 + k, reps: 3, sets: 1, date: "2026-12-0" + (1 + k), type: "reps", ts: Date.parse(at) }, deleted_at: null, created_at: at, updated_at: at };
});

// A's phone: three sets, the log owned by A, A's name.
async function phoneOfA() {
  const idb = new FDBFactory();
  const a = await bootApp({ indexedDB: idb });
  for (const s of A_SETS) await a.dbPut(s);
  await a.dbSetSetting("haimunia-demo:logOwnerUserId", "u-a");
  await a.dbSetSetting("haimunia-demo:userName", "אביב");
  await a.dbSetSetting("haimunia-demo:backupConsent", "yes");
  a.close();
  return idb;
}
async function ids(w) { return (await w.dbLoadAll()).map((e) => e.id).sort(); }
// Waits until the device log holds exactly these ids.
async function logIs(w, want, label) {
  let got = [];
  await waitFor(() => { ids(w).then((v) => { got = v; }); return got.join() === want.join(); }, 4000, 10, label);
}
function bUploads(mock) { return (mock.db.private_records || []).filter((r) => r.user_id === "u-b").map((r) => r.record_id); }
function signedInAs(id) {
  const mock = createMockSupabase();
  mock.db.private_records = B_ROWS.map((r) => ({ ...r }));
  mock.setUser({ id, is_anonymous: false, email: `${id}@members.haimuniya.invalid` });
  return mock;
}
function tap(w, action) {
  const host = w.document.createElement("div");
  host.innerHTML = w.renderBackupConsentCard();
  w.document.body.appendChild(host);
  const btn = host.querySelector(`[data-action="${action}"]`);
  assert.ok(btn, `the card offers ${action}`);
  btn.click();
}

test("B signs in on A's phone: nothing is pulled into A's log or uploaded from it, and B is asked", async () => {
  const idb = await phoneOfA();
  const mock = signedInAs("u-b");
  const w = await bootCommunity(mock, { indexedDB: idb, syncEnabled: true });
  await waitFor(() => /data-log-owner-question="1"/.test(w.renderBackupConsentCard()), 4000, 5, "B is asked whose log this is");
  assert.match(w.renderBackupConsentCard(), /היומן במכשיר הזה שלכם\?/);
  // A yes to backup (the account card, the sign-up step) waits for the answer.
  await w.communityAnswerAccountBackup(true);
  w.dispatchEvent(new w.Event("haimunia-sync-needed"));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await ids(w), ["a-1", "a-2", "a-3"], "B's records stayed out of A's log");
  assert.deepEqual(bUploads(mock).filter((id) => id.startsWith("a-")), [], "none of A's sets went up under B");
  assert.equal(w.communityFirstPullDone(), false, "no pull ran for B");
});

test("not mine: A's log is kept for A, B starts empty and gets B's own log; A's next sign-in brings A's back", async () => {
  const idb = await phoneOfA();
  const mockB = signedInAs("u-b");
  const b = await bootCommunity(mockB, { indexedDB: idb, syncEnabled: true });
  await waitFor(() => /data-log-owner-question/.test(b.renderBackupConsentCard()), 4000, 5, "asked");
  tap(b, "log-owner-fresh");
  await logIs(b, ["b-1", "b-2", "b-3"], "B's own log, pulled in full");
  assert.equal(await b.dbGetSetting("haimunia-demo:userName"), null, "A's name left with A's log");
  assert.equal(await b.haimuniaLogOwnerIs("u-b"), true);
  assert.doesNotMatch(b.renderBackupConsentCard(), /data-log-owner-question/, "asked once");
  b.dispatchEvent(new b.Event("haimunia-sync-needed"));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(bUploads(mockB).filter((id) => id.startsWith("a-")), [], "none of A's sets went up under B");
  b.close();

  // A signs in again on the same phone: A's log is back, B's waits for B. No question.
  const mockA = createMockSupabase();
  mockA.setUser({ id: "u-a", is_anonymous: false, email: "u-a@members.haimuniya.invalid" });
  const a = await bootCommunity(mockA, { indexedDB: idb, syncEnabled: true });
  await logIs(a, ["a-1", "a-2", "a-3"], "A's log is back");
  assert.equal(await a.dbGetSetting("haimunia-demo:userName"), "אביב", "with A's name");
  assert.doesNotMatch(a.renderBackupConsentCard(), /data-log-owner-question/, "A is not asked");
  assert.ok(await a.dbGetSetting("haimunia-demo:parkedLog:u-b"), "B's log is parked for B");
});

test("mine: the log becomes B's, B's records come in and the log goes up", async () => {
  const idb = await phoneOfA();
  const mock = signedInAs("u-b");
  const w = await bootCommunity(mock, { indexedDB: idb, syncEnabled: true });
  await waitFor(() => /data-log-owner-question/.test(w.renderBackupConsentCard()), 4000, 5, "asked");
  await w.communityAnswerAccountBackup(true);
  tap(w, "log-owner-mine");
  await logIs(w, ["a-1", "a-2", "a-3", "b-1", "b-2", "b-3"], "both logs, merged by the member's own answer");
  await waitFor(() => ["a-1", "a-2", "a-3"].every((id) => bUploads(mock).includes(id)), 4000, 5, "the yes given before now uploads");
  assert.equal(await w.haimuniaLogOwnerIs("u-b"), true);
});
