// BL-61 (lab persona R, WebKit, two tabs): 1 run in 8 got 401 on GET invite_redemptions at boot. A 401 means the
// access token was refused: another tab rotated the session mid-read, or this tab woke with a token the server
// already counts as expired. The boot reads (invite_redemptions, profiles) now ask for a fresh session once and
// read once more; a second 401 is still the load-error screen, and other errors are never retried.
import { test } from "node:test";
import assert from "node:assert";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const VERIFIED = "2026-09-01T00:00:00Z";
const ERROR_TITLE = "בעיה בטעינת החשבון";

function signedInMember() {
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", emoji: "🦁", recovery_verified_at: VERIFIED }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
    analytics_events: [], notifications: [], notification_preferences: [],
  });
  mock.setUser({ id: "u1", is_anonymous: false });
  return mock;
}

/** The first `times` reads of `table` answer as PostgREST does for a refused token; refreshes are counted. */
function refuse(mock, table, times, error = { code: "PGRST301", message: "JWT expired" }, status = 401) {
  const seen = { reads: 0, refreshes: 0 };
  const from = mock.client.from;
  mock.client.from = (t) => {
    const q = from(t);
    if (t !== table) return q;
    const maybeSingle = q.select.bind(q);
    q.select = (...a) => {
      const chain = maybeSingle(...a);
      const ms = chain.maybeSingle && chain.maybeSingle.bind(chain);
      const wrap = (c) => {
        const eq = c.eq.bind(c);
        c.eq = (...e) => wrap(eq(...e));
        c.maybeSingle = () => {
          seen.reads++;
          if (seen.reads <= times) return Promise.resolve({ data: null, error, status, statusText: "Unauthorized" });
          return ms ? c.__realMaybeSingle() : Promise.resolve({ data: null, error: null });
        };
        return c;
      };
      chain.__realMaybeSingle = ms;
      return wrap(chain);
    };
    return q;
  };
  const refresh = mock.client.auth.refreshSession;
  mock.client.auth.refreshSession = (...a) => { seen.refreshes++; return refresh(...a); };
  return seen;
}

test("BL-61: a 401 on the boot read of invite_redemptions is read again once after a refresh, and the account loads", async () => {
  const mock = signedInMember();
  const seen = refuse(mock, "invite_redemptions", 1);
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => seen.reads >= 2, 4000);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(seen.refreshes, 1, "one refresh");
  assert.ok(seen.reads >= 2, "and the read again");
  assert.ok(!window.document.getElementById("content").textContent.includes(ERROR_TITLE), "no load-error screen");
});

test("BL-61: the same for profiles", async () => {
  const mock = signedInMember();
  const seen = refuse(mock, "profiles", 1);
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => seen.reads >= 2, 4000);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(seen.refreshes >= 1);
  assert.ok(!window.document.getElementById("content").textContent.includes(ERROR_TITLE));
});

test("BL-61: a second 401 is not chased: the load-error screen shows, after exactly one refresh per read", async () => {
  const mock = signedInMember();
  const seen = refuse(mock, "invite_redemptions", 100);
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => window.document.getElementById("content").textContent.includes(ERROR_TITLE), 4000);
  assert.equal(seen.reads, 2 * seen.refreshes, `two reads per refresh (${seen.reads} reads, ${seen.refreshes} refreshes)`);
});

test("BL-61: an error that is not a refused token is never retried", async () => {
  const mock = signedInMember();
  const seen = refuse(mock, "invite_redemptions", 100, { code: "PGRST000", message: "connection failed" }, 503);
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => window.document.getElementById("content").textContent.includes(ERROR_TITLE), 4000);
  assert.equal(seen.refreshes, 0, "no refresh for a 503");
});
