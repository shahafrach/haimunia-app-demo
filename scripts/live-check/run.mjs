// The daily live check (BL-142). docs/ops/LIVE_CHECK.md says what it covers, what it cannot, and why.
//
//   node run.mjs --target live  --mode full        every morning (.github/workflows/live-check.yml)
//   node run.mjs --target live  --mode read-only   PRs and runs without LIVE_CHECK_TOKEN: nothing reaches Supabase
//   node run.mjs --target local --mode full        PRs, against a local stack (E2E_API_URL, E2E_ANON_KEY)
//
// One throwaway member (zz_livecheck_<hex>, flagged by the service role) is created by the live-check Edge
// Function, which also hands the browser its sessions: production's CAPTCHA is never bypassed or weakened, the
// browser simply starts signed in. The member is deleted in the finally block whatever happened, and the workflow
// deletes it again and sweeps every test member older than an hour.
//
// Output: artifacts/results.json, artifacts/summary.md, a screenshot per failed step. Exit 1 when a step failed.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { Person } from "./lib/person.mjs";
import { OUT_DIR, LIVE_SITE, REPO_ROOT, appVersionOf, callFunction, shippedConfig, writeMember } from "./lib/target.mjs";
import { passWelcome, logSet, acceptBackup, clearIncidentals, openMe, until, sleep } from "../e2e/lib/flows.mjs";

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; };
const TARGET = arg("--target", "live");
const MODE = arg("--mode", "full");
if (!["live", "local"].includes(TARGET) || !["full", "read-only"].includes(MODE)) {
  console.error("usage: node run.mjs --target live|local --mode full|read-only");
  process.exit(2);
}
const FULL = MODE === "full";
const LIFT = { id: "back-squat", name: "Back Squat", weight: 60, reps: 5 };
const REMINDER_DAYS = [0, 3];
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---- where ---------------------------------------------------------------------------------------------------------
let site = LIVE_SITE;
let backendHost = "";
let server = null;
let localApi = "";
let fakeHost = "";
if (TARGET === "local") {
  const { startServer } = await import("../e2e/lib/server.mjs");
  const cfg = await import("../e2e/lib/config.mjs");
  cfg.assertLocalOnly();
  server = await startServer();
  site = server.url;
  localApi = cfg.API_URL.replace(/\/$/, "");
  fakeHost = cfg.FAKE_HOST;
  backendHost = fakeHost;
} else {
  backendHost = new URL(shippedConfig().url).host;
}
const expectedVersion = process.env.EXPECTED_APP_VERSION || appVersionOf(fs.readFileSync(path.join(REPO_ROOT, "app.js"), "utf8"));
console.log(`BOX-LOG live check: target ${TARGET} (${site}), mode ${MODE}, backend ${backendHost}, expected version ${expectedVersion}`);

// ---- steps -----------------------------------------------------------------------------------------------------------
const results = [];
const quietStep = { note() {}, flag() {}, check() {} };
async function step(id, title, people, fn) {
  const rec = { n: results.length + 1, id, title, status: "PASS", checks: [], notes: [], error: null, shots: [], seconds: 0 };
  const s = {
    check: (ok, message, detail = "") => { rec.checks.push({ ok: !!ok, message, detail: String(detail).slice(0, 300) }); return !!ok; },
    note: (m) => rec.notes.push(String(m).slice(0, 400)),
    flag: () => {},
    skip: (why) => { rec.status = "SKIP"; rec.notes.push(String(why)); },
  };
  for (const p of people) p.s = s;
  const t0 = Date.now();
  try { await fn(s); } catch (e) { rec.status = "FAIL"; rec.error = String((e && e.message) || e).split("\n")[0].slice(0, 400); }
  if (rec.status !== "SKIP" && rec.checks.some((c) => !c.ok)) rec.status = "FAIL";
  rec.seconds = Math.round((Date.now() - t0) / 100) / 10;
  for (const p of people) {
    if (rec.status === "FAIL") {
      const file = `${String(rec.n).padStart(2, "0")}-${id}-${p.name}.png`;
      try { await p.page.screenshot({ path: path.join(OUT_DIR, file), animations: "disabled" }); rec.shots.push(file); } catch (e) { /* page gone */ }
      if (p.errors.length) rec.notes.push("console: " + p.errors.slice(-3).join(" | "));
    }
    p.s = quietStep;
  }
  results.push(rec);
  const failed = rec.checks.filter((c) => !c.ok).map((c) => c.message + (c.detail ? ` (${c.detail})` : ""));
  console.log(`${rec.status.padEnd(4)}  ${String(rec.n).padStart(2, "0")} ${id} ${rec.seconds}s${rec.error ? " ERROR: " + rec.error : ""}${failed.length ? " CHECKS FAILED: " + failed.join(" | ") : ""}${rec.status === "SKIP" ? " " + rec.notes.join(" ") : ""}`);
  return rec;
}

// ---- browser ----------------------------------------------------------------------------------------------------------
const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
const people = [];
async function person(name, { authenticator = false } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: "he-IL", timezoneId: "Asia/Jerusalem", userAgent: ANDROID_UA, serviceWorkers: "allow",
  });
  const p = new Person(name, ctx, await ctx.newPage());
  p.offline = false;
  p.responses = [];
  await ctx.route(/.*/, async (route) => {
    const req = route.request();
    let u;
    try { u = new URL(req.url()); } catch (e) { return route.abort(); }
    // Usage counts never include the robot (the database drops a test member's rows too, 202612200002).
    if (u.host === backendHost && u.pathname.startsWith("/rest/v1/analytics_events")) return route.abort("blockedbyclient");
    // Read-only: nothing reaches the backend at all, so the app cannot create anything (not even an anonymous session).
    if (!FULL && u.host === backendHost) return route.abort("blockedbyclient");
    if (TARGET === "local" && u.host === fakeHost) {
      if (p.offline) return route.abort("internetdisconnected");
      const origin = req.headers()["origin"] || server.origin;
      const cors = { "access-control-allow-origin": origin, "access-control-allow-headers": req.headers()["access-control-request-headers"] || "*", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "access-control-expose-headers": "*", vary: "Origin" };
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      try {
        const resp = await route.fetch({ url: localApi + u.pathname + u.search, headers: { ...req.headers(), host: new URL(localApi).host }, timeout: 40000 });
        const headers = {};
        for (const [k, v] of Object.entries(resp.headers())) if (!/^(content-encoding|content-length|transfer-encoding|access-control-)/i.test(k)) headers[k] = v;
        return route.fulfill({ status: resp.status(), headers: { ...headers, ...cors }, body: await resp.body() });
      } catch (e) { return route.abort("connectionfailed"); }
    }
    if (TARGET === "local" && u.origin !== server.origin) return route.abort("blockedbyclient");
    return route.continue();
  });
  p.page.on("response", (r) => {
    try {
      const u = new URL(r.url());
      if (u.host === backendHost && /^\/auth\/v1\/passkeys\//.test(u.pathname)) p.responses.push({ path: u.pathname, status: r.status(), at: Date.now() });
    } catch (e) { /* ignore */ }
  });
  if (authenticator) {
    const cdp = await ctx.newCDPSession(p.page);
    await cdp.send("WebAuthn.enable", { enableUI: false });
    const r = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    p.authenticator = { cdp, id: r.authenticatorId };
  }
  people.push(p);
  return p;
}
async function open(p) {
  await p.page.goto(site, { waitUntil: "domcontentloaded", timeout: 45000 });
  await p.page.waitForSelector("#app", { state: "visible", timeout: 30000 });
}
async function signInWith(p, session, userId) {
  const err = await p.page.evaluate(async ({ a, r }) => {
    const { error } = await client.auth.setSession({ access_token: a, refresh_token: r });
    return error ? String(error.message || error) : "";
  }, { a: session.access_token, r: session.refresh_token });
  if (err) throw new Error("setSession: " + err);
  return p.page.waitForFunction((id) => !!(state.user && state.user.id === id), userId, { timeout: 25000 }).then(() => true, () => false);
}
const localEntries = (p) => p.page.evaluate((id) => entries.filter((e) => e.exerciseId === id).map((e) => ({ id: e.id, weight: e.weight, reps: e.reps })), LIFT.id);
const localWods = (p) => p.page.evaluate(() => wodEntries.map((e) => ({ id: e.id, wodId: e.wodId, t: e.timeSeconds })));

// ---- the run ----------------------------------------------------------------------------------------------------------
let member = null;
let wod = null;
let creds = [];
const A = await person("A", { authenticator: true });
try {
  await step("boot", "The site opens, the first-run sheet passes, the service worker installs", [A], async (s) => {
    await open(A);
    await passWelcome(s, A, "בדיקה");
    const sw = await A.page.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 20000))]));
    s.check(sw, "the service worker is active");
  });

  await step("version", `The site runs APP_VERSION ${expectedVersion} (main)`, [A], async (s) => {
    const page = await A.page.evaluate(() => APP_VERSION);
    s.check(page === expectedVersion, "the page's APP_VERSION matches main", `site ${page}, main ${expectedVersion}`);
    const swText = await A.page.evaluate(() => fetch("/sw.js", { cache: "no-store" }).then((r) => r.text()));
    const swVersion = (swText.match(/\bSW_VERSION\s*=\s*"([^"]+)"/) || [])[1] || "";
    s.check(swVersion === expectedVersion, "sw.js carries the same version", `sw ${swVersion}`);
  });

  if (FULL) {
    await step("account", "A test member is created and the browser starts signed in", [A], async (s) => {
      member = await callFunction(TARGET, { action: "create" });
      writeMember(member);
      s.note(`member ${member.username}`);
      s.check(await signInWith(A, member.session, member.user_id), "the app holds the member's session");
      await A.page.reload({ waitUntil: "domcontentloaded" });
      await A.page.waitForSelector("#app", { state: "visible", timeout: 30000 });
      const back = await A.page.waitForFunction((h) => !!(state.user && state.profile && state.profile.handle === h), member.username, { timeout: 25000 }).then(() => true, () => false);
      s.check(back, "after a reload the account and its profile load from the stored session");
    });
  }

  await step("set", `Log a set (${LIFT.name} ${LIFT.weight} x ${LIFT.reps})`, [A], async (s) => {
    if (FULL && !member) return s.skip("no member");
    await logSet(s, A, LIFT);
    if (!FULL) return;
    const asked = await acceptBackup(s, A);
    s.note(asked ? "answered the backup question: yes" : "no backup question (backup already on)");
    const synced = await until(async () => (await callFunction(TARGET, { action: "inspect", user_id: member.user_id })).counts.strength_entry >= 1, { timeout: 45000, every: 2500 });
    s.check(!!synced, "the server holds the set");
  });

  await step("wod", "Log a WOD (a timed benchmark, Rx)", [A], async (s) => {
    if (FULL && !member) return s.skip("no member");
    await clearIncidentals(s, A);
    wod = await A.page.evaluate(async () => {
      const w = wodById("fran") && wodById("fran").scoreType === "time" ? wodById("fran") : allWods().find((x) => x.scoreType === "time");
      if (!w) return null;
      selectedWodId = w.id; wodRx = true; wodMinutes = 4; // seconds stay at the fresh page's 0
      await saveWod(true);
      const e = wodEntries.find((x) => x.wodId === w.id);
      return e ? { id: e.id, wodId: e.wodId, t: e.timeSeconds } : null;
    });
    s.check(!!wod && wod.t === 240, "the WOD is in the log, 4:00", JSON.stringify(wod));
    await A.page.locator('#momentOverlay.open [data-action="close-moment"]').first().click({ timeout: 3000 }).catch(() => {});
    await clearIncidentals(s, A);
    if (!FULL) return;
    const synced = await until(async () => (await callFunction(TARGET, { action: "inspect", user_id: member.user_id })).counts.wod_entry >= 1, { timeout: 45000, every: 2500 });
    s.check(!!synced, "the server holds the WOD");
  });

  if (FULL) {
    await step("setting", "Change a setting (workout reminder days)", [A], async (s) => {
      if (!member) return s.skip("no member");
      const row = await A.page.evaluate(async (days) => { await saveReminder("workout_reminder", "days", days); return state.notif.reminder.row; }, REMINDER_DAYS);
      s.check(row && JSON.stringify(row.workout_days) === JSON.stringify(REMINDER_DAYS), "the app holds the new days", JSON.stringify(row));
      const counts = (await callFunction(TARGET, { action: "inspect", user_id: member.user_id })).counts;
      s.check(JSON.stringify(counts.reminder_days) === JSON.stringify(REMINDER_DAYS), "the server holds them", JSON.stringify(counts.reminder_days));
    });

    const B = await person("B");
    await step("second-device", "A second browser signs in and sees the set, the WOD and the setting", [B], async (s) => {
      if (!member) return s.skip("no member");
      const second = await callFunction(TARGET, { action: "session", user_id: member.user_id });
      await open(B);
      await passWelcome(s, B, "טלפון שני");
      s.check(await signInWith(B, second.session, member.user_id), "the second browser holds a session of the same member");
      const hasAll = async () => {
        const e = await localEntries(B), w = await localWods(B);
        return e.some((x) => x.weight === LIFT.weight && x.reps === LIFT.reps) && (!wod || w.some((x) => x.id === wod.id));
      };
      let ok = await until(hasAll, { timeout: 25000, every: 1000 });
      if (!ok) { s.note("not there after 25 s; reloaded once"); await B.page.reload({ waitUntil: "domcontentloaded" }); ok = await until(hasAll, { timeout: 25000, every: 1000 }); }
      s.check(!!ok, "the set and the WOD arrived", JSON.stringify({ sets: await localEntries(B), wods: await localWods(B) }));
      const days = await B.page.evaluate(async () => { state.notif.reminder.loaded = false; await loadReminderPrefs(); return state.notif.reminder.row && state.notif.reminder.row.workout_days; });
      s.check(JSON.stringify(days) === JSON.stringify(REMINDER_DAYS), "the setting arrived", JSON.stringify(days));
    });
    await B.ctx.close();
  }

  await step("share-card", "The share card renders to a PNG", [A], async (s) => {
    const out = await A.page.evaluate(async () => {
      const api = window.boxlogShareCards;
      if (!api) return { error: "no boxlogShareCards" };
      await api.ensureFonts();
      const canvas = api.renderPrCard({ memberName: "בדיקה", memberEmoji: "🔥", date: new Date().toISOString().slice(0, 10), lift: "Back Squat", weight: 60, previousWeight: 55, showWeight: true, unit: "kg" });
      const file = await api.canvasToFile(canvas);
      const px = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      for (let i = 0; i < px.length && colors.size < 64; i += 4 * 997) colors.add(px[i] + "," + px[i + 1] + "," + px[i + 2]);
      const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(file); });
      return { w: canvas.width, h: canvas.height, type: file.type, size: file.size, colors: colors.size, data };
    });
    if (out.error) throw new Error(out.error);
    s.check(out.w === 1080 && out.h === 1350, "1080 x 1350", `${out.w} x ${out.h}`);
    s.check(out.type === "image/png" && out.size > 5000, "a PNG with content", `${out.type} ${out.size} bytes`);
    s.check(out.colors >= 3, "not a blank canvas", `${out.colors} colours sampled`);
    if (out.data) fs.writeFileSync(path.join(OUT_DIR, "share-card.png"), Buffer.from(out.data.split(",")[1], "base64"));
  });

  await step("offline", "Offline reload: the service worker serves the app and the log is still there", [A], async (s) => {
    await A.page.reload({ waitUntil: "domcontentloaded" });
    await A.page.waitForSelector("#app", { state: "visible", timeout: 30000 });
    const controlled = await A.page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).then(() => true, () => false);
    s.check(controlled, "the page is controlled by the service worker");
    A.offline = true;
    await A.ctx.setOffline(true);
    try {
      await A.page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
      const shell = await A.page.waitForSelector("#app", { state: "visible", timeout: 20000 }).then(() => true, () => false);
      s.check(shell, "the app opens with no network");
      const sets = await until(async () => (await localEntries(A)).length >= 1, { timeout: 10000 });
      s.check(!!sets, "the logged set is still there");
      s.check((await A.page.evaluate(() => APP_VERSION)) === expectedVersion, "the cached app is the same version");
    } finally {
      A.offline = false;
      await A.ctx.setOffline(false);
    }
  });

  if (FULL) {
    await step("face-id-on", "Face ID (a passkey, Chromium's virtual authenticator) is turned on in Me", [A], async (s) => {
      if (!member) return s.skip("no member");
      // The test seam, and the only one: the session came from the live-check function, not from a password sign-in
      // on this page, so the app would ask for the password first (passkey.js, "fresh sign-in"), and that form is
      // behind the CAPTCHA. Marking the sign-in fresh is what a password sign-in on this page would have done.
      await A.page.evaluate(() => markFreshSignIn());
      await clearIncidentals(s, A);
      await openMe(s, A);
      await A.tap('[data-action="me-open-page"][data-page="security"]');
      const ready = await A.waitVisible('#passkeyPanel [data-passkey-enroll="ready"]', 25000);
      if (!ready) {
        const reg = A.responses.find((r) => /registration\/options/.test(r.path));
        if (TARGET === "local" && (!reg || reg.status === 404)) return s.skip("passkeys are off on the local stack (no relying party); covered by lab persona N");
        s.check(false, "Me offers to turn Face ID on", reg ? `registration/options answered ${reg.status}` : (await A.text()).slice(0, 200));
        return;
      }
      await A.tap('#passkeyPanel [data-passkey-enroll="ready"]');
      const done = await A.page.waitForSelector('[data-passkey-enrolled="1"], #passkeyPanel [data-passkey-error]', { timeout: 25000 }).then((h) => h.getAttribute("data-passkey-enrolled"), () => null);
      s.check(done === "1", "Face ID is on");
      const r = await A.authenticator.cdp.send("WebAuthn.getCredentials", { authenticatorId: A.authenticator.id });
      creds = r.credentials || [];
      s.check(creds.length === 1, "one passkey was made", String(creds.length));
    });

    const C = await person("C", { authenticator: true });
    await step("face-id-sign-in", "A new browser signs in with Face ID, no password", [C], async (s) => {
      if (!creds.length) return s.skip("no passkey from the step before");
      for (const c of creds) await C.authenticator.cdp.send("WebAuthn.addCredential", { authenticatorId: C.authenticator.id, credential: c });
      await open(C);
      await passWelcome(s, C, "טלפון חדש");
      await clearIncidentals(s, C);
      // BL-150 (solo first): with no circle the circles tab is hidden; sign-in starts from Me's backup-and-sync pitch.
      await C.tap("#meAvatarBtn");
      await C.tap('#meSheet [data-community-action="show-login"]');
      const first = await C.page.waitForFunction(() => (state.user && "in") || (document.querySelector('[data-community-action="passkey-signin"]') && "button") || "", null, { timeout: 45000 })
        .then((h) => h.jsonValue(), () => "");
      if (first === "button") await C.tap('[data-community-action="passkey-signin"]', { timeout: 5000 }).catch(() => s.note("the quiet offer signed in as the button was tapped"));
      const signedIn = first && await C.page.waitForFunction((id) => !!(state.user && state.user.id === id), member.user_id, { timeout: 25000 }).then(() => true, () => false);
      if (signedIn) return s.check(true, "signed in with Face ID");
      const opts = C.responses.filter((r) => /authentication\/options/.test(r.path));
      if (!opts.length) {
        // Turnstile (production's CAPTCHA) gives a token before the options request; it does not hand one to an
        // automated browser, and this script does not try to get around that. Not a failure of the site.
        return s.skip("the CAPTCHA did not hand a token to the automated browser, so Face ID sign-in could not be asked for (the sign-in itself is covered by lab persona N with Turnstile test keys)");
      }
      s.check(false, "Face ID sign-in", `authentication/options answered ${opts.map((o) => o.status).join(",")}`);
    });
    await C.ctx.close();
  }
} finally {
  if (FULL && member) {
    await step("delete", "The test member is deleted, and nothing is left: profile, records, circle rows, auth user", [A], async (s) => {
      const out = await callFunction(TARGET, { action: "delete", user_id: member.user_id });
      s.note(`deleted via ${out.via || "-"}${out.error ? ": " + out.error : ""}`);
      s.check(out.deleted || out.already_gone, "the member is deleted");
      s.check(out.leftovers && Object.keys(out.leftovers).length === 0, "nothing is left", JSON.stringify(out.leftovers));
    });
  }
  await browser.close().catch(() => {});
  if (server) await server.close();
}

// ---- report -----------------------------------------------------------------------------------------------------------
const failed = results.filter((r) => r.status === "FAIL");
const skipped = results.filter((r) => r.status === "SKIP");
fs.writeFileSync(path.join(OUT_DIR, "results.json"), JSON.stringify({ target: TARGET, mode: MODE, site, expectedVersion, at: new Date().toISOString(), steps: results }, null, 2));
const md = [`### BOX-LOG live check (${TARGET}, ${MODE})`, "", "| # | step | result | s | detail |", "|---|---|---|---|---|"]
  .concat(results.map((r) => `| ${r.n} | ${r.id}: ${r.title} | ${r.status} | ${r.seconds} | ${(r.error || r.checks.filter((c) => !c.ok).map((c) => c.message + (c.detail ? " " + c.detail : "")).join("; ") || (r.status === "SKIP" ? r.notes.join(" ") : "")).replace(/\|/g, "/").slice(0, 300)} |`));
fs.writeFileSync(path.join(OUT_DIR, "summary.md"), md.join("\n") + "\n");
console.log(`\n${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped, of ${results.length} steps`);
await sleep(0);
process.exit(failed.length ? 1 : 0);
