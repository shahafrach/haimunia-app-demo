// Q-71: the personas. Each is one function over one Run (persona x device x text x theme). The steps say what a
// real member would do; the checks say what they should see. A step that cannot run on this browser (a real
// passkey in WebKit) is SKIP with the reason, never a silent pass.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { openContext, exportCredentials, importCredentials } from "./lib/device.mjs";
import { CLUB_DIR, PASSKEYS } from "./lib/env.mjs";
import { api, nextIp, one, q, seedPost, sql, userId } from "./lib/stack.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// With a service worker, Playwright's WebKit does not route the worker's own fetches, so the lab's stand-in host is
// looked up for real and does not exist. Those lines are the lab's, not the app's.
const SW_UNROUTED = /Error resolving “lab-local\.supabase\.co”/;
const CONNECT_OPEN = "#connectOverlay.open";
const VIEW = {
  start: `${CONNECT_OPEN} [data-connect='go-join-name']`,
  name: `${CONNECT_OPEN} [data-connect-form='join-name']`,
  secure: `${CONNECT_OPEN} [data-connect='passkey-create']`,
  card: `${CONNECT_OPEN} #connectRecoveryCard`,
  previous: `${CONNECT_OPEN} [data-connect='restore-skip']`,
  install: `${CONNECT_OPEN} #connectJoinCode`,
  login: `${CONNECT_OPEN} [data-connect-form='login']`,
};
/** Which of the given views shows first. */
async function firstOf(page, names, timeout = 20000) {
  const sels = names.map((n) => VIEW[n] || n);
  await page.waitForSelector(sels.join(", "), { timeout });
  for (let i = 0; i < sels.length; i++) if (await page.locator(sels[i]).count()) return names[i];
  return null;
}
async function tap(page, sel) { await page.locator(sel).first().click(); await sleep(300); }
async function openApp(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("#app", { state: "visible", timeout: 20000 });
}
async function closeCelebration(page) {
  for (let i = 0; i < 3; i++) {
    const c = page.locator("#celebrationOverlay.open [data-action='close-celebration']");
    if (await c.count()) { await c.first().click().catch(() => {}); await sleep(300); } else break;
  }
}
/** The member's first run without the club: "המשך בלי מועדון", then "אין לי". */
async function offlineFirstRun(page) {
  await page.waitForSelector(VIEW.start, { timeout: 20000 });
  await tap(page, `${CONNECT_OPEN} [data-connect='offline']`);
  await page.waitForSelector(VIEW.previous, { timeout: 10000 });
  await tap(page, VIEW.previous);
  await page.waitForSelector(CONNECT_OPEN, { state: "detached", timeout: 10000 }).catch(() => {});
}
async function logSet(page, { share = false } = {}) {
  await page.locator("#bottomTabBar [data-tab='add']").first().click().catch(() => {});
  await tap(page, "[data-action='open-picker']");
  await page.waitForSelector("#pickerOverlay.open .movement-btn[data-id]", { timeout: 10000 });
  await page.locator("#pickerOverlay.open .movement-btn[data-id]").first().click();
  await page.waitForSelector("#pickerOverlay.open", { state: "detached", timeout: 10000 }).catch(() => {});
  await sleep(300);
  if (share) {
    // "לשתף במועדון" on the save bar, once a movement is chosen.
    const box = page.locator("#clubShareInput");
    if (await box.count() && !(await box.isChecked())) await page.locator("#clubShareCheck").first().click().catch(() => box.check().catch(() => {}));
  }
  await tap(page, "#bottomBarBtn");
  await sleep(700);
  await closeCelebration(page);
}
const count = (page) => page.evaluate(() => (typeof totalLoggedEntries === "function" ? totalLoggedEntries() : -1)); // eslint-disable-line no-undef
function passkeyMode(deviceKey) { return deviceKey === "chromium" ? (PASSKEYS ? "real" : "none") : "mock"; }

/** Join with the name on an installed phone; returns where the account step ended ("secure" | "card"). */
async function joinAsMember(E, page, name, t) {
  await page.waitForSelector(VIEW.name, { timeout: 20000 });
  await page.locator("#connect-displayName").fill(name);
  await tap(page, `${CONNECT_OPEN} [data-connect-form='join-name'] button[type=submit]`);
  const where = await firstOf(page, ["secure", "card", `${CONNECT_OPEN} #connect-join-error`], 30000);
  if (t) t.check(where === "secure" || where === "card", "the account, the club and the name in one tap", where);
  return where;
}

// ---- A: a new member, by the club link --------------------------------------------------------------------------
export async function A(E) {
  const { run, S } = E;
  const ip = nextIp();
  const pk = passkeyMode(E.deviceKey);
  const safari = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: false, passkey: pk, ip }));
  let cookie = null;
  await run.step("1 the club link in the browser: the gym, the code, the install steps, the cookie", async (t) => {
    await openApp(safari.page, E.club.url + "#j=" + S.code.toLowerCase());
    await safari.page.waitForSelector(VIEW.install, { timeout: 20000 });
    const shown = await safari.page.locator("#connectJoinCode").innerText();
    t.check(shown.replace(/\s/g, "") === S.code, "the code in large type", shown);
    cookie = (await safari.ctx.cookies()).find((c) => c.name === "hm_join") || null;
    t.check(cookie && cookie.value === S.code, "the code is left in a cookie for the installed app", JSON.stringify(cookie && { v: cookie.value, sameSite: cookie.sameSite, secure: cookie.secure }));
  });
  await run.screen(safari.page, "link-page");
  await safari.ctx.close();

  // iOS 17.2+: the Home Screen app gets its own storage and a copy of Safari's cookies, once, at install.
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: pk, ip, cookie: cookie ? { name: "hm_join", value: cookie.value, url: E.club.url } : null }));
  const page = app.page;
  await run.step("2 first launch of the installed app: straight to the name, the code already there", async (t) => {
    await openApp(page, E.club.url);
    const where = await firstOf(page, ["name", "start"]);
    t.check(where === "name", "the name screen first (the cookie carried the code)", where);
    if (where === "start") await tap(page, `${CONNECT_OPEN} [data-connect='go-join-name']`);
    t.check(await page.locator(`${CONNECT_OPEN} #connectCodeReady`).count() === 1, "no code to type");
  });
  await run.screen(page, "name");
  let where = null;
  await run.step("3 'הצטרפות': account, club, name", async (t) => { where = await joinAsMember(E, page, "דנה בדיקה", t); });
  if (where === "secure") {
    await run.screen(page, "face-id");
    await run.step("4 'אישור עם Face ID': the passkey ceremony" + (pk === "mock" ? " (mocked: WebKit has no virtual authenticator)" : ""), async (t) => {
      await tap(page, VIEW.secure);
      const next = await firstOf(page, ["previous", "card"], 20000);
      t.check(next === "previous", "Face ID is on, straight to the old-log question", next);
      if (pk === "mock") t.check(await page.evaluate(() => window.__labCreates) === 1, "navigator.credentials.create ran once");
      if (next === "card") await tap(page, `${CONNECT_OPEN} [data-connect='card-done']`);
    });
  } else {
    await run.step("4 Face ID", async (t) => { if (pk === "none") t.skip(PASSKEYS ? "no passkey on this device" : "the local stack runs without passkeys (see the job log)"); else t.check(false, "Face ID was not offered", String(where)); });
    if (where === "card") { await run.screen(page, "card"); await tap(page, `${CONNECT_OPEN} [data-connect='card-done']`); }
  }
  await run.step("5 'יש לך אימונים קודמים?' -> 'אין לי' -> רישום", async (t) => {
    await page.waitForSelector(VIEW.previous, { timeout: 15000 });
    await run.screen(page, "previous-workouts");
    await tap(page, VIEW.previous);
    await page.waitForSelector(CONNECT_OPEN, { state: "detached", timeout: 10000 });
    t.check(await page.locator("[data-action='open-picker']").count() > 0, "רישום, with בחירת תרגיל");
  });
  await run.screen(page, "log");
  await run.step("6 the first set", async (t) => {
    await logSet(page, { share: true });
    t.check(await count(page) === 1, "one entry in the log");
  });
  await run.step("7 shared to the club, with a personal line", async (t) => {
    const more = page.getByRole("button", { name: "משהו להוסיף?" });
    await more.first().waitFor({ state: "visible", timeout: 8000 });
    await more.first().click();
    await page.waitForSelector("#clubLineInput", { timeout: 8000 });
    await run.screen(page, "personal-line");
    await page.locator("#clubLineInput").fill("סוף סוף שברתי שיא");
    await tap(page, "#clubLineSubmit");
    const uid = await page.evaluate(() => window.haimuniaConnect && window.haimuniaConnect.info().userId);
    let body = null;
    for (let i = 0; i < 20 && !body; i++) { await sleep(500); body = uid ? one(`select body from public.workout_posts where author_id = ${q(uid)} and body like '%סוף סוף שברתי שיא%' limit 1`) : null; }
    t.check(!!body, "the club's post carries the line", body || "no post with the line");
  });
  await run.step("8 the club tab shows the post", async (t) => {
    await page.locator("#bottomTabBar [data-tab='club']").first().click();
    t.check(await page.getByText("סוף סוף שברתי שיא").first().waitFor({ timeout: 10000 }).then(() => true, () => false), "the line in the feed");
  });
  await run.screen(page, "club");
  const hp = app.log.probes.filter((p) => p.p_name === "HandoffProbe");
  await run.step("9 the handoff check reported the code arrived", async (t) => t.check(hp.length === 1 && /^c1 /.test(hp[0].p_message || ""), "one HandoffProbe, c1", JSON.stringify(hp.map((p) => p.p_message))));
  await app.ctx.close();
  return { expectProbes: ["HandoffProbe"] };
}

// ---- B: a member from the old app -----------------------------------------------------------------------------
export async function B(E) {
  const { run } = E;
  const ip = nextIp();
  const fixture = JSON.parse(fs.readFileSync(path.join(CLUB_DIR, "test/fixtures/old-app-backup-v1.json"), "utf8"));
  const old = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: false, passkey: "none", ip }));
  let code = "", before = null;
  await run.step("1 the old app: a log, then 'יצירת קוד העברה'", async (t) => {
    await openApp(old.page, E.old.url);
    await old.page.evaluate(() => document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open")));
    // The old app's own backup import, as its file picker would call it.
    // Not awaited: the import asks "replace what is here?" and waits for the answer.
    old.page.evaluate((d) => { importDataFromFile(new File([JSON.stringify(d)], "backup.json", { type: "application/json" })); }, fixture).catch(() => {}); // eslint-disable-line no-undef
    // Wait for the confirm, then for the log to fill: a fixed 1.2 s missed it once on a cold WebKit start (run
    // 46873550568, B-webkit-100-light: 0 entries, so the transfer carried an empty log).
    const confirmYes = old.page.locator("#appConfirmOverlay [data-action='app-confirm-yes']");
    await confirmYes.first().waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
    if (await confirmYes.count()) await confirmYes.first().click();
    await old.page.waitForFunction(() => typeof totalLoggedEntries === "function" && totalLoggedEntries() > 0, null, { timeout: 15000 }).catch(() => {}); // eslint-disable-line no-undef
    before = await old.page.evaluate(() => ({ n: totalLoggedEntries(), rows: entries.map((e) => [e.date, e.exerciseId, e.weight, e.reps].join("|")).sort() })); // eslint-disable-line no-undef
    t.check(before.n > 0, "the old app has a log", String(before.n));
    // Q-81: from the button a member sees on the home screen, the shipped invitation's "איך עוברים".
    const invite = old.page.locator("#newAppBanner [data-action='open-transfer']");
    t.check(await invite.count() > 0 && await invite.first().isVisible(), "the old app's home screen invites to the new app (newApp on, as shipped)");
    await invite.first().click(); await sleep(300);
    await tap(old.page, "[data-action='transfer-create']");
    await old.page.waitForSelector("#transferOverlay .mono", { timeout: 20000 });
    code = (await old.page.locator("#transferOverlay .mono").first().innerText()).trim();
    t.check(code.replace(/[^A-Za-z0-9]/g, "").length === 21, "a 21-character transfer code", code);
  });
  await run.screen(old.page, "old-app-transfer-code");
  await old.ctx.close();

  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip }));
  const page = app.page;
  await run.step("2 the installed club app: without the club, then 'העברת אימונים'", async () => {
    await openApp(page, E.club.url);
    await page.waitForSelector(VIEW.start, { timeout: 20000 });
    await tap(page, `${CONNECT_OPEN} [data-connect='offline']`);
    await page.waitForSelector(VIEW.previous, { timeout: 10000 });
    await run.screen(page, "previous-workouts");
    await tap(page, `${CONNECT_OPEN} [data-connect='restore-transfer']`);
    await page.waitForSelector("#transferOverlay.open #transferCode", { timeout: 10000 });
  });
  await run.screen(page, "transfer-take");
  await run.step("3 the code in, the log imported, the history matches", async (t) => {
    await page.locator("#transferCode").fill(code);
    await page.locator("[data-transfer-form]").evaluate((f) => f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    // The import asks "לייבא N רישומים?" in the app's confirm sheet, over the transfer sheet; the member says yes.
    const ask = page.locator("#appConfirmOverlay [data-action='app-confirm-yes']");
    const asked = await ask.first().waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
    t.check(asked, "the import asks first, in a sheet the member can see and tap");
    if (asked) { await run.screen(page, "import-confirm"); await ask.first().click(); }
    const landed = await page.getByText("הלוג עבר לטלפון הזה").first().waitFor({ timeout: 25000 }).then(() => true, () => false);
    const said = landed ? "" : await page.evaluate(() => (document.querySelector("#transferOverlay") || document.body).innerText.replace(/\s+/g, " ").slice(0, 300));
    t.check(landed, "'הלוג עבר לטלפון הזה'", said ? "the transfer screen says: " + said + " | backend: " + app.log.http.slice(-4).join(", ") : "");
    const after = await page.evaluate(() => ({ n: totalLoggedEntries(), rows: entries.map((e) => [e.date, e.exerciseId, e.weight, e.reps].join("|")).sort() })); // eslint-disable-line no-undef
    t.check(after.n === before.n, "the same number of entries", `${after.n} vs ${before.n}`);
    t.check(JSON.stringify(after.rows) === JSON.stringify(before.rows), "the same sets, date by date");
  });
  await run.screen(page, "transfer-done");
  await page.evaluate(() => { if (window.haimuniaTransfer && window.haimuniaTransfer.close) window.haimuniaTransfer.close(); });
  await page.locator("#bottomTabBar [data-tab='history']").first().click().catch(() => {});
  await run.screen(page, "history");
  await app.ctx.close();
  // WebKit logs the old app's (and older builds') interactive-widget viewport key as unknown: a warning, not a fault.
  return { expectProbes: ["HandoffProbe"], expectConsole: [/Viewport argument key "interactive-widget" not recognized/] };
}

// ---- C: an older member, a phone without passkeys, everything at 200% --------------------------------------------
export async function C(E) {
  const { run, S } = E;
  const ip = nextIp();
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip, cookie: { name: "hm_join", value: S.code, url: E.club.url } }));
  const page = app.page;
  await openApp(page, E.club.url);
  let where = null;
  await run.step("1 the name, 'הצטרפות'", async (t) => { where = await joinAsMember(E, page, "שמואל", t); t.check(where === "card", "no passkey support: the recovery card at once", where); });
  await run.screen(page, "card");
  await run.step("2 the card: username and code, saved", async (t) => {
    const u = await page.locator("#connectCardUser").innerText().catch(() => "");
    const c = await page.locator("#connectRecoveryCode").innerText().catch(() => "");
    t.check(/^haimunia_[a-z2-9]{6}$/.test(u.trim()), "the username on the card", u);
    t.check(c.replace(/[^A-Z0-9]/g, "").length === 16, "the code on the card", c);
    await tap(page, `${CONNECT_OPEN} [data-connect='copy-code']`);
    await sleep(500);
    await tap(page, `${CONNECT_OPEN} [data-connect='card-done']`);
    await page.waitForSelector(VIEW.previous, { timeout: 10000 });
    await tap(page, VIEW.previous);
  });
  await run.screen(page, "log");
  await run.step("3 a set logged at 200%", async (t) => { await logSet(page); t.check(await count(page) === 1, "one entry"); });
  await run.screen(page, "after-set");
  await app.ctx.close();
  return { expectProbes: ["HandoffProbe"] };
}

// ---- D: a returning member on a new phone ------------------------------------------------------------------------
export async function D(E) {
  const { run, S } = E;
  const ip = nextIp();
  const pk = passkeyMode(E.deviceKey);
  const one1 = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: pk, ip, cookie: { name: "hm_join", value: S.code, url: E.club.url } }));
  let username = "", code = "", creds = [];
  await run.step("1 the old phone: joined, Face ID on, the card read", async (t) => {
    await openApp(one1.page, E.club.url);
    const where = await joinAsMember(E, one1.page, "יעל");
    if (where === "secure") { await tap(one1.page, VIEW.secure); }
    const next = await firstOf(one1.page, ["previous", "card"], 20000);
    if (next === "card") await tap(one1.page, `${CONNECT_OPEN} [data-connect='card-done']`);
    await one1.page.waitForSelector(VIEW.previous, { timeout: 10000 });
    await tap(one1.page, VIEW.previous);
    await one1.page.evaluate(() => window.haimuniaConnect.openRecoveryCard());
    await one1.page.waitForSelector(`${CONNECT_OPEN} #connectRecoveryCode`, { timeout: 10000 });
    username = (await one1.page.locator("#connectCardUser").innerText()).trim();
    code = (await one1.page.locator("#connectRecoveryCode").innerText()).trim();
    t.check(!!username && !!code, "username and code", `${username} ${code ? "code" : "-"}`);
    creds = await exportCredentials(one1.authenticator);
  });
  await one1.ctx.close();

  await run.step("2 a new phone: 'כבר יש לי חשבון' -> Face ID, no username", async (t) => {
    if (pk !== "real") { t.skip(pk === "mock" ? "WebKit has no virtual authenticator: a passkey sign-in cannot be mocked into a real session" : "the local stack runs without passkeys"); return; }
    const two = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "real", ip }));
    await importCredentials(two.authenticator, creds);
    await openApp(two.page, E.club.url);
    await two.page.waitForSelector(VIEW.start, { timeout: 20000 });
    await tap(two.page, `${CONNECT_OPEN} [data-connect='go-login']`);
    // The sign-in screen starts the quiet passkey offer (conditional mediation). With a passkey on the phone, the
    // phone's own sheet signs the member in at once; the virtual authenticator answers it with no tap, so the app
    // can be signed in before the button is ever tapped.
    // 30 s, not 15: run 46453763165 reached "יש לך אימונים קודמים?" (signed in by the passkey offer) after 15 s on a slow
    // runner in 3 of 4 Chromium runs; the same app commit passed 4/4 in the run before. The time is reported.
    const t0 = Date.now();
    const first = await firstOf(two.page, [`${CONNECT_OPEN} [data-connect='passkey-signin']`, "previous", `${CONNECT_OPEN} #connectUsername`], 30000).catch(() => null);
    run.note(`D step 2: the sign-in screen settled on ${first || "nothing"} after ${Math.round((Date.now() - t0) / 100) / 10} s`);
    if (first === "previous" || first === `${CONNECT_OPEN} #connectUsername`) {
      const me = await two.page.evaluate(() => window.haimuniaConnect && window.haimuniaConnect.info());
      t.check(me && me.signedIn, "signed in with Face ID (the passkey offer on the sign-in screen), no username typed", JSON.stringify(me && { signedIn: me.signedIn, inClub: me.inClub }) + ` after ${Math.round((Date.now() - t0) / 1000)} s`);
      await run.screen(two.page, "signed-in-by-passkey");
      await two.ctx.close();
      return;
    }
    const shown = first === `${CONNECT_OPEN} [data-connect='passkey-signin']`;
    if (!shown) {
      const said = await two.page.evaluate(() => (document.querySelector("#connectBody") || document.body).innerText.replace(/\s+/g, " ").slice(0, 240));
      t.check(false, "the Face ID button on the sign-in screen", `screen: ${said} | backend: ${two.log.http.slice(-4).join(", ")} | console: ${two.log.console.slice(-2).join(" / ")}`);
      await run.screen(two.page, "sign-in-no-face-id");
      await two.ctx.close();
      return;
    }
    await run.screen(two.page, "sign-in");
    await tap(two.page, `${CONNECT_OPEN} [data-connect='passkey-signin']`);
    const done = await firstOf(two.page, [`${CONNECT_OPEN} #connectUsername`, "previous", `${CONNECT_OPEN} [role=alert]`], 20000);
    t.check(done !== `${CONNECT_OPEN} [role=alert]`, "signed in with Face ID", done);
    await two.ctx.close();
  });

  const three = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip }));
  await run.step("3 another phone, no Face ID: the card alone", async (t) => {
    await openApp(three.page, E.club.url);
    await three.page.waitForSelector(VIEW.start, { timeout: 20000 });
    await tap(three.page, `${CONNECT_OPEN} [data-connect='go-login']`);
    await tap(three.page, `${CONNECT_OPEN} [data-connect='go-recover-card']`);
    await three.page.waitForSelector(`${CONNECT_OPEN} [data-connect-form='recover-card']`, { timeout: 10000 });
    await run.screen(three.page, "card-sign-in");
    await three.page.locator("#connect-username").fill(username);
    await three.page.locator("#connect-recoveryCode").fill(code);
    await tap(three.page, `${CONNECT_OPEN} [data-connect-form='recover-card'] button[type=submit]`);
    await three.page.waitForSelector(VIEW.card, { timeout: 25000 });
    const fresh = (await three.page.locator("#connectRecoveryCode").innerText()).trim();
    t.check(fresh && fresh !== code, "signed in, and a new card (the old code is spent)", fresh ? "new code" : "none");
  });
  await run.screen(three.page, "new-card");
  await three.ctx.close();
  return { expectProbes: ["HandoffProbe"] };
}

// ---- E: the coach -------------------------------------------------------------------------------------------------
export async function E_(E) {
  const { run, S } = E;
  const ip = nextIp();
  const title = "Lab post " + randomBytes(3).toString("hex");
  seedPost(S.clubId, S.owner.id, title);
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip }));
  const page = app.page;
  await run.step("1 sign in with the username and password", async (t) => {
    await openApp(page, E.club.url);
    await page.waitForSelector(VIEW.start, { timeout: 20000 });
    await tap(page, `${CONNECT_OPEN} [data-connect='go-login']`);
    await page.waitForSelector(VIEW.login, { timeout: 10000 });
    await page.locator("#connect-username").fill(S.coach.username);
    await page.locator("#connect-password").fill(S.coach.password);
    await tap(page, `${CONNECT_OPEN} [data-connect-form='login'] button[type=submit]`);
    const next = await firstOf(page, ["previous", `${CONNECT_OPEN} #connectUsername`, `${CONNECT_OPEN} [role=alert]`], 20000);
    t.check(next !== `${CONNECT_OPEN} [role=alert]`, "signed in", next);
    if (next === "previous") await tap(page, VIEW.previous);
    await page.evaluate(() => window.haimuniaConnect.close());
    await page.locator("#bottomTabBar [data-tab='club']").first().click();
    await page.waitForSelector("#clubAdmin", { timeout: 15000 });
  });
  await run.screen(page, "club-staff");
  await run.step("2 a new join link: confirm, the code and its QR", async (t) => {
    const adm = page.locator("#clubAdmin");
    if (!(await adm.evaluate((d) => d.open))) await page.locator("#clubAdmin > summary").click();
    await tap(page, "[data-club='rotate']");
    await page.waitForSelector("#appConfirmOverlay [data-action='app-confirm-yes']", { timeout: 8000 });
    await run.screen(page, "rotate-confirm");
    await tap(page, "#appConfirmOverlay [data-action='app-confirm-yes']");
    await page.waitForSelector("#clubInviteCode", { timeout: 15000 });
    const c = (await page.locator("#clubInviteCode").innerText()).replace(/\s/g, "");
    t.check(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(c), "a new 8-character code", c);
    t.check(await page.locator("#clubInvite canvas, #clubInvite img, #clubInvite svg").count() > 0, "and its QR");
    if (/^[A-Z0-9]{8}$/.test(c)) S.code = c;
  });
  await run.screen(page, "new-link");
  await run.step("3 an announcement", async (t) => {
    const text = "אימון חג בשישי " + randomBytes(2).toString("hex");
    await page.locator("#clubAnnBody").fill(text);
    await tap(page, "[data-club-form='ann'] button[type=submit]");
    t.check(await page.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true, () => false), "posted and shown");
  });
  await run.step("4 delete a post: behind ⋯, with a confirm", async (t) => {
    const card = page.locator(".card", { hasText: title }).first();
    await card.waitFor({ timeout: 15000 });
    await card.locator("details.more-menu > summary").first().click();
    await tap(page, `.card:has-text("${title}") [data-club='del-post']`);
    await page.waitForSelector("#appConfirmOverlay [data-action='app-confirm-yes']", { timeout: 8000 });
    await run.screen(page, "delete-confirm");
    await tap(page, "#appConfirmOverlay [data-action='app-confirm-yes']");
    t.check(await page.getByText(title).first().waitFor({ state: "detached", timeout: 10000 }).then(() => true, () => false), "gone from the feed");
    t.check(one(`select count(*) from public.workout_posts where title = ${q(title)} and status = 'active'`) === "0", "gone on the server");
  });
  await run.step("5 the members", async (t) => {
    await tap(page, "[data-club='members']");
    t.check(await page.getByText("בעלת המועדון").first().waitFor({ timeout: 10000 }).then(() => true, () => false), "the members list");
  });
  await run.screen(page, "members");
  await app.ctx.close();
  return { expectProbes: ["HandoffProbe"] };
}

// ---- F: offline -------------------------------------------------------------------------------------------------------
export async function F(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip: nextIp(), sw: true }));
  let page = app.page;
  await run.step("1 first open, the service worker ready", async (t) => {
    await openApp(page, E.club.url);
    const ready = await page.evaluate(() => navigator.serviceWorker ? Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 15000))]) : false);
    t.check(ready, "a service worker is active");
    await offlineFirstRun(page);
    await logSet(page);
  });
  await run.step("2 offline: log, reload, the data is kept", async (t) => {
    await app.ctx.setOffline(true);
    await logSet(page);
    t.check(await count(page) === 2, "two entries while offline");
    // Q-75 (3): Playwright's WebKit cannot page.reload() while offline ("internal error"); reopening the app in a new
    // page of the same context is the same thing for the member (the service worker serves it) and works in both.
    if (E.deviceKey === "webkit") {
      // Playwright's WebKit cannot navigate while offline at all (reload and a new page both end in "internal error"),
      // so the reopen-offline half is Chromium's. The log written offline is still checked above.
      t.skip("Playwright's WebKit cannot navigate while offline; the offline reopen is checked in Chromium");
      return;
    } else {
      await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
    }
    await page.waitForSelector("#app", { state: "visible", timeout: 20000 });
    await sleep(800);
    t.check(await count(page) === 2, "both still there after reopening offline", String(await count(page)));
  });
  if (E.deviceKey !== "webkit") await run.screen(page, "offline-after-reload");
  await app.ctx.setOffline(false);
  await app.ctx.close();
  return { expectProbes: ["HandoffProbe"], expectConsole: [/ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError|network connection was lost|offline/i, SW_UNROUTED] };
}

// ---- G: an update -------------------------------------------------------------------------------------------------------
export async function G(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip: nextIp(), sw: true }));
  const page = app.page;
  const v = "9.9." + Math.floor(Math.random() * 1e6);
  await run.step("1 a new version is published: the banner", async (t) => {
    await openApp(page, E.club.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await offlineFirstRun(page);
    E.club.setSwVersion(v);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r && r.update()));
    t.check(await page.waitForFunction(() => document.getElementById("updateBanner") && document.getElementById("updateBanner").style.display === "block", null, { timeout: 30000 }).then(() => true, () => false), "the update banner shows");
  });
  await run.screen(page, "update-banner");
  await run.step("2 tap it: the new version runs", async (t) => {
    await Promise.all([page.waitForEvent("load", { timeout: 30000 }).catch(() => null), page.locator("#updateBanner").click()]);
    await page.waitForSelector("#app", { state: "visible", timeout: 20000 });
    const keys = await page.evaluate(() => caches.keys());
    t.check(keys.some((k) => k.includes(v)), "the new version's cache is in use", keys.join(","));
  });
  E.club.setSwVersion(null);
  await app.ctx.close();
  return { expectProbes: ["HandoffProbe"], expectConsole: [SW_UNROUTED] };
}

// ---- H: two tabs ------------------------------------------------------------------------------------------------------------
export async function H(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: false, passkey: "none", ip: nextIp() }));
  const one1 = app.page;
  let two;
  await run.step("1 a set in tab 1, seen in tab 2", async (t) => {
    await openApp(one1, E.club.url);
    await offlineFirstRun(one1);
    await logSet(one1);
    two = await app.newPage();
    await openApp(two, E.club.url);
    t.check(await count(two) === 1, "tab 2 sees it");
  });
  await run.step("2 tab 2 deletes it; tab 1, still showing it, edits it; no resurrection", async (t) => {
    // The day's sets, each with edit and delete, are on רישום (and לוח שנה).
    await two.locator("#bottomTabBar [data-tab='add']").first().click();
    await tap(two, "[data-action='delete-entry']:visible");
    await two.waitForSelector("#appConfirmOverlay [data-action='app-confirm-yes']", { timeout: 8000 });
    await run.screen(two, "delete-confirm");
    await tap(two, "#appConfirmOverlay [data-action='app-confirm-yes']");
    t.check(await count(two) === 0, "deleted in tab 2");
    await one1.bringToFront();
    await one1.locator("#bottomTabBar [data-tab='add']").first().click();
    await sleep(800);
    if (await one1.locator("[data-action='edit-entry']:visible").count()) {
      // Tab 1 still shows the set: edit and save it, the write that could bring it back.
      await tap(one1, "[data-action='edit-entry']:visible");
      await sleep(500);
      await tap(one1, "#bottomBarBtn");
      await sleep(800);
      await closeCelebration(one1);
      t.check(true, "tab 1 still showed the deleted set, and saved an edit of it");
    } else {
      t.check(await count(one1) === 0, "tab 1 updated itself: the set is gone there too");
    }
    await two.reload({ waitUntil: "domcontentloaded" });
    await two.waitForSelector("#app", { state: "visible" });
    await sleep(500);
    const n = await count(two);
    t.check(n === 0, "the deleted set did not come back", `tab 2 after reload: ${n} entries`);
  });
  await run.screen(two, "after");
  await app.ctx.close();
  return { expectProbes: [] };
}

// ---- I: abuse ---------------------------------------------------------------------------------------------------------------
export async function I(E) {
  const { run, S } = E;
  const ip = nextIp();
  if (E.uiCheck) {
    const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip }));
    await run.step("1 a wrong code on the join screen: said plainly", async (t) => {
      await openApp(app.page, E.club.url);
      await app.page.waitForSelector(VIEW.start, { timeout: 20000 });
      await tap(app.page, `${CONNECT_OPEN} [data-connect='go-join-name']`);
      await app.page.locator("#connect-displayName").fill("בודק");
      await app.page.locator("#connect-code").fill("ZZZZ2345");
      await tap(app.page, `${CONNECT_OPEN} [data-connect-form='join-name'] button[type=submit]`);
      t.check(await app.page.waitForSelector(`${CONNECT_OPEN} #connect-join-error`, { timeout: 20000 }).then(() => true, () => false), "the error in large text");
    });
    await run.screen(app.page, "wrong-code");
    await app.ctx.close();
  }
  await run.step("2 wrong codes until the limit", async (t) => {
    const anon = await api.anon(ip);
    const token = anon.json && anon.json.access_token;
    t.check(!!token, "an anonymous session", String(anon.status));
    const seen = [];
    for (let i = 0; i < 14; i++) {
      const r = await api.rpc("join_circle", { p_token: "ZZZZ" + String(2345 + i).slice(-4).replace(/[01]/g, "7") }, token, ip);
      seen.push((r.json && r.json.status) || r.status);
      if (seen[seen.length - 1] === "rate_limited") break;
    }
    t.check(seen.includes("rate_limited"), "refused as rate_limited", seen.join(","));
    t.check(!seen.includes("joined"), "never joined");
  });
  await run.step("3 an expired code", async (t) => {
    const expired = "XKCD" + (2345 + Math.floor(Math.random() * 7000)).toString().replace(/[01]/g, "7").slice(0, 4);
    sql(`insert into public.circle_invites (club_id, token_hash, code_hash, created_by, expires_at, max_uses)
         values (${q(S.clubId)}, encode(extensions.digest(${q(randomBytes(32).toString("hex"))}, 'sha256'), 'hex'), public.join_code_hmac(${q(expired)}), ${q(S.coach.id)}, now() - interval '1 hour', 10)`);
    const anon = await api.anon(nextIp());
    const r = await api.rpc("join_circle", { p_token: expired }, anon.json && anon.json.access_token, nextIp());
    t.check(r.json && r.json.status !== "joined" && r.json.status !== "already_member", "refused", JSON.stringify(r.json));
  });
  await run.step("4 another circle's posts cannot be read by a club member", async (t) => {
    const outsider = "lab_out_" + randomBytes(3).toString("hex");
    await api.signUp(outsider, randomBytes(18).toString("base64url"));
    const oid = userId(outsider);
    sql(`insert into public.profiles (id, handle) values (${q(oid)}, ${q("u" + oid.replace(/-/g, "").slice(0, 20))}) on conflict do nothing`);
    const fid = one(`insert into public.clubs (name, type, created_by) values ('Lab friends', 'friends', ${q(oid)}) returning id`);
    sql(`insert into public.circle_members (club_id, user_id, role) values (${q(fid)}, ${q(oid)}, 'owner')`);
    one(`insert into public.workout_posts (author_id, club_id, post_type, title, status, published_at, occurred_on)
         values (${q(oid)}, ${q(fid)}, 'POST_WORKOUT', 'secret lab post', 'active', now(), current_date) returning id`);
    const login = await api.signIn(S.coach.username, S.coach.password);
    const token = login.json && login.json.access_token;
    const rows = await api.select(`workout_posts?select=id,title&club_id=eq.${fid}`, token);
    t.check(Array.isArray(rows.json) && rows.json.length === 0, "no rows through RLS", JSON.stringify(rows.json).slice(0, 200));
    const feed = await api.rpc("circle_feed", { p_club_id: fid }, token);
    const leaked = JSON.stringify(feed.json || "").includes("secret lab post");
    t.check(!leaked, "circle_feed does not hand it over", `${feed.status}`);
  });
  return { expectProbes: ["HandoffProbe"], expectConsole: [/status of 4\d\d/] };
}

// ---- J: the installed app's tab bar and its layout report (Q-77) ---------------------------------------------------------------
// The tab bar rose over an empty band on installed iPhones (Q-65/67/69/77) and the layout probe reported nothing. Two
// things are proved here: (1) when the viewport is short, a LayoutProbe row lands in client_error_reports on the local
// stack (the whole path: the probe, src/errors.js, the RPC, its checks and limits); (2) after the viewport goes 100px
// short and back and the app resumes, the bar's bottom is the viewport's bottom on every tab.
// The lab's browsers cannot shrink the layout viewport the way iOS does while keeping the large one, so (2) is the
// resize-and-resume the member goes through, not the iOS fault itself.
export async function J(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip: nextIp() }));
  const page = app.page;
  const full = page.viewportSize();
  const resume = () => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("pageshow")); });
  await run.step("1 first open, without the club", async () => {
    await openApp(page, E.club.url);
    await offlineFirstRun(page);
  });
  await run.step("2 the viewport goes 100px short and back, the app resumes: the bar is on the bottom edge of every tab", async (t) => {
    await page.setViewportSize({ width: full.width, height: full.height - 100 });
    await sleep(400);
    await page.setViewportSize(full);
    await resume();
    await sleep(700);
    const off = {};
    for (const tab of ["add", "history", "calendar", "wod", "club"]) {
      const b = page.locator(`#bottomTabBar [data-tab="${tab}"]`);
      if (!(await b.count())) continue;
      await b.first().click();
      await sleep(350);
      off[tab] = await page.evaluate(() => Math.round(document.getElementById("bottomTabBar").getBoundingClientRect().bottom) - innerHeight);
    }
    t.check(Object.keys(off).length >= 4, "the tabs are there", JSON.stringify(off));
    t.check(Object.values(off).every((d) => d === 0), "the bar's bottom is the viewport's bottom on every tab (px off)", JSON.stringify(off));
  });
  await run.screen(page, "tabbar-after-resume");
  await app.ctx.close();
  // Step 3 opens the app again with its viewport 100px shorter than its screen from the start: a resize cannot show
  // this (Playwright moves window.screen with the viewport, so the app rightly sees no gap - run 46436442593).
  const short = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", ip: nextIp(), shortBy: 100 }));
  const sp = short.page;
  await run.step("3 a short viewport is reported: a LayoutProbe row lands in client_error_reports", async (t) => {
    const since = one("select now()");
    await openApp(sp, E.club.url);
    await offlineFirstRun(sp);
    await sp.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("pageshow")); });
    const count = (name) => one(`select count(*) from public.client_error_reports where name = ${q(name)} and app = 'club' and created_at >= ${q(since)}::timestamptz`);
    let rows = "0";
    for (let i = 0; i < 20 && rows === "0"; i++) { await sleep(500); rows = count("LayoutProbe"); }
    const msg = one(`select message from public.client_error_reports where name = 'LayoutProbe' and app = 'club' and created_at >= ${q(since)}::timestamptz order by id desc limit 1`) || "";
    // Where it stopped, if it did: what the page measured, whether the app sent a LayoutProbe, what the server said.
    const seen = await sp.evaluate(() => ({ screen: (window.screen && window.screen.height) || 0, inner: innerHeight, sa: navigator.standalone === true, usage: !window.HaimuniaUsage || window.HaimuniaUsage.isOn() }));
    const sent = short.log.probes.filter((p) => p.p_name === "LayoutProbe").map((p) => (p.p_message || "").slice(0, 60));
    const why = `rows ${rows}; page screen ${seen.screen} inner ${seen.inner} standalone ${seen.sa} usage ${seen.usage}; sent ${sent.length} ${JSON.stringify(sent)}; server ${JSON.stringify(short.log.rpc)}`;
    run.note("J step 3: " + why);
    console.log(`  NOTE [${run.id}] ${why}`);
    t.check(Number(count("HandoffProbe")) >= 1, "the report path itself: the invite check's report (HandoffProbe) is in the database too", why);
    t.check(Number(rows) >= 1, "a LayoutProbe row is in the database", why);
    t.check(/\bg100\b/.test(msg) && /\bwhy[a-z]*v/.test(msg), "it says the viewport is 100px short of the screen", msg.slice(0, 160));
  });
  await short.ctx.close();
  return { expectProbes: ["HandoffProbe", "LayoutProbe"], expectConsole: [] };
}

export const PERSONAS = [
  { key: "A", title: "New member by the club link", fn: A },
  { key: "B", title: "Member from the old app (transfer)", fn: B },
  { key: "C", title: "Older member: no passkeys, 200% text", fn: C, combos: (c) => c.text === 200 },
  { key: "D", title: "Returning member on a new phone", fn: D },
  { key: "F", title: "Offline", fn: F },
  { key: "G", title: "Update", fn: G },
  { key: "H", title: "Two tabs", fn: H },
  // E rotates the join link (5 a day per staff member: the seed's 1 + these 4), so it runs after the joiners.
  { key: "E", title: "Coach", fn: E_ },
  { key: "I", title: "Abuse: codes, limits, cross-circle reads", fn: I, combos: (c) => c.text === 100 && c.theme === "light" },
  { key: "J", title: "Installed: tab bar after resume, layout report lands", fn: J, combos: (c) => c.theme === "light" },
];
