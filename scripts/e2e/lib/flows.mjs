// The things a person does in BOX-LOG, written once and used by all three tests.
// Every function takes the step context `s` (soft checks, notes, flags) and the
// Person it acts for. Everything goes through Person.tap / Person.type so the
// tap counts in the report are real.
import { count, one, q, userId, bootstrapToken } from "./db.mjs";

export const PASSWORD = "Abcdefgh12x";
export const uname = (base) => `${base}_${Math.random().toString(36).slice(2, 6)}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll until fn() is truthy. Returns the truthy value, or null at the timeout. */
export async function until(fn, { timeout = 15000, every = 400 } = {}) {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try { v = await fn(); } catch (e) { v = null; }
    if (v) return v;
    if (Date.now() - t0 > timeout) return null;
    await sleep(every);
  }
}

/**
 * BL-125: a member's id, read only once the server has it. Sign-up is anonymous first and the
 * username (the synthetic email) lands a moment later, and a join writes circle_members after the
 * screen has moved on, so reading the id the instant the UI settles once gave null and the next
 * query failed with "invalid input syntax for type uuid". This polls, bounded, for the id and, given
 * clubId, for the membership row too, and fails with a plain message instead of a psql error.
 */
export async function memberId(username, { clubId = null, timeout = 20000 } = {}) {
  const id = await until(() => {
    const uid = userId(username);
    if (!uid) return null;
    if (clubId && count(`select count(*) from public.circle_members where user_id = ${q(uid)} and club_id = ${q(clubId)}`) < 1) return null;
    return uid;
  }, { timeout, every: 500 });
  if (!id) throw new Error(`${username}: no account${clubId ? " in the circle" : ""} on the server after ${timeout} ms`);
  return id;
}

// BL-12b/BL-105: an invite link is the short one, #j=<code>; older links carry #invite=<64 hex>.
// Either goes back into "#invite=" (join_circle takes a code or a token).
export const tokenOf = (link) => (/#(?:invite|j)=([A-Za-z0-9]+)/.exec(link || "") || [])[1] || "";

// ---- first run and incidental sheets ------------------------------------------------

/** The app's own first-run sheet (a name for the private log). Returns true if it opened. */
export async function passWelcome(s, p, name) {
  const open = await p.page.waitForFunction(() => !!document.getElementById("welcomeOverlay")?.classList.contains("open"), null, { timeout: 4000 }).then(() => true, () => false);
  if (!open) return false;
  s.note("The first-run sheet asked for a name before the invite screen could be used.");
  await p.type("#welcomeNameInput", name);
  await p.tap("[data-action='save-user-name']");
  await p.page.waitForFunction(() => !document.getElementById("welcomeOverlay")?.classList.contains("open"), null, { timeout: 10000 });
  if (await p.page.evaluate(() => !!document.getElementById("onboardingOverlay")?.classList.contains("open"))) {
    await p.tap("[data-action='close-onboarding']");
  }
  return true;
}

/**
 * Add to Home Screen steps, the first-log card, a medal prompt: close what is in
 * the way, and say so in the step's notes (each one is something a person has to
 * get past). On an iPhone the install steps open a moment after the first circle,
 * so the first call waits for them once.
 */
export async function clearIncidentals(s, p) {
  const seen = [];
  if (!p.recover) {
    // A tap that finds something on top of its target asks for this: close what a person
    // would close (the share bar's X, a medal prompt, the install steps) and try again.
    p.recover = async (by) => {
      if (/share-bar/.test(by) && (await p.page.locator('[data-community-action="c-share-bar-close"]').first().isVisible().catch(() => false))) {
        await p.page.locator('[data-community-action="c-share-bar-close"]').first().click().catch(() => {});
        p.cnt.taps++;
        (p.s || quiet).note("Closed the share bar, which was covering the control.");
        return;
      }
      await clearIncidentals(p.s || quiet, p);
    };
  }
  if (p.ua === "ios" && !p.installWaited) {
    p.installWaited = true;
    await p.waitVisible("[data-install-steps]", 2500);
  }
  for (let i = 0; i < 4; i++) {
    if (await p.has('[data-install-steps] [data-community-action="sh-close"]')) {
      seen.push("install-steps");
      await p.tap('[data-install-steps] [data-community-action="sh-close"]');
      await p.waitHidden("[data-install-steps]", 4000);
      continue;
    }
    if (await p.has('[data-cloud-dialog="achUnlock"] [data-community-action="ach-not-now"]')) {
      seen.push("medal-prompt");
      await p.tap('[data-cloud-dialog="achUnlock"] [data-community-action="ach-not-now"]');
      await sleep(300);
      continue;
    }
    if (await p.page.evaluate(() => !!document.getElementById("celebrationOverlay")?.classList.contains("open"))) {
      seen.push("celebration");
      await p.tap("#celebrationOverlay button[data-action='close-celebration']");
      await sleep(300);
      continue;
    }
    break;
  }
  if (seen.length) s.note("Closed on the way: " + seen.join(", "));
  return seen;
}

// ---- navigation ---------------------------------------------------------------------
const quiet = { note() {}, flag() {}, check() {} };
// BL-101 (S4): three tabs. The log is היום's log button, progress (שיאים) a יומן segment; each
// route is the taps a member makes, in order.
// WP-D (I-24): Me is a sheet over the tab bar; a member closes it (סיום) before tapping a tab.
export async function closeMe(p) {
  if (!(await p.page.evaluate(() => !!document.querySelector("#meSheet.open")).catch(() => false))) return false;
  await p.tap("#meSheet .me-sheet__done");
  await p.page.waitForFunction(() => !document.querySelector("#meSheet.open"), null, { timeout: 4000 }).catch(() => {});
  return true;
}
const nav = (...sels) => async (p) => { await closeMe(p); await clearIncidentals(p.s || quiet, p); for (const sel of sels) await p.tap(sel); };
export const goHome = nav("#tabHomeBtn");
export const goCircle = nav("#tabCommunityBtn");
export const goLog = nav("#tabHomeBtn", ".home-log-cta");
export const goProgress = nav("#tabJournalBtn", '.journal-seg [data-tab="history"]');

export async function openMe(s, p) {
  await closeMe(p); // from its index, as a member would: close, then the avatar again
  await clearIncidentals(s, p);
  await p.tap('#meAvatarBtn:visible, .journal-head__av'); // BL-104: on יומן the big avatar in its header
  // BL-116: Me opens on its index of pages (פרופיל, כניסה ושמירה, התראות, תצוגה, גיבוי, אודות).
  const ok = await p.waitVisible("#content [data-me-index], #content [data-gate-pitch]", 8000);
  s.check(ok, "Me opens from the header avatar");
  return ok;
}

// BL-105: מעגלים is one screen (the week hero, the challenge, the feed). Members, invite, target and
// leave are in the gear sheet; "section" opens what a step asks for.
export async function section(s, p, name) {
  if (name === "members") return openGear(s, p);
  if (name === "benchmark") return p.tap('[data-community-action="c-section"][data-section="benchmark"]');
  await closeSheet(p);
  await p.waitVisible('[data-circle-week]', 12000); // BL-116: "mine" when the circle has only me in it
}
export async function openGear(s, p) {
  if (await p.has('[data-cloud-dialog="circleSheet"] #circleGearTitle')) return true;
  await p.tap('[data-community-action="c-gear-open"]');
  return p.waitVisible('[data-cloud-dialog="circleSheet"] #circleGearTitle', 8000);
}
export async function closeSheet(p) {
  if (await p.has('[data-cloud-dialog="circleSheet"]')) await p.tap('[data-community-action="c-sheet-close"]').catch(() => {});
}
/** The create and join buttons: on the no-circle card, or in the switcher (the circle's name). */
async function openFromSwitcher(p, action) {
  if (await p.waitVisible(`#content [data-community-action="${action}"]`, 1500)) return p.tap(`#content [data-community-action="${action}"]`);
  await p.tap('[data-community-action="c-switch-open"]');
  await p.waitVisible(`[data-cloud-dialog="circleSheet"] [data-community-action="${action}"]`, 8000);
  return p.tap(`[data-cloud-dialog="circleSheet"] [data-community-action="${action}"]`);
}
/** Show one circle (by name) through the switcher. */
export async function pickCircle(p, name) {
  await p.tap('[data-community-action="c-switch-open"]');
  await p.waitVisible('[data-community-action="c-pick"]', 8000);
  await p.tap(`[data-community-action="c-pick"]:has-text("${name}")`);
  await p.waitHidden('[data-cloud-dialog="circleSheet"]', 8000);
}
/** The circles in the switcher, by name. */
export async function circleNames(p) {
  await p.tap('[data-community-action="c-switch-open"]');
  await p.waitVisible('[data-community-action="c-pick"]', 8000);
  const names = await p.page.$$eval('[data-community-action="c-pick"] .c4-row__main b', (els) => els.map((e) => e.textContent.trim()));
  await closeSheet(p);
  return names;
}

// ---- sign up ----------------------------------------------------------------------------
export async function openInvite(s, p, token, { welcomeName = "בדיקה" } = {}) {
  await p.goto(p.world.baseUrl + "#invite=" + token);
  await passWelcome(s, p, welcomeName);
}

/**
 * After an invite link and the first-run sheet, a person should be looking at the
 * invite. If the app left them on another tab (the Log tab, in practice), that is a
 * finding, and they tap the Circle tab to find the invite again, as a person would.
 */
export async function landOnInvite(s, p, selector) {
  if (await p.waitVisible(selector, 4000)) return true;
  const where = (await p.text()).slice(0, 90);
  s.flag("invite-dropped", `After the invite link and the first-run name sheet the app showed another screen, not the invite: "${where}". The person has to find the Circle tab themselves.`);
  await p.tap("#tabCommunityBtn");
  return p.waitVisible(selector, 10000);
}

export async function fillCredentials(s, p, { username, password = PASSWORD }) {
  await landOnInvite(s, p, '[data-community-action="start-signup"]');
  await p.tap('[data-community-action="start-signup"]');
  const ok = await p.waitVisible("#communityCredentials", 25000);
  s.check(ok, "the account form opens after the join button");
  if (!ok) throw new Error("account form never opened; screen says: " + (await p.text()).slice(0, 200));
  await p.type('#communityCredentials input[name="username"]', username);
  await p.type('#communityCredentials input[name="password"]', password);
  // BL-141: the backup question is part of sign-up, on by default.
  const backupOn = await p.page.evaluate(() => { const i = document.querySelector('#communityCredentials input[name="backup"]'); return i ? i.checked : null; });
  s.check(backupOn === true, "the account form asks to back up the log, with yes preselected", String(backupOn));
  await p.tap('#communityCredentials button[type="submit"]');
  // The recovery code, shown once: read it, tick "שמרתי", continue.
  p.recoveryCode = await saveRecoveryCode(s, p);
  const profile = await p.waitVisible("#communityProfile", 25000);
  s.check(profile, "the name-and-emoji form follows the account form", profile ? "" : (await p.text()).slice(0, 200));
  return profile;
}

export async function fillProfile(s, p, { displayName, emoji }) {
  await p.type('#communityProfile input[name="displayName"]', displayName);
  await p.tap(`#communityProfile [data-community-action="c-emoji-pick"][data-emoji="${emoji}"]`);
  await p.tap('#communityProfile button[type="submit"]');
}

// ---- circles ------------------------------------------------------------------------------
export async function createCircle(s, p, { type = "friends", name, emoji = "🔥" }) {
  // After a founder or bootstrap link the app opens this sheet by itself, once.
  if (await p.waitVisible("#circleCreate", 1500)) s.note("The create-circle sheet had already opened by itself.");
  else await openFromSwitcher(p, "c-create-open");
  const open = await p.waitVisible("#circleCreate", 8000);
  s.check(open, "the create-circle sheet opens");
  if (type === "couple") await p.tap('#circleCreate label:has(input[value="couple"])');
  await p.type('#circleCreate input[name="name"]', name);
  await p.tap(`#circleCreate [data-community-action="c-emoji-pick"][data-emoji="${emoji}"]`);
  await p.tap('#circleCreate button[type="submit"]');
  const closed = await p.waitHidden("#circleCreate", 15000);
  s.check(closed, "the sheet closes once the circle exists");
  await p.waitVisible('[data-community-action="c-gear-open"]', 15000);
}

/** Opens the invite sheet, creates a link, reads it, closes the sheet. Returns { token } or { error }. */
export async function makeInvite(s, p, { maxUses, fresh = false } = {}) {
  // BL-105/107b: the gear sheet shows the invite code and link at once; a use limit is a new code.
  await openGear(s, p);
  await p.waitVisible('#circleInvite, [data-cloud-dialog="circleSheet"] [data-invite-link]', 15000);
  // The gear keeps this session's code; "יצירת קוד חדש" (with or without a use limit) makes another.
  if (maxUses || fresh) {
    await p.page.locator("#circleInvite details").first().evaluate((d) => { d.open = true; }).catch(() => {});
    if (maxUses) await p.type('#circleInvite input[name="max_uses"]', maxUses);
    const before = await p.page.getAttribute('[data-cloud-dialog="circleSheet"] [data-invite-link]', "data-invite-link").catch(() => "");
    await p.tap('#circleInvite button[type="submit"]');
    await until(async () => (await p.page.getAttribute('[data-cloud-dialog="circleSheet"] [data-invite-link]', "data-invite-link").catch(() => "")) !== before || await p.has('[data-cloud-dialog="circleSheet"] .field-error'), { timeout: 15000 });
    if (await p.has('[data-cloud-dialog="circleSheet"] .field-error')) {
      const error = await p.page.locator('[data-cloud-dialog="circleSheet"] .field-error').first().innerText().catch(() => "");
      await closeSheet(p);
      return { error: error.trim() };
    }
  }
  const link = await until(async () => {
    // BL-116: no raw link field; the sheet's invite card carries the link in data-invite-link.
    if (await p.has('[data-cloud-dialog="circleSheet"] [data-invite-link]')) return p.page.getAttribute('[data-cloud-dialog="circleSheet"] [data-invite-link]', "data-invite-link");
    return null;
  }, { timeout: 15000 });
  if (!link) {
    const error = await p.page.locator('[data-cloud-dialog="circleSheet"] .field-error').first().innerText().catch(() => "");
    await p.tap('[data-community-action="c-sheet-close"]').catch(() => {});
    return { error: error.trim() };
  }
  await p.tap('[data-community-action="c-sheet-close"]');
  return { token: tokenOf(link), link };
}

/** A signed-in member with no circle (or any member) pastes an invite into the join sheet. */
export async function joinByPaste(s, p, token) {
  // With no circle the form is already on the screen; otherwise it is a sheet behind a button.
  if (!(await p.waitVisible("#circleJoin", 1500))) await openFromSwitcher(p, "c-join-open");
  await p.waitVisible("#circleJoin", 8000);
  await p.type('#circleJoin input[name="link"]', p.world.baseUrl + "#invite=" + token);
  await p.tap('#circleJoin button[type="submit"]');
}

export async function leaveCircle(s, p) {
  await openGear(s, p);
  await p.tap('[data-community-action="c-leave-ask"]');
  const ask = await p.waitVisible('[data-cloud-dialog="confirmSheet"]', 6000);
  s.check(ask, "leaving asks for a confirmation first");
  s.rec.leaveConfirmText = ask ? await p.inner('[data-cloud-dialog="confirmSheet"]') : "";
  await p.tap('[data-community-action="confirm-yes"]');
}

// ---- Me ---------------------------------------------------------------------------------------
/** Tick or untick one share setting for one circle (by its name), in Me. */
export async function shareSetting(s, p, circleName, key, on) {
  // BL-107b: S4 switches; each names its circle in its label ("<what> ב<circle>").
  const input = p.page.locator(`#circleShareSettings input[data-share-setting="${key}"][aria-label$="ב${circleName}"]`).first();
  await input.waitFor({ state: "attached" });
  await p.reveal(input); // BL-116: on Me's פרופיל page
  await input.waitFor({ state: "visible" });
  const now = await input.isChecked();
  if (now === on) return false;
  const done = p.rpc("set_share_defaults");
  await p.tap(input);
  await done;
  return true;
}

// ---- logging -----------------------------------------------------------------------------------
async function selectedLiftName(p) {
  return p.page.evaluate(() => { const s = document.querySelector(".exercise-select span"); return s ? (s.dataset.nameEn || s.textContent).trim() : ""; });
}

/** Pick a lift the way a member would: the recent-lift chip if there is one, else the picker. */
export async function pickLift(s, p, { id, name }) {
  if ((await selectedLiftName(p)).includes(name)) return "already";
  const chip = p.page.locator(`[data-action="pick-recent-lift"][data-id="${id}"]`).first();
  if (await chip.isVisible().catch(() => false)) { await p.tap(chip); return "chip"; }
  await p.tap("[data-action='open-picker']");
  await p.type("#pickerSearch", name);
  await p.tap(`.modal-list .movement-btn[data-id="${id}"]`);
  await p.page.waitForFunction(() => !document.getElementById("pickerOverlay").classList.contains("open"), null, { timeout: 8000 });
  return "picker";
}

// Type a number into a stepper field and check it stuck. A re-render between the typing and the
// field's change event (a medal prompt opening, say) puts the old number back; a person would
// see that and type again, so the script does, and says so.
async function setField(p, field, value) {
  const sel = `input.stepper-val[data-field='${field}']`;
  for (let attempt = 0; attempt < 3; attempt++) {
    await p.type(sel, value);
    await sleep(250);
    const now = await p.page.locator(sel).first().inputValue().catch(() => "");
    if (Number(now) === Number(value)) return;
    (p.s || { note() {} }).note(`The ${field} field read ${now} after typing ${value} (a re-render put the old number back); typed again.`);
  }
}

// BL-22: a date field is a button that opens the in-app date sheet. A person taps a chip for a
// recent day, or "תאריך אחר" and the month grid for an older one; the script does the same.
export async function pickDate(s, p, field, date) {
  await p.tap(field);
  await p.waitVisible("#dateSheetOverlay", 5000);
  const chip = `#dateSheetOverlay .date-chip[data-ds-pick="${date}"]`;
  if (await p.page.locator(chip).first().isVisible().catch(() => false)) {
    await p.tap(chip);
  } else {
    // The grid opens by itself when the field already holds an older day; "תאריך אחר" is then hidden.
    if (await p.page.locator("#dateSheetOverlay .date-sheet__grid").first().isHidden().catch(() => true)) await p.tap("#dateSheetOverlay [data-ds-other]");
    const day = `#dateSheetOverlay .date-grid__day[data-ds-pick="${date}"]`;
    for (let i = 0; i < 36 && !(await p.page.locator(day).count()); i++) {
      const shown = await p.page.locator("#dateSheetOverlay .date-grid__day[data-ds-pick]").first().getAttribute("data-ds-pick");
      await p.tap(`#dateSheetOverlay [data-ds-nav="${shown && shown.slice(0, 7) > date.slice(0, 7) ? "-1" : "1"}"]`);
    }
    await p.tap(day);
  }
  await p.page.waitForFunction(() => !document.getElementById("dateSheetOverlay"), null, { timeout: 5000 }).catch(() => {});
  const now = await p.page.locator(field).first().getAttribute("value").catch(() => "");
  s.check(now === date, `the date sheet set ${field} to ${date}`, String(now));
}

/**
 * Log one set. Returns what the save led to: the checks happen in the caller.
 * { how, sanity, arrival, moment, prompt, flash }
 */
export async function logSet(s, p, { id, name, weight, reps, date }) {
  await clearIncidentals(s, p);
  await goLog(p);
  await p.waitVisible("[data-action='open-picker']", 8000);
  const how = await pickLift(s, p, { id, name });
  if (date) await pickDate(s, p, "#logDateInput", date);
  await setField(p, "weight", weight);
  await setField(p, "reps", reps);
  await p.tap("#bottomBarBtn");
  const out = await afterSave(s, p);
  // What was actually saved: the newest entry of this lift.
  const saved = await p.page.evaluate((id) => { const e = (typeof entries !== "undefined" ? entries : []).filter((x) => x.exerciseId === id)[0]; return e ? { weight: e.weight, reps: e.reps } : null; }, id).catch(() => null);
  s.check(!!saved && saved.weight === Number(weight) && saved.reps === Number(reps), `the saved set is ${weight} x ${reps}`, JSON.stringify(saved));
  return { how, ...out };
}

/**
 * A baseline set that is not a record can still open the done screen: with real dates (BL-22's sheet)
 * the third day of the week meets a weekly target of 3. A person closes it with סיום; so does the script.
 */
export async function closeWeekMoment(s, p, r) {
  if (!r.moment || r.pr) return;
  s.note("The done screen opened for the weekly target (no record); closed it with סיום.");
  await p.tap('#momentOverlay [data-action="close-moment"]');
  await p.page.waitForFunction(() => !document.getElementById("momentOverlay")?.classList.contains("open"), null, { timeout: 5000 }).catch(() => {});
}

/** After the save button: answer the sanity dialog, note the first-log card, wait for the moment or the quiet check. */
export async function afterSave(s, p, { timeout = 6000 } = {}) {
  const out = { sanity: false, arrival: "", moment: false, pr: false, prompt: false, flash: false };
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const st = await p.page.evaluate(() => ({
      confirm: !!document.getElementById("appConfirmOverlay"),
      celebration: !!document.getElementById("celebrationOverlay")?.classList.contains("open"),
      celebrationText: (document.getElementById("celebrationOverlay")?.innerText || "").replace(/\s+/g, " ").trim(),
      moment: !!document.getElementById("momentOverlay")?.classList.contains("open"),
      // The done screen opens for a record (it carries #momentPrNum) or for the week's target just met.
      pr: !!document.querySelector("#momentOverlay.open #momentPrNum"),
      prompt: !!document.querySelector('[data-cloud-dialog="prPrompt"]'),
      saved: !!document.getElementById("bottomBarBtn")?.classList.contains("is-saved"),
    }));
    if (st.confirm) {
      out.sanity = true;
      await p.tap("#appConfirmOverlay [data-action='app-confirm-yes']");
      continue;
    }
    if (st.celebration) {
      out.arrival = st.celebrationText;
      await p.tap("#celebrationOverlay button[data-action='close-celebration']");
      await p.page.waitForFunction(() => !document.getElementById("celebrationOverlay")?.classList.contains("open"), null, { timeout: 5000 }).catch(() => {});
      return out;
    }
    if (st.moment) { out.moment = true; out.pr = st.pr; out.prompt = st.prompt; return out; }
    if (st.prompt) { out.prompt = true; return out; }
    if (st.saved) {
      // The quiet check can show a beat before the post-workout moment opens: give the moment a moment.
      await sleep(900);
      out.moment = await p.page.evaluate(() => !!document.getElementById("momentOverlay")?.classList.contains("open"));
      out.pr = await p.page.evaluate(() => !!document.querySelector("#momentOverlay.open #momentPrNum"));
      out.prompt = await p.has('[data-cloud-dialog="prPrompt"]');
      out.flash = !out.moment;
      return out;
    }
    await sleep(150);
  }
  return out;
}

/** The backup question under the first entry. Answering yes is what lets a PR carry its percent. */
// BL-141: a member who signed up answered at sign-up, so the card on the log screen does not ask
// again: "signup" when sync is on with no card, "card" when the card asked and was answered yes.
export async function acceptBackup(s, p) {
  const card = '[data-action="backup-consent-yes"]';
  if (await p.waitVisible(card, 3000)) { await p.tap(card); return "card"; }
  const on = await p.page.evaluate(() => localStorage.getItem("haimunia-demo:cloudSyncEnabled") === "1");
  return on ? "signup" : false;
}

/** The strength entries this device's log holds (ids). */
export async function localEntryIds(p) {
  return p.page.evaluate(async () => ((await window.buildBackupPayload()).entries || []).map((e) => e.id));
}

/** Wait until the server holds n of this person's strength entries. */
export async function waitSynced(username, n, timeout = 25000) {
  const id = userId(username);
  return until(() => count(`select count(*) from public.private_records where user_id = ${q(id)} and record_type = 'strength_entry' and deleted_at is null`) >= n, { timeout });
}

// ---- reading a circle -----------------------------------------------------------------------------
export async function feedCards(p) {
  return p.page.$$eval("article.post-card", (els) => els.map((e) => ({ id: e.dataset.postId || "", type: e.dataset.postType || "", text: (e.innerText || "").replace(/\s+/g, " ").trim() })));
}

/**
 * Open the Circle tab and wait for a card matching `pattern`. A member has no
 * refresh button, so if the card is missing the person tries the tabs, then a
 * reload. Returns { found, how, cards }.
 */
export async function seeInFeed(s, p, pattern, { timeout = 8000, absent = false } = {}) {
  const re = pattern instanceof RegExp ? pattern : new RegExp(String(pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  let cards = [];
  const has = () => cards.some((c) => re.test(c.text));
  const look = async (wait) => {
    await goCircle(p);
    await p.waitVisible("#c4FeedTitle", 12000);
    if (absent) { await sleep(2500); cards = await feedCards(p); return cards; }
    await until(async () => { cards = await feedCards(p); return has(); }, { timeout: wait, every: 500 });
    return cards;
  };
  await look(4000);
  if (absent) return { found: has(), how: "tab", cards };
  if (has()) return { found: true, how: "tab", cards };
  // Not there: leave and come back, then reload, as a person would.
  await goHome(p);
  await look(3000);
  if (has()) return { found: true, how: "retab", cards };
  await p.reload();
  await look(timeout);
  const reloaded = has();
  if (reloaded) s.flag("no-refresh", "A new post only showed after a full page reload; the Circle screen has no refresh control and does not refetch on tab change.");
  return { found: reloaded, how: reloaded ? "reload" : "none", cards };
}

/** "השבוע שלנו" (BL-105): each day's column as its spoken label, and my three numbers. */
export async function weekHero(p) {
  return p.page.evaluate(() => {
    const hero = document.querySelector('[data-circle-week]'); // "ours", or "mine" alone in the circle (BL-116)
    if (!hero) return null;
    return {
      days: [...hero.querySelectorAll(".c4-day")].map((d) => d.getAttribute("aria-label") || ""),
      today: hero.querySelector(".c4-day.is-today")?.getAttribute("aria-label") || "",
      target: (hero.querySelector('[data-stat="target"]')?.innerText || "").replace(/\s+/g, " ").trim(),
      text: (hero.innerText || "").replace(/\s+/g, " ").trim(),
    };
  });
}

export { count, one, q, userId, bootstrapToken };

// ---- password recovery ---------------------------------------------------------------------
/** The recovery code screen: read the code, tick "שמרתי" (Continue is locked until then), continue. Returns the code. */
export async function saveRecoveryCode(s, p) {
  const shown = await p.waitVisible("[data-recovery-code]", 25000);
  s.check(shown, "a recovery code is shown once");
  if (!shown) return "";
  const code = (await p.page.locator("[data-recovery-code]").first().innerText()).trim();
  s.check(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/.test(code), "it is four groups of four from the unambiguous alphabet");
  s.check(await p.page.locator('[data-community-action="recovery-continue"]').first().isDisabled(), "Continue is locked until the member says they saved it");
  s.check(await p.has('[data-community-action="recovery-copy"]'), "there is a copy button");
  await p.tap("[data-recovery-saved]");
  await p.tap('[data-community-action="recovery-continue"]');
  await p.waitHidden("[data-recovery-code]", 8000);
  return code;
}

/** Sign out from Me and land on the login screen. */
export async function signOutToLogin(s, p) {
  await openMe(s, p);
  await p.tap('[data-community-action="sign-out"]');
  await p.waitVisible('[data-community-action="show-login"]', 20000);
  await p.tap('[data-community-action="show-login"]');
  return p.waitVisible("#communityLogin", 8000);
}

/** "שכחתי סיסמה": username, code, new password twice; then the NEW code once. Returns it. */
export async function recoverWithCode(s, p, { username, code, password }) {
  await p.tap('[data-community-action="recovery-open"]');
  const open = await p.waitVisible("#communityRecover", 8000);
  s.check(open, "the recovery screen opens from the login screen");
  await p.type('#communityRecover input[name="username"]', username);
  await p.type('#communityRecover input[name="code"]', code.toLowerCase());
  await p.type('#communityRecover input[name="password"]', password);
  await p.tap('#communityRecover button[type="submit"]');
  return saveRecoveryCode(s, p);
}

/** Sign in from the login screen. */
export async function logInAs(s, p, { username, password }) {
  await p.type('#communityLogin input[name="username"]', username);
  await p.type('#communityLogin input[name="password"]', password);
  // Enter in the password field submits the form, as it does for a person on a keyboard. (A tap
  // on the button was reported covered by the page scene in one run, and never fired.)
  await p.page.press('#communityLogin input[name="password"]', "Enter");
  p.cnt.taps++;
}
