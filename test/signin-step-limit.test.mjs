// BL-03 (port of club Q-83): no sign-in step waits on the network without a limit. Each path below is given a
// call that never settles (the stall the club's lab found: "רגע…" for 30 s+); with the limit shortened to 30 ms
// through window.SIGNIN_STEP_TIMEOUT_MS, the screen must leave its busy state, say so in Hebrew ("... ונסו שוב"),
// and the next attempt must go through once the network answers again. Real index.html, app.js and cloud.js;
// only the Supabase client is a stub.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootCommunity, waitFor, waitForCommunityGate, openCommunityLogin, passRecoveryCode } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";
import { createCirclesMock, click, membership, CIRCLE_A, TOKEN } from "./helpers/circles.mjs";

const TIMEOUT_TEXT = "החיבור לוקח יותר מדי זמן. בדקו את האינטרנט ונסו שוב.";
const STALL = () => new Promise(() => {});
const submit = (w, id) => w.document.getElementById(id).dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
const set = (w, sel, v) => { w.document.querySelector(sel).value = v; };
const text = (w) => w.document.getElementById("content").textContent;
const shows = (w) => text(w).includes(TIMEOUT_TEXT);

async function boot(mock, opts = {}) {
  const window = await bootCommunity(mock, { syncEnabled: false, ...opts });
  window.SIGNIN_STEP_TIMEOUT_MS = 30;
  return window;
}
async function toCredentials(window) {
  window.document.getElementById("tabCommunityBtn").click();
  await waitForCommunityGate(window);
  window.document.querySelector('[data-community-action="start-signup"]').click();
  await waitFor(() => !!window.document.getElementById("communityInviteCode"), 3000);
}

test("BL-03: one helper, 15 s by default, overridable from window for tests, used on every sign-in step", () => {
  const auth = fs.readFileSync(new URL("../src/community/auth.js", import.meta.url), "utf8");
  assert.match(auth, /function withStepLimit\(call, step, ms\)/);
  assert.match(auth, /return ms > 0 \? ms : 15000;/);
  assert.match(auth, /window\.SIGNIN_STEP_TIMEOUT_MS/);
  const all = ["src/community/auth.js", "src/community/circles.js", "src/community/recovery.js", "src/community/mfa.js"].map((f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8")).join("\n");
  // Every network call of the sign-in paths sits inside withStepLimit(...).
  for (const call of ["client.auth.signInAnonymously(", "client.auth.signInWithPassword(", "client.auth.updateUser(", 'client.rpc("join_circle"', 'client.rpc("redeem_invite_code"', 'client.functions.invoke("recover-password"', 'client.functions.invoke("issue-recovery-code"', 'client.functions.invoke("mfa-recovery"']) {
    const at = [...all.matchAll(new RegExp(call.replace(/[(".]/g, (c) => "\\" + c), "g"))].map((m) => m.index);
    assert.ok(at.length > 0, call);
    for (const i of at) assert.match(all.slice(Math.max(0, i - 20), i), /withStepLimit\($/, `${call} at ${i} is not limited`);
  }
  // The second sign-in step (two-step login): its verify is limited too (enrolling and turning it off are not sign-in).
  const mfa = fs.readFileSync(new URL("../src/community/mfa.js", import.meta.url), "utf8");
  const challenge = mfa.slice(mfa.indexOf("async function mfaSubmitChallenge"), mfa.indexOf("async function mfaSubmitRecover"));
  assert.match(challenge, /withStepLimit\(client\.auth\.mfa\.challengeAndVerify\(/);
});

test("BL-03: password sign-in that never answers: the login form says so, and the next try signs in", async () => {
  const mock = createMockSupabase();
  mock.seedCredentials("u1", "dana@members.haimuniya.invalid", "CorrectHorse9");
  const window = await boot(mock);
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  const real = mock.client.auth.signInWithPassword;
  mock.client.auth.signInWithPassword = STALL;
  set(window, '#communityLogin [name="username"]', "dana");
  set(window, '#communityLogin [name="password"]', "CorrectHorse9");
  submit(window, "communityLogin");
  await waitFor(() => shows(window), 2000);
  assert.ok(window.document.getElementById("communityLogin"), "still on the login form, ready to try again");
  mock.client.auth.signInWithPassword = real;
  set(window, '#communityLogin [name="username"]', "dana");
  set(window, '#communityLogin [name="password"]', "CorrectHorse9");
  submit(window, "communityLogin");
  await waitFor(() => !window.document.getElementById("communityLogin"), 3000);
});

test("BL-03: the username/password upgrade that never answers: the form says so, and the next try creates the account", async () => {
  const mock = createMockSupabase();
  const window = await boot(mock);
  await toCredentials(window);
  set(window, '#communityInviteCode input[name="code"]', "CLUBCODE");
  submit(window, "communityInviteCode");
  await waitFor(() => !!window.document.getElementById("communityCredentials"), 3000);
  const real = mock.client.auth.updateUser;
  mock.client.auth.updateUser = STALL;
  set(window, '#communityCredentials input[name="username"]', "dana");
  for (const n of ["password", "passwordConfirm"]) set(window, `#communityCredentials input[name="${n}"]`, "CorrectHorse9");
  submit(window, "communityCredentials");
  await waitFor(() => shows(window), 2000);
  assert.ok(window.document.getElementById("communityCredentials"));
  mock.client.auth.updateUser = real;
  set(window, '#communityCredentials input[name="username"]', "dana");
  for (const n of ["password", "passwordConfirm"]) set(window, `#communityCredentials input[name="${n}"]`, "CorrectHorse9");
  submit(window, "communityCredentials");
  await waitFor(() => !!window.document.querySelector("[data-recovery-code]"), 3000);
});

test("BL-03: redeeming an invite code that never answers: the code form says so, and the next try goes on", async () => {
  const mock = createMockSupabase();
  const window = await boot(mock);
  await toCredentials(window);
  const real = mock.client.rpc;
  mock.client.rpc = (name, args) => (name === "redeem_invite_code" ? STALL() : real(name, args));
  set(window, '#communityInviteCode input[name="code"]', "CLUBCODE");
  submit(window, "communityInviteCode");
  await waitFor(() => shows(window), 2000);
  assert.ok(window.document.getElementById("communityInviteCode"));
  mock.client.rpc = real;
  set(window, '#communityInviteCode input[name="code"]', "CLUBCODE");
  submit(window, "communityInviteCode");
  await waitFor(() => !!window.document.getElementById("communityCredentials"), 3000);
});

test("BL-03: join_circle that never answers: the join step says so, keeps the link, and the retry joins", async () => {
  const mock = createCirclesMock({ circles: [], signedIn: false });
  mock.db.profiles = [];
  let stall = true;
  mock.onRpc("join_circle", (args, ctx) => {
    if (stall) return STALL();
    const uid = ctx.currentUser.id;
    mock.db.profiles.push({ id: uid, handle: "u" + uid.replace(/[^a-z0-9]/g, ""), display_name: null, emoji: "🙂", recovery_verified_at: null });
    mock.db.circle_members.push(membership({ id: CIRCLE_A, name: "החבר'ה" }, { user_id: uid, role: "member" }));
    return { data: { status: "joined", club_id: CIRCLE_A }, error: null };
  });
  mock.onRpc("redeem_invite_code", () => ({ data: "invalid", error: null }));
  const window = await boot(mock, { url: "https://box.example/app/#invite=" + TOKEN });
  await waitFor(() => text(window).includes("הוזמנת להצטרף למעגל"), 4000);
  click(window, '[data-community-action="start-signup"]');
  await waitFor(() => shows(window), 3000);
  assert.ok(window.document.querySelector('[data-community-action="c-join-retry"]'), "one tap 'נסו שוב' sends the kept link again");
  stall = false;
  const before = mock.callsTo("join_circle").length;
  click(window, '[data-community-action="c-join-retry"]');
  await waitFor(() => mock.callsTo("join_circle").length > before, 3000);
  assert.deepEqual(mock.callsTo("join_circle").at(-1), { p_token: TOKEN }, "the same link is tried again");
  await waitFor(() => !!window.document.getElementById("communityCredentials"), 4000);
});

test("BL-03: recover-password that never answers: the forgot form says it is the connection, not wrong details", async () => {
  const mock = createMockSupabase();
  mock.seedCredentials("u1", "dana@members.haimuniya.invalid", "OldPassword1");
  mock.db.__recovery = [{ userId: "u1", code: "ABCDEFGHJKLMNPQR" }];
  const window = await boot(mock);
  window.document.getElementById("tabCommunityBtn").click();
  await openCommunityLogin(window);
  click(window, '[data-community-action="recovery-open"]');
  await waitFor(() => !!window.document.getElementById("communityRecover"), 3000);
  const real = mock.client.functions.invoke;
  mock.client.functions.invoke = (name, opts) => (name === "recover-password" ? STALL() : real(name, opts));
  set(window, '#communityRecover [name="username"]', "dana");
  set(window, '#communityRecover [name="code"]', "ABCD-EFGH-JKLM-NPQR");
  for (const n of ["password", "passwordConfirm"]) set(window, `#communityRecover [name="${n}"]`, "BrandNewPass1");
  submit(window, "communityRecover");
  await waitFor(() => shows(window), 2000);
  assert.doesNotMatch(text(window), /הפרטים לא תואמים/);
  assert.ok(window.document.getElementById("communityRecover"), "the form stays, to try again");
});

test("BL-03: issue-recovery-code that never answers: the code screen says so, and 'ניסיון חוזר' then shows a code", async () => {
  const mock = createMockSupabase();
  const window = await boot(mock);
  let stall = true;
  const real = mock.client.functions.invoke;
  mock.client.functions.invoke = (name, opts) => (name === "issue-recovery-code" && stall ? STALL() : real(name, opts));
  await toCredentials(window);
  set(window, '#communityInviteCode input[name="code"]', "CLUBCODE");
  submit(window, "communityInviteCode");
  await waitFor(() => !!window.document.getElementById("communityCredentials"), 3000);
  set(window, '#communityCredentials input[name="username"]', "dana");
  for (const n of ["password", "passwordConfirm"]) set(window, `#communityCredentials input[name="${n}"]`, "CorrectHorse9");
  submit(window, "communityCredentials");
  await waitFor(() => shows(window), 2000);
  assert.ok(window.document.querySelector('[data-community-action="recovery-retry"]'));
  stall = false;
  click(window, '[data-community-action="recovery-retry"]');
  await waitFor(() => !!window.document.querySelector("[data-recovery-code]"), 3000);
  await passRecoveryCode(window);
});
