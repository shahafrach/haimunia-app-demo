// BL-62 (lab persona R, two tabs; measured by PR 247):
//   WebKit:   tab 2's boot read of invite_redemptions went out with the PUBLISHABLE key: the app knew the user from an
//             auth event while supabase-js in that tab (the first tab holding the session) returned no session yet.
//   Chromium: a token issued that instant was refused, "JWT issued at future" (PGRST303).
// Member reads now go out only once the library returns the member's session, and a fresh token waits one second
// past its iat (cap 3 s); PGRST303 is retried once after 1 s.
import { test } from "node:test";
import assert from "node:assert";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const VERIFIED = "2026-09-01T00:00:00Z";
const MEMBER_TABLES = new Set(["invite_redemptions", "profiles", "circle_members"]);
const MEMBER_RPCS = new Set(["notif_unread_count"]);

function member() {
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", emoji: "🦁", recovery_verified_at: VERIFIED }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
    analytics_events: [], notifications: [], notification_preferences: [],
  });
  mock.setUser({ id: "u1", is_anonymous: false });
  return mock;
}

/**
 * The second tab: while `held` is true, supabase-js in this tab has no session yet (the first tab holds the lock),
 * so any request would go out with the publishable key. Every member read sent in that window is recorded.
 */
function secondTab(mock, sessionExtra = {}) {
  const tab = { held: true, publishable: [], sent: [] };
  const auth = mock.client.auth;
  const getSession = auth.getSession;
  auth.getSession = async () => {
    if (tab.held) return { data: { session: null } };
    const r = await getSession();
    return r.data.session ? { data: { session: { ...r.data.session, ...sessionExtra } } } : r;
  };
  const from = mock.client.from;
  mock.client.from = (t) => {
    if (MEMBER_TABLES.has(t)) { tab.sent.push(t); if (tab.held) tab.publishable.push(t); }
    return from(t);
  };
  const rpc = mock.client.rpc;
  mock.client.rpc = (name, ...a) => {
    if (MEMBER_RPCS.has(name)) { tab.sent.push(name); if (tab.held) tab.publishable.push(name); }
    return rpc(name, ...a);
  };
  let cb = null;
  const on = auth.onAuthStateChange;
  auth.onAuthStateChange = (fn) => { cb = fn; return on(fn); };
  tab.release = (event = "SIGNED_IN") => { tab.held = false; cb && cb(event, { user: { id: "u1", is_anonymous: false } }); };
  tab.announce = () => cb && cb("SIGNED_IN", { user: { id: "u1", is_anonymous: false } });
  return tab;
}

test("BL-62: tab 2 knows the user before its library has a session; no member read goes out until it does", async () => {
  const mock = member();
  const tab = secondTab(mock);
  const window = await bootCommunity(mock, { syncEnabled: false });
  // Tab 1's SIGNED_IN reaches this tab (BroadcastChannel) while its own library still has no session.
  tab.announce();
  window.document.getElementById("tabCommunityBtn").click();
  window.dispatchEvent(new window.Event("focus"));
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(tab.publishable, [], "nothing was sent with the publishable key");
  tab.release("TOKEN_REFRESHED");
  await waitFor(() => tab.sent.includes("invite_redemptions") && tab.sent.includes("profiles"), 4000);
  assert.deepEqual(tab.publishable, [], "zero member reads with the publishable key, before or after");
});

// Clock skew: the lab measured "JWT issued at future" on tokens 2 s old, so no fixed wait fits. A read that meets
// PGRST303 is repeated with bounded backoff (0.5, 1, 2, 4 s in the app; shortened here), never a write.
const PGRST303 = { data: null, error: { code: "PGRST303", message: "JWT issued at future" }, status: 401 };

async function bootMember() {
  const mock = member();
  let refreshes = 0;
  const refresh = mock.client.auth.refreshSession;
  mock.client.auth.refreshSession = (...a) => { refreshes++; return refresh(...a); };
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.CLOCK_SKEW_BACKOFF_MS = [5, 10, 20, 40];
  return { window, refreshes: () => refreshes };
}

test("BL-62: a read that gets PGRST303 twice, then 200, succeeds through the backoff, with no refresh", async () => {
  const { window, refreshes } = await bootMember();
  const answers = [PGRST303, PGRST303, { data: [{ ok: 1 }], error: null, status: 200 }];
  let calls = 0;
  const before = refreshes();
  const res = await window.readAfterRefreshOn401(() => Promise.resolve(answers[Math.min(calls++, answers.length - 1)]));
  assert.equal(calls, 3, "three tries");
  assert.equal(res.error, null);
  assert.deepEqual(res.data, [{ ok: 1 }]);
  assert.equal(refreshes() - before, 0, "a clock gap is not a bad session: no refresh");
});

test("BL-62: it gives up after four retries, returns the PGRST303, and logs once per page", async () => {
  const { window } = await bootMember();
  const warned = [];
  const warn = window.console.warn;
  window.console.warn = (...a) => { warned.push(a.join(" ")); };
  let calls = 0;
  const res = await window.readAfterRefreshOn401(() => { calls++; return Promise.resolve(PGRST303); });
  assert.equal(calls, 5, "the first try and four retries");
  assert.equal(res.error.code, "PGRST303");
  await window.readAfterRefreshOn401(() => Promise.resolve(PGRST303));
  window.console.warn = warn;
  assert.equal(warned.filter((w) => w.includes("JWT issued at future")).length, 1, "one line per page, not one per read");
});

test("BL-62: the boot read of invite_redemptions rides through PGRST303 and the account loads", async () => {
  const mock = member();
  let tries = 0;
  const from = mock.client.from;
  mock.client.from = (t) => {
    const q = from(t);
    if (t !== "invite_redemptions") return q;
    const select = q.select.bind(q);
    q.select = (...a) => {
      const c = select(...a);
      const eq = c.eq.bind(c);
      c.eq = (...e) => {
        const d = eq(...e);
        const ms = d.maybeSingle.bind(d);
        d.maybeSingle = () => (++tries <= 2 ? Promise.resolve(PGRST303) : ms());
        return d;
      };
      return c;
    };
    return q;
  };
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => tries >= 3, 6000);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!window.document.getElementById("content").textContent.includes("בעיה בטעינת החשבון"), "the account loads");
});
