#!/usr/bin/env node
// BL-146 in a real Chromium with a REAL WebAuthn ceremony: Chrome's virtual authenticator (CDP WebAuthn domain)
// stands in for Face ID, so navigator.credentials.create and .get run for real against the options the app was
// given. passkey-signin.mjs stubs navigator.credentials to time the calls; this one proves the bytes work.
//
// Steps: turn Face ID on in Me (create, inside the tap), then the case the owner's iPhone hit on 5.6.2: the
// account's passkey is already on the device, the server lists it in excludeCredentials, and the browser refuses
// with InvalidStateError; Me must say "already on", not "did not turn on". Then sign out and sign in with Face ID
// (get, discoverable credential, the same key). The backend is the in-page mock (lib/mockCloud.mjs); its passkey
// calls keep the credential ids, as the server does, so excludeCredentials is real. Nothing reaches a project.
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

// The server side of Supabase's split passkey calls, in the page: real WebAuthn JSON options for this host, and
// the registered credential ids kept, listed and excluded the way GoTrue does.
const SERVER = `(() => {
  const log = window.__va = [];
  const stored = window.__vaCreds = [];
  const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  const challenge = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
  const a = window.__mock.client.auth;
  a._startPasskeyRegistration = async () => {
    log.push("reg-options");
    return { data: { challenge_id: "r" + log.length, options: {
      challenge: challenge(), rp: { id: location.hostname, name: "BOX-LOG" },
      user: { id: b64u(new TextEncoder().encode("u1")), name: "${EMAIL}", displayName: "${EMAIL}" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      timeout: 60000, attestation: "none",
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
      excludeCredentials: stored.map((id) => ({ type: "public-key", id })),
    } }, error: null };
  };
  a._verifyPasskeyRegistration = async ({ credential }) => {
    log.push("reg-verify");
    if (!credential || !credential.response || !credential.response.attestationObject) return { data: null, error: { message: "bad attestation" } };
    stored.push(credential.id);
    return { data: {}, error: null };
  };
  a._listPasskeys = async () => { log.push("list"); return { data: stored.map((id) => ({ id })), error: null }; };
  a._startPasskeyAuthentication = async () => {
    log.push("auth-options");
    return { data: { challenge_id: "a" + log.length, options: { challenge: challenge(), rpId: location.hostname, timeout: 60000, userVerification: "required", allowCredentials: [] } }, error: null };
  };
  a._verifyPasskeyAuthentication = async ({ credential }) => {
    log.push("auth-verify");
    if (!credential || stored.indexOf(credential.id) < 0 || !credential.response || !credential.response.signature) return { data: null, error: { message: "unknown credential" } };
    await a.signInWithPassword({ email: "${EMAIL}", password: "Abcdefgh12", options: { captchaToken: "verify-" + log.length } });
    return { data: { session: {} }, error: null };
  };
})();`;

const target = await resolveLocalOnlyTarget();
// WebAuthn refuses an IP address as the relying party; localhost is a valid one.
const url = target.url.replace("127.0.0.1", "localhost");
console.log(`Target: ${url} (local static server, mocked backend, Chromium virtual authenticator)`);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
const errors = await consoleErrorCollector(page);
const cdp = await page.context().newCDPSession(page);
await cdp.send("WebAuthn.enable");
const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
  protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
} });
await installMockCloud(page, SEED, { user: { id: "u1", is_anonymous: false, email: EMAIL } });
await page.addInitScript({ content: SERVER });
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector("#app", { state: "visible", timeout: 30000 });
await dismissWelcomeModal(page);
const va = () => page.evaluate(() => window.__va.slice());

// 1. Enrol from Me: the password once (a restored session is not fresh), then one tap.
await page.evaluate(() => switchAppTab("me"));
await waitMeVisible(page, '[data-community-action="passkey-reauth-open"]', 10000);
await page.click('[data-community-action="passkey-reauth-open"]');
await page.fill('#communityPasskeyReauth input[name="password"]', "Abcdefgh12");
await page.click('#communityPasskeyReauth button[type="submit"]');
await page.waitForSelector('[data-passkey-enroll="ready"]', { timeout: 10000 });
await page.click('[data-passkey-enroll="ready"]');
await page.waitForSelector("[data-passkey-enrolled], #passkeyPanel [data-passkey-error]", { timeout: 15000 });
const enrolErr = await page.locator("#passkeyPanel [data-passkey-error]").count();
check("enrol: a real credential is created and verified", enrolErr === 0 && (await va()).includes("reg-verify") && (await page.evaluate(() => window.__vaCreds.length)) === 1,
  enrolErr ? await page.locator("#passkeyPanel [data-passkey-error]").innerText() : (await va()).join());
const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
check("enrol: the authenticator holds one discoverable credential for this host", credentials.length === 1 && credentials[0].isResidentCredential === true && credentials[0].rpId === "localhost", JSON.stringify(credentials.map((c) => [c.rpId, c.isResidentCredential])));

// 2. The owner's case: the device already holds this account's passkey and the server excludes it.
await page.evaluate(() => { passkeyEnroll.done = false; passkeyEnroll.count = 0; passkeyEnroll.error = ""; rerender(); });
await page.waitForSelector('[data-passkey-enroll="ready"]', { timeout: 10000 });
await page.click('[data-passkey-enroll="ready"]');
await page.waitForSelector('[data-passkey-enrolled="already"], #passkeyPanel [data-passkey-error]', { timeout: 15000 });
check("already on this device (InvalidStateError): Me says it is on, no error line", (await page.locator('[data-passkey-enrolled="already"]').count()) === 1 && (await page.locator("#passkeyPanel [data-passkey-error]").count()) === 0);
check("already on this device: no second credential", (await page.evaluate(() => window.__vaCreds.length)) === 1);

// 3. A later visit to Me: the account's passkey is listed, so the panel says Face ID is on before any tap.
await page.evaluate(() => { passkeyEnroll.done = false; passkeyEnroll.already = false; passkeyEnroll.count = null; rerender(); });
await page.waitForSelector("[data-passkey-active]", { timeout: 10000 });
check("Me: an account with a passkey is told so, the second-phone button is quiet",
  (await page.locator('[data-passkey-enroll="ready"]').innerText()).includes("טלפון נוסף") && !(await page.locator('[data-passkey-enroll="ready"]').getAttribute("class")).includes("primary"));

// 4. Sign out, then sign in with the same key.
// The virtual authenticator answers the quiet autofill offer at once; switched off here so the button's own
// tap is what signs in (passkey-signin.mjs covers the quiet offer).
await page.evaluate(() => { PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false); window.__va.length = 0; });
/* global endSessionAndForgetPush */ // src/community/notifications.js, the app's sign-out
await page.evaluate(() => endSessionAndForgetPush());
await page.waitForFunction(() => !state.user, null, { timeout: 10000 });
await switchTab(page, "tabCommunityBtn");
await page.click('[data-community-action="show-login"]');
await page.waitForSelector('[data-passkey-signin="ready"]', { timeout: 10000 });
await page.click("#communityLogin label");
await page.click('[data-passkey-signin="ready"]');
await page.waitForFunction(() => state.user && state.user.id === "u1" && !document.getElementById("communityLogin"), null, { timeout: 15000 }).catch(() => {});
const signed = await page.evaluate(() => !!(state.user && state.user.id === "u1"));
check("sign-in: the same key signs the member in (real get, verified)", signed && (await va()).includes("auth-verify"),
  signed ? "" : await page.locator("[data-passkey-error]").innerText().catch(() => (va()).toString()));

check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
await target.close();
process.exit(failed ? 1 : 0);
