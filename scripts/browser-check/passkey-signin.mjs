#!/usr/bin/env node
// BL-11 in a real Chromium: sign in with Face ID (a passkey), and turn it on.
// test/passkey-signin.test.mjs proves the logic in jsdom. This proves, with
// real pointer taps, what Safari requires and jsdom cannot show: the WebAuthn
// call starts INSIDE the tap, with nothing awaited first (Safari refuses a
// ceremony that is not in the user's gesture), and the quiet autofill offer
// is aborted before the button's own request.
//
// No ceremony runs: navigator.credentials is a stub that records when it was
// called, and the mock client (lib/mockCloud.mjs) gets Supabase's split
// passkey calls. Nothing here reaches a real project.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal, switchTab, waitMeVisible } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const EMAIL = "dana@members.haimuniya.invalid";
const NOW = new Date().toISOString();
const SEED = {
  profiles: [{ id: "u1", handle: "dana", display_name: "דנה", is_admin: false, recovery_verified_at: NOW, visible_to_club: true }],
  invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: NOW }],
  community_feed: [], notification_preferences: [], reminder_prefs: [],
  __credentials: [{ userId: "u1", email: EMAIL, password: "Abcdefgh12" }],
};

// `inTap` is true from the first capture listener of a click to a window
// listener that runs after every handler: a call made while it is true was
// made in the tap itself, with nothing awaited before it.
const STUB = `(() => {
  const log = window.__pk = [];
  let inTap = false;
  document.addEventListener("click", () => { inTap = true; }, true);
  window.addEventListener("click", () => { inTap = false; });
  window.__pkCancelNext = false;
  const creds = {
    get(o) {
      if (o && o.mediation === "conditional") {
        log.push({ kind: "conditional" });
        return new Promise((res, rej) => o.signal && o.signal.addEventListener("abort", () => { log.push({ kind: "conditional-aborted" }); rej(new DOMException("aborted", "AbortError")); }));
      }
      log.push({ kind: "get", inTap });
      if (window.__pkCancelNext) { window.__pkCancelNext = false; return Promise.reject(new DOMException("cancelled", "NotAllowedError")); }
      return Promise.resolve({ id: "cred-1", toJSON: () => ({ id: "cred-1", type: "public-key" }) });
    },
    create(o) {
      log.push({ kind: "create", inTap, name: o.publicKey.user.name });
      return Promise.resolve({ id: "new-1", toJSON: () => ({ id: "new-1", type: "public-key" }) });
    },
  };
  Object.defineProperty(navigator, "credentials", { configurable: true, get: () => creds });
  if (window.PublicKeyCredential) PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(true);
  const a = window.__mock.client.auth;
  a._startPasskeyAuthentication = async () => { log.push({ kind: "auth-options" }); return { data: { challenge_id: "c" + log.length, options: { challenge: "AAAA" } }, error: null }; };
  a._verifyPasskeyAuthentication = async ({ credential }) => {
    log.push({ kind: "auth-verify", credential: credential.id });
    await a.signInWithPassword({ email: "${EMAIL}", password: "Abcdefgh12" });
    return { data: { session: {} }, error: null };
  };
  a._startPasskeyRegistration = async () => { log.push({ kind: "reg-options" }); return { data: { challenge_id: "r" + log.length, options: { challenge: "BBBB", user: { id: "AAAA", name: "${EMAIL}", displayName: "${EMAIL}" } } }, error: null }; };
  a._verifyPasskeyRegistration = async ({ credential }) => { log.push({ kind: "reg-verify", credential: credential.id }); return { data: {}, error: null }; };
})();`;

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend — see lib/mockCloud.mjs)`);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
const errors = await consoleErrorCollector(page);
await installMockCloud(page, SEED, { user: null });
await page.addInitScript({ content: STUB });
await page.goto(target.url, { waitUntil: "networkidle" });
await page.waitForSelector("#app", { state: "visible", timeout: 30000 });
await dismissWelcomeModal(page);
await switchTab(page, "tabCommunityBtn");
await page.click('[data-community-action="show-login"]');
await page.waitForSelector("#communityLogin");
const btn = '[data-passkey-signin="ready"]';
await page.waitForSelector(btn, { timeout: 8000 });
const pk = () => page.evaluate(() => window.__pk.map((e) => e.kind));

check("login: the button names Face ID on an iPhone", (await page.locator(btn).innerText()).includes("Face ID"));
check("login: the challenge is fetched before the tap, the quiet autofill offer is open", (await pk()).join() === "auth-options,conditional", (await pk()).join());
const box = await page.locator(btn).boundingBox();
check("login: the button is at least 44px tall and on screen", box && box.height >= 44 && box.y >= 0 && box.y + box.height <= 844, box && `${Math.round(box.height)}px at y ${Math.round(box.y)}`);

// Cancel first: the error says so, the password form stays, a fresh button comes back.
await page.evaluate(() => { window.__pkCancelNext = true; });
await page.click("#communityLogin label");
await page.click(btn);
await page.waitForSelector("[data-passkey-error]", { timeout: 8000 });
check("cancel: the reason is shown and the password form stays", (await page.locator("[data-passkey-error]").innerText()).includes("בוטלה") && (await page.locator("#communityLogin").count()) === 1);
await page.waitForSelector(btn, { timeout: 8000 });
check("cancel: a new button comes back, reading 'try again'", (await page.locator(btn).innerText()).includes("נסו שוב"));

// The real sign-in.
await page.evaluate(() => { window.__pk.length = 0; });
await page.click("#communityLogin label");
await page.click(btn);
await page.waitForFunction(() => state.user && state.user.id === "u1" && !document.getElementById("communityLogin"), null, { timeout: 10000 });
const log = await page.evaluate(() => window.__pk);
const kinds = log.map((e) => e.kind);
check("tap: the quiet offer is aborted before the button's own request", kinds.indexOf("conditional-aborted") >= 0 && kinds.indexOf("conditional-aborted") < kinds.indexOf("get"), kinds.join());
check("tap: credentials.get runs inside the tap, nothing awaited first (Safari's rule)", log.some((e) => e.kind === "get" && e.inTap === true));
check("tap: the credential goes to Supabase and the member is signed in", kinds.includes("auth-verify"));

// Turning Face ID on right after a fresh sign-in: no password asked.
await page.evaluate(() => switchAppTab("me"));
await waitMeVisible(page, '[data-passkey-enroll="ready"]', 10000); // BL-116: on Me's כניסה ושמירה page
check("Me after a fresh sign-in: the turn-on button is there, no password asked", (await page.locator("#communityPasskeyReauth").count()) === 0);
await page.click("#passkeyPanel h2");
await page.click('[data-passkey-enroll="ready"]');
await page.waitForSelector("[data-passkey-enrolled]", { timeout: 10000 });
const created = await page.evaluate(() => window.__pk.find((e) => e.kind === "create"));
check("enrol: credentials.create runs inside the tap", !!created && created.inTap === true);
check("enrol: the phone's list shows 'דנה · BOX-LOG'", !!created && created.name === "דנה · BOX-LOG", created && created.name);
check("enrol: Supabase verifies the new credential", (await pk()).includes("reg-verify"));

check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
process.exit(failed ? 1 : 0);
