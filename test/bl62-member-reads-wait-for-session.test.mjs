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

test("BL-62: a token issued this instant: the first member read waits until two seconds past its iat", async () => {
  const mock = member();
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const token = `${b64({ alg: "ES256" })}.${b64({ sub: "u1", role: "authenticated", iat, exp: iat + 600 })}.sig`;
  const tab = secondTab(mock, { access_token: token });
  tab.held = false;
  const reads = [];
  const from = mock.client.from;
  mock.client.from = (t) => { if (t === "invite_redemptions") reads.push(Date.now()); return from(t); };
  await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => reads.length >= 1, 5000);
  assert.ok(reads[0] >= iat * 1000 + 2000 - 5, `the read left ${reads[0] - iat * 1000} ms after iat (>= 2000)`);
  assert.ok(reads[0] - Date.now() <= 0 && reads[0] - iat * 1000 <= 3000 + 1500, "and never more than the 3 s cap after the session was read");
});

test("BL-62: PGRST303 (JWT issued at future) is read again once after 1 s, without a refresh", async () => {
  const mock = member();
  let tries = 0;
  let refreshes = 0;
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
        d.maybeSingle = () => (++tries === 1
          ? Promise.resolve({ data: null, error: { code: "PGRST303", message: "JWT issued at future" }, status: 401 })
          : ms());
        return d;
      };
      return c;
    };
    return q;
  };
  const refresh = mock.client.auth.refreshSession;
  mock.client.auth.refreshSession = (...a) => { refreshes++; return refresh(...a); };
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => tries >= 2, 4000);
  assert.equal(refreshes, 0, "a clock gap is not a bad session: no refresh");
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!window.document.getElementById("content").textContent.includes("בעיה בטעינת החשבון"), "the account loads");
});
