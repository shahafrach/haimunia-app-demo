// BL-147. The owner's report (2026-12-20, iPhone, 5.6.3): "I logged a workout and
// a WOD, I want to see the WOD and it won't let me. It isn't saved properly."
//
// Part 1: on Home a WOD was a name and the word WOD, with nothing to tap. A
// logged WOD now opens a sheet with every saved field, from every list.
// Part 2: he signed up before 5.6.3, so the sign-up backup question never ran,
// and his phone kept the old per-device answer (an opt-out and a log owner from
// an account deleted before BL-141). The phone pulled and never uploaded. An
// existing account is now asked once after the update, yes preselected, and a
// yes uploads the whole device log.
import { test } from "node:test";
import assert from "node:assert";
import FDBFactory from "fake-indexeddb/lib/FDBFactory";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { bootApp, bootCommunity, waitFor } from "./helpers/boot.mjs";

const TODAY = new Date().toLocaleDateString("en-CA");
const SET = { id: "e-147", exerciseId: "back-squat", weight: 100, reps: 5, sets: 1, date: TODAY, type: "reps" };
const WOD = { id: "wod-147", wodId: "fran", scoreType: "time", timeSeconds: 245, rx: false, scaledWeight: 30, partnerTag: "עם דנה", notes: "מתח עם גומייה", date: TODAY, isPR: false };

function uploaded(mock, type, id) { return (mock.db.private_records || []).find((r) => r.record_type === type && r.record_id === id); }

test("a WOD on Home opens a sheet with every field, and edit and delete start there", async () => {
  const w = await bootApp();
  await w.dbPut({ ...SET, ts: Date.now() });
  await w.dbPutWodEntry({ ...WOD, ts: Date.now(), updatedAt: Date.now() });
  await w.reloadFromDb();
  const home = w.renderHomeToday();
  assert.match(home, /data-action="open-wod-sheet" data-id="wod-147"/, "the Home row opens the WOD");
  assert.match(home, /4:05/, "and shows its result");
  const cal = w.renderDayEntriesListHtml([], [{ ...WOD, ts: 1 }]);
  assert.match(cal, /data-action="open-wod-sheet"/, "the day row opens the same sheet");
  w.openWodSheet("wod-147");
  const sheet = w.document.getElementById("wodSheetOverlay");
  assert.ok(sheet, "the sheet is open");
  const text = sheet.textContent;
  for (const want of ["Fran", "4:05", "Scaled", "30", "עם דנה", "מתח עם גומייה"]) assert.ok(text.includes(want), `the sheet shows ${want}`);
  for (const key of ["date", "format", "result", "effort", "partner", "notes"]) assert.ok(sheet.querySelector(`[data-wod-field="${key}"]`), `field ${key}`);
  // BL-148: Fran's one weighted movement carries the scaled weight on its own line.
  assert.match(sheet.querySelector('[data-wod-move="0"]').textContent, /תראסטרים[\s\S]*30/, "the scaled weight sits on the thrusters");
  assert.ok(sheet.querySelector('[data-action="wod-sheet-edit"]'), "edit");
  assert.ok(sheet.querySelector('[data-action="delete-wod-entry"][data-id="wod-147"]'), "delete");
  sheet.querySelector('[data-action="wod-sheet-edit"]').click();
  await waitFor(() => !w.document.getElementById("wodSheetOverlay") && w.haimuniaActiveTab === "wod", 2000, 5, "edit opens the WOD page");
});

test("existing account, updated app, first open: asked once, uploads everything", async () => {
  // Before the update: a device with a log, the S5 card grandfathered, the log owned by a deleted account.
  const idb = new FDBFactory();
  const before = await bootApp({ indexedDB: idb });
  await before.dbPut({ ...SET, ts: Date.now() });
  await before.dbPutWodEntry({ ...WOD, ts: Date.now(), updatedAt: Date.now() });
  await before.dbSetSetting("haimunia-demo:backupConsent", "grandfathered");
  await before.dbSetSetting("haimunia-demo:logOwnerUserId", "old-deleted-user");
  before.close();

  // The updated app opens with the account already signed in, and the old per-device opt-out.
  const mock = createMockSupabase();
  mock.setUser({ id: "u-owner", is_anonymous: false, email: "owner@members.haimuniya.invalid" });
  const w = await bootCommunity(mock, { indexedDB: idb, localStorage: { "haimunia-demo:backupOptOut": "1", "haimunia-demo:theme": "dark" } });
  // tech P1-1: a log another id built is first claimed by the member's own answer.
  await waitFor(() => /data-log-owner-question/.test(w.renderBackupConsentCard()), 4000, 5, "asked whose log this is");
  { const q = w.document.createElement("div"); q.innerHTML = w.renderBackupConsentCard(); w.document.body.appendChild(q); q.querySelector('[data-action="log-owner-mine"]').click(); }
  await waitFor(() => /data-account-backup="1"/.test(w.renderBackupConsentCard()), 4000, 5, "the question is asked");
  assert.equal((mock.db.private_records || []).filter((r) => r.user_id === "u-owner").length, 0, "nothing went up before the answer");
  const host = w.document.createElement("div");
  host.innerHTML = w.renderBackupConsentCard();
  w.document.body.appendChild(host);
  assert.equal(host.querySelector("#accountBackupSwitch").checked, true, "yes is preselected");
  host.querySelector('[data-action="account-backup-answer"]').click();

  await waitFor(() => !!uploaded(mock, "strength_entry", SET.id), 4000, 5, "the set uploaded");
  await waitFor(() => !!uploaded(mock, "wod_entry", WOD.id), 4000, 5, "the WOD uploaded");
  await waitFor(() => !!uploaded(mock, "setting", "theme"), 4000, 5, "the settings uploaded");
  const wod = uploaded(mock, "wod_entry", WOD.id);
  assert.equal(wod.user_id, "u-owner");
  assert.equal(wod.payload.timeSeconds, 245);
  assert.equal(wod.payload.rx, false);
  assert.equal(wod.payload.partnerTag, "עם דנה");
  assert.equal(w.localStorage.getItem("haimunia-demo:backupOptOut"), null, "the stale opt-out is gone");
  assert.equal(await w.haimuniaLogOwnerIs("u-owner"), true, "the log is this account's");
  // Asked once: answered, the card is gone and stays gone.
  await waitFor(() => !/data-account-backup/.test(w.renderBackupConsentCard()), 2000, 5, "the card is gone");
  assert.equal(w.communityAccountBackupOwed(), false);
  // The next save goes up on its own.
  await w.dbPutWodEntry({ ...WOD, id: "wod-147b", ts: Date.now(), updatedAt: Date.now() });
  await waitFor(() => !!uploaded(mock, "wod_entry", "wod-147b"), 3000, 5, "the next WOD uploaded");
});

test("an account whose log already went up in full is not asked", async () => {
  const mock = createMockSupabase();
  mock.setUser({ id: "u-ok", is_anonymous: false, email: "ok@members.haimuniya.invalid" });
  const w = await bootCommunity(mock, { syncEnabled: true, localStorage: { "haimunia-demo:historySyncedFor": "u-ok" } });
  await w.dbPut({ ...SET, ts: Date.now() });
  await w.reloadFromDb();
  await waitFor(() => w.communityFirstPullDone(), 3000, 5, "first pull");
  assert.equal(w.communityAccountBackupOwed(), false);
  assert.doesNotMatch(w.renderBackupConsentCard(), /data-account-backup/);
});
