// Boots the real app (index.html + app.js, byte-for-byte off disk) inside a
// jsdom window backed by a fresh, isolated in-memory IndexedDB per call — so
// tests exercise the actual production code path, not a reimplementation of
// it, with no state leaking between tests.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import FDBFactory from "fake-indexeddb/lib/FDBFactory";
import FDBKeyRange from "fake-indexeddb/lib/FDBKeyRange";
import { COMMUNITY_FILES } from "./community-src.mjs";
import os from "node:os";

const testDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const root = path.dirname(testDir);
const htmlPath = path.join(root, "index.html");
const appJsPath = path.join(root, "app.js");
// app.js was split into a few self-contained files, loaded as separate
// <script> tags in index.html, in the same order below. Real browsers
// share one global *lexical* environment across classic <script> tags, so
// a top-level `let`/`const` in one is visible from a later one — verified
// against real Chromium via scripts/browser-check. jsdom's window.eval()
// does NOT reproduce that: each separate eval() call gets its own script
// scope, so a later call's `let X` from an earlier one throws
// ReferenceError. Concatenating into one string before a single eval()
// (below) sidesteps that jsdom-only gap without changing app.js itself.
const appSrcPaths = [
  path.join(root, "src", "constants.js"),
  path.join(root, "src", "format.js"),
  path.join(root, "src", "sanitize.js"),
  path.join(root, "src", "db.js"),
  // BL-22: the date sheet, after db.js and before app.js as in index.html.
  path.join(root, "src", "date-sheet.js"),
  // Same position index.html loads it in: after the core src files and
  // before app.js, which calls into it from render() and from boot.
];
function readAppSrc() {
  // src/set-entry.js is loaded after app.js in the browser (app.js loadSetEntry); here, at once.
  return appSrcPaths.map((p) => readFileSync(p, "utf8")).join("\n") + "\n" + readFileSync(appJsPath, "utf8") + "\n" + readFileSync(path.join(root, "src", "set-entry.js"), "utf8");
}
// The shared platform modules (COMM-012 to COMM-015) load BEFORE cloud.js
// in index.html, not after, because cloud.js reaches them through window.
// They get their own eval() rather than joining the concatenation above
// for exactly that reason - the order has to match index.html. Each one
// is a self-contained IIFE that only publishes to window, so unlike the
// app src files they do not depend on a top-level `let` being visible
// across script tags, and the separate eval costs nothing.
// COMM-368. src/shared/safe-helpers.js belongs at the head of THIS list, not
// the app-src concatenation below: it is the first script index.html loads,
// before cloud.js, and cloud.js reads window.BoxLogSafe.esc off it (COMM-367).
// It publishes only to window, so a separate eval costs it nothing.
const platformSrcPaths = [
  path.join(root, "src", "shared", "safe-helpers.js"),
  path.join(root, "src", "theme.js"),
  path.join(root, "src", "progress.js"),
  // WP-DAILY-3: lazy in the browser (app.js recs()); here as if it had arrived.
  path.join(root, "src", "records.js"),
  path.join(root, "src", "eventbus.js"),
  path.join(root, "src", "analytics.js"),
  // The community write queue. Same position as index.html: before
  // cloud.js, which registers its handlers at load.
  path.join(root, "src", "outbox.js"),
];
function readPlatformSrc() {
  return platformSrcPaths.map((p) => readFileSync(p, "utf8")).join("\n");
}

// The community layer: src/community/*.js and then cloud.js, in index.html
// order, from the one list in community-src.mjs.
function readCommunitySrc() {
  return COMMUNITY_FILES.map((f) => readFileSync(path.join(root, f), "utf8")).join("\n");
}

function newDom(url, opts = {}) {
  const html = readFileSync(htmlPath, "utf8");
  const dom = new JSDOM(html, {
    // COMM-229. Overridable so a test can boot with a ?notif=... query
    // string (app.js reads it at its own top-level, before any script
    // below runs) - every other caller keeps the plain origin default.
    url: url || "https://example.test/",
    // "outside-only" parses the document but does NOT auto-run its <script>
    // tags (no network/file fetch needed for ./app.js or ./theme-init.js);
    // it still exposes window.eval so we can run app.js ourselves below.
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;

  // A test whose result depends on today's date passes `now` (an ISO string)
  // and gets a window whose clock starts there, so the app's own start-up
  // code (the Sunday week-card offer, the calendar's current month) sees the
  // same day the test assumes. Without it two tests passed for months and
  // failed on Sunday 2026-11-01, the first day of a month with no fixture
  // data and a real Sunday at boot.
  // BL-06 (club Q-80): the clock then runs on at real speed (pinClock), so
  // waits and "how long ago" still behave; TEST_NOW=<iso> boots every window
  // of the run on another day, which is how date-bound tests are found.
  if (opts.now !== undefined && opts.now !== "") pinClock(window, opts.now);
  else if (TEST_OFFSET !== null) pinOffset(window, TEST_OFFSET);
  // opts.indexedDB: one factory shared by two windows = two tabs of one origin (BL-63).
  window.indexedDB = opts.indexedDB || new FDBFactory();
  window.IDBKeyRange = FDBKeyRange;
  // A test about where the app runs (an in-app browser, iOS Safari) passes
  // `userAgent`; every other caller keeps jsdom's own.
  if (opts.userAgent) Object.defineProperty(window.navigator, "userAgent", { value: opts.userAgent, configurable: true });

  // jsdom implements neither matchMedia nor a full randomUUID-capable crypto.
  //
  // The default answers false to every query, which is what every test
  // written before this seam existed assumes - jsdom has no layout, so
  // "false to everything" is the only honest default and it keeps every
  // existing test on the phone layout. A test that is ABOUT a media query
  // passes `matchMedia: (q) => ...` and gets a real, listenable
  // MediaQueryList back; window.__setMediaMatcher(fn) then swaps the
  // predicate and fires `change` at every live list, which is how a layout
  // that switches on resize can be exercised without a browser.
  let mediaMatcher = typeof opts.matchMedia === "function" ? opts.matchMedia : () => false;
  const mediaLists = [];
  window.matchMedia = (media) => {
    const handlers = [];
    const mql = {
      media: String(media || ""),
      get matches() { return !!mediaMatcher(String(media || "")); },
      addEventListener(type, fn) { if (type === "change") handlers.push(fn); },
      removeEventListener(type, fn) {
        if (type !== "change") return;
        const i = handlers.indexOf(fn);
        if (i >= 0) handlers.splice(i, 1);
      },
      addListener(fn) { handlers.push(fn); },
      removeListener(fn) { const i = handlers.indexOf(fn); if (i >= 0) handlers.splice(i, 1); },
      __fire() { for (const fn of handlers.slice()) fn({ matches: mql.matches, media: mql.media }); },
    };
    mediaLists.push(mql);
    return mql;
  };
  window.__setMediaMatcher = (fn) => {
    mediaMatcher = typeof fn === "function" ? fn : () => false;
    for (const mql of mediaLists) mql.__fire();
  };
  // defineProperty rather than assignment: jsdom 30 made window.crypto an
  // accessor with no setter, so `window.crypto = ...` throws "Cannot set
  // property crypto of [object Window] which has only a getter" and takes
  // every test that boots the app down with it. Assignment worked on 25.
  Object.defineProperty(window, "crypto", {
    value: globalThis.crypto, configurable: true, writable: true,
  });

  // window.confirm has no jsdom implementation; default to "yes" for tests
  // that go through confirmation flows (e.g. import merge).
  window.confirm = () => true;
  window.alert = () => {};
  return window;
}

// BL-06 (club Q-80): the page's clock, pinned. `now` (an ISO string or ms) is
// what new Date() and Date.now() say at boot; the clock then runs on at real
// speed. A test about "this month", "this week" or "today" passes on any day
// of the year only with this.
export function pinClock(window, now) {
  const offset = (typeof now === "number" ? now : window.Date.parse(now)) - window.Date.now();
  if (!Number.isFinite(offset)) throw new Error(`pinClock: not a date: ${now}`);
  return pinOffset(window, offset);
}
function pinOffset(window, offset) {
  const RealDate = window.Date;
  class PinnedDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
    static now() { return RealDate.now() + offset; }
  }
  window.Date = PinnedDate;
  return PinnedDate;
}

// TEST_NOW pins the test files' own clock too (Node's Date), so a test that
// works out "today" itself agrees with the app. One offset for the file and
// every window it boots, so the two clocks read the same instant.
const TEST_OFFSET = process.env.TEST_NOW ? Date.parse(process.env.TEST_NOW) - Date.now() : null;
if (TEST_OFFSET !== null) {
  if (!Number.isFinite(TEST_OFFSET)) throw new Error(`TEST_NOW is not a date: ${process.env.TEST_NOW}`);
  pinOffset(globalThis, TEST_OFFSET);
}

export async function bootApp(opts = {}) {
  const window = newDom(opts.url, opts);
  window.eval(readPlatformSrc());
  window.eval(readAppSrc());

  await waitFor(() => window.document.getElementById("loading").style.display === "none", 5000);
  // BL-135: init() opens the first sheet a task after the first render; boot is over at data-boot.
  await waitFor(() => window.document.documentElement.getAttribute("data-boot") === "done", 5000);
  return window;
}

// Boots cloud.js alongside app.js, in the same order the real
// index.html script tags do (cloud.js first, so its functions exist on
// window by the time app.js's render() can call
// window.renderCommunityApp), wired to a mock Supabase client instead of
// a real project - see helpers/mockSupabase.mjs. This is what lets a
// test actually execute the community/sync surface (refreshSession,
// the login/signup gates, publishing, moderation) instead of only
// regex-matching cloud.js's source text.
export async function bootCommunity(mock, opts = {}) {
  const window = newDom(opts.url, opts);
  window.HAIMUNIA_CONFIG = { supabaseUrl: "https://mockproj.supabase.co", supabasePublishableKey: "mock-key",
    // COMM-229. Same shape cloud-config.js ships - a test that stubs the
    // Push API needs a real (if fake) key here for vapidKeyToUint8Array to
    // decode, matching what a real browser is handed.
    // opts.vapidKey overrides it, e.g. with the shipped placeholder.
    notifPushVapidPublicKey: opts.vapidKey !== undefined ? opts.vapidKey : "BD16mHSAcS-jU5cV2xEqkNy09hCQ7MTjkY22CK8UrRw1JpI_5kjReL7tME6O4BFmQhuiaOVCWQ-nqsnoa1_0nAo" };
  // FIRST call gets the member client; every later one gets an independent
  // secondary. cloud.js creates exactly one extra client, lazily, when a
  // management panel is unlocked (makeMgmtClient()), so the ordering here is
  // not a guess about call counts - it is the only shape the app produces.
  // Handing out mock.client both times would have let the management sign-in
  // silently take over the member's session inside the mock, which is the one
  // thing these tests most need to be able to catch.
  // Exposed on window (as scripts/browser-check/lib/mockCloud.mjs does) so a
  // test can assert HOW MANY clients an interaction built - the difference
  // between one intent producing one management sign-in and a double tap
  // producing two, one of which nothing can ever revoke.
  window.__mockClientCount = 0;
  window.supabase = { createClient: () => (window.__mockClientCount++ === 0 ? mock.client : mock.secondaryClient()) };
  // Redesign, Phase 3: default every test to "already saw the first-run
  // intro carousel" - unlike syncEnabled/notifPush below, cloud.js reads
  // this on every render (hasSeenIntroCarousel()), not just at module init,
  // so the vast majority of existing tests boot a member straight to
  // whatever screen they actually mean to test (the profile-completion
  // form, the tabbed UI, ...) instead of being intercepted by a carousel
  // they have no interest in. A test that DOES want the carousel passes
  // `localStorage: { "haimunia-demo:seenIntroCarousel": "0" }` (below) to
  // override this default back to unseen.
  window.localStorage.setItem("haimunia-demo:seenIntroCarousel", "1");
  // cloud.js reads this synchronously at module init (state.syncEnabled),
  // so it has to be set before cloud.js is eval'd below, not after.
  if (opts.syncEnabled) window.localStorage.setItem("haimunia-demo:cloudSyncEnabled", "1");
  // COMM-229. featureFlags.notifPush is read the same way, once, at the
  // same module-init literal - any other localStorage-backed flag added
  // later can go through this same generic hook instead of a new
  // one-off opts.* special case each time.
  if (opts.localStorage) {
    for (const [key, value] of Object.entries(opts.localStorage)) window.localStorage.setItem(key, value);
  }
  // COMM-229. app.js's own `if ("serviceWorker" in navigator)` registration
  // block (including the "message" listener wired to
  // communityHandlePushDeepLink) runs synchronously, in the same tick that
  // hides the #loading indicator below - by the time this function's own
  // window is handed back there is no later point at which a test could
  // still inject navigator.serviceWorker and have that block see it, so
  // this has to land before readAppSrc() is eval'd, not after.
  if (opts.serviceWorkerStub) window.navigator.serviceWorker = opts.serviceWorkerStub;

  // ONE eval for the whole community layer, for the same reason readAppSrc()
  // concatenates the app's own src files (see the comment on appSrcPaths):
  // cloud.js stopped being an IIFE so src/community/*.js can share its scope,
  // real browsers share one global lexical environment across classic
  // <script> tags, and jsdom's separate window.eval() calls do not. The order
  // is index.html's, and COMMUNITY_FILES is the single list both read from.
  window.eval(readPlatformSrc());
  window.eval(readCommunitySrc());
  window.eval(readAppSrc());

  await waitFor(() => window.document.getElementById("loading").style.display === "none", 5000);
  // BL-135: init() opens the first sheet a task after the first render; boot is over at data-boot.
  await waitFor(() => window.document.documentElement.getAttribute("data-boot") === "done", 5000);
  return window;
}

// ---- The community gate, after design spec section 7 ---------------------
//
// The gate used to be ONE screen that led with the login form, so a large
// number of tests used `#communityLogin` as their proxy for "the signed-out
// gate has rendered". It is now two screens: a neutral CHOICE screen (what
// the community is, "יש לי קוד הזמנה" as the primary action) with the login
// form one deliberate tap behind it, because for a club rolling this out
// every arriving member is new and the login form was the primary action
// almost nobody needed.
//
// These two helpers keep that distinction honest in the tests rather than
// papering over it. A test that only needs "the signed-out gate is up" waits
// for the gate; a test that genuinely exercises LOGGING IN opens the form
// explicitly, which is exactly what a returning member now does.
/**
 * Put posts into the list of posts the client holds (state.feed.items) and
 * repaint. The ranked feed that used to fill that list is gone (the circle
 * screen will); the post cards, reactions and own-post controls that remain
 * are drawn from it, so a test that wants to exercise them seeds it directly.
 */
export function holdPosts(window, posts) {
  window.holdPosts(JSON.parse(JSON.stringify(posts)));
}

/**
 * Boot the community layer on the Community tab, wait for its signed-in home,
 * and hold the posts the mock was seeded with under feed_page_rows.
 */
export async function bootHeldPosts(mock, opts = {}) {
  const window = await bootCommunity(mock, Object.assign({ syncEnabled: false }, opts));
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => !!window.document.getElementById("communityHead"), 4000);
  holdPosts(window, (mock.db && mock.db.feed_page_rows) || []);
  return window;
}

export async function waitForCommunityGate(window) {
  await waitFor(() => !!window.document.querySelector(
    '#content [data-community-action="start-signup"], #content #communityLogin'), 4000);
  return window.document.getElementById("content");
}
/**
 * Every sign-up ends in a recovery code shown once, and the next step waits for the
 * "שמרתי" checkbox. Returns the code. Call it after the credentials form is submitted.
 */
export async function passRecoveryCode(window) {
  await waitFor(() => !!window.document.querySelector("[data-recovery-code]"), 4000);
  const code = window.document.querySelector("[data-recovery-code]").textContent.trim();
  const box = window.document.querySelector("[data-recovery-saved]");
  box.checked = true;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
  await waitFor(() => !window.document.querySelector('[data-community-action="recovery-continue"]').disabled, 2000);
  window.document.querySelector('[data-community-action="recovery-continue"]').click();
  await waitFor(() => !window.document.querySelector("[data-recovery-code]"), 2000);
  return code;
}
export async function openCommunityLogin(window) {
  await waitForCommunityGate(window);
  const btn = window.document.querySelector('#content [data-community-action="show-login"]');
  if (btn) btn.click();
  await waitFor(() => !!window.document.getElementById("communityLogin"), 4000);
  return window.document.getElementById("communityLogin");
}

// Design spec §3.6 removed the Rx default: `let wodRx = true` silently filed
// a beginner's session as "at the full prescribed weights", which is a
// data-integrity bug rather than a copy one. There is now a real third state
// - unanswered - and saveWod() refuses it outright, the same way saveSet()
// refuses a set with no movement chosen.
//
// Scenarios whose subject is something else entirely (EMOM shapes, the
// edit-navigation guard, the club catalogue) answer the question the way a
// member would and carry on. Rx=true is deliberate: it is what the removed
// default used to record, so every assertion those scenarios make about the
// stored entry keeps describing exactly the same data as before.
//
// A test that is ABOUT the choice itself should not use this - see
// test/wod-rx-choice.test.mjs, which drives the real toggle.
export function answerWodRx(window, rx = true) {
  window.setWodRx(rx);
}

// The feed's scope filter, driven the way a member drives it.
//
// It was four role="tab" chips, so every caller clicked
// [data-community-action="feed-scope"][data-scope="..."] directly. It is one
// <select> now (the three-stacked-navigation-layers finding) - the chips
// were the third navigation rail on a screen that already carries the bottom
// bar and the community sub-tabs. Setting .value does not fire "change" on
// its own, which is why the event is dispatched by hand: that is the same
// path a real picker takes, and cloud.js's document-level change listener is
// what reads it.
//
// ONE helper rather than this three-line dance copied into six test files -
// that copying is exactly how the next change to this control leaves five
// call sites pinning a shape the product no longer has.
export function chooseFeedScope(window, scope) {
  const select = window.document.getElementById("communityFeedFilters");
  if (!select) throw new Error("the feed scope filter is not on screen");
  select.value = scope;
  select.dispatchEvent(new window.Event("change", { bubbles: true }));
  return select;
}

// The notification preference control, since 202609220006's UI pass.
//
// Each type used to be a stacked block of two or three .chip-btn buttons
// carrying data-community-action="notif-pref" + data-channel, and forty-five
// assertions across five test files reached for one of those buttons by
// channel and either clicked it or read "selected" off its className. It is
// now ONE <select> per type with the same three channel values - so these
// three helpers exist for exactly the reason chooseFeedScope() above does:
// the next change to this control should have one shape to update, not
// forty-five.
//
// notifPrefControl  - the type's switch in Me, or null when it is not on screen.
// notifPrefValue    - "on" or "off".
// pickNotifPref     - flip it the way a member does.
export function notifPrefControl(window, type) {
  return window.document.querySelector(`[data-notif-pref-toggle][data-type="${type}"]`);
}
// "on" or "off", as the member sees it: a switch is on when it is checked.
export function notifPrefValue(window, type) {
  const box = notifPrefControl(window, type);
  return box ? (box.checked ? "on" : "off") : null;
}
// Turn a switch on or off the way a member does. Accepts true/false or
// "on"/"off" ("push" and "in_app" read as on).
export function pickNotifPref(window, type, value) {
  const box = notifPrefControl(window, type);
  if (!box) throw new Error(`the ${type} notification toggle is not on screen`);
  box.checked = !(value === false || value === "off");
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
  return box;
}

// EVERY waitFor DEADLINE IS WALL-CLOCK, AND THAT MAKES IT LOAD SENSITIVE.
//
// 1,982 call sites across 103 files poll a predicate against a real timeout.
// jsdom boots the whole app per test, so the work behind a predicate is real;
// when this machine is busy - two agent sessions and a Supabase stack is the
// normal case here - the event loop starves, the deadline passes, and a test
// whose CODE IS CORRECT fails. Six did exactly that on 2026-09-23, all five
// files passing in isolation immediately afterwards.
//
// A flake is worse than a failure: it teaches whoever sees red to shrug. So
// two changes, neither of which weakens a real assertion.
//
// NOT A CAUSE, checked and ruled out: a condition coming true "between polls"
// was never lost. The loop evaluates check() BEFORE it tests the deadline, so
// a predicate that turns true while the machine was starved is seen by the
// next poll whenever that poll happens, however late. A post-deadline recheck
// was written here first and removed after a negative test showed removing it
// changed nothing - it could only ever have covered the microseconds between
// two adjacent lines. The ordering is the property that matters and it is
// pinned by waitfor-helper.test.mjs.
//
// (a) A SCALE FACTOR, so a loaded or slow machine can buy headroom without
//     editing 1,982 numbers. HAIMUNIA_TEST_TIMEOUT_SCALE=4 quadruples every
//     deadline. Default 1, so nothing changes unless someone asks.
//
// (b) AN ERROR THAT SAYS WHICH KIND OF RED THIS IS. The old message was
//     "waitFor timed out" - indistinguishable from a genuine hang. The new
//     one carries the elapsed time, the deadline, how many times it actually
//     polled, and the 1-minute load average, plus the sentence that tells a
//     reader what to do. A poll count far below elapsed/interval IS the
//     starvation signature: the loop wanted to run every 5ms and could not.
const TIMEOUT_SCALE = (() => {
  const raw = Number(process.env.HAIMUNIA_TEST_TIMEOUT_SCALE);
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
})();

export function waitFor(check, timeoutMs = 2000, intervalMs = 5, label = "") {
  const budget = timeoutMs * TIMEOUT_SCALE;
  const start = Date.now();
  let polls = 0;
  return new Promise((resolve, reject) => {
    (async function poll() {
      let result;
      polls += 1;
      // An async check is awaited: a bare promise is truthy, so it used to pass on the first poll.
      try { result = check(); if (result && typeof result.then === "function") result = await result; } catch (e) { return reject(e); }
      if (result) return resolve(result);
      if (Date.now() - start > budget) {
        const elapsed = Date.now() - start;
        const wanted = Math.max(1, Math.round(elapsed / intervalMs));
        const load = os.loadavg()[0].toFixed(2);
        return reject(new Error(
          `waitFor timed out${label ? ` waiting for ${label}` : ""} after ${elapsed}ms `
          + `(deadline ${budget}ms${TIMEOUT_SCALE === 1 ? "" : `, scaled x${TIMEOUT_SCALE}`}); `
          + `polled ${polls}/${wanted} times; loadavg ${load}. `
          + "This deadline is WALL-CLOCK and therefore load sensitive: a poll count well "
          + "below the wanted count means the event loop was starved, not that the app is "
          + "broken. Re-run the file on its own before believing it; if it passes, the "
          + "machine was busy. HAIMUNIA_TEST_TIMEOUT_SCALE=4 buys headroom everywhere."));
      }
      setTimeout(poll, intervalMs);
    })();
  });
}

// The admin panel's step-up lock (2026-09-15) asks for the password again
// before it renders, even for an account that is already signed in as admin.
// That is deliberate and is tested in test/admin-panel-step-up-lock.test.mjs.
//
// Every OTHER test that needs to look at an admin surface has to get past it,
// and does so HONESTLY - by seeding a credential on the mock and submitting
// the real form - rather than through a back door in production code. A test
// seam that skips the gate would mean the gate is never exercised on the path
// the other 1600 tests take, which is how a lock quietly stops working.
//
// Call BEFORE bootCommunity() to seed, then AFTER opening the admin panel to
// submit. Returns quietly if no gate is present, so a caller that lands on a
// club surface (which has no lock) needs no branch.
export const ADMIN_STEP_UP_PASSWORD = "Aa123456789!";
// The management account's address. A fixed, obviously-fake value: the real
// one lives only in Supabase Auth and must never appear in this repo, which
// the host serves from its root - every committed file is a URL.
export const ADMIN_STEP_UP_EMAIL = "manage@example.test";
export function seedAdminStepUp(mock, userId, email) {
  if (mock && typeof mock.seedCredentials === "function") {
    // Two addresses, one account. The caller's own (usually the member's
    // synthetic @members.haimuniya.invalid address) is registered because
    // some tests sign in with it directly; ADMIN_STEP_UP_EMAIL is registered
    // as well so unlockAdminPanel() can open the gate with no argument.
    //
    // That both resolve to the same user is a property of the FIXTURE, not of
    // the app: here the member and the management account happen to be one
    // person, which keeps the ~150 existing panel tests reading as they did.
    // The app itself never assumes it - the separation is asserted directly
    // in admin-panel-step-up-lock.test.mjs, where they are different accounts.
    if (email) mock.seedCredentials(userId, email, ADMIN_STEP_UP_PASSWORD);
    mock.seedCredentials(userId, ADMIN_STEP_UP_EMAIL, ADMIN_STEP_UP_PASSWORD);
  }
  return mock;
}
export async function unlockAdminPanel(window, email) {
  // Both management panels are locked (2026-09-15) and share one form id; the
  // panel it belongs to is in data-panel. Callers do not need to care - this
  // submits whichever gate is on screen.
  //
  // The gate asks for an EMAIL as well as a password, because management is a
  // separate identity from the member using the app - it is not a re-check of
  // whoever is signed in. Defaults to ADMIN_STEP_UP_EMAIL, the address
  // seedAdminStepUp() registers by default; pass one explicitly to model a
  // different management account, or a wrong one.
  const form = window.document.getElementById("panelUnlock");
  if (!form) return false; // not a management panel, or already unlocked
  form.elements.email.value = email || ADMIN_STEP_UP_EMAIL;
  form.elements.password.value = ADMIN_STEP_UP_PASSWORD;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await waitFor(() => !window.document.getElementById("panelUnlock"), 4000);
  return true;
}

// BL-63: a test that boots two tabs of one origin passes one of these to both as opts.indexedDB.
export function sharedIndexedDB() { return new FDBFactory(); }

/**
 * BL-122: the next save goes to a day n days ago (the log's own date field). A record needs entries
 * on EARLIER days (a session is one entry per set), so a test's baseline sets go on earlier days.
 */
export function setLogDaysAgo(window, n) {
  const d = new Date(); d.setDate(d.getDate() - n);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let input = window.document.getElementById("logDateInput");
  if (!input && typeof window.switchAppTab === "function") { window.switchAppTab("add"); input = window.document.getElementById("logDateInput"); }
  if (!input) throw new Error("no log date field on screen");
  input.value = iso;
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
}
