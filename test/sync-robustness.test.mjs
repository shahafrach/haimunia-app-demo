// Architecture findings, deferred from the earlier audit: every login
// re-fetched and re-applied every private record (up to 20,000) from
// scratch even though almost nothing had changed, and both push and
// pull blindly overwrote by id with no timestamp comparison - two
// devices editing the same entry offline would silently clobber
// whichever one happened to sync last.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const cloudJs = fs.readFileSync(new URL("../cloud.js", import.meta.url), "utf8");
const appJs = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");

test("pullPrivateRecords reads a per-user cursor and only queries records newer than it", () => {
  // BL-143: syncCursor2, server time, read against updated_at or created_at (bl143-offline-sync.test.mjs).
  assert.match(cloudJs, /function syncCursorKey\(userId\) \{ return `haimunia-demo:syncCursor2:\$\{userId\}`; \}/);
  // tech P1-2: the cursor filter goes with every page, its value quoted for the logic tree.
  assert.match(cloudJs, /cursor && `or\(updated_at\.gt\.\$\{pgq\(cursor\)\},created_at\.gt\.\$\{pgq\(cursor\)\}\)`/);
});

test("the cursor advances to the newest server time seen after a successful pull", () => {
  const start = cloudJs.indexOf("async function pullPrivateRecords()");
  const end = cloudJs.indexOf("\n  }", start);
  const body = cloudJs.slice(start, end);
  // BL-143: the newest server time seen (created_at, or updated_at no later than the pull began).
  assert.match(body, /mark = Math\.max\(mark, \(Date\.parse\(r\.created_at\) \|\| 0\) \+ 1, Math\.min\(\(Date\.parse\(r\.updated_at\) \|\| 0\) \+ 1, began\)\)/);
  assert.match(body, /window\.dbSetSetting\(cursorKey, newest\)/);
});

test("shouldApplyRemote compares timestamps for the four record types that actually carry one, and always applies the rest", () => {
  const start = appJs.indexOf("function shouldApplyRemote(recordType, recordId, incomingTs)");
  const end = appJs.indexOf("\n}", start);
  const body = appJs.slice(start, end);
  assert.match(body, /if \(typeof incomingTs !== "number"\) return true;/);
  for (const type of ["strength_entry", "wod_entry", "bodyweight", "measurement"]) {
    assert.match(body, new RegExp(`recordType === "${type}"`));
  }
  // Compares LAST-MODIFIED (updatedAt), falling back to ts only for records
  // saved before that stamp existed. It used to compare existing.ts outright,
  // which was a no-op for strength/WOD entries: saveSet/saveWod freeze ts at
  // creation so History keeps its order, so two devices editing the same entry
  // both sent the identical ts and the >= test always passed.
  assert.match(body, /if \(!existing\) return true;/);
  assert.match(body, /isFinite\(existing\.updatedAt\) \? existing\.updatedAt : existing\.ts/);
  assert.match(body, /return incomingTs >= existingMod;/);
  assert.match(appJs, /!shouldApplyRemote\(row\.record_type, row\.record_id, isFinite\(clean\.updatedAt\) \? clean\.updatedAt : clean\.ts\)/);
});

test("a real second pull only fetches records newer than the cursor left by the first one", async () => {
  const now = Date.now();
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", is_admin: false, recovery_verified_at: new Date().toISOString() }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: new Date().toISOString() }],
    private_records: [
      { user_id: "u1", record_type: "strength_entry", record_id: "e1", payload: { id: "e1", exerciseId: "back-squat", weight: 100, reps: 5, sets: 1, date: "2026-01-01", type: "reps", ts: now - 10000 }, deleted_at: null, updated_at: new Date(now - 10000).toISOString() },
    ],
  });
  mock.setUser({ id: "u1", is_anonymous: false, email: "dana@members.haimuniya.invalid" });

  const window = await bootCommunity(mock, { syncEnabled: true });
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => !!window.document.getElementById("communityHead"), 3000);
  // BL-141: the first pull waits for the app to boot; it is done when the cursor is set.
  await waitFor(() => window.communityFirstPullDone(), 3000);

  // A second record lands on the server after the first pull already
  // ran (and set its cursor).
  mock.db.private_records.push({ user_id: "u1", record_type: "strength_entry", record_id: "e2", payload: { id: "e2", exerciseId: "back-squat", weight: 105, reps: 5, sets: 1, date: "2026-01-02", type: "reps", ts: now }, deleted_at: null, updated_at: new Date(now).toISOString() });

  let selectedRows = null;
  const realFrom = mock.client.from.bind(mock.client);
  mock.client.from = (table) => {
    const chain = realFrom(table);
    if (table === "private_records") {
      // Only a read: BL-141's history upload writes to the same table on sign-in.
      const realSelect = chain.select.bind(chain);
      chain.select = (...args) => {
        const sel = realSelect(...args);
        const realThen = sel.then.bind(sel);
        sel.then = (resolve, reject) => realThen((result) => { if (selectedRows === null) selectedRows = result.data; return resolve(result); }, reject);
        return sel;
      };
    }
    return chain;
  };

  mock.seedCredentials("u1", "dana@members.haimuniya.invalid", "CorrectHorse9");
  await mock.client.auth.signInWithPassword({ email: "dana@members.haimuniya.invalid", password: "CorrectHorse9" });
  await waitFor(() => selectedRows !== null, 3000);

  // Only the sets: this device's own settings upload (seenAchievements) can land before the read.
  const sets = selectedRows.filter((r) => r.record_type === "strength_entry");
  assert.equal(sets.length, 1, "the second pull must only fetch the one record newer than the cursor, not both");
  assert.equal(sets[0].record_id, "e2");
});
