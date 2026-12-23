// BL-141. The owner's report (2026-12-20): a new account on the iPhone and on a
// Windows computer, workouts logged on the phone never showed on the computer,
// and production logged not one upsert to private_records from either device.
//
// The cause: two device-wide facts outlived the account they were about. The
// backup opt-out (set by an in-app account deletion, or by "לא עכשיו") kept
// sync off for the next account, and nothing asked again. And a yes only ever
// sent the NEXT save, so the log already on the phone never reached the new
// account. Now sign-up asks, and a yes uploads the whole log.
import { test } from "node:test";
import assert from "node:assert";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { bootCommunity, waitFor, waitForCommunityGate, passRecoveryCode } from "./helpers/boot.mjs";

const SET = { id: "e-a1", exerciseId: "back-squat", weight: 100, reps: 5, sets: 1, date: "2026-12-20", type: "reps" };

// A set already in the device's log, the way it sits after an earlier account
// uploaded it and was deleted: in IndexedDB, and in no outbox.
async function seedLoggedSet(window, set) {
  await window.dbPut({ ...set, ts: Date.now() });
  await window.reloadFromDb();
  window.render();
}

function submit(window, id) {
  window.document.getElementById(id).dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
}

async function signUp(window, username, { backup = true } = {}) {
  window.document.getElementById("tabCommunityBtn").click();
  await waitForCommunityGate(window);
  window.document.querySelector('[data-community-action="start-signup"]').click();
  await waitFor(() => !!window.document.getElementById("communityInviteCode"), 3000);
  window.document.querySelector('#communityInviteCode input[name="code"]').value = "CLUBCODE";
  submit(window, "communityInviteCode");
  await waitFor(() => !!window.document.getElementById("communityCredentials"), 3000);
  const sw = window.document.querySelector('#communityCredentials input[name="backup"]');
  assert.ok(sw, "the sign-up form asks the backup question");
  assert.equal(sw.checked, true, "and the answer starts as yes");
  assert.match(sw.closest("label").textContent, /לגבות את היומן לחשבון ולראות אותו בכל מכשיר\?/);
  sw.checked = backup;
  window.document.querySelector('#communityCredentials input[name="username"]').value = username;
  window.document.querySelector('#communityCredentials input[name="password"]').value = "CorrectHorse9";
  submit(window, "communityCredentials");
  await passRecoveryCode(window);
  await waitFor(() => !!window.document.getElementById("communityProfile"), 3000);
  window.document.querySelector('#communityProfile input[name="displayName"]').value = username;
  submit(window, "communityProfile");
  await waitFor(() => !!window.document.getElementById("communityHead") || !!window.document.querySelector('[data-community-action="c-create-open"]'), 3000);
}

function answerLogOwner(w, action) {
  const host = w.document.createElement("div");
  host.innerHTML = w.renderBackupConsentCard();
  w.document.body.appendChild(host);
  host.querySelector(`[data-action="${action}"]`).click();
}
function uploaded(mock, id) { return (mock.db.private_records || []).find((r) => r.record_id === id); }

// What a member set on A, beyond the log: display, timer, targets, dismissals, notes, tags.
const A_LOCAL = {
  "haimunia-demo:theme": "dark", "haimunia-demo:style": "bold", "haimunia-demo:textScale": "large",
  "haimunia-demo:restSeconds": "90", "haimunia-demo:recapDismissed": "2026-11", "haimunia-demo:personalWeeklyTarget": "4",
  "haimunia-demo:sharePromptsOff": "1", "haimunia-demo:emoji": "🦁",
};
async function seedEverythingElse(a) {
  await a.dbSetSetting("haimunia-demo:userName", "שחף");
  await a.dbSetSetting("haimunia-demo:barWeight", 15);
  await a.dbSetSetting("haimunia-demo:pctIncrement", 2.5);
  await a.dbSetSetting("haimunia-demo:boxStartDate", "2025-01-01");
  await a.dbSetSetting("sessionNote:2026-12-20", "יום טוב");
  await a.dbAddWodMovementTag({ name: "Sled push", category: "Gymnastics" });
  await a.dbPutWodEntry({ id: "w-a1", wodId: "fran", date: "2026-12-19", result: "4:05", ts: Date.now() });
  await a.dbPutBodyweight({ id: "bw-a1", date: "2026-12-20", weight: 81.5, ts: Date.now() });
  await a.reloadFromDb();
}
// The whole member state a device shows, body weight aside.
async function fullState(w) {
  const p = await w.buildBackupPayload();
  const settings = await w.collectSyncedSettings();
  const pick = (list) => (list || []).map((x) => JSON.stringify(x)).sort();
  return JSON.stringify({
    entries: pick(p.entries), wodEntries: pick(p.wodEntries), customMovements: pick(p.customMovements), customWods: pick(p.customWods),
    measureTypes: pick(p.measureTypes), measureEntries: pick(p.measureEntries), sessionNotes: p.sessionNotes,
    // Two are kept by each device as it runs (the medals it has announced, the week card it has
    // offered) and converge on the next exchange; the rest must match at sign-in.
    tags: pick(p.customWodMovementTags), settings: Object.fromEntries(Object.entries(settings).filter(([k]) => !/seenAchievements|weekCardOffered/.test(k)).map(([k, v]) => [k, v.value]).sort()),
  });
}

test("two devices: A's log and everything A set reach B, with the opt-out an earlier account deletion left on A", async () => {
  const mock = createMockSupabase();
  // requestDeletion() sets the opt-out, and the S5 card was answered for the old account.
  const a = await bootCommunity(mock, { localStorage: { "haimunia-demo:backupOptOut": "1", ...A_LOCAL } });
  await seedLoggedSet(a, SET);
  await seedEverythingElse(a);
  await signUp(a, "shahaf");
  await waitFor(() => !!uploaded(mock, SET.id), 3000, 5, "A's set uploaded");
  const row = uploaded(mock, SET.id);
  const uid = mock.getUser().id;
  assert.equal(row.user_id, uid, "under the new account");
  assert.equal(row.payload.weight, 100);
  assert.equal(a.localStorage.getItem("haimunia-demo:backupOptOut"), null, "the yes clears the stale opt-out");
  assert.equal(a.localStorage.getItem("haimunia-demo:cloudSyncEnabled"), "1");

  // A set logged after sign-up goes up on its own.
  await a.dbPut({ ...SET, id: "e-a2", weight: 110, ts: Date.now() });
  await a.reloadFromDb();
  await waitFor(() => !!uploaded(mock, "e-a2"), 3000, 5, "the next save uploaded");

  // Whatever A changed since (sign-up adopted the circle name as the log's name) goes up.
  await a.queueChangedSettings();
  await waitFor(() => { const r = (mock.db.private_records || []).find((x) => x.record_id === "userName"); return r && r.payload.value === "shahaf"; }, 3000, 5, "A's later change uploaded");
  // Device B: same account, a fresh install.
  const mockB = createMockSupabase(mock.db);
  mockB.setUser({ id: uid, is_anonymous: false, email: "shahaf@members.haimuniya.invalid" });
  const b = await bootCommunity(mockB, { syncEnabled: true });
  let ids = [];
  await waitFor(() => { b.buildBackupPayload().then((p) => { ids = (p.entries || []).map((e) => e.id); }); return ids.includes("e-a1") && ids.includes("e-a2"); }, 3000, 5, "B shows A's sets");
  // Everything else too: B looks and behaves like A right after sign-in.
  const want = await fullState(a);
  let got = "";
  try { await waitFor(() => { fullState(b).then((v) => { got = v; }); return got === want; }, 4000, 20, "B's full state equals A's"); }
  catch (e) { if (process.env.BL141_DEBUG) { console.log("WANT", want); console.log("GOT ", got); console.log("ROWS", JSON.stringify(mock.db.private_records.map((r) => [r.record_type, r.record_id]))); } throw e; }
  assert.equal(got, want);
  assert.equal(b.document.documentElement.getAttribute("data-text-scale"), "large", "the text size is applied, not only stored");
  assert.equal(b.localStorage.getItem("haimunia-demo:theme"), "dark");
  // Body weight never leaves A.
  assert.ok(!(mock.db.private_records || []).some((r) => /bw-a1|81\.5/.test(JSON.stringify(r))), "no body weight in the cloud");
  const bPayload = await b.buildBackupPayload();
  assert.equal((bPayload.bodyweightEntries || []).length, 0, "and none on B");

  // A change on B after sign-in goes back to A's account (last write wins).
  b.localStorage.setItem("haimunia-demo:restSeconds", "120");
  await b.queueChangedSettings();
  await waitFor(() => { const r = (mock.db.private_records || []).find((x) => x.record_type === "setting" && x.record_id === "restSeconds"); return r && r.payload.value === "120"; }, 3000, 5, "B's change uploaded");
});

test("the account was deleted server-side: outbox rows and the log owner still name it, and the new account gets the log", async () => {
  const mock = createMockSupabase();
  const a = await bootCommunity(mock, { localStorage: { "haimunia-demo:backupOptOut": "1" } });
  await seedLoggedSet(a, SET);
  // The old account's traces: it owns the log, a queued edit carries its id, consent was answered.
  await a.dbSetSetting("haimunia-demo:logOwnerUserId", "old-deleted-user");
  await a.dbSetSetting("haimunia-demo:backupConsent", "yes");
  await a.dbPutSyncOutboxRow({ id: `strength_entry:${SET.id}`, recordType: "strength_entry", recordId: SET.id, payload: SET, deleted: false, queuedAt: Date.now(), userId: "old-deleted-user" });
  await signUp(a, "shahaf2");
  // tech P1-1: the device cannot tell a deleted account from a second member, so it asks first.
  await waitFor(() => /data-log-owner-question/.test(a.renderBackupConsentCard()), 3000, 5, "asked whose log this is");
  assert.equal(uploaded(mock, SET.id), undefined, "nothing went up before the answer");
  answerLogOwner(a, "log-owner-mine");
  await waitFor(() => !!uploaded(mock, SET.id), 3000, 5, "the set uploaded under the new account");
  assert.equal(uploaded(mock, SET.id).user_id, mock.getUser().id);
  // The row leaves the outbox after the upsert resolves, a beat after the server holds the set: wait for it,
  // so a slow runner does not read the outbox in between (CI, wave 5.10).
  let left = await a.dbLoadSyncOutbox();
  for (const t0 = Date.now(); left.length && Date.now() - t0 < 3000;) { await new Promise((r) => setTimeout(r, 10)); left = await a.dbLoadSyncOutbox(); }
  assert.equal(left.length, 0, "no row is left stranded under the deleted account");
  assert.equal(await a.haimuniaLogOwnerIs(mock.getUser().id), true, "the log now belongs to the new account");
});

test("no at sign-up keeps the log on the device, and the log screen does not ask again", async () => {
  const mock = createMockSupabase();
  const a = await bootCommunity(mock);
  await seedLoggedSet(a, SET);
  await signUp(a, "nobackup", { backup: false });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(uploaded(mock, SET.id), undefined);
  assert.equal(a.localStorage.getItem("haimunia-demo:backupOptOut"), "1");
  assert.equal(a.haimuniaBackupConsentPending(), false, "the sign-up answer is the S5 answer");
});

test("an upload that fails says so with נסו שוב, and נסו שוב sends it", async () => {
  const mock = createMockSupabase();
  mock.setUser({ id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" });
  let failing = true;
  const realFrom = mock.client.from.bind(mock.client);
  mock.client.from = (table) => (table === "private_records" && failing
    ? Object.assign(realFrom(table), { upsert: () => Promise.resolve({ error: { message: "permission denied" } }) })
    : realFrom(table));
  const w = await bootCommunity(mock, { syncEnabled: true });
  await w.queueSyncRecord("strength_entry", SET);
  await waitFor(() => /data-sync-error="upload"/.test(w.renderBackupSettingsPanel()), 3000, 5, "the failure is recorded");
  assert.equal(uploaded(mock, SET.id), undefined);
  const panel = w.renderBackupSettingsPanel();
  assert.match(panel, /הגיבוי לענן נכשל/);
  assert.match(panel, /data-community-action="sync-retry">נסו שוב</);
  // A refused type waits: more saves send no new request of that type.
  let upserts = 0;
  const failFrom = mock.client.from;
  mock.client.from = (table) => { const c = failFrom(table); if (table === "private_records") { const u = c.upsert; c.upsert = (...a) => { if (a[0] && a[0].record_type === "strength_entry") upserts++; return u(...a); }; } return c; };
  await w.queueSyncRecord("strength_entry", { ...SET, id: "e-x2" });
  await w.queueSyncRecord("strength_entry", { ...SET, id: "e-x3" });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(upserts, 0, "no request for the refused type while it waits");
  failing = false;
  const host = w.document.createElement("div");
  host.innerHTML = w.renderBackupSettingsPanel();
  w.document.body.appendChild(host);
  host.querySelector('[data-community-action="sync-retry"]').click();
  await waitFor(() => !!uploaded(mock, SET.id), 3000, 5, "the retry uploaded the set");
  await waitFor(() => !/data-sync-error/.test(w.renderBackupSettingsPanel()), 3000, 5, "and the error cleared");
});

test("ach_claim is not called for a member of no circle (the 400 in production)", async () => {
  const mock = createMockSupabase({ circle_members: [], profiles: [{ id: "u1", handle: "solo", display_name: "solo", emoji: "🙂", recovery_verified_at: "2026-12-20T00:00:00Z" }] });
  mock.setUser({ id: "u1", is_anonymous: false, email: "solo@members.haimuniya.invalid" });
  const w = await bootCommunity(mock, { syncEnabled: true });
  await waitFor(() => w.isCommunitySignedIn(), 3000);
  const res = await w.claimCommunityAchievements(["first_log"]);
  assert.equal(res, null, "null keeps the codes unclaimed for after the member joins a circle");
  assert.equal(mock.callsTo("ach_claim").length, 0);
});
