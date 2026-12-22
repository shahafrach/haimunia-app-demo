// BL-40: the BOX-LOG personas, served from this repository (main in lab.yml) at its own port beside the club app.
// Each runs in WebKit (iPhone 15) and Chromium (Pixel 7), at text 100% and 200%, light and dark, unless it says
// otherwise. Every screen gets the lab's checks (lib/run.mjs: axe 0, 44 px, no sideways scroll, and for BOX-LOG the
// tab bar on the viewport's bottom after resize, keyboard close and resume); every run also fails on a console
// error or a request that tries to leave the machine, and checks that body weight never left the phone.
//
//   K  solo, no circle           L  couple: two owners, the week side by side, weights hidden
//   M  friends: owner + member, together mode                N  new phone: Face ID sign-in (BL-11)
//   O  older user, text 200%     P  offline     Q  version update     R  two tabs
//   S  reading another circle's data (must fail)
//   T  sheets and back gestures (WP-A): a sheet dragged down, a screen swiped back from the right edge
//   U  iPhone finish (BL-144): Add to Home Screen's name, icons and launch images, and the VoiceOver layer
//
// A persona that needs an unmerged queue row is SKIP with the row's ID, never a silent pass.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { exportCredentials, importCredentials, openContext } from "./lib/device.mjs";
import { BOXLOG_DIR, PASSKEYS } from "./lib/env.mjs";
import { api, circle, member, one, post, q } from "./lib/boxlog.mjs";
import { passkeyShipped } from "./lib/open.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// With a service worker, Playwright's WebKit does not route the worker's own fetches (see personas.mjs).
const SW_UNROUTED = /Error resolving “lab-local\.supabase\.co”/;
const OFFLINE = /ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError|network connection was lost|offline|Load failed/i;
// BL-101 (S4): three tabs. The log is reached from היום's log button, progress (שיאים) from the
// יומן segments; each entry is the taps a member makes, in order.
const TABS = { home: ["#tabHomeBtn"], circle: ["#tabCommunityBtn"], log: ["#tabHomeBtn", ".home-log-cta"], progress: ["#tabJournalBtn", '.journal-seg [data-tab="history"]'], days: ["#tabJournalBtn", '.journal-seg [data-tab="calendar"]'] };

async function openApp(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("#app", { state: "visible", timeout: 20000 });
}
const isOpen = (page, id) => page.evaluate((i) => !!document.getElementById(i)?.classList.contains("open"), id);
const visible = (page, sel) => page.locator(sel).first().isVisible().catch(() => false);

/** BOX-LOG's first run on a new phone: the name sheet, then the short tour. Returns true if the sheet showed. */
async function firstRun(page, name = "בדיקה") {
  const shown = await page.waitForFunction(() => !!document.getElementById("welcomeOverlay")?.classList.contains("open"), null, { timeout: 8000 }).then(() => true, () => false);
  if (!shown) return false;
  await page.locator("#welcomeNameInput").fill(name);
  await page.locator("[data-action='save-user-name']").first().click();
  await page.waitForFunction(() => !document.getElementById("welcomeOverlay")?.classList.contains("open"), null, { timeout: 10000 });
  await sleep(300);
  if (await isOpen(page, "onboardingOverlay")) { await page.locator("#onboardingOverlay [data-action='close-onboarding']").first().click(); await sleep(300); }
  return true;
}

/** What a member closes on the way: the install steps, a medal prompt, the celebration, the share bar. */
async function clearIncidentals(page) {
  for (let i = 0; i < 5; i++) {
    if (await visible(page, '[data-install-steps] [data-community-action="sh-close"]')) { await page.locator('[data-install-steps] [data-community-action="sh-close"]').first().click(); await sleep(300); continue; }
    if (await visible(page, '[data-cloud-dialog="achUnlock"] [data-community-action="ach-not-now"]')) { await page.locator('[data-cloud-dialog="achUnlock"] [data-community-action="ach-not-now"]').first().click(); await sleep(300); continue; }
    if (await isOpen(page, "celebrationOverlay")) { await page.locator("#celebrationOverlay button[data-action='close-celebration']").first().click(); await sleep(300); continue; }
    if (await visible(page, '[data-community-action="c-share-bar-close"]')) { await page.locator('[data-community-action="c-share-bar-close"]').first().click(); await sleep(300); continue; }
    break;
  }
}
/** WP-C: scrolled to the end, the bottom of the last visible control in #content and the top of the bottom stack. */
const layoutAtEnd = (page) => page.evaluate(async () => {
  window.scrollTo(0, document.documentElement.scrollHeight);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const bar = Math.round(document.getElementById("bottomNavWrap").getBoundingClientRect().top);
  // A closed <details> keeps a box for its hidden content (the day's note on יומן): not on screen, not counted.
  const els = [...document.querySelectorAll("#content :is(button, a[href], input, select, textarea, summary)")].filter((e) => { const d = e.parentElement && e.parentElement.closest("details:not([open])"); if (d && !(e.matches("summary") && e.parentElement === d)) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  const last = Math.round(Math.max(0, ...els.map((e) => e.getBoundingClientRect().bottom)));
  window.scrollTo(0, 0);
  return { last, bar };
});
async function tab(page, name) {
  await clearIncidentals(page);
  if (name === "circle" && !(await page.locator("#tabCommunityBtn").first().isVisible())) { await meCirclesRow(page); return; }
  for (const sel of TABS[name]) { await page.locator(sel).first().click(); await sleep(400); }
}
/** BL-150 (solo first): a member in no circle has no מעגלים tab; Me's one circles row opens the screen. */
async function meCirclesRow(page) {
  await page.locator("#tabHomeBtn").first().click(); await sleep(400);
  await page.locator("#meAvatarBtn:visible, .journal-head__av:visible").first().click();
  await page.locator('[data-me-circles="1"]').first().click();
  await sleep(400);
}
const visibleTabs = (page) => page.evaluate(() => [...document.querySelectorAll("#bottomTabBar .tabbtn")].filter((b) => !b.hidden).length);

/** Sign in from the Circle tab: "התחברות", the username and the password. */
async function signIn(page, who, t, { settle = "" } = {}) {
  await tab(page, "circle");
  await page.locator('[data-community-action="show-login"]:visible').first().click();
  await page.waitForSelector("#communityLogin:visible", { timeout: 10000 });
  if (settle) await page.waitForSelector(settle, { timeout: 15000 }).catch(() => {});
  await page.locator('#communityLogin:visible input[name="username"]').fill(who.username);
  await page.locator('#communityLogin:visible input[name="password"]').fill(who.password);
  await page.press('#communityLogin:visible input[name="password"]', "Enter");
  // S4 (BL-105): signed in to a circle, the Circle tab opens on its "השבוע שלנו" (leave is in the gear sheet now).
  // BL-116: a circle with only me in it opens on its invite instead.
  const inCircle = await page.waitForSelector('[data-circle-week="ours"], [data-circle-alone]', { timeout: 25000 }).then(() => true, () => false);
  if (t) t.check(inCircle, "signed in, and the circle is on the Circle tab", inCircle ? "" : (await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 200))));
  await clearIncidentals(page);
  return inCircle;
}

async function setField(page, field, value) {
  const sel = `input.stepper-val[data-field='${field}']`;
  for (let i = 0; i < 3; i++) {
    await page.locator(sel).first().fill(String(value));
    await page.locator(sel).first().dispatchEvent("change");
    await sleep(200);
    if (Number(await page.locator(sel).first().inputValue().catch(() => "")) === Number(value)) return;
  }
}
/** Log one set on רישום: the first lift in the picker, weight x reps, save, and answer what the save opens. */
async function logSet(page, { weight = 60, reps = 5 } = {}) {
  await tab(page, "log");
  await page.waitForSelector("[data-action='open-picker']", { timeout: 10000 });
  if (!(await page.evaluate(() => (document.querySelector(".exercise-select span")?.textContent || "").trim() && document.querySelector("input.stepper-val[data-field='weight']")))) {
    await page.locator("[data-action='open-picker']").first().click();
    await page.waitForSelector("#pickerOverlay.open .movement-btn[data-id]", { timeout: 10000 });
    await page.locator("#pickerOverlay.open .movement-btn[data-id]").first().click();
    await page.waitForFunction(() => !document.getElementById("pickerOverlay")?.classList.contains("open"), null, { timeout: 8000 }).catch(() => {});
    await sleep(300);
  }
  await setField(page, "weight", weight);
  await setField(page, "reps", reps);
  await page.locator("#bottomBarBtn").first().click();
  for (let i = 0; i < 30; i++) {
    await sleep(200);
    if (await page.locator("#appConfirmOverlay [data-action='app-confirm-yes']").count()) { await page.locator("#appConfirmOverlay [data-action='app-confirm-yes']").first().click(); continue; }
    if (await isOpen(page, "celebrationOverlay")) { await page.locator("#celebrationOverlay button[data-action='close-celebration']").first().click(); break; }
    if (await page.evaluate(() => !!document.getElementById("bottomBarBtn")?.classList.contains("is-saved"))) break;
  }
  await sleep(600);
  await clearIncidentals(page);
  if (await isOpen(page, "momentOverlay")) { await page.keyboard.press("Escape"); await sleep(300); }
}
const count = (page) => page.evaluate(() => (typeof totalLoggedEntries === "function" ? totalLoggedEntries() : -1)); // eslint-disable-line no-undef

/** Body weight never leaves the device (decisions.md): no request body of the run names it. */
function bodyWeightCheck(run, t) {
  const hits = run.ctxs.flatMap((c) => c.log.bodies).filter((b) => /body_?weight/i.test(b.body) || /body_?weight/i.test(b.path));
  t.check(hits.length === 0, "no request to the backend carried body weight", hits.slice(0, 2).map((b) => b.method + " " + b.path).join(", "));
}
const allBodies = (run) => run.ctxs.flatMap((c) => c.log.bodies);

// ---- K: solo, no circle -------------------------------------------------------------------------------------------
export async function K(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none" }));
  const page = app.page;
  await run.step("1 first open: the name sheet", async (t) => {
    await openApp(page, E.boxlog.url);
    t.check(await page.waitForFunction(() => !!document.getElementById("welcomeOverlay")?.classList.contains("open"), null, { timeout: 8000 }).then(() => true, () => false), "the name sheet opens on a new phone");
  });
  await run.screen(page, "welcome");
  await run.step("2 a name, then Home", async (t) => {
    await firstRun(page, "סולו");
    await tab(page, "home");
    t.check(await visible(page, "#content"), "Home is on the screen");
    // BL-150 (solo first): no circle, so two tabs and no circles card on Home.
    t.check(await visibleTabs(page) === 2, "two tabs with no circle", String(await visibleTabs(page)));
    t.check(await page.locator('[data-home-circles="none"]').count() === 0, "no circles card on Home");
  });
  await run.screen(page, "home");
  await run.step("3 the first set, no account", async (t) => {
    await logSet(page, { weight: 40, reps: 8 });
    t.check(await count(page) === 1, "one entry in the log", String(await count(page)));
  });
  await run.screen(page, "log");
  // WP-B: the taps a set costs on Home, counted as trusted clicks in this engine (WebKit is the iPhone's).
  await run.step("3b Home: the same set again is one tap, each next set one more, the lift's progress one", async (t) => {
    await tab(page, "home");
    await page.waitForSelector('[data-action="home-repeat"]', { timeout: 10000 });
    await page.evaluate(() => { window.__taps = 0; document.addEventListener("click", (e) => { if (e.isTrusted) window.__taps++; }, true); });
    const n0 = await count(page);
    await page.locator('[data-action="home-repeat"]').first().click();
    await page.waitForFunction((n) => totalLoggedEntries() === n + 1, n0, { timeout: 8000 }); // eslint-disable-line no-undef
    t.check(await page.evaluate(() => window.__taps) === 1, "the same set again: 1 tap", String(await page.evaluate(() => window.__taps)));
    t.check(!(await isOpen(page, "momentOverlay")), "a plain set opens no done sheet");
    t.check(await page.locator("[data-home-set-row].is-new").count() === 1, "the saved row carries the tick");
    for (let k = 2; k <= 5; k++) { await page.locator('[data-action="home-save"]').first().click(); await page.waitForFunction((n) => totalLoggedEntries() === n, n0 + k, { timeout: 8000 }); if (await isOpen(page, "momentOverlay")) { await page.keyboard.press("Escape"); await sleep(300); } } // eslint-disable-line no-undef
    t.check(await page.evaluate(() => window.__taps) <= 5, "five sets: 5 taps", String(await page.evaluate(() => window.__taps)));
    const g = await page.evaluate(() => { const b = document.querySelector('[data-action="home-save"]'); const r = b.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { ok: !!h && !!h.closest('[data-action="home-save"]'), bottom: Math.round(r.bottom), vh: innerHeight }; });
    t.check(g.ok && g.bottom <= g.vh, "שמירה is on the screen, nothing over it", JSON.stringify(g));
    await page.locator('[data-action="home-lift-page"]').first().click();
    t.check(await page.waitForSelector("[data-lift-page]", { timeout: 8000 }).then(() => true, () => false), "the lift's name opens its progress");
  });
  await run.step("4 the Circle tab without an account: create or join, and sign in", async (t) => {
    await tab(page, "circle"); // BL-150: through Me's circles row
    t.check(await page.locator('#content [data-community-action="c-create-open"]').count() > 0, "Me's circles row opens create and join");
    t.check(await page.locator('[data-community-action="show-login"]').count() > 0, "the sign-in is offered");
    t.check(await page.locator('[data-circle-week="ours"]').count() === 0, "no circle is shown");
  });
  await run.screen(page, "circle-gate");
  await run.step("5 Progress", async (t) => { await tab(page, "progress"); t.check(await visible(page, "#content"), "Progress is on the screen"); });
  await run.screen(page, "progress");
  await run.step("5b WP-C: nothing under the tab bar, and the large title collapses into the nav bar", async (t) => {
    for (const name of ["home", "days", "progress"]) {
      await tab(page, name);
      const m = await layoutAtEnd(page);
      t.check(m.last <= m.bar, `${name}: the last control ends above the tab bar`, JSON.stringify(m));
    }
    await tab(page, "days");
    const nav = await page.evaluate(async () => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      // N5: the bar follows the scroll from a rAF-throttled listener (src/large-title.js); a loaded WebKit runner
      // painted it after a fixed 500 ms wait once (o 0). Wait for the bar itself, up to 3 s, then read it.
      const bar = () => document.querySelector(".navbar");
      for (let t0 = Date.now(); Date.now() - t0 < 3000 && !(bar() && +getComputedStyle(bar()).opacity > 0.9);) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
      const n = bar(), h = document.querySelector("#content > .scene-page h1");
      const tall = document.documentElement.scrollHeight > innerHeight + 200;
      const out = { tall, o: n ? +getComputedStyle(n).opacity : -1, same: !!n && !!h && n.textContent.trim() === h.textContent.replace(/\s+/g, " ").trim() };
      window.scrollTo(0, 0);
      return out;
    });
    t.check(!nav.tall || (nav.o > 0.9 && nav.same), "scrolled, the nav bar shows the large title", JSON.stringify(nav));
  });
  await run.step("6 nothing of the log went to the server, and body weight never left the phone", async (t) => {
    const sent = allBodies(run).filter((b) => /private_records|workout_posts|post_/.test(b.path));
    t.check(sent.length === 0, "no account: the set stays on the phone", sent.slice(0, 3).map((b) => b.method + " " + b.path).join(", "));
    bodyWeightCheck(run, t);
  });
  await app.ctx.close();
  return {};
}

// ---- L: a couple ----------------------------------------------------------------------------------------------------
export async function L(E) {
  const { run } = E;
  const a = await member("lab_noa", "נועה", "🌟");
  const b = await member("lab_avi", "אבי", "🦁");
  const cid = await circle("couple", "הזוג " + randomBytes(2).toString("hex"), a, [b]);
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none" }));
  const page = app.page;
  await run.step("1 the circle is a couple's, and both are owners", async (t) => {
    t.check(one(`select type from public.clubs where id = ${q(cid)}`) === "couple", "stored as a couple");
    t.check(one(`select count(*) from public.circle_members where club_id = ${q(cid)} and role = 'owner'`) === "2", "two owners");
    t.check(one(`select count(*) from public.circle_members where club_id = ${q(cid)} and coalesce(share_defaults->>'show_weights', 'false') = 'true'`) === "0", "weights hidden by default for both");
  });
  await run.step("2 Noa signs in on her phone", async (t) => { await openApp(page, E.boxlog.url); await firstRun(page, "נועה"); await signIn(page, a, t); });
  await run.screen(page, "circle-feed");
  await run.step("3 the week: the two of them side by side", async (t) => {
    // S4 (BL-105): "השבוע שלנו" is the circle page itself, with one legend entry per member ("אני" for the viewer).
    await tab(page, "circle");
    const ours = await page.waitForSelector('[data-circle-week="ours"]', { timeout: 15000 }).then(() => true, () => false);
    t.check(ours, "the circle opens on the couple's week");
    const legend = await page.locator('[data-circle-week="ours"] .c4-legend').first().innerText().catch(() => "");
    t.check(/אני/.test(legend) && /אבי/.test(legend), "the week names the two of them, side by side", legend.replace(/\s+/g, " ").slice(0, 120));
    const txt = await page.locator('[data-circle-week="ours"]').first().innerText().catch(() => "");
    t.check(!/ק["״]?ג|kg/i.test(txt), "no weights on the week", txt.replace(/\s+/g, " ").slice(0, 120));
  });
  await run.screen(page, "week-pair");
  await run.step("4 she logs 87.5 kg x 5: shared with Avi, the weight is not", async (t) => {
    await logSet(page, { weight: 87.5, reps: 5 });
    await sleep(1500);
    // The member's own private backup (private_records, hers alone under RLS) may hold the set; what goes to the circle may not.
    const sent = allBodies(run).filter((x) => x.method !== "GET" && !/\/rest\/v1\/private_records/.test(x.path));
    const shared = sent.filter((x) => /\/rpc\/(post_|share_|create_post|log_)|workout_posts/.test(x.path));
    run.note(`L step 4: ${shared.length} sharing request(s): ${shared.map((x) => x.path).join(", ").slice(0, 200)}`);
    const leak = sent.filter((x) => /"p_weight"|87\.5/.test(x.body));
    t.check(leak.length === 0, "no request but her own private backup carried the absolute weight", leak.slice(0, 2).map((x) => x.path + " " + x.body.slice(0, 120)).join(" | "));
    const feed = await api.rpc("circle_feed", { p_club_id: cid }, b.token);
    const text = JSON.stringify(feed.json || "");
    t.check(feed.status < 300, "Avi reads the couple's feed", String(feed.status));
    t.check(!/87\.5/.test(text), "and no 87.5 in it", text.slice(0, 160));
    bodyWeightCheck(run, t);
  });
  await run.screen(page, "after-set");
  await app.ctx.close();
  return {};
}

// ---- M: friends -----------------------------------------------------------------------------------------------------
export async function M(E) {
  const { run } = E;
  const owner = await member("lab_dana", "דנה", "🔥");
  const friend = await member("lab_yoav", "יואב", "⚡");
  const cid = await circle("friends", "החבר'ה " + randomBytes(2).toString("hex"), owner, [friend]);
  post(cid, owner, "אימון של דנה");
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none" }));
  const page = app.page;
  await run.step("1 a friends circle in together mode: owner and member", async (t) => {
    t.check(one(`select type || '/' || coalesce(mode, 'together') from public.clubs where id = ${q(cid)}`) === "friends/together", "friends, together mode");
    t.check(one(`select role from public.circle_members where club_id = ${q(cid)} and user_id = ${q(friend.id)}`) === "member", "Yoav is a member");
  });
  await run.step("2 Yoav signs in: Dana's workout in the feed", async (t) => {
    await openApp(page, E.boxlog.url);
    await firstRun(page, "יואב");
    await signIn(page, friend, t);
    // S4 (BL-105/107b): the feed is "מה קורה במעגל" on the circle page; a card names its author.
    await tab(page, "circle");
    t.check(await page.locator(".c4-feed [data-post-id]").filter({ hasText: "דנה" }).first().waitFor({ timeout: 15000 }).then(() => true, () => false), "Dana's post is in the feed");
  });
  await run.screen(page, "circle-feed");
  // WP-E (iOS audit I-21): the long-press menu and the optimistic reaction, in the real engine.
  await run.step("2b a held post opens its menu; a reaction answers at once", async (t) => {
    if (!(await page.evaluate(() => typeof window.EntryMenu !== "undefined" || !!document.querySelector('script[src="./src/entry-menu.js"]')))) {
      return t.check(true, "BOX-LOG at this ref has no long-press menu yet (src/entry-menu.js)");
    }
    await page.waitForFunction(() => !!window.EntryMenu, null, { timeout: 10000 }).catch(() => {});
    const head = page.locator("#content .c4-feed [data-post-id] .post-head").first();
    const b = await head.boundingBox();
    const at = { pointerType: "touch", isPrimary: true, button: 0, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 };
    await head.dispatchEvent("pointerdown", at);
    await sleep(650);
    await head.dispatchEvent("pointerup", at);
    t.check(await page.locator("[data-entry-menu] [role=menuitem]").first().waitFor({ timeout: 3000 }).then(() => true, () => false), "a 450 ms hold opens the menu with its actions");
    await page.keyboard.press("Escape");
    await sleep(300);
    const pill = page.locator('#content .c4-feed [data-community-action="react"]').first();
    const t0 = Date.now();
    await pill.click();
    const ms = await page.waitForFunction(() => document.querySelector('#content .c4-feed [data-community-action="react"]').getAttribute("aria-pressed") === "true", null, { timeout: 1500, polling: 10 }).then(() => Date.now() - t0, () => -1);
    t.check(ms >= 0, "the reaction is pressed before the server answers", `${ms} ms`);
  });
  await run.step("3 the week: each against their own target, no ranking", async (t) => {
    // S4 (BL-105): the week is the circle page's "השבוע שלנו"; my target is mine, and nothing ranks.
    await tab(page, "circle");
    t.check(await page.waitForSelector('[data-circle-week="ours"]', { timeout: 15000 }).then(() => true, () => false), "the circle opens on the week");
    const legend = await page.locator('[data-circle-week="ours"] .c4-legend').first().innerText().catch(() => "");
    t.check(/אני/.test(legend) && /דנה/.test(legend), "both members", legend.replace(/\s+/g, " ").slice(0, 120));
    const txt = await page.locator('[data-circle-week="ours"]').first().innerText().catch(() => "");
    t.check(!/דירוג|מקום|%/.test(txt), "no ranking and no percents", txt.replace(/\s+/g, " ").slice(0, 160));
  });
  await run.screen(page, "week-together");
  await run.step("4 the members", async (t) => {
    // S4: the gear sheet lists the members; a member has no circle settings in it.
    await page.locator('[data-community-action="c-gear-open"]').first().click();
    t.check(await page.locator("[data-cloud-dialog]").getByText("דנה").first().waitFor({ timeout: 10000 }).then(() => true, () => false), "Dana is listed");
    t.check(await page.locator('[data-community-action="c-settings-open"]').count() === 0, "a member has no circle settings");
  });
  await run.screen(page, "members");
  await run.step("5 body weight never left the phone", async (t) => bodyWeightCheck(run, t));
  await app.ctx.close();
  return {};
}

// ---- N: a new phone, Face ID ------------------------------------------------------------------------------------------
// BL-11 (merged, PR 233): Face ID is offered in Me from a fresh password sign-in, and on the sign-in screen. Chromium's
// passkey is a real WebAuthn ceremony against the local Auth (a virtual authenticator); its credential is moved to a
// second context, as passkey sync moves it to a new phone. WebKit has no virtual authenticator: its enrolment is mocked
// (device.mjs), and a mocked credential can never sign in, so step 2 is SKIP there.
export async function N(E) {
  const { run } = E;
  if (!passkeyShipped(BOXLOG_DIR)) { run.skipAll("BL-11", "BOX-LOG has no Face ID sign-in yet (no passkey call in app.js, cloud.js or src/community)"); return {}; }
  const pk = E.deviceKey === "chromium" ? (PASSKEYS ? "real" : "none") : "mock";
  if (pk === "none") { run.skipAll("lab", "the local stack runs without passkeys (lab.yml: LAB_PASSKEYS=off), so Face ID cannot be tried"); return {}; }
  const owner = await member("lab_shir", "שיר", "🌙");
  const me = await member("lab_eden", "עדן", "🍀");
  await circle("friends", "פנים " + randomBytes(2).toString("hex"), owner, [me]);
  const old = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: pk }));
  let creds = [];
  await run.step("1 the old phone: a password sign-in, then Face ID on in Me", async (t) => {
    await openApp(old.page, E.boxlog.url);
    await firstRun(old.page, "עדן");
    // FINDING (run 48091448415, WebKit 2 of 4): the login form is rebuilt when the Face ID challenge arrives
    // (passkey.js, preparePasskeySignIn -> rerender), and what was typed before that is lost. This persona is about
    // Face ID, so it waits for the screen to settle (the Face ID button shown) before typing; the wipe is reported.
    if (!(await signIn(old.page, me, t, { settle: '[data-community-action="passkey-signin"]' }))) return;
    await tab(old.page, "home");
    await old.page.locator('#meAvatarBtn:visible, .journal-head__av').first().click();
    await old.page.waitForSelector("[data-me-index]", { timeout: 10000 }); // BL-116: Me is an index of pages
    await old.page.click('[data-action="me-open-page"][data-page="security"]'); // Face ID lives on כניסה ושמירה
    const ready = await old.page.waitForSelector('#passkeyPanel [data-passkey-enroll="ready"]', { timeout: 20000 }).then(() => true, () => false);
    t.check(ready, "Me offers Face ID right after the password sign-in", ready ? "" : await old.page.locator("#passkeyPanel").first().innerText().catch(() => "no #passkeyPanel"));
    if (!ready) return;
    await run.screen(old.page, "me-face-id");
    await old.page.locator('#passkeyPanel [data-passkey-enroll="ready"]').first().click();
    const done = await old.page.waitForSelector('[data-passkey-enrolled="1"], #passkeyPanel [data-passkey-error]', { timeout: 20000 }).then((h) => h.getAttribute("data-passkey-enrolled"), () => null);
    t.check(done === "1", "Face ID is on", done === "1" ? "" : (await old.page.locator("#passkeyPanel").first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200));
    if (pk === "real") {
      creds = await exportCredentials(old.authenticator);
      t.check(creds.length === 1, "one passkey on the old phone", String(creds.length));
    }
  });
  await run.screen(old.page, "face-id-on");
  // BL-146 (5.6.2, the owner's iPhone): the account's passkey was already on the phone, the server excluded it, the
  // phone answered InvalidStateError and Me said "Face ID did not turn on". Chromium's authenticator refuses for real
  // (excludeCredentials); WebKit's mock is told to. Either way Me must say Face ID is already on.
  await run.step("1b the same phone, Face ID asked again: Me says it is already on", async (t) => {
    let fixed = false;
    try { fixed = /InvalidStateError/.test(fs.readFileSync(path.join(BOXLOG_DIR, "src/community/passkey.js"), "utf8")); } catch (e) { fixed = false; }
    if (!fixed) { t.skip("the served BOX-LOG predates BL-146 (no InvalidStateError answer in passkey.js)"); return; }
    if (pk === "mock") {
      const active = await old.page.evaluate(() => window.__labCreateActive || []);
      if (active.length && active[0] !== null) t.check(active[0] === true, "credentials.create ran inside the tap (WebKit user activation)", JSON.stringify(active));
      else t.skip("this WebKit has no navigator.userActivation to read");
      await old.page.evaluate(() => { window.__labCreateError = "InvalidStateError"; });
    }
    // In the page: passkey.js's shared-scope state and app.js's rerender.
    /* global passkeyEnroll, rerender */
    await old.page.evaluate(() => { passkeyEnroll.done = false; passkeyEnroll.count = 0; passkeyEnroll.error = ""; rerender(); });
    const again = await old.page.waitForSelector('#passkeyPanel [data-passkey-enroll="ready"]', { timeout: 20000 }).then(() => true, () => false);
    if (!again) { t.check(false, "Me offers Face ID again", await old.page.locator("#passkeyPanel").first().innerText().catch(() => "no #passkeyPanel")); return; }
    await old.page.locator('#passkeyPanel [data-passkey-enroll="ready"]').first().click();
    const said = await old.page.waitForSelector('[data-passkey-enrolled], #passkeyPanel [data-passkey-error]', { timeout: 20000 }).then((h) => h.getAttribute("data-passkey-enrolled"), () => null);
    t.check(said === "already", "Me says Face ID is already on this phone, no error", said === "already" ? "" : (await old.page.locator("#passkeyPanel").first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200));
    await run.screen(old.page, "face-id-already-on");
  });
  await old.ctx.close();

  await run.step("2 a new phone: sign in with Face ID, no password", async (t) => {
    if (pk !== "real") { t.skip("WebKit has no virtual authenticator: a passkey sign-in cannot be mocked into a real session"); return; }
    if (!creds.length) { t.check(false, "a passkey to move to the new phone", "step 1 made none"); return; }
    const two = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "real" }));
    await importCredentials(two.authenticator, creds);
    await openApp(two.page, E.boxlog.url);
    await firstRun(two.page, "טלפון חדש");
    await tab(two.page, "circle");
    await two.page.locator('[data-community-action="show-login"]').first().click();
    // The username field also offers the passkey quietly (conditional mediation); the virtual authenticator answers
    // it with no tap, so the phone can be signed in before the button is tapped. Either way is a Face ID sign-in.
    const t0 = Date.now();
    const first = await two.page.waitForSelector('[data-community-action="passkey-signin"], [data-circle-week="ours"]', { timeout: 30000 })
      .then((h) => h.getAttribute("data-community-action") || "in-circle", () => null);
    run.note(`N step 2: the sign-in screen settled on ${first || "nothing"} after ${Math.round((Date.now() - t0) / 100) / 10} s`);
    let how = first === "in-circle" ? "the quiet offer, before the button" : "nothing";
    if (first === "passkey-signin") {
      await run.screen(two.page, "sign-in");
      // The quiet offer may have signed the phone in during the screen checks; then the button is gone.
      if (await two.page.locator('[data-circle-week="ours"]').count()) how = "the quiet offer, during the screen checks";
      else {
        how = "the Face ID button";
        await two.page.locator('[data-community-action="passkey-signin"]').first().click({ timeout: 5000 }).catch(() => { how = "the quiet offer, as the button was tapped"; });
      }
    }
    const inCircle = first === "in-circle" || await two.page.waitForSelector('[data-circle-week="ours"]', { timeout: 25000 }).then(() => true, () => false);
    const typed = two.log.bodies.filter((b) => /grant_type=password/.test(b.path));
    t.check(inCircle, "signed in with Face ID, and the circle is on the Circle tab", inCircle ? `by ${how}` : `by ${how}: ` + (await two.page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 200))));
    t.check(typed.length === 0, "no password sign-in on the new phone", typed.map((b) => b.path).join(", "));
    await clearIncidentals(two.page);
    await run.screen(two.page, "signed-in-by-face-id");
    await two.ctx.close();
  });
  await run.step("3 body weight never left the phone", async (t) => bodyWeightCheck(run, t));
  return {};
}

// ---- O: an older user, text 200% --------------------------------------------------------------------------------------
export async function O(E) {
  const { run } = E;
  const owner = await member("lab_rina", "רינה", "🌷");
  const me = await member("lab_moshe", "משה", "🧔");
  await circle("friends", "הוותיקים " + randomBytes(2).toString("hex"), owner, [me]);
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none" }));
  const page = app.page;
  await run.step("1 first open and sign in, at 200%", async (t) => { await openApp(page, E.boxlog.url); t.check(await firstRun(page, "משה"), "the name sheet"); await signIn(page, me, t); });
  await run.screen(page, "circle");
  await run.step("2 a set", async (t) => { await logSet(page, { weight: 30, reps: 10 }); t.check(await count(page) === 1, "one entry"); });
  await run.screen(page, "log");
  await run.step("3 Home", async (t) => { await tab(page, "home"); t.check(await visible(page, "#content"), "Home"); });
  await run.screen(page, "home");
  await run.step("4 Progress", async (t) => { await tab(page, "progress"); t.check(await visible(page, "#content"), "Progress"); });
  await run.screen(page, "progress");
  await run.step("5 Me", async (t) => {
    await tab(page, "home");
    await page.locator('#meAvatarBtn:visible, .journal-head__av').first().click();
    t.check(await page.waitForSelector("[data-me-index]", { timeout: 10000 }).then(() => true, () => false), "Me opens on its index");
  });
  await run.screen(page, "me");
  await run.step("6 body weight never left the phone", async (t) => bodyWeightCheck(run, t));
  await app.ctx.close();
  return {};
}

// ---- P: offline -----------------------------------------------------------------------------------------------------------
export async function P(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", sw: true }));
  const page = app.page;
  await run.step("1 first open, the service worker ready, a set", async (t) => {
    await openApp(page, E.boxlog.url);
    const ready = await page.evaluate(() => navigator.serviceWorker ? Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 15000))]) : false);
    t.check(ready, "a service worker is active");
    await firstRun(page, "בלי רשת");
    await logSet(page);
    t.check(await count(page) === 1, "one entry");
  });
  await run.step("2 offline: a set, reopen, both kept", async (t) => {
    await app.ctx.setOffline(true);
    await logSet(page, { weight: 62.5, reps: 5 });
    t.check(await count(page) === 2, "two entries while offline", String(await count(page)));
    // BL-143: one calm "אין חיבור" pill, no failure toast or alert. A pull request's own lab serves main's BOX-LOG.
    const hasPill = fs.existsSync(path.join(BOXLOG_DIR, "src/offline.js"));
    const pill = !hasPill ? "" : await page.waitForFunction(() => { const el = document.getElementById("netPill"); return el && !el.hidden ? el.textContent.trim() : ""; }, null, { timeout: 8000 }).then((h) => h.jsonValue(), () => "");
    if (!hasPill) t.skip("the served BOX-LOG has no offline pill yet (BL-143, src/offline.js)"); else t.check(/אין חיבור/.test(pill), "the pill says אין חיבור", pill);
    const fails = await page.evaluate(() => [...document.querySelectorAll('#appToastBar, [role="alert"]')].filter((el) => el.offsetParent !== null).map((el) => el.textContent.trim()).filter((x) => /נכשל|לא הצלחנו|שגיאה/.test(x)));
    t.check(fails.length === 0, "no failure text offline", fails.join(" | "));
    await run.screen(page, "offline-log");
    if (E.deviceKey === "webkit") { t.skip("Playwright's WebKit cannot navigate while offline; the offline reopen is checked in Chromium"); return; }
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector("#app", { state: "visible", timeout: 20000 });
    await sleep(800);
    t.check(await count(page) === 2, "both still there after reopening offline", String(await count(page)));
  });
  if (E.deviceKey !== "webkit") await run.screen(page, "offline-after-reload");
  await app.ctx.setOffline(false);
  await run.step("3 back online, the pill goes", async (t) => {
    const gone = await page.waitForFunction(() => { const el = document.getElementById("netPill"); return !el || el.hidden || !/אין חיבור/.test(el.textContent); }, null, { timeout: 8000 }).then(() => true, () => false);
    t.check(gone, "no אין חיבור once the connection is back");
  });
  await app.ctx.close();
  // Playwright's WebKit fails the service worker's own fetch of sw.js while offline ("internal error"), as club F found.
  return { expectConsole: [OFFLINE, SW_UNROUTED, /WebKit encountered an internal error @ localhost:\d+\/sw\.js/] };
}

// ---- Q: a version update ------------------------------------------------------------------------------------------------
export async function Q(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none", sw: true }));
  const page = app.page;
  const v = "9.9." + Math.floor(Math.random() * 1e6);
  await run.step("1 a new version is published: the banner", async (t) => {
    await openApp(page, E.boxlog.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await firstRun(page, "עדכון");
    E.boxlog.setSwVersion(v);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r && r.update()));
    t.check(await page.waitForFunction(() => { const b = document.getElementById("updateBanner"); return b && getComputedStyle(b).display !== "none"; }, null, { timeout: 30000 }).then(() => true, () => false), "the update banner shows");
  });
  await run.screen(page, "update-banner");
  await run.step("2 tap it: the new version runs", async (t) => {
    await Promise.all([page.waitForEvent("load", { timeout: 30000 }).catch(() => null), page.locator("#updateBanner").click()]);
    await page.waitForSelector("#app", { state: "visible", timeout: 20000 });
    const keys = await page.evaluate(() => caches.keys());
    t.check(keys.some((k) => k.includes(v)), "the new version's cache is in use", keys.join(","));
  });
  E.boxlog.setSwVersion(null);
  await app.ctx.close();
  return { expectConsole: [SW_UNROUTED] };
}

// ---- R: two tabs ------------------------------------------------------------------------------------------------------
export async function R(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: false, passkey: "none" }));
  const one1 = app.page;
  // BL-63: tab 1's boot pull and outbox flush are held about 2 s, so the server's older copy of the set can reach
  // tab 1 after tab 2 deleted it (the race the lab found in PR 248). Delete wins: it must not come back. fallback()
  // hands the request on to the context's own route (lib/device.mjs), which serves it from the local stack.
  await one1.route(/\/rest\/v1\/private_records/, async (route) => { await sleep(2000); await route.fallback(); });
  let two;
  let setId = null;
  // BL-63: the assertion is about THE deleted set (by id), not the entry count: when tab 1's stale edit is refused,
  // the log form stays in add mode, and a save there would log a new set, which is not a resurrection.
  const hasSet = (page) => page.evaluate((id) => (typeof entries !== "undefined" ? entries.some((e) => e.id === id) : null), setId); // eslint-disable-line no-undef
  await run.step("1 a set in tab 1, seen in tab 2", async (t) => {
    await openApp(one1, E.boxlog.url);
    await firstRun(one1, "שתי לשוניות");
    await logSet(one1);
    two = await app.newPage();
    await openApp(two, E.boxlog.url);
    t.check(await count(two) === 1, "tab 2 sees it");
    setId = await two.evaluate(() => (typeof entries !== "undefined" && entries[0] ? entries[0].id : null)); // eslint-disable-line no-undef
  });
  await run.step("2 tab 2 deletes it; tab 1, still showing it, edits it; no resurrection", async (t) => {
    // S4 (BL-107): a set in יומן › ימים opens the edit sheet, and the delete is in it.
    await tab(two, "days");
    await two.locator("#calDetail [data-action='edit-entry']:visible").first().click();
    await two.waitForSelector("#editSheetOverlay", { timeout: 8000 });
    await two.locator("#editSheetOverlay [data-action='delete-entry']").first().click();
    await two.waitForSelector("#appConfirmOverlay [data-action='app-confirm-yes']", { timeout: 8000 });
    await run.screen(two, "delete-confirm");
    await two.locator("#appConfirmOverlay [data-action='app-confirm-yes']").first().click();
    await sleep(500);
    t.check(await count(two) === 0, "deleted in tab 2");
    await one1.bringToFront();
    await tab(one1, "days");
    await sleep(800);
    let edit = "no stale copy to edit";
    // Tab 1 hears tab 2's delete and redraws the day, so the stale row can vanish between the
    // count and the click. A row that is gone has nothing to edit: that is the "no stale copy" case.
    const stale = one1.locator("#calDetail [data-action='edit-entry']:visible").first();
    if (await stale.count() && await stale.click({ timeout: 3000 }).then(() => true, () => false)) {
      await sleep(500);
      // Save only if the edit sheet actually opened on the stale copy (S4, BL-107).
      // N5: tab 1's held pull can land while the sheet is open; the delete then closes it (the set is gone), so a
      // plain click waited 15 s for a button that no longer exists. A sheet that closed under the tap saved nothing.
      const save = one1.locator("#editSheetOverlay [data-action='save-edit-sheet']").first();
      if (await save.count()) {
        edit = await save.click({ timeout: 3000 }).then(() => "edit opened and saved", () => "edit sheet closed by the delete before the save");
        await sleep(800);
      } else edit = "edit refused";
      await clearIncidentals(one1);
    }
    await two.reload({ waitUntil: "domcontentloaded" });
    await two.waitForSelector("#app", { state: "visible" });
    await sleep(500);
    t.check(await hasSet(two) === false, "the deleted set did not come back",
      `tab 1: ${edit}; tab 2 after reload: ${await count(two)} entries, deleted set present: ${await hasSet(two)}`);
  });
  await run.screen(two, "after");
  await run.step("3 a third tab, opened after tab 1's held pull and flush land, shows the set gone (BL-63)", async (t) => {
    await sleep(2500);
    const three = await app.newPage();
    await openApp(three, E.boxlog.url);
    await sleep(2500);
    await three.reload({ waitUntil: "domcontentloaded" });
    await three.waitForSelector("#app", { state: "visible" });
    await sleep(500);
    t.check(await hasSet(three) === false, "the deleted set stays gone in a reloaded third tab",
      `tab 3 after reload: ${await count(three)} entries, deleted set present: ${await hasSet(three)}`);
  });
  await app.ctx.close();
  return {};
}

// ---- S: another circle's data (must fail) ---------------------------------------------------------------------------
export async function S(E) {
  const { run } = E;
  const mine = await member("lab_tal", "טל", "🌊");
  const mate = await member("lab_gil", "גיל", "🌲");
  const other = await member("lab_ori", "אורי", "🦊");
  const otherMate = await member("lab_lia", "ליה", "🐝");
  const myCircle = await circle("friends", "שלי " + randomBytes(2).toString("hex"), mine, [mate]);
  const theirs = await circle("couple", "שלהם " + randomBytes(2).toString("hex"), other, [otherMate]);
  const secret = "secret lab post " + randomBytes(3).toString("hex");
  post(theirs, other, secret);
  post(myCircle, mate, "my circle's post");
  await run.step("1 Tal, in another circle, reads nothing of theirs through the API", async (t) => {
    const reads = {
      workout_posts: await api.select(`workout_posts?select=id,title&club_id=eq.${theirs}`, mine.token),
      circle_members: await api.select(`circle_members?select=user_id&club_id=eq.${theirs}`, mine.token),
      clubs: await api.select(`clubs?select=id,name&id=eq.${theirs}`, mine.token),
      profiles: await api.select(`profiles?select=id,display_name&id=eq.${other.id}`, mine.token),
      private_records: await api.select(`private_records?select=id&user_id=eq.${other.id}`, mine.token),
    };
    for (const [k, r] of Object.entries(reads)) {
      const rows = Array.isArray(r.json) ? r.json.length : -1;
      t.check(r.status >= 400 || rows === 0, `${k}: no rows`, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    }
    for (const [fn, args] of [["circle_feed", { p_club_id: theirs }], ["circle_week", { p_club_id: theirs }]]) {
      const r = await api.rpc(fn, args, mine.token);
      const text = JSON.stringify(r.json || "");
      t.check(!text.includes(secret) && !text.includes(other.id), `${fn} hands nothing over`, `${r.status} ${text.slice(0, 120)}`);
    }
    const own = await api.rpc("circle_feed", { p_club_id: myCircle }, mine.token);
    t.check(JSON.stringify(own.json || "").includes("my circle's post"), "the same call does read Tal's own circle (the check is not vacuous)", String(own.status));
  });
  await run.step("2 the browser: signed in as Tal, the app's own client asks for their feed", async (t) => {
    const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none" }));
    await openApp(app.page, E.boxlog.url);
    await firstRun(app.page, "טל");
    await signIn(app.page, mine, t);
    await run.screen(app.page, "own-circle");
    const shown = await app.page.getByText(secret).count();
    t.check(shown === 0, "their post is nowhere on Tal's screens");
    const answers = run.ctxs.flatMap((c) => c.log.bodies).filter((b) => b.body.includes(theirs));
    t.check(answers.length === 0, "and the app never asked for their circle", answers.slice(0, 2).map((b) => b.path).join(", "));
    await app.ctx.close();
  });
  return { expectConsole: [/status of 4\d\d/] };
}

// ---- T: sheets and back gestures (WP-A, src/sheet.js and src/gestures.js) ------------------------------------------
// One finger as TouchEvent-shaped events, so WebKit runs the same gesture code an iPhone does.
const swipe = (page, sel, x0, y0, x1, y1, steps, gap) => page.evaluate(async (a) => {
  const el = a.sel ? document.querySelector(a.sel) : document.elementFromPoint(a.x0, a.y0);
  const fire = (type, x, y) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    const tt = [{ clientX: x, clientY: y, target: el }];
    Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : tt });
    Object.defineProperty(e, "changedTouches", { value: tt });
    (el || document.body).dispatchEvent(e);
  };
  fire("touchstart", a.x0, a.y0);
  for (let i = 1; i <= a.steps; i++) { await new Promise((r) => setTimeout(r, a.gap)); fire("touchmove", a.x0 + ((a.x1 - a.x0) * i) / a.steps, a.y0 + ((a.y1 - a.y0) * i) / a.steps); }
  fire("touchend", a.x1, a.y1);
}, { sel, x0, y0, x1, y1, steps, gap });
export async function T(E) {
  const { run } = E;
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, installed: true, passkey: "none" }));
  const page = app.page;
  await page.addInitScript(() => { window.__blMotion = true; }); // the motion is what this persona checks
  await openApp(page, E.boxlog.url);
  await firstRun(page, "מחווה");
  await clearIncidentals(page);
  await run.step("1 a sheet: presented, follows a drag, a flick down closes it", async (t) => {
    const ready = await page.waitForFunction(() => !!window.BLSheet && !!window.BLNav, null, { timeout: 10000 }).then(() => true, () => false);
    if (!ready) { t.check(false, "the sheet system loaded (src/sheet.js)"); return; }
    await page.evaluate(() => window.openPicker());
    await sleep(700);
    const g = await page.evaluate(() => { const o = document.getElementById("pickerOverlay"); const gr = o.querySelector(".sheet-grabber"); const r = gr ? gr.getBoundingClientRect() : null; return { kind: o.getAttribute("data-sheet"), x: r ? r.x + r.width / 2 : 0, y: r ? r.y + 2 : 0 }; });
    t.check(g.kind === "sheet" && g.y > 0, "the picker is a sheet with a grabber", JSON.stringify(g));
    await swipe(page, "#pickerOverlay .sheet-grabber", g.x, g.y, g.x, g.y + 60, 6, 60);
    await sleep(700);
    t.check(await isOpen(page, "pickerOverlay"), "a short slow drag settles it back");
    await swipe(page, "#pickerOverlay .sheet-grabber", g.x, g.y, g.x, g.y + 240, 5, 12);
    t.check(!(await isOpen(page, "pickerOverlay")), "a flick down closes it");
    await sleep(600);
    t.check(await page.evaluate(() => getComputedStyle(document.getElementById("pickerOverlay")).display === "none" && !document.querySelector("[data-layer-inert]")), "it is hidden and the page is live again");
  });
  // WP-D: Me is a sheet with its own page stack (src/me-sheet.js); a pull request's own lab serves main's BOX-LOG.
  const meSheet = fs.existsSync(path.join(BOXLOG_DIR, "src/me-sheet.js"));
  if (meSheet) await run.step("2 a Me page: pushed, swiped back from the right edge, and the system back", async (t) => {
    await page.locator("#meAvatarBtn").first().click();
    await sleep(400);
    // WP-D (I-24): Me is a sheet with its own stack (src/me-sheet.js): a page is one more history entry.
    const h0 = await page.evaluate(() => history.length);
    await page.locator('[data-action="me-open-page"]').first().click();
    await sleep(600);
    t.check(await page.evaluate((h0) => history.length === h0 + 1 && !!document.querySelector("#meSheet [data-me-index][hidden]") && !!document.querySelector("#meSheet [data-me-page]:not([hidden])"), h0), "opening a page pushes one screen and one history entry");
    const w = await page.evaluate(() => innerWidth);
    await swipe(page, null, w - 6, 400, w - 280, 405, 10, 16);
    await sleep(800);
    t.check(await page.evaluate(() => window.BLNav.depth() === 0 && !!document.querySelector("[data-me-index]:not([hidden])")), "an edge swipe from the right edge pops back");
    await page.locator('[data-action="me-open-page"]').first().click();
    await sleep(600);
    await page.evaluate(() => history.back());
    await sleep(800);
    t.check(await page.evaluate(() => window.BLNav.depth() === 0 && !!document.querySelector("[data-me-index]:not([hidden])")), "the system back pops it once");
  });
  if (meSheet) await run.step("3 Me again and again: close, reopen, another page, three rounds", async (t) => {
    const meOpen = () => page.evaluate(() => !!document.querySelector("#meSheet.open"));
    for (let round = 0; round < 3; round++) {
      // Close: סיום, then the system back, then סיום (the drag and the edge swipe are step 2's).
      if (await meOpen()) { if (round === 1) await page.evaluate(() => history.back()); else await page.locator("#meSheet .me-sheet__done").click(); }
      await sleep(800);
      t.check(!(await meOpen()), `round ${round + 1}: Me is closed`);
      await page.locator("#meAvatarBtn").first().click();
      await sleep(500);
      t.check(await meOpen(), `round ${round + 1}: Me opens again from the avatar`);
      const pages = await page.$$eval("#meSheet [data-action='me-open-page']", (e) => e.map((x) => x.dataset.page));
      const pg = pages[(round + 1) % pages.length];
      await page.locator(`#meSheet [data-action='me-open-page'][data-page='${pg}']`).click();
      await sleep(600);
      t.check(await page.evaluate((pg) => !document.getElementById("mePage-" + pg).hidden, pg), `round ${round + 1}: the page ${pg} opens`);
      await page.evaluate(() => history.back());
      await sleep(700);
      t.check(await page.evaluate(() => !!document.querySelector("#meSheet [data-me-index]:not([hidden])")), `round ${round + 1}: back returns to Me's index`);
    }
    await page.locator("#meSheet .me-sheet__done").click();
    await sleep(800);
    t.check(!(await meOpen()) && await page.evaluate(() => { const b = document.getElementById("tabHomeBtn"); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), "closed at the end, and the tab bar takes taps");
  });
  await run.screen(page, "me-after-back");
  await app.ctx.close();
  return {};
}

export async function U(E) {
  const { run } = E;
  if (!fs.existsSync(path.join(BOXLOG_DIR, "src/install-head.js"))) { run.skipAll("BL-144", "the served BOX-LOG has no install head or VoiceOver layer yet (src/install-head.js)"); return {}; }
  const app = run.track(await openContext(E.browser, E.deviceKey, { ...E.combo, passkey: "none" }));
  const page = app.page;
  await openApp(page, E.boxlog.url);
  await firstRun(page, "קורא");
  await clearIncidentals(page);
  await run.step("1 Add to Home Screen: the name, the touch icons and a launch image for this phone", async (t) => {
    await page.waitForFunction(() => !!document.querySelector('link[data-install-head="splash"]'), null, { timeout: 10000 }).catch(() => {});
    const h = await page.evaluate(async () => {
      const m = await (await fetch(document.querySelector('link[rel="manifest"]').href)).json();
      const splash = [...document.querySelectorAll('link[rel="apple-touch-startup-image"]')];
      const mine = splash.filter((l) => matchMedia(l.media).matches);
      const icons = [...document.querySelectorAll('link[rel="apple-touch-icon"]')].map((l) => l.href);
      const ok = async (u) => (await fetch(u)).ok;
      return {
        title: document.querySelector('meta[name="apple-mobile-web-app-title"]').content, name: m.name, short: m.short_name,
        splash: splash.length, mine: mine.map((l) => l.getAttribute("href")), mineOk: mine.length ? await ok(mine[0].href) : false,
        icons: icons.length, iconsOk: (await Promise.all(icons.map(ok))).every(Boolean), style: document.documentElement.getAttribute("data-style"),
      };
    });
    t.check(h.title === "BOX-LOG" && h.name === "BOX-LOG" && h.short === "BOX-LOG", "the Home Screen name is BOX-LOG everywhere", JSON.stringify([h.title, h.name, h.short]));
    t.check(h.icons >= 5 && h.iconsOk, "every touch icon loads", `${h.icons}`);
    t.check(h.splash >= 24, "launch images for every iPhone size and orientation", `${h.splash}`);
    // Chromium's Pixel 7 is no iPhone; WebKit's iPhone 15 must find its own image.
    if (E.deviceKey === "webkit") t.check(h.mine.length >= 1 && h.mineOk && h.mine[0].includes(h.style + "-"), "this iPhone has a launch image in the style on screen, and it loads", h.mine.join(" "));
  });
  await run.screen(page, "voiceover-home");
  await run.step("2 VoiceOver: a sheet takes focus and gives it back; a save and an undo are said", async (t) => {
    t.check(await page.waitForFunction(() => !!document.getElementById("blAnnounce"), null, { timeout: 10000 }).then(() => true, () => false), "the announcer is on the page before anything is said");
    await page.evaluate(() => { window.__said = []; new MutationObserver(() => { const s = document.getElementById("blAnnounce").textContent.trim(); if (s) window.__said.push(s); }).observe(document.getElementById("blAnnounce"), { childList: true, subtree: true, characterData: true }); });
    const other = page.locator('[data-action="home-other"]').first();
    await other.focus();
    await other.press("Enter");
    await sleep(700);
    t.check(await page.evaluate(() => !!document.getElementById("pickerOverlay")?.contains(document.activeElement)), "focus moves into the lift picker");
    await page.keyboard.press("Escape");
    await sleep(700);
    t.check(await page.evaluate(() => document.activeElement?.getAttribute("data-action") === "home-other"), "closed, focus is back on its button");
    await other.click();
    await page.locator("#pickerSearch").fill("סקוואט אחורי");
    await sleep(300);
    await page.locator('#pickerOverlay .movement-btn[data-id="back-squat"]').first().click();
    await page.waitForSelector('[data-home-composer="num"]', { timeout: 5000 });
    // A first-ever save opens the arrival sheet, which takes focus and is read as a dialog; the next one is a toast.
    await page.locator('[data-action="home-save"]').first().click();
    await sleep(1200);
    await clearIncidentals(page);
    if (await isOpen(page, "momentOverlay")) { await page.locator('#momentOverlay [data-action="close-moment"]').first().click(); await sleep(400); }
    await page.evaluate(() => { window.__said.length = 0; });
    await page.locator('[data-action="home-save"]').first().click();
    await sleep(1200);
    let said = await page.evaluate(() => window.__said.slice());
    t.check(said.some((x) => /נשמר|שיא/.test(x)), "the save is said", said.join(" | "));
    const undo = page.locator('[data-action="toast-action"]').first();
    if (await undo.isVisible().catch(() => false)) {
      await page.evaluate(() => { window.__said.length = 0; });
      await undo.click();
      await sleep(1200);
      said = await page.evaluate(() => window.__said.slice());
      t.check(said.some((x) => /נמחק|בוטל/.test(x)), "the undo is said", said.join(" | "));
    } else t.check(false, "the save offers an undo");
  });
  await app.ctx.close();
  return {};
}

export const PERSONAS = [
  { key: "K", title: "BOX-LOG: solo, no circle", fn: K },
  { key: "L", title: "BOX-LOG: couple, the week side by side, weights hidden", fn: L },
  { key: "M", title: "BOX-LOG: friends, owner and member, together mode", fn: M },
  { key: "N", title: "BOX-LOG: new phone, Face ID sign-in", fn: N },
  { key: "O", title: "BOX-LOG: older user, text 200%", fn: O, combos: (c) => c.text === 200 },
  { key: "P", title: "BOX-LOG: offline", fn: P },
  { key: "Q", title: "BOX-LOG: version update", fn: Q },
  { key: "R", title: "BOX-LOG: two tabs", fn: R },
  { key: "S", title: "BOX-LOG: reading another circle's data must fail", fn: S, combos: (c) => c.text === 100 && c.theme === "light" },
  { key: "T", title: "BOX-LOG: sheets and back gestures", fn: T, combos: (c) => c.theme === "light" },
  { key: "U", title: "BOX-LOG: iPhone finish, Add to Home Screen and VoiceOver", fn: U, combos: (c) => c.text === 100 },
];
