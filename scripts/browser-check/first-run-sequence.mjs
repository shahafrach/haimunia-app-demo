#!/usr/bin/env node
// The first minute, end to end, in a real browser on a real phone viewport.
//
// WHAT THIS GUARDS (design spec §1). The audit's top-ranked friction finding
// was not a bug in any one surface — it was that four of them competed for a
// new member's first load, each asking for something before the app had
// given them anything: the welcome sheet (name AND box-start date), the
// five-screen explainer as a gate, a celebration, and the install banner,
// with two consecutive primary buttons both reading בואו נתחיל. 8afbc57
// fixed the STACKING. §1.2 re-sequenced them, and this is what keeps them
// sequenced.
//
// WHY IN A BROWSER, when test/first-run-sequence.test.mjs already covers the
// same rules in jsdom. Three of the claims here are not expressible there:
// that the tour card lands above the fold on a 390x844 screen and below the
// exercise picker (jsdom returns 0x0 for every rect); that the consent
// card's two buttons are genuinely identical in rendered size and computed
// contrast, which is the entire point of that card (research 4.2: accept and
// reject must be equally prominent, and a decline styled as a grey link is
// not a decline); and that the whole sequence runs without a console error
// against the real cloud.js, whose backup opt-out this hands the member's
// answer to.
//
// THE MEASUREMENT THIS PINS. Driven on a genuinely fresh profile, cold open
// to a saved first set went from 5 taps and 2 blocking full-screen surfaces
// to 4 taps and 1. The tap budget is asserted at the end, because the number
// creeping back up is exactly how this regresses.
//
// Local-only by design (see lib/target.mjs): it boots against the mock
// Supabase client, never a deployed site, because it drives the cloud-backup
// consent decision.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, openSettings, revealMe } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const openOverlays = (page) =>
  page.evaluate(() => [...document.querySelectorAll(".modal-overlay.open")].map((el) => el.id));
const installShown = (page) =>
  page.evaluate(() => document.getElementById("installBanner").style.display === "block");

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server)`);

const browser = await chromium.launch();
// The audit's own device profile. 390x844 is where the tour card has to fit
// above the fold and where the install dock's 163px used to bury the nav.
const page = await browser.newPage({
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "he-IL",
});
const errors = await consoleErrorCollector(page);
await installMockCloud(page);
// BL-132: the app style (sky by default). FIRST_RUN_STYLE=poster or calm walks the same sequence in another.
if (process.env.FIRST_RUN_STYLE) await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:style",${JSON.stringify(process.env.FIRST_RUN_STYLE)})}catch(e){}` });

// Every tap a member makes is counted, so the headline number this whole
// section exists to move cannot regress silently.
let taps = 0;
async function tap(selector, opts) {
  await page.click(selector, opts);
  taps += 1;
}

await page.goto(target.url, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
await page.waitForFunction(
  () => document.getElementById("welcomeOverlay")?.classList.contains("open"),
  { timeout: 8000 },
);

// ---- S1: one surface, one field ---------------------------------------
const s1 = await page.evaluate(() => {
  const skip = document.getElementById("welcomeSkipBtn");
  return {
    primary: document.getElementById("welcomeSaveLabel").textContent.trim(),
    skip: skip.textContent.trim(),
    skipHeight: skip.getBoundingClientRect().height,
    dateFieldShown: document.getElementById("welcomeBoxStartInput").offsetParent !== null,
  };
});
check("S1: the welcome sheet is the only thing on screen", (await openOverlays(page)).join() === "welcomeOverlay");
check("S1: nothing is behind it either", (await installShown(page)) === false);
check("S1: it asks for a name and nothing else", s1.dateFieldShown === false,
  "the box-start date on this sheet is what earned two badges for typing a date");
check("S1: its primary is no longer בואו נתחיל", s1.primary === "יאללה, נתחיל", s1.primary);
check("S1: the way out is a real 44px target", s1.skip === "דילוג" && s1.skipHeight >= 44,
  `${s1.skip} @ ${Math.round(s1.skipHeight)}px`);

await page.fill("#welcomeNameInput", "רונית");
await tap("[data-action='save-user-name']");
await page.waitForFunction(
  () => !document.getElementById("welcomeOverlay")?.classList.contains("open"),
  { timeout: 10000 },
);
await page.waitForTimeout(400);

// ---- S2: the explainer is offered, not imposed -------------------------
check("S2: nothing opens after the welcome sheet", (await openOverlays(page)).length === 0,
  (await openOverlays(page)).join(", "));
const s2 = await page.evaluate(() => {
  const tour = document.querySelector("#content [data-action='open-onboarding']");
  // BL-120: the first screen is Home's card ("רשמו את הסט הראשון"), so the tour sits under it.
  const picker = document.querySelector("#content [data-home-composer]");
  if (!tour || !picker) return null;
  const t = tour.getBoundingClientRect(), p = picker.getBoundingClientRect();
  return { text: tour.innerText.replace(/\s+/g, " ").trim(), top: t.top, height: t.height, pickerTop: p.top };
});
check("S2: the first screen (Home) offers the tour", !!s2, s2 ? s2.text : "no tour card");
check("S2: the tour card is above the fold on a 390x844 screen", !!s2 && s2.top + s2.height <= 844,
  s2 ? `${Math.round(s2.top)}–${Math.round(s2.top + s2.height)}px` : "");
check("S2: it does NOT push the logging card down", !!s2 && s2.top > s2.pickerTop,
  s2 ? `picker@${Math.round(s2.pickerTop)} tour@${Math.round(s2.top)}` : "");
check("S2: it is a real 64px target", !!s2 && s2.height >= 64, s2 ? `${Math.round(s2.height)}px` : "");
check("S6: the install dock is not on the first screen", (await installShown(page)) === false,
  "it used to be the largest block on an empty first-run screen");

// ---- S3: the explainer's own copy --------------------------------------
await page.click("#content [data-action='open-onboarding']");
await page.waitForFunction(() => document.getElementById("onboardingOverlay").classList.contains("open"), { timeout: 5000 });
const s3 = await page.evaluate(() => ({
  primary: document.querySelector("#onboardingOverlay [data-action='close-onboarding'].save-btn").textContent.trim(),
  note: document.getElementById("onboardingReopenNote")?.textContent.trim() || null,
  rows: document.querySelectorAll("#onboardingOverlay .flex.items-center.gap-10").length,
  alone: [...document.querySelectorAll(".modal-overlay.open")].length,
  tabs: [...document.querySelectorAll("#bottomTabBar .tabbtn")].filter((b) => !b.hidden).length,
}));
// Also what makes the tour card's own "שתי הלשוניות" true rather than
// hopeful: the card promises a count, so the count is asserted (BL-120: one row per tab).
// BL-150: a member in no circle has two tabs, היום and יומן; the tour names those two.
check("S3: one row per tab, the two the card promises", s3.rows === 2, String(s3.rows));
check("S3: the tab bar shows the same two tabs", s3.tabs === 2, String(s3.tabs));
check("S3: its primary no longer duplicates S1's", s3.primary === "הבנתי, קדימה" && s3.primary !== s1.primary,
  `${s1.primary} then ${s3.primary}`);
check("S3: it says it can be reopened, which is what makes skipping it free", !!s3.note, s3.note || "missing");
check("S3: still one surface at a time", s3.alone === 1);
await page.click("[data-action='close-onboarding']");
await page.waitForFunction(() => !document.getElementById("onboardingOverlay").classList.contains("open"), { timeout: 5000 });
await page.waitForTimeout(300);
check("S2: the tour card retires once the tour has been taken",
  await page.evaluate(() => !document.querySelector("#content [data-action='open-onboarding']")));

// ---- the actual job: log a set ----------------------------------------
// BL-120: from Home's card: a common-lift chip, then save.
await tap("[data-home-first-lift='1'] >> nth=0");
await page.waitForSelector("[data-home-composer='num']", { timeout: 5000 });
await tap("[data-action='home-save']");
await page.waitForFunction(() => entries.length === 1, null, { timeout: 10000 });
const tapsToFirstSet = taps;
// WP-DAILY-1 (P2-2): the arrival card waits while the card is on the numbers (no sheet between sets),
// and comes when the member leaves the card (סיום התרגיל).
check("the arrival card does not open between sets", await page.evaluate(() => !document.getElementById("celebrationOverlay").classList.contains("open")));
await tap("[data-home-composer='num'] [data-action='home-back']");
await page.waitForFunction(() => document.getElementById("celebrationOverlay")?.classList.contains("open"), { timeout: 10000 });

// ---- S4: arrival, not an award -----------------------------------------
const s4 = await page.evaluate(() => {
  const o = document.getElementById("celebrationOverlay");
  return {
    text: o.innerText.replace(/\s+/g, " ").trim(),
    medals: o.querySelector("#celebrationMedals").children.length,
    open: [...document.querySelectorAll(".modal-overlay.open")].map((e) => e.id),
    consentVisible: !!document.querySelector("[data-action='backup-consent-yes']"),
  };
});
check("S4: the first entry is answered at all", s4.text.includes("הרישום הראשון שלכם נשמר"), s4.text.slice(0, 70));
// The load-bearing half of §5.2's tier A entry 1. With no history every set
// is trivially a personal best; saying so on day one is how a member learns
// the app's praise is noise, which is what the beginner persona concluded.
check("S4: it never claims a personal record", !s4.text.includes("שיא אישי"));
check("S4: one medal on entry one, the first workout (BL-120)", s4.medals === 1, String(s4.medals));
check("S4: alone on screen", s4.open.length === 1, s4.open.join(", "));
check("S5: the consent card waits its turn behind it", s4.consentVisible === false);
await tap("#celebrationOverlay button[data-action='close-celebration']");
await page.waitForTimeout(500);

// ---- S5: consent, asked once, with two real answers --------------------
const s5 = await page.evaluate(() => {
  const yes = document.querySelector("[data-action='backup-consent-yes']");
  const no = document.querySelector("[data-action='backup-consent-no']");
  if (!yes || !no) return { present: false };
  const y = yes.getBoundingClientRect(), n = no.getBoundingClientRect();
  const style = (el) => {
    const s = getComputedStyle(el);
    return [s.backgroundColor, s.color, s.fontSize, s.fontWeight, s.borderColor].join("|");
  };
  return {
    present: true,
    sameWidth: Math.abs(y.width - n.width) < 1,
    sameHeight: Math.abs(y.height - n.height) < 1,
    tall: Math.min(y.height, n.height) >= 44,
    sameStyle: style(yes) === style(no),
    modal: [...document.querySelectorAll(".modal-overlay.open")].length,
  };
});
check("S5: the consent card appears once the celebration closes", s5.present === true);
check("S5: it is a card, not a modal — an unanswered question never blocks logging", s5.present && s5.modal === 0);
check("S5: accept and decline are identical in size", !!s5.sameWidth && !!s5.sameHeight);
check("S5: ...and in weight and contrast", s5.sameStyle === true,
  "a decline styled as a grey link is not a decline");
check("S5: both are >=44px", s5.tall === true);
check("S6: install is still deferred, even with an entry on file", (await installShown(page)) === false);

await page.click("[data-action='backup-consent-no']");
await page.waitForTimeout(600);
const answered = await page.evaluate(() => ({
  gone: !document.querySelector("[data-action='backup-consent-yes']"),
  optedOut: localStorage.getItem("haimunia-demo:backupOptOut") === "1",
}));
check("S5: asked exactly once", answered.gone === true);
check("S5: the answer actually reaches cloud.js, not just app.js's own memory", answered.optedOut === true);

// ---- §1.5: nothing deferred was silently deleted ------------------------
await openSettings(page);
const settings = await page.evaluate(() => {
  const body = document.getElementById("meAppGroups"); // BL-107b: Settings is folded into Me
  const actions = [...body.querySelectorAll("[data-action]")].map((e) => e.dataset.action);
  return {
    card: body.textContent.includes("עזרה והתאמה"), // BL-116: on Me's אודות page (closed), so textContent
    tour: actions.includes("open-onboarding"),
    install: actions.includes("show-install-hint"),
    boxStart: actions.includes("edit-box-start-date"),
    // BL-118: cloud backup is one switch; after "no" it is off, and a tap turns it on.
    mirrorsChoice: !!document.querySelector('input[role="switch"][data-community-action="backup-enable"]:not(:checked)'),
  };
});
check("§1.5: the עזרה והתאמה card exists", settings.card);
check("§1.5: the explainer has a permanent home", settings.tour,
  "its defect was showing once, as a gate, with no way back");
check("§1.5: so does the install prompt", settings.install);
check("§1.5: so does the box-start date", settings.boxStart);
check("§1.5: the backup answer is mirrored where it can be changed", settings.mirrorsChoice);

// It genuinely reopens — the one claim that makes demoting it honest.
await revealMe(page, "#meAppGroups [data-action='open-onboarding']");
await page.click("#meAppGroups [data-action='open-onboarding']");
await page.waitForFunction(() => document.getElementById("onboardingOverlay").classList.contains("open"), { timeout: 5000 });
check("§1.5: the explainer really does reopen from Settings, after it has been seen", true);
await page.click("[data-action='close-onboarding']");
await page.waitForTimeout(300);

// ---- the headline number ------------------------------------------------
// 3 since BL-120: welcome primary, a lift chip on Home, save (it was 4 through the picker, and 5 when
// the explainer sat between the first two as a gate). This is the audit's own
// metric — the time-poor persona was told to imagine 90 seconds before his
// kid needed him — and it is asserted rather than reported because a number
// nobody checks is a number that creeps back.
check("cold open to a saved first set costs 3 taps (BL-120: Home's chip, then save)", tapsToFirstSet === 3, `${tapsToFirstSet} taps`);

check("no console errors across the whole first run", errors.length === 0, errors.join(" | "));

await browser.close();
await target.close();
console.log(failed ? "\nfirst-run-sequence: FAILED" : "\nfirst-run-sequence: all checks passed");
process.exit(failed ? 1 : 0);
