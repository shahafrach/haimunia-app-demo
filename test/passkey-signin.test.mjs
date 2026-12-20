// BL-11: sign-in with Face ID (a passkey), port of club Q-38c/e/f and Q-83, client side.
// jsdom has no WebAuthn, so each test gives the window a PublicKeyCredential and a navigator.credentials that
// record what the app asks for, and gives the mock client Supabase's split passkey calls. The verify step signs
// the mock in the way a password does (SIGNED_IN), so the app's own auth handler runs.
import { test } from "node:test";
import assert from "node:assert";
import { bootCommunity, waitFor, openCommunityLogin } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { createCirclesMock, ME, CIRCLE_A, membership, club } from "./helpers/circles.mjs";

const VERIFIED = "2026-09-01T00:00:00Z";
const EMAIL = "dana@members.haimuniya.invalid";

function webauthn(window, mock, opts = {}) {
  const log = [];
  // BL-146: `tap.on` is true only while a test's .click() is being dispatched (jsdom dispatches synchronously),
  // so a ceremony call that records inTap: true ran inside the tap, with nothing awaited before it.
  const tap = opts.tap || { on: false };
  window.PublicKeyCredential = function PublicKeyCredential() {};
  window.PublicKeyCredential.isConditionalMediationAvailable = async () => opts.conditional !== false;
  Object.defineProperty(window.navigator, "credentials", {
    configurable: true,
    value: {
      get(o) {
        if (o.mediation === "conditional") {
          const entry = { kind: "conditional", signal: o.signal, aborted: false };
          log.push(entry);
          return new Promise((resolve, reject) => o.signal.addEventListener("abort", () => { entry.aborted = true; log.push({ kind: "abort" }); reject(new window.DOMException("aborted", "AbortError")); }));
        }
        log.push({ kind: "get", hasSignal: !!o.signal, inTap: tap.on });
        if (opts.cancel) return Promise.reject(new window.DOMException("The operation either timed out or was not allowed.", "NotAllowedError"));
        return Promise.resolve({ id: "cred-1", toJSON: () => ({ id: "cred-1", type: "public-key" }) });
      },
      create(o) {
        log.push({ kind: "create", name: o.publicKey.user.name, inTap: tap.on });
        if (opts.createError) return Promise.reject(new window.DOMException("refused by the test", opts.createError));
        return Promise.resolve({ id: "new-1", toJSON: () => ({ id: "new-1", type: "public-key" }) });
      },
    },
  });
  const auth = mock.client.auth;
  auth._startPasskeyAuthentication = async (args) => { log.push({ kind: "auth-options", token: args && args.options && args.options.captchaToken }); return { data: { challenge_id: "ch-" + log.length, options: { challenge: "AAAA" } }, error: null }; };
  auth._verifyPasskeyAuthentication = async ({ challengeId, credential }) => {
    log.push({ kind: "auth-verify", challengeId, credential: credential.id });
    await auth.signInWithPassword({ email: EMAIL, password: "Abcdefgh12" });
    return { data: { session: {} }, error: null };
  };
  auth._startPasskeyRegistration = async () => { log.push({ kind: "reg-options" }); return { data: { challenge_id: "reg-" + log.length, options: { challenge: "BBBB", user: { id: "AAAA", name: EMAIL, displayName: EMAIL } } }, error: null }; };
  auth._verifyPasskeyRegistration = async ({ challengeId, credential }) => { log.push({ kind: "reg-verify", challengeId, credential: credential.id }); return { data: {}, error: null }; };
  return log;
}

function member(mockOpts) {
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", emoji: "🦁", recovery_verified_at: VERIFIED }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: VERIFIED }],
    __credentials: [{ userId: "u1", email: EMAIL, password: "Abcdefgh12" }],
    analytics_events: [], notifications: [], notification_preferences: [],
  }, mockOpts);
  return mock;
}

const kinds = (log) => log.map((e) => e.kind);

test("login: Face ID is the first button, the username field offers the passkey quietly, and the tap aborts that offer first", async () => {
  const mock = member();
  const window = await bootCommunity(mock, { syncEnabled: false });
  const log = webauthn(window, mock);
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  await waitFor(() => !!window.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  await waitFor(() => log.some((e) => e.kind === "conditional"), 4000);

  const card = window.document.getElementById("content");
  const btn = card.querySelector('[data-passkey-signin="ready"]');
  const form = window.document.getElementById("communityLogin");
  assert.ok(btn.compareDocumentPosition(form) & window.Node.DOCUMENT_POSITION_FOLLOWING, "the Face ID button comes before the password form");
  assert.match(btn.textContent, /^כניסה עם /);
  assert.equal(form.elements.username.getAttribute("autocomplete"), "username webauthn");
  const cond = log.find((e) => e.kind === "conditional");
  assert.ok(cond.signal, "the quiet offer carries an AbortController signal");

  btn.click();
  await waitFor(() => log.some((e) => e.kind === "auth-verify"), 4000);
  const order = kinds(log);
  assert.ok(cond.aborted, "the quiet offer was aborted (club Q-83)");
  assert.ok(order.indexOf("abort") < order.indexOf("get"), "and aborted BEFORE the button's own ceremony started: " + order.join(","));
  assert.equal(log.find((e) => e.kind === "get").hasSignal, false);
  await waitFor(() => mock.getUser() && mock.getUser().id === "u1", 4000);
  await waitFor(() => !window.document.getElementById("communityLogin"), 4000);
});

// BL-139: production (Turnstile enforced since 2026-12-11) refused every options request with 400 "captcha
// protection: request disallowed (no captcha_token found)", so nobody could sign in with Face ID. Here the mock
// holds the server's rule (createMockSupabase(..., { captcha: true })) and the page has a site key and a
// Turnstile that hands out a new token per render.
function withTurnstile(window) {
  let n = 0;
  window.HAIMUNIA_CONFIG.captchaSiteKey = "0x4AAAAAAAtestsitekey";
  window.HAIMUNIA_CONFIG.captchaProvider = "turnstile";
  const s = window.document.createElement("script");
  s.dataset.captcha = "turnstile"; // loadCaptchaScript() finds it and does not fetch Cloudflare
  window.document.head.appendChild(s);
  window.turnstile = { render(el, o) { o.callback("tok-" + (++n)); return "w"; }, execute() {}, reset() {}, remove() {} };
}

test("captcha: the passkey options request carries a fresh Turnstile token, and Face ID signs in", async () => {
  const mock = member({ captcha: true });
  const window = await bootCommunity(mock, { syncEnabled: false });
  withTurnstile(window);
  const log = webauthn(window, mock, { conditional: false });
  // The mock's captcha rule sits in front of webauthn()'s stub, so only requests it let through are logged.
  const tokens = () => log.filter((e) => e.kind === "auth-options").map((e) => e.token);
  mock.client.auth._verifyPasskeyAuthentication = async () => { log.push({ kind: "auth-verify" }); mock.setUser({ id: "u1", is_anonymous: false, email: EMAIL }); return { data: { session: {} }, error: null }; };
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  await waitFor(() => !!window.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  assert.deepEqual(mock.captchaRejections, [], "no options request went out without a token");
  const first = tokens();
  assert.ok(first.length >= 1 && first.every((t) => /^tok-\d+$/.test(t)), "every options request carried a token: " + first.join());

  // A challenge past its two minutes: the tap drops it and fetches a new one with a NEW token.
  const realNow = window.Date.now.bind(window.Date);
  window.Date.now = () => realNow() + 10 * 60 * 1000;
  window.document.querySelector('[data-passkey-signin="ready"]').click();
  await waitFor(() => tokens().length > first.length && !!window.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  assert.ok(!kinds(log).includes("get"), "the stale challenge started no ceremony");
  const all = tokens();
  assert.equal(new Set(all).size, all.length, "never the same token twice (single use): " + all.join());

  window.document.querySelector('[data-passkey-signin="ready"]').click();
  await waitFor(() => kinds(log).includes("auth-verify"), 4000);
  assert.deepEqual(mock.captchaRejections, []);
});

test("captcha: the mock answers a passkey options request without a token the way production did", async () => {
  const mock = createMockSupabase({}, { captcha: true });
  mock.client.auth._startPasskeyAuthentication = async () => ({ data: { challenge_id: "c", options: {} }, error: null });
  const r = await mock.client.auth._startPasskeyAuthentication({ options: {} });
  assert.match(r.error.message, /no captcha_token found/);
  const ok = await mock.client.auth._startPasskeyAuthentication({ options: { captchaToken: "t1" } });
  assert.equal(ok.error, null);
  const again = await mock.client.auth._startPasskeyAuthentication({ options: { captchaToken: "t1" } });
  assert.match(again.error.message, /duplicate/, "a token is single use");
});

test("login: a cancelled Face ID says so, keeps the password form, and prepares a new challenge", async () => {
  const mock = member();
  const window = await bootCommunity(mock, { syncEnabled: false });
  const log = webauthn(window, mock, { cancel: true, conditional: false });
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  await waitFor(() => !!window.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  window.document.querySelector('[data-passkey-signin="ready"]').click();
  await waitFor(() => !!window.document.querySelector("[data-passkey-error]"), 4000);
  assert.match(window.document.querySelector("[data-passkey-error]").textContent, /בוטלה/);
  assert.ok(window.document.getElementById("communityLogin"), "the password stays the way in");
  await waitFor(() => kinds(log).filter((k) => k === "auth-options").length >= 2, 4000);
  assert.ok(!kinds(log).includes("auth-verify"));
  assert.match(window.document.querySelector('[data-passkey-signin="ready"]').textContent, /^נסו שוב עם /);
});

test("no WebAuthn in this browser: no Face ID button, nothing asked of the server", async () => {
  const mock = member();
  let asked = 0;
  mock.client.auth._startPasskeyAuthentication = async () => { asked++; return { data: null, error: null }; };
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(window.document.querySelector("[data-passkey-signin]"), null);
  assert.equal(asked, 0);
});

test("recovery: one sentence names the three ways back, and Face ID is offered first", async () => {
  const mock = member();
  const window = await bootCommunity(mock, { syncEnabled: false });
  webauthn(window, mock);
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  window.document.querySelector('[data-community-action="recovery-open"]').click();
  await waitFor(() => !!window.document.getElementById("communityRecover"), 4000);
  const ways = window.document.querySelector("[data-recovery-ways]").textContent;
  assert.match(ways, /עם קוד השחזור/);
  assert.match(ways, /חשבון חדש עם קישור הזמנה/);
  await waitFor(() => !!window.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  const btn = window.document.querySelector('[data-passkey-signin="ready"]');
  assert.ok(btn.compareDocumentPosition(window.document.getElementById("communityRecover")) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.match(window.document.getElementById("content").textContent, /או עם קוד השחזור:/);
});

test("Me: a session restored from storage is not fresh, so the password is asked once; then one tap turns Face ID on", async () => {
  const mock = member();
  mock.setUser({ id: "u1", is_anonymous: false, email: EMAIL });
  const window = await bootCommunity(mock, { syncEnabled: false });
  const log = webauthn(window, mock);
  window.switchAppTab("me");
  window.render();
  await waitFor(() => !!window.document.getElementById("passkeyPanel"), 4000);
  const panel = () => window.document.getElementById("passkeyPanel");
  assert.match(panel().textContent, /ניסיוני/, "marked experimental");
  assert.ok(!panel().querySelector('[data-passkey-enroll="ready"]'), "no enrolment from a session that was not just signed in");
  assert.ok(!kinds(log).includes("reg-options"), "and no registration challenge is fetched for it");

  panel().querySelector('[data-community-action="passkey-reauth-open"]').click();
  await waitFor(() => !!window.document.getElementById("communityPasskeyReauth"), 2000);
  const form = window.document.getElementById("communityPasskeyReauth");
  form.elements.password.value = "Abcdefgh12";
  form.dispatchEvent(new window.Event("submit", { cancelable: true, bubbles: true }));
  await waitFor(() => !!window.document.querySelector('[data-passkey-enroll="ready"]'), 4000);
  window.document.querySelector('[data-passkey-enroll="ready"]').click();
  await waitFor(() => !!window.document.querySelector("[data-passkey-enrolled]"), 4000);
  const created = log.find((e) => e.kind === "create");
  assert.equal(created.name, "דנה · BOX-LOG", "the phone's list shows the member's name, not the synthetic address");
  assert.ok(kinds(log).includes("reg-verify"));
});

test("Me: a wrong password does not open enrolment", async () => {
  const mock = member();
  mock.setUser({ id: "u1", is_anonymous: false, email: EMAIL });
  const window = await bootCommunity(mock, { syncEnabled: false });
  const log = webauthn(window, mock);
  window.switchAppTab("me");
  window.render();
  await waitFor(() => !!window.document.getElementById("passkeyPanel"), 4000);
  window.document.querySelector('[data-community-action="passkey-reauth-open"]').click();
  await waitFor(() => !!window.document.getElementById("communityPasskeyReauth"), 2000);
  const form = window.document.getElementById("communityPasskeyReauth");
  form.elements.password.value = "wrong-password";
  form.dispatchEvent(new window.Event("submit", { cancelable: true, bubbles: true }));
  await waitFor(() => /הסיסמה שגויה/.test(window.document.getElementById("passkeyPanel").textContent), 4000);
  assert.ok(!kinds(log).includes("reg-options"));
});

test("sign-up: one Face ID button right after the recovery code, live only once the code is saved", async () => {
  const mock = createCirclesMock({ circles: [], signedIn: false });
  mock.db.profiles = [];
  mock.onRpc("join_circle", (args, ctx) => {
    const uid = ctx.currentUser.id;
    mock.db.profiles.push({ id: uid, handle: "u" + uid.replace(/[^a-z0-9]/g, ""), display_name: null, emoji: "🙂", recovery_verified_at: null });
    mock.db.circle_members.push(membership(club({ id: CIRCLE_A, name: "החבר'ה" }), { user_id: uid, role: "member" }));
    return { data: { status: "joined", club_id: CIRCLE_A }, error: null };
  });
  mock.onRpc("redeem_invite_code", () => ({ data: "invalid", error: null }));
  mock.onFunction("issue-recovery-code", () => ({ data: { ok: true, recovery_code: "ABCD-EFGH-JKLM-NPQR" }, error: null }));
  const window = await bootCommunity(mock, { url: "https://box.example/app/#invite=" + "ab".repeat(32), syncEnabled: false });
  const log = webauthn(window, mock);
  await waitFor(() => !!window.document.querySelector('[data-community-action="start-signup"]'), 4000);
  window.document.querySelector('[data-community-action="start-signup"]').click();
  await waitFor(() => !!window.document.getElementById("communityCredentials"), 4000);
  const form = window.document.getElementById("communityCredentials");
  form.elements.username.value = "dana_k";
  form.elements.password.value = "Abcdefgh12";
  form.dispatchEvent(new window.Event("submit", { cancelable: true, bubbles: true }));
  await waitFor(() => !!window.document.querySelector("[data-recovery-code]"), 4000);
  await waitFor(() => !!window.document.querySelector('[data-passkey-enroll="ready"]'), 4000);
  const btn = () => window.document.querySelector('[data-passkey-enroll="ready"]');
  assert.equal(btn().disabled, true, "the code is saved first");
  assert.ok(window.document.querySelector("[data-recovery-code]").compareDocumentPosition(btn()) & window.Node.DOCUMENT_POSITION_FOLLOWING, "the button comes right after the code");
  const box = window.document.querySelector("[data-recovery-saved]");
  box.checked = true;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
  await waitFor(() => btn() && !btn().disabled, 2000);
  btn().click();
  await waitFor(() => !!window.document.querySelector("[data-passkey-enrolled]"), 4000);
  assert.ok(kinds(log).includes("reg-verify"));
  assert.ok(window.document.querySelector('[data-community-action="recovery-continue"]'), "and the member continues from the same screen");
  void ME;
});

// BL-60 (lab persona N, PR 216): the challenge arrives after the member started typing. The repaint that shows
// the Face ID button must keep the username, the password, the focused field and its caret.
test("login: a challenge that arrives late keeps what was typed, the focus and the caret", async () => {
  const mock = member();
  const window = await bootCommunity(mock, { syncEnabled: false });
  const log = webauthn(window, mock, { conditional: false });
  let release;
  const gate = new Promise((r) => { release = r; });
  const start = mock.client.auth._startPasskeyAuthentication;
  mock.client.auth._startPasskeyAuthentication = async (o) => { await gate; return start(o); };
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  assert.equal(window.document.querySelector('[data-passkey-signin="ready"]'), null, "no button before the challenge");
  // Let boot's own timers settle (the first-run sheet focuses its field 50 ms after it opens).
  await new Promise((r) => setTimeout(r, 120));

  const form = window.document.getElementById("communityLogin");
  form.elements.username.value = "dana";
  form.elements.password.value = "Abcdefgh12";
  form.elements.password.focus();
  form.elements.password.setSelectionRange(3, 3);

  release();
  await waitFor(() => !!window.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  const after = window.document.getElementById("communityLogin");
  assert.notEqual(after, form, "the form was rebuilt by the repaint");
  assert.equal(after.elements.username.value, "dana", "the username survives");
  assert.equal(after.elements.password.value, "Abcdefgh12", "the password survives");
  assert.equal(window.document.activeElement, after.elements.password, "the password field keeps the focus");
  assert.equal(after.elements.password.selectionStart, 3, "and the caret");
  assert.ok(kinds(log).includes("auth-options"));
});

test("login: a cancelled Face ID keeps the typed username", async () => {
  const mock = member();
  const window = await bootCommunity(mock, { syncEnabled: false });
  webauthn(window, mock, { cancel: true, conditional: false });
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  await waitFor(() => !!window.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  window.document.getElementById("communityLogin").elements.username.value = "dana";
  window.document.querySelector('[data-passkey-signin="ready"]').click();
  await waitFor(() => !!window.document.querySelector("[data-passkey-error]"), 4000);
  assert.equal(window.document.getElementById("communityLogin").elements.username.value, "dana");
});

// ---- BL-146: Face ID setup on the owner's iPhone ------------------------------------------------------------

function tapIn(tap, el) { tap.on = true; try { el.click(); } finally { tap.on = false; } }

async function meFresh(opts = {}) {
  const mock = member();
  mock.setUser({ id: "u1", is_anonymous: false, email: EMAIL });
  const window = await bootCommunity(mock, { syncEnabled: false });
  const tap = { on: false };
  const log = webauthn(window, mock, Object.assign({ tap }, opts));
  if (opts.passkeys) mock.client.auth._listPasskeys = async () => { log.push({ kind: "list" }); return { data: opts.passkeys, error: null }; };
  const reports = [];
  const a = window.HaimuniaAnalytics;
  const real = a.recordClientError;
  a.recordClientError = (kind, err, info) => { reports.push({ kind, name: err && err.name, info }); return real(kind, err, info); };
  window.switchAppTab("me");
  window.render();
  await waitFor(() => !!window.document.getElementById("passkeyPanel"), 4000);
  window.document.querySelector('[data-community-action="passkey-reauth-open"]').click();
  await waitFor(() => !!window.document.getElementById("communityPasskeyReauth"), 2000);
  const form = window.document.getElementById("communityPasskeyReauth");
  form.elements.password.value = "Abcdefgh12";
  form.dispatchEvent(new window.Event("submit", { cancelable: true, bubbles: true }));
  await waitFor(() => !!window.document.querySelector('[data-passkey-enroll="ready"]'), 4000);
  return { window, mock, log, tap, reports };
}

test("BL-146: credentials.create and credentials.get both run inside the tap, nothing awaited first", async () => {
  const { window, log, tap } = await meFresh();
  tapIn(tap, window.document.querySelector('[data-passkey-enroll="ready"]'));
  await waitFor(() => !!window.document.querySelector("[data-passkey-enrolled]"), 4000);
  const created = log.find((e) => e.kind === "create");
  assert.equal(created.inTap, true, "create() was called inside the tap");
  assert.ok(kinds(log).indexOf("reg-options") < kinds(log).indexOf("create"), "the registration options were fetched before the tap");

  const mock2 = member();
  const w2 = await bootCommunity(mock2, { syncEnabled: false });
  const tap2 = { on: false };
  const log2 = webauthn(w2, mock2, { tap: tap2, conditional: false });
  w2.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(w2);
  await waitFor(() => !!w2.document.querySelector('[data-passkey-signin="ready"]'), 4000);
  tapIn(tap2, w2.document.querySelector('[data-passkey-signin="ready"]'));
  const got = log2.find((e) => e.kind === "get");
  assert.equal(got && got.inTap, true, "get() was called inside the tap");
  assert.ok(kinds(log2).indexOf("auth-options") < kinds(log2).indexOf("get"), "the challenge (and its CAPTCHA token) came before the tap");
});

test("BL-146: the phone already holds this account's passkey (InvalidStateError): Me says Face ID is on, no error", async () => {
  const { window, log, tap, reports } = await meFresh({ createError: "InvalidStateError" });
  tapIn(tap, window.document.querySelector('[data-passkey-enroll="ready"]'));
  await waitFor(() => !!window.document.querySelector('[data-passkey-enrolled="already"]'), 4000);
  assert.match(window.document.getElementById("passkeyPanel").textContent, /כבר פעיל בטלפון הזה/);
  assert.equal(window.document.querySelector("#passkeyPanel [data-passkey-error]"), null);
  assert.ok(!kinds(log).includes("reg-verify"));
  assert.equal(reports.length, 0, "not a failure, so nothing is reported");
});

test("BL-146: an account that already has a passkey is told so, and a second phone is the quiet option", async () => {
  const { window, log } = await meFresh({ passkeys: [{ id: "pk-1", friendly_name: "iPhone" }] });
  await waitFor(() => !!window.document.querySelector("[data-passkey-active]"), 4000);
  assert.ok(kinds(log).includes("list"));
  const btn = window.document.querySelector('[data-passkey-enroll="ready"]');
  assert.equal(btn.textContent, "הפעלה גם בטלפון נוסף");
  assert.ok(!btn.classList.contains("primary"), "quiet, not the page's primary");
});

for (const [name, re] of [["NotAllowedError", /בוטלה או שהזמן עבר/], ["NotSupportedError", /לא מאפשר כאן כניסה/], ["SecurityError", /box-log\.pages\.dev/]]) {
  test(`BL-146: create() fails with ${name}: the member reads why, and the class goes to the client error report`, async () => {
    const { window, log, tap, reports } = await meFresh({ createError: name });
    tapIn(tap, window.document.querySelector('[data-passkey-enroll="ready"]'));
    await waitFor(() => !!window.document.querySelector("#passkeyPanel [data-passkey-error]"), 4000);
    assert.match(window.document.querySelector("#passkeyPanel [data-passkey-error]").textContent, re);
    assert.ok(!kinds(log).includes("reg-verify"));
    assert.ok(reports.some((r) => r.name === name && /passkey\.js$/.test(r.info.filename)), JSON.stringify(reports));
    await waitFor(() => kinds(log).filter((k) => k === "reg-options").length >= 2, 4000);
  });
}
