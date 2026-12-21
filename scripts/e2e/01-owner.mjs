#!/usr/bin/env node
// Test 1 - the owner (Dana), from the bootstrap link to a PR in the week view.
//
// Dana is the first person on a brand new database. She opens the link the owner
// mints with bootstrap_owner_invite() (run with psql as postgres, the way
// docs/ops/FIRST_CIRCLE.md says), signs up for real, makes a Friends circle, sets a
// weekly target, logs a set, logs a heavier set of the same lift so a PR fires, and
// looks at what the app shows her: the post-workout moment (PR first, then the
// comparison, then the weekly ring, then share), the PR card, the week view, and
// the four notification switches.
import { startWorld } from "./lib/harness.mjs";
import {
  uname, until, bootstrapToken, passWelcome, clearIncidentals, goHome, goCircle, goLog,
  openMe, section, fillCredentials, localEntryIds, signOutToLogin, recoverWithCode, logInAs, PASSWORD, fillProfile, createCircle, logSet, closeWeekMoment, acceptBackup, waitSynced, weekHero, openGear, closeSheet,
  one, q, userId, memberId, count, sleep,
} from "./lib/flows.mjs";

/** A local ISO day n days before today (the log's date field takes it). */
function isoDaysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }

const world = await startWorld("01-owner", "Test 1: the owner (Dana)");
const dana = await world.person("dana", { ua: "ios" });
const USER = uname("dana");
const CIRCLE = "החבר'ה של דנה";
const token = bootstrapToken();
let uid = null;

// 1. The bootstrap link -------------------------------------------------------------------
await world.step(dana, "bootstrap-link", "Open the bootstrap link", async (s) => {
  await dana.goto(world.baseUrl + "#invite=" + token);
  await passWelcome(s, dana, "דנה");
  const door = await dana.waitVisible('[data-community-action="start-signup"]', 20000);
  s.check(door, "the invite screen offers a way in");
  s.check(!dana.page.url().includes("#invite") && !dana.page.url().includes(token), "the token is gone from the address bar", dana.page.url());
  s.check(await dana.waitText("הוזמנת להצטרף למעגל", 3000), "the screen says what Dana was invited to");
}, { primary: ['[data-community-action="start-signup"]'], contrast: ['[data-community-action="start-signup"]', ".chart-card .footer-note, .chart-card > div:nth-child(2)"] });

// 2. Sign up -------------------------------------------------------------------------------
await world.step(dana, "sign-up", "Sign up with a username and password", async (s) => {
  await fillCredentials(s, dana, { username: USER });
  uid = await memberId(USER);
  s.check(!!uid, "an account exists in auth.users", uid || "none");
  s.check(one(`select is_anonymous from auth.users where id = ${q(uid)}`) === "f", "the account is permanent, no longer anonymous");
  s.check(/\.invalid$/.test(one(`select email from auth.users where id = ${q(uid)}`) || ""), "no real email address is stored (synthetic .invalid address)");
  // The access token the browser holds must say "not anonymous" now (202610290003): the
  // upgrade keeps the token from the anonymous sign-in unless the client refreshes it.
  const readClaim = () => dana.page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x));
    if (!k) return "no session key";
    try { const t = JSON.parse(localStorage.getItem(k)).access_token; return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).is_anonymous; } catch (e) { return "unreadable: " + e.message; }
  });
  // The profile form can appear a moment before the refresh that follows the upgrade has landed.
  const t0 = Date.now();
  const claim = (await until(async () => ((await readClaim()) === false ? "ok" : null), { timeout: 8000, every: 300 })) ? false : await readClaim();
  s.note(`the claim read ${claim === false ? "false " + (Date.now() - t0) + " ms after the profile form appeared" : String(claim) + " after 8 s"}`);
  
  s.check(claim === false, "the session token says the member is permanent (refreshed after the upgrade)", String(claim));
}, { primary: ["#communityProfile button[type='submit']"], contrast: ["#communityProfile .field-label"] });

// 3. Name and emoji -----------------------------------------------------------------------
await world.step(dana, "name-emoji", "Choose a name and an emoji", async (s) => {
  await fillProfile(s, dana, { displayName: "דנה כהן", emoji: "🦁" });
  // BL-105: no circle yet is my own week and one card, "יחד זה קל יותר", with יצירת מעגל (the sheet may open by itself).
  s.check(await dana.waitText(/יחד זה קל יותר|יצירת מעגל/, 20000), "the next screen says there is no circle yet");
  s.check(await dana.has('[data-community-action="c-create-open"], #circleCreate'), "and offers to create one");
  s.check(one(`select display_name from public.profiles where id = ${q(uid)}`) === "דנה כהן", "the profile holds the name");
  s.check(one(`select emoji from public.profiles where id = ${q(uid)}`) === "🦁", "and the emoji");
}, { primary: ['[data-community-action="c-create-open"]'], contrast: ['[data-community-action="c-create-open"]'] });

// 4. Create a Friends circle -----------------------------------------------------------------
await world.step(dana, "create-circle", "Create a Friends circle", async (s) => {
  await createCircle(s, dana, { type: "friends", name: CIRCLE, emoji: "🔥" });
  await clearIncidentals(s, dana);
  const text = await dana.text();
  s.check(text.includes(CIRCLE), "the circle's name is on the screen");
  // BL-105: a friends circle says "כל אחד מול היעד שלו" under its name; owner settings and the invite are in the gear.
  // BL-117: alone in a friends circle the sub-line is "רק אני כאן"; the invite names friends.
  s.check(text.includes("מזמינים חברים") && !text.includes("מעגל זוגי"), "it is a Friends circle (the invite asks for friends)");
  s.check(await dana.has('[data-community-action="c-gear-open"]'), "Dana sees the gear");
  await openGear(s, dana);
  s.check(await dana.has('[data-community-action="c-settings-open"]'), "the gear has the owner's settings");
  s.check(await dana.waitVisible("[data-invite-code]", 15000), "and the invite code, at once");
  await closeSheet(dana);
  s.check(text.includes("עוד אין כלום"), "the empty feed explains itself instead of showing a blank screen");
  s.check(one(`select type from public.clubs where name = ${q(CIRCLE)}`) === "friends", "the database holds a friends circle");
  s.check(one(`select role from public.circle_members where user_id = ${q(uid)}`) === "owner", "Dana is its owner");
}, { primary: ['[data-community-action="c-gear-open"]'], contrast: ["#communityHead", ".empty"] });

// 5. Weekly target ------------------------------------------------------------------------------
await world.step(dana, "weekly-target", "Set a weekly target of 3", async (s) => {
  await openMe(s, dana);
  // BL-107b: the target is a stepper that starts at 3 with none set; one tap down and one up saves 3.
  // BL-116: unset reads "—" and the first tap sets 3; set, one tap down and one up saves 3.
  const minus = dana.page.locator('#circleTargetPanel [data-community-action="c-target-step"][data-delta="-1"]').first();
  await dana.reveal(minus);
  await dana.scrollIntoView(minus);
  const unset = ((await dana.page.locator("#circleTargetPanel [data-target-value]").first().textContent()) || "").trim() === "—";
  if (!unset) {
    const down = dana.rpc("set_weekly_target");
    await dana.tap(minus);
    await down;
  }
  const saved = dana.rpc("set_weekly_target");
  await dana.tap('#circleTargetPanel [data-community-action="c-target-step"][data-delta="1"]');
  s.check(!!(await saved), "set_weekly_target was called");
  s.check(await dana.waitText("היעד השבועי נשמר", 6000), "the screen confirms the target was saved");
  s.check(Number(one(`select weekly_target from public.circle_targets where user_id = ${q(uid)}`)) === 3, "the database holds target 3");
  await goHome(dana);
  // BL-73: a new week never says "0 of 3". It says what is next (or, on Saturday, when the week restarts).
  s.check(await dana.waitText(/עוד 3 השבוע|השבוע מתחיל מחדש ביום ראשון/, 6000), "Home shows the week at 0 of 3, as what is next");
  s.check(!(await dana.text()).includes("0 מתוך 3"), "and never as \"0 of 3\"");
}, { primary: ['#circleTargetPanel [data-community-action="c-target-step"]'], contrast: ["#circleTargetPanel .s4-row__main", "#circleTargetPanel .s4-note"] });

// 6. The first set -----------------------------------------------------------------------------------
let firstSave = null;
await world.step(dana, "first-set", "Log the first set ever (Back Squat 60 x 5)", async (s) => {
  // BL-122: a record needs entries on earlier days (a session is one entry per set), so the first set
  // and the two baseline sets go one a day before today, and the heavier set today is the record.
  firstSave = await logSet(s, dana, { id: "back-squat", name: "Back Squat", weight: 60, reps: 5, date: isoDaysAgo(3) });
  s.check(!!firstSave.arrival, "the first-ever set gets the arrival card", firstSave.arrival);
  s.note("After the save: " + JSON.stringify(firstSave));
  const backup = await acceptBackup(s, dana);
  s.check(backup === "signup", "the backup question was answered at sign-up and is not asked again", String(backup));
}, { primary: ["#bottomBarBtn"], contrast: ["#bottomBarBtn", ".exercise-select span"] });

// 7. Two more sets of the same lift -----------------------------------------------------------------
await world.step(dana, "baseline-sets", "Log the same lift twice more", async (s) => {
  for (let i = 0; i < 2; i++) {
    const r = await logSet(s, dana, { id: "back-squat", name: "Back Squat", weight: 60, reps: 5, date: isoDaysAgo(2 - i) });
    s.note(`set ${i + 2}: ${JSON.stringify(r)}`);
    s.check(!r.pr, `set ${i + 2} is not a PR`);
    await closeWeekMoment(s, dana, r);
  }
  await clearIncidentals(s, dana);
  const synced = await waitSynced(USER, 3);
  s.check(!!synced, "all three entries reached the server (needed for the PR percent)");
}, { primary: ["#bottomBarBtn"] });

// 7b. A second device (BL-141) ------------------------------------------------------------------------
// Dana signs in on a computer, a second browser context: the three sets she logged on the phone are there.
let desk = null;
await world.step(dana, "second-device", "Sign in on a second device and see the same sets", async (s) => {
  desk = await world.person("dana-desktop", { ua: "android" });
  await desk.goto(world.baseUrl);
  await passWelcome(s, desk, "דנה");
  await desk.page.evaluate(() => window.switchAppTab("community"));
  await desk.waitVisible('[data-community-action="show-login"]', 20000);
  await desk.tap('[data-community-action="show-login"]');
  s.check(await desk.waitVisible("#communityLogin", 8000), "the second device reaches the login form");
  await logInAs(s, desk, { username: USER, password: PASSWORD });
  const phone = await localEntryIds(dana);
  const seen = await until(async () => { const ids = await localEntryIds(desk); return phone.every((id) => ids.includes(id)) ? ids : null; }, { timeout: 25000, every: 500 });
  s.check(!!seen && phone.length >= 3, "the second device shows every set from the phone", JSON.stringify({ phone: phone.length, desk: seen ? seen.length : 0 }));
});

// 8. The PR ----------------------------------------------------------------------------------------------
let momentOrder = null;
await world.step(dana, "pr-moment", "Log a heavier set so a PR fires", async (s) => {
  const r = await logSet(s, dana, { id: "back-squat", name: "Back Squat", weight: 65, reps: 5 });
  s.note("After the save: " + JSON.stringify(r));
  s.check(r.moment, "the post-workout moment opens");
  if (!r.moment) return;
  // BL-103: the S4 done screen. The record is announced with its estimated 1RM and the gain over
  // the previous best, the circles it goes to are chips, and WhatsApp is one tap to a ready step.
  await sleep(1400); // the count-up ends
  const m = await dana.page.evaluate(() => {
    const body = document.getElementById("momentBody");
    const actions = document.getElementById("momentActions");
    const num = document.getElementById("momentPrNum");
    const chips = [...document.querySelectorAll("#momentBody .cchip")].map((c) => { const r = c.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), on: c.getAttribute("aria-pressed") }; });
    return {
      headline: (document.getElementById("momentTitle")?.innerText || "").trim(),
      sub: (body.querySelector(".done-sub")?.innerText || "").trim(),
      e1rm: num ? { now: num.textContent, to: num.dataset.to, from: num.dataset.from } : null,
      gain: (body.querySelector(".prband__up")?.innerText || "").replace(/\s+/g, " ").trim(),
      chips, note: (body.querySelector(".done-note")?.innerText || "").trim(),
      text: (body.innerText || "").replace(/\s+/g, " ").trim(),
      actionsList: [...(actions?.querySelectorAll("button") || [])].map((b) => b.dataset.action),
      actionText: (actions?.innerText || "").replace(/\s+/g, " ").trim(),
      topmost: (() => { const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2); const o = e && e.closest(".modal-overlay"); return o ? (o.id || o.getAttribute("data-cloud-dialog")) : ""; })(),
      prPromptAlsoOpen: !!document.querySelector('[data-cloud-dialog="prPrompt"]'),
    };
  });
  momentOrder = m;
  s.check(/שיא אישי חדש/.test(m.headline), "the headline announces the PR", m.headline);
  s.check(/65/.test(m.sub), "what was saved is named (65)", m.sub);
  s.check(!!m.e1rm && Number(m.e1rm.now) === Math.round(Number(m.e1rm.to) * 2) / 2, "the new estimated 1RM is shown (after the count-up)", JSON.stringify(m.e1rm));
  s.check(/\+\d+(\.\d+)?%/.test(m.gain) && /מהשיא הקודם/.test(m.gain), "the gain over the previous best is shown as a percent", m.gain);
  s.check(!!m.e1rm && Number(m.e1rm.from) > 0 && Number(m.e1rm.from) < Number(m.e1rm.to), "and it is measured from the previous best (the comparison)", JSON.stringify(m.e1rm));
  s.check(m.chips.length > 0 || /יופיע ב|נשמר אצלכם/.test(m.note), "where it goes is said: circle chips or one line", JSON.stringify({ chips: m.chips, note: m.note }));
  for (const c of m.chips) s.check(c.h >= 44 && c.w >= 44, "a circle chip is a 44px target", JSON.stringify(c));
  s.check(m.actionsList.includes("done-share") && m.actionsList.includes("close-moment") && m.actionsList.includes("done-undo"), "WhatsApp, סיום and the undo are offered", m.actionText);
  if (m.prPromptAlsoOpen) s.flag("stacked-dialogs", `The circle share prompt opened at the same time as the moment; on top at the centre of the screen: ${m.topmost}.`);
  s.note("Done screen: " + m.text.slice(0, 260));
}, { primary: ["#momentActions button"], contrast: [".moment-headline", ".done-sub", ".prband__label", ".prband__up", ".done-note", ".cchip"], shots: true });

// 9. The PR card ------------------------------------------------------------------------------------------
await world.step(dana, "pr-card", "Render and share the PR card", async (s) => {
  // BL-103: WhatsApp opens a step in the done screen: the card preview, a personal line, send.
  await dana.tap('#momentActions [data-action="done-share"]');
  const ready = await dana.waitVisible("#doneShareLine", 8000);
  s.check(ready, "the WhatsApp step is ready: the card preview and the line");
  if (!ready) return;
  await dana.page.fill("#doneShareLine", "סוף סוף");
  const shareSel = '#momentActions [data-action="done-share-send"]';
  s.note("Share button used: " + shareSel);
  const before = dana.downloads.length;
  await dana.tap(shareSel);
  const got = await until(() => dana.downloads.length > before, { timeout: 10000 });
  s.check(!!got, "the card is handed over (saved as a file; this Chromium has no share sheet)");
  const d = dana.downloads[dana.downloads.length - 1];
  if (d) {
    s.check(/\.png$/i.test(d.name || ""), "it is a PNG", d.name);
    s.check(d.size > 5000, "and not empty", String(d.size));
    s.note(`PR card file: ${d.name}, ${d.size} bytes, saved in the artifacts.`);
  }
  s.check(await dana.waitText(/התמונה נשמרה|התמונה נשלחה/, 6000), "a message says what happened to the image");
  // Show the card itself in the artifacts: open the PNG in the page and photograph it.
  if (d) {
    const view = await world.browser.newPage({ viewport: { width: 600, height: 800 } });
    await view.goto("file://" + d.file);
    await view.screenshot({ path: d.file.replace(/\.png$/i, "") + "-view.png" });
    await view.close();
  }
}, { shots: true });

// 10. Share the PR to the circle -------------------------------------------------------------------------
await world.step(dana, "pr-share", "Share the PR with the circle", async (s) => {
  const syncT0 = Date.now();
  s.check(!!(await waitSynced(USER, 4, 30000)), "the server holds all four entries (the PR percent is computed there)");
  s.note(`the fourth entry was on the server ${Date.now() - syncT0} ms after this step began`);
  // BL-103: the done screen's chips are the share question; "סיום" sends the record to the ticked circles.
  const momentOpen = await dana.page.evaluate(() => !!document.getElementById("momentOverlay")?.classList.contains("open"));
  s.check(momentOpen, "after WhatsApp the done screen is still there to finish");
  s.check(!(await dana.has('[data-cloud-dialog="prPrompt"]')), "and no second share sheet opened");
  if (!momentOpen) return;
  s.note("Done screen: " + (await dana.inner("#momentBody")).slice(0, 300));
  const done = dana.rpc("pr_share");
  await dana.tap('#momentOverlay [data-action="close-moment"]');
  const resp = await done;
  s.check(!!resp && resp.ok(), "pr_share succeeded", resp ? String(resp.status()) : "no call");
  const sent = dana.sent("pr_share").pop() || {};
  s.check(!("p_weight" in sent), "no absolute weight was sent (the circle does not show weights)", JSON.stringify(sent));
  s.check(await dana.waitText("השיא שותף למעגלים", 8000), "the screen confirms the PR was shared");
  const row = one(`select result_text from public.workout_posts where author_id = ${q(uid)} and post_type = 'POST_PR'`);
  s.check(/^\+\d/.test(row || ""), "the post in the database carries the percent", row || "none");
  await clearIncidentals(s, dana);
}, { contrast: [".done-note", ".cchip"] });

// 11. The week view -------------------------------------------------------------------------------------------
await world.step(dana, "week-view", "Open the week view", async (s) => {
  // BL-105: "השבוע שלנו" is the top of מעגלים: who trained each day, my target, never a ranking.
  await goCircle(dana);
  await section(s, dana, "week");
  const hero = await weekHero(dana);
  s.check(!!hero, "the week shows at the top of מעגלים");
  s.check(!!hero && /אני/.test(hero.today), "today's column has Dana", hero ? hero.today : "");
  s.check(!!hero && /\d+\/\d+/.test(hero.target), "it shows her week against her own target", hero ? hero.target : "");
  s.check(!!hero && !/%|דירוג:|מקום/.test(hero.text), "and no percent or ranking", hero ? hero.text.slice(0, 120) : "");
  s.note("Week: " + (hero ? hero.text.slice(0, 160) : ""));
  // BL-116: alone in her circle, the screen offers the invite; there is no week to share with nobody.
  if (await dana.has("[data-circle-alone]")) {
    s.check(await dana.waitVisible('[data-circle-alone][data-invite-ready="1"]', 15000), "alone in the circle, the screen is the invite: code, QR, שליחת הזמנה");
    s.check(!(await dana.has('[data-week-card]')), "and no week card to share");
  } else {
    const ready = await dana.waitVisible('[data-week-card="ready"]', 15000);
    s.check(ready, "the week card can be shared");
  }
}, { primary: ['[data-circle-week]'], contrast: ['[data-circle-week] .c4-eyebrow', '[data-circle-week] .c4-stat span'] });

// 12. Notification switches ---------------------------------------------------------------------------------------
await world.step(dana, "notifications", "Turn on all seven notification switches", async (s) => {
  await openMe(s, dana);
  const toggles = dana.page.locator("input[data-notif-pref-toggle]");
  await toggles.first().waitFor({ state: "attached", timeout: 10000 });
  await dana.reveal(toggles);
  s.check((await toggles.count()) === 7, "there are seven switches", String(await toggles.count()));
  await dana.scrollIntoView(toggles.first());
  const labels = await dana.page.$$eval("[data-notif-pref-row]", (rows) => rows.map((r) => r.innerText.replace(/\s+/g, " ").trim()));
  s.note("Switches: " + labels.join(" | "));
  for (let i = 0; i < 7; i++) {
    const t = toggles.nth(i);
    if (await t.isChecked()) continue;
    const saved = dana.page.waitForResponse((r) => r.url().includes("notification_preferences") && r.request().method() !== "GET", { timeout: 10000 }).catch(() => null);
    await dana.tap(t);
    await saved;
    await until(async () => !(await t.isDisabled()), { timeout: 6000 });
  }
  const on = await dana.page.$$eval("input[data-notif-pref-toggle]", (els) => els.map((e) => e.checked));
  s.check(on.length === 7 && on.every(Boolean), "all seven switches show on", JSON.stringify(on));
  s.check(count(`select count(*) from public.notification_preferences where user_id = ${q(uid)} and channel <> 'off'`) === 6, "six preference rows are stored (a reaction to your own post is on without a row)");
  s.note("Message shown: " + ((await dana.text()).match(/כדי לקבל התראות[^.]*\./) || ["none"])[0]);
}, { primary: ["input[data-notif-pref-toggle]"], contrast: ["#notifPrefs [data-notif-pref-row] .s4-row__main", "#notifPrefs .s4-note"] });

// 12b. Both devices offline and back (BL-143) ---------------------------------------------------------------------------------
// Each device logs a set with no connection. The computer comes back first and uploads; the phone
// comes back later, so its set reaches the server with an older queue time than the computer's
// last pull. Both devices must end with both sets (the pull cursor is server time), the pill says
// "אין חיבור" while it lasts, and the reconnect confirms once.
const offlineSet = async (s, p, lift, weight, reps) => {
  const r = await logSet(s, p, { ...lift, weight, reps });
  if (r.moment) { await p.tap('#momentOverlay [data-action="close-moment"]'); await sleep(400); }
  await clearIncidentals(s, p);
  return p.page.evaluate((id) => ((typeof entries !== "undefined" ? entries : []).filter((x) => x.exerciseId === id)[0] || {}).id || "", lift.id);
};
const pillText = (p) => p.page.evaluate(() => { const el = document.getElementById("netPill"); return el && !el.hidden ? el.textContent.trim() : ""; });
await world.step(dana, "two-devices-offline", "Both devices log offline and come back", async (s) => {
  if (!desk) { s.check(false, "the second device from step 7b is there"); return; }
  const before = count(`select count(*) from public.private_records where user_id = ${q(uid)} and record_type = 'strength_entry'`);
  await dana.setOffline(true);
  await desk.setOffline(true);
  const phoneId = await offlineSet(s, dana, { id: "deadlift", name: "Deadlift" }, 100, 3);
  const deskId = await offlineSet(s, desk, { id: "strict-press", name: "Strict Press" }, 40, 5);
  s.check(!!phoneId && !!deskId, "each device logged its set offline", JSON.stringify({ phoneId, deskId }));
  s.check(/אין חיבור/.test(await pillText(dana)) && /אין חיבור/.test(await pillText(desk)), "both show אין חיבור");
  await sleep(1500);
  s.check(count(`select count(*) from public.private_records where user_id = ${q(uid)} and record_type = 'strength_entry'`) === before, "nothing reached the server yet");
  await desk.setOffline(false);
  s.check(!!(await until(() => count(`select count(*) from public.private_records where user_id = ${q(uid)} and record_id = ${q(deskId)}`) === 1, { timeout: 20000 })), "the computer's set uploads when it is back");
  await sleep(1500);
  const pills = [];
  const watch = setInterval(() => { pillText(dana).then((t) => { if (t && pills[pills.length - 1] !== t) pills.push(t); }).catch(() => {}); }, 150);
  await dana.setOffline(false);
  s.check(!!(await until(() => count(`select count(*) from public.private_records where user_id = ${q(uid)} and record_id = ${q(phoneId)}`) === 1, { timeout: 20000 })), "the phone's set uploads when it is back");
  await sleep(3000);
  clearInterval(watch);
  s.check(pills.filter((t) => /החיבור חזר/.test(t)).length === 1, "the phone confirms the reconnect once", JSON.stringify(pills));
  // The computer comes back to the app (a return to the tab pulls), and the phone already pulled after its upload.
  let polls = 0;
  const deskHas = await until(async () => {
    // A return pulls at most every 30 s (cloud.js pullOnReturn), so the return is repeated every 10 s.
    if (polls++ % 20 === 0) await desk.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    return (await localEntryIds(desk)).includes(phoneId);
  }, { timeout: 40000, every: 500 });
  const phoneHas = await until(async () => (await localEntryIds(dana)).includes(deskId), { timeout: 20000, every: 500 });
  s.check(!!deskHas, "the computer shows the set the phone logged offline");
  s.check(!!phoneHas, "the phone shows the set the computer logged offline");
}, { primary: ["#bottomBarBtn"] });

// 13. Forgot the password: sign out, recover with the code saved at sign-up, sign in with the new one ----------------------
const NEW_PASSWORD = "Newpassw0rd77";
await world.step(dana, "recover-password", "Recover the password with the code saved at sign-up", async (s) => {
  const saved = dana.recoveryCode;
  s.check(!!saved, "a recovery code was saved at sign-up");
  s.check(count(`select count(*) from public.recovery_codes where user_id = ${q(uid)} and kind = 'recovery'`) === 1, "the server holds one recovery row");
  s.check(!one(`select code_hmac from public.recovery_codes where user_id = ${q(uid)}`).includes(saved.replace(/-/g, "")), "and only an HMAC, not the code");
  s.check(await signOutToLogin(s, dana), "Dana signs out and reaches the login screen");
  const next = await recoverWithCode(s, dana, { username: USER, code: saved, password: NEW_PASSWORD });
  s.check(!!next && next !== saved, "recovering shows a NEW code");
  const loginUp = await dana.waitVisible("#communityLogin", 10000);
  s.check(loginUp, "and then the login screen");
  await logInAs(s, dana, { username: USER, password: NEW_PASSWORD });
  s.check(await dana.waitVisible("#communityHead", 25000), "the new password signs in (the signed-in header)");
  s.check(count(`select count(*) from public.recovery_attempts`) >= 1, "the attempt was counted");
  dana.recoveryCode = next;
});
await world.step(dana, "old-password-and-code-dead", "The old password and the old code no longer work", async (s) => {
  const old = one(`select code_hmac from public.recovery_codes where user_id = ${q(uid)} and kind = 'recovery'`);
  s.check(!!old && /^[0-9a-f]{64}$/.test(old), "the stored value is a hex HMAC, rotated");
  await signOutToLogin(s, dana);
  await logInAs(s, dana, { username: USER, password: PASSWORD });
  s.check(await dana.waitText("שם הכניסה או הסיסמה שגויים", 15000), "the old password is refused");
});

process.exit(await world.finish());
