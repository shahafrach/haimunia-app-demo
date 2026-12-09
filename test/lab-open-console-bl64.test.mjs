// BL-64: the lab's local stack refuses the first anonymous read once with PGRST303 ("JWT issued at future": its
// auth and API clocks differ by 2 s or more) and the app's retry recovers. That console line is OPEN under BL-64
// only when the run's backend log shows PGRST303 for every 401 on invite_redemptions. Any other 401 stays a FAIL.
import { test } from "node:test";
import assert from "node:assert";
import { openRowsOf } from "../scripts/lab/lib/open.mjs";
import { OPEN_CONSOLE, only303OnInviteRedemptions } from "../scripts/lab/open-rows.mjs";

const LINE = "Failed to load resource: the server responded with a status of 401 (Unauthorized) @ lab-local.supabase.co/rest/v1/invite_redemptions";
const H303 = '401 GET /rest/v1/invite_redemptions | bearer=jwt role=authenticated anonymous exp-now=+599s | body: {"code":"PGRST303","details":null,"hint":null,"message":"JWT issued at future"}';
const H42501 = '401 GET /rest/v1/invite_redemptions | bearer=publishable-key | body: {"code":"42501","details":null,"hint":null,"message":"permission denied for table invite_redemptions"}';
const run = (over) => ({ steps: [], screens: [], console: [LINE], forbidden: [], unexpectedProbes: [], http: [], ...over });

test("BL-64: the invite_redemptions 401 is OPEN when the backend log says PGRST303", () => {
  assert.deepEqual(openRowsOf(run({ http: [H303] })), ["BL-64"]);
  assert.equal(only303OnInviteRedemptions({ http: [H303] }), true);
});

test("BL-64: the same console line still FAILS when the 401 is anything else, or has no detail", () => {
  assert.equal(openRowsOf(run({ http: [H42501] })), null, "a publishable-key 401 (a real auth failure)");
  assert.equal(openRowsOf(run({ http: [H303, H42501] })), null, "one PGRST303 does not cover another 401");
  assert.equal(openRowsOf(run({ http: ["401 GET /rest/v1/invite_redemptions"] })), null, "a 401 without the body detail");
  assert.equal(openRowsOf(run({ http: [] })), null, "no backend line at all");
});

test("BL-64: a 401 on any other table is never owned", () => {
  const other = "Failed to load resource: the server responded with a status of 401 (Unauthorized) @ lab-local.supabase.co/rest/v1/profiles";
  const h = '401 GET /rest/v1/profiles | bearer=jwt role=authenticated exp-now=+599s | body: {"code":"PGRST303","message":"JWT issued at future"}';
  assert.equal(openRowsOf(run({ console: [other], http: [h] })), null);
  assert.equal(OPEN_CONSOLE.length, 1, "BL-64 is the only console line the lab owns");
});
