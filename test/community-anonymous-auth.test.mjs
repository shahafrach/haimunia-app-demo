// Product decision: no real email is ever collected, sent, or required
// for community sign-in - a magic-link email often opens in whatever the
// phone's default browser is, not inside the installed home-screen PWA,
// landing the session somewhere other than where the person actually
// wanted to be. signInAnonymously() still exists, but only as a
// one-time, invisible bootstrap step for a brand-new signup, needed
// purely because redeem_invite_code requires some session to attach to.
// It is no longer the permanent identity: see
// community-username-password-auth.test.mjs for the username+password
// upgrade that replaces it immediately after redemption, which is what
// makes logging back in from a different device possible - something
// plain anonymous-only sign-in structurally couldn't offer, and the
// reason it stopped being the whole story.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { cloudSource } from "./helpers/community-src.mjs";

// The community layer, not one file of it: cloud.js is being split into
// src/community/*.js, and what this test asserts is a property of the layer.
// Every pattern below is unchanged.
const cloudJs = cloudSource();

test("sign-in uses signInAnonymously(), with no email collection anywhere", () => {
  // Still signInAnonymously, now wrapped in withCaptcha() (SEC-004) which
  // passes { options: { captchaToken } } when a site key is configured and
  // calls it with no options at all when one is not. The property this test
  // guards - anonymous sign-in, never an email flow - is unchanged.
  assert.match(cloudJs, /client\.auth\.signInAnonymously\(captchaToken \? \{ options: \{ captchaToken \} \} : undefined\)/);
  assert.doesNotMatch(cloudJs, /signInWithOtp/);
  assert.doesNotMatch(cloudJs, /communityEmail/);
  assert.doesNotMatch(cloudJs, /emailRedirectTo/);
});

test("ensureAnonymousSession only ever attempts once per page load, and only once a session doesn't already exist", () => {
  const fn = cloudJs.slice(cloudJs.indexOf("async function ensureAnonymousSession"), cloudJs.indexOf("async function signOut") > -1 ? cloudJs.indexOf("async function signOut") : cloudJs.indexOf("async function saveProfile"));
  assert.match(fn, /if \(!client \|\| state\.user \|\| anonSignInAttempted\) return;/);
  // Wave 5.8: after an immediate failure the render waits (backoff or a tap), it does not loop.
  assert.match(fn, /if \(opts && opts\.fromRender && anonSignInFailed\) return;/);
  assert.match(fn, /anonSignInAttempted = true;/);
});

test("the signed-out (or backup-only anonymous, pre-signup) render state triggers ensureAnonymousSession and shows a connecting message, not an email form", () => {
  // Widened from a plain !state.user check: a backup-only anonymous
  // session (see community-backup-sync.test.mjs) can already exist by the
  // time this renders, off the back of Settings > "protect my data" - the
  // same login-or-start screen still has to show until signupStarted is
  // explicitly set, rather than skipping straight past it.
  // Live bug hunt (2026-09-11): widened again to also fall through when a
  // confirmed server-side redemption already exists (state.redemption) -
  // signupStarted alone is in-memory-only and reset on reload, which used
  // to bounce a member whose invite-code redemption had already committed
  // back to this same neutral screen. See cloud.js's own comment at the
  // condition for the live repro.
  // The end anchor is searched FROM the start anchor, not from the top of the
  // file: "if (!state.redemption)" is no longer unique in cloud.js (loadFeed
  // gained one to stop the invite gate showing a false load failure), and a
  // global indexOf found that earlier one and sliced this branch to "".
  const branchStart = cloudJs.indexOf("if (!state.user || (state.user.is_anonymous && !state.signupStarted && !state.redemption && !inAny)) {");
  assert.ok(branchStart > -1, "the login-or-start branch is still there");
  const branch = cloudJs.slice(branchStart, cloudJs.indexOf("if ((state.profileLoadError", branchStart));
  assert.ok(branch.length > 0, "and the slice actually captured it");
  assert.match(branch, /ensureAnonymousSession\(\{ fromRender: true \}\);/);
  assert.doesNotMatch(branch, /type="email"/);
  assert.doesNotMatch(branch, /שליחת קישור/);
});

test("a real sign-out button exists now that logging back in is possible with real credentials", () => {
  assert.match(cloudJs, /data-community-action="sign-out"/);
  assert.match(cloudJs, /action === "sign-out"\) endSessionAndForgetPush\(\)/);
});
