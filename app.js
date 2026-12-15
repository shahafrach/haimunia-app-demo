// ---------- Suppress accidental double-tap zoom ----------
// Deliberate pinch-zoom is left working: blocking it (the previous
// touchmove/gesturestart handlers plus user-scalable=no) is a WCAG 1.4.4
// failure and makes the app unusable for low-vision users. Only the
// double-tap-to-zoom gesture is suppressed, since it fires by accident when
// tapping the +/- steppers quickly.
let lastTouchEndTime = 0;
document.addEventListener("touchend", (e) => {
  const now = Date.now();
  if (now - lastTouchEndTime <= 300) e.preventDefault();
  lastTouchEndTime = now;
}, false);

let barWeight = 20;
// Single source of truth for the app version. After bumping this, run
// `npm run sync-version` to copy it into SW_VERSION in sw.js — `npm test`
// fails if the two drift apart.
const APP_VERSION = "5.3.1";

// A movement typed into the WOD builder that isn't in the built-in list
// above - persisted (see WODTAGSTORE), same "custom X" pattern as
// customMovements/customWods, unlike the in-memory-only version this
// used to be.
let customWodMovementTags = [];
function allWodMovementTags() { return WOD_MOVEMENT_TAGS.concat(customWodMovementTags); }

function calcPlates(total) {
  let perSide = Math.max(0, (total - barWeight) / 2);
  const out = [];
  for (const p of PLATE_DEFS) {
    while (perSide + 1e-9 >= p.kg) { out.push(p); perSide -= p.kg; }
  }
  return out;
}


// Defined below (see FIELD_ACTIONS, near getFieldValue/setFieldState/
// applyFieldValue) - declared here only so it's callable this early in
// the file; a function declaration's body doesn't run until it's
// actually called, well after the whole script (including
// FIELD_ACTIONS) has executed, so the forward reference is safe.
function fieldMax(action, field) {
  const cfg = FIELD_ACTIONS[action];
  if (cfg) return cfg.max(field);
  return Object.prototype.hasOwnProperty.call(FIELD_MAX, field) ? FIELD_MAX[field] : LIMITS.weight;
}
let customMovements = [];
function allMovements() { return MOVEMENTS.concat(customMovements); }
function movementById(id) { return allMovements().find((m) => m.id === id); }
// Defaults to true (custom movements and most of MOVEMENTS are barbell
// lifts) - only entries explicitly marked barbell:false (weighted
// bodyweight accessories, dumbbell/machine/cable movements) are exempt.
// Without this, the weight stepper's floor was tied to barWeight (the
// empty-bar weight) for every movement in "reps" mode, silently clamping
// a real light added-weight input up to 8/15/20kg for things like
// weighted pull-ups - the wrong number then landing in PR history.
function isBarbellMovement(id) {
  const m = movementById(id);
  return !!m && m.barbell !== false;
}

// ---------- Bidi isolation ----------
// A BINDING, not a definition. bidiText/bidiHtml live in
// src/shared/safe-helpers.js, and its header carries the whole rationale:
// what the two halves of the defect are, where the run boundaries fall, why
// the run-level isolation is gated on a line resolving RTL, and the rules
// about where these may and may not be used (never in an attribute, inside
// <textarea>, inside <option>, or inside SVG <text> - those keep bare esc();
// .mono runs keep bare esc() too).
//
// It was promoted there the moment the run-level half landed. Two copies of a
// one-line <bdi> wrapper were a manageable duplication; two copies of a
// run-detection algorithm are not, and the drift failure mode is silent - one
// copy quietly stops isolating and nobody sees a broken string, only a
// plausible wrong workout.
//
// SAFE is src/constants.js's `const SAFE = window.BoxLogSafe`, and
// src/constants.js loads immediately before this file (index.html:1592-1596).
var bidiText = SAFE.bidiText;
// The measurement-shaped sibling: a number, its Hebrew unit and whatever
// multiplies them, with the base direction STATED as RTL instead of inferred
// from the first strong character. Bound here, not re-declared, for exactly
// the reason the paragraph above gives for bidiText. Every `.mono` readout in
// this file goes through it - that class declares `direction:ltr` in
// index.html, which is right for a bare number and wrong the moment a Hebrew
// unit joins it. See the "CONTAINER level" section in safe-helpers.js.
// Two statements, not one `var a = …, b = …`: test/community-module-split.js
// scans for top-level declarations one per line and would only ever see the
// first name on a comma list - i.e. the second binding would silently miss
// the cross-file redeclaration check that exists precisely for these.
var bidiUnit = SAFE.bidiUnit;
var bidiUnitHtml = SAFE.bidiUnitHtml;
// ---------- State ----------
let entries = [];
const VALID_TABS = ["home", "add", "history", "calendar", "wod", "medals", "community", "me"];
// BL-101 (S4): three tabs, היום / יומן / מעגלים, and Me from the avatar. The tab values above
// stay the routes; these are the names the S4 structure gives them, so a link or a shortcut
// written either way lands on the same screen (?tab=journal opens יומן on ימים, and so on).
const TAB_ALIASES = Object.freeze({ today: "home", log: "add", journal: "calendar", days: "calendar", records: "history", progress: "history", achievements: "medals", wods: "wod", circles: "community", circle: "community" });
// Which bottom tab a route lives under. "add" (the log) is part of היום; the calendar,
// records (history) and WOD screens are the יומן segments; Me belongs to no tab.
const TAB_GROUP = Object.freeze({ home: "today", add: "today", calendar: "journal", history: "journal", wod: "journal", medals: "journal", community: "circles", me: "" });
const urlTabRaw = new URLSearchParams(location.search).get("tab");
const urlTab = urlTabRaw && TAB_ALIASES[urlTabRaw] ? TAB_ALIASES[urlTabRaw] : urlTabRaw;
// BL-127: the app opens on היום (the S4 Home). It used to open on "add", the old full logger, which
// TAB_GROUP files under היום, so every returning member (and every desktop browser, where the welcome
// sheet's first-run redirect had long been spent) saw "סיכום אימון / מוכנים להתחיל?" under the היום tab.
let tab = VALID_TABS.includes(urlTab) ? urlTab : "home";
// The יומן segment the member last had open; the יומן tab returns to it.
let lastJournalTab = TAB_GROUP[tab] === "journal" ? tab : "calendar";
// An invite link lands on the Circle tab, whichever tab the app last had
// (cloud.js has already read the token from the URL fragment by now).
if (typeof window.communityInviteFlowPending === "function" && window.communityInviteFlowPending()) tab = "community";

// Single source of truth for the app's primary navigation, consumed by
// renderNavMenuList() below (the mobile nav-menu overlay) and, later, a
// desktop sidebar - nothing about which tabs exist or what they're called
// is hardcoded a second time anywhere else. A function, not a top-level
// const array, for the same reason fieldMax() below is one: it references
// ICONS, which isn't defined until much later in this file - a function
// body doesn't run until called, well after the whole script has loaded,
// so the forward reference is safe the same way fieldMax's is.
// COMM-327 originally kept `main: true` to the 4 offline training-log tabs
// only, leaving Community as the hamburger-only 5th item - reasoned as
// "Community needs a full-page sub-nav of its own once signed in, not a
// single tap target." Revisited: that reasoning doesn't actually hold once
// you notice the WOD tab already carries its own sub-nav (Log/History/
// Benchmarks) while living in the bottom bar - "has sub-screens" was never
// really disqualifying. Community is now `main: true` too, exactly the
// same footing as WOD: one tap from anywhere, its own on-screen subtabbar
// (cloud.js's `.subtabbar`, `setCommunityTab`) handles Feed/Boards/Coach/
// Account navigation once you're on the tab, same as WOD's own subtabbar
// handles Log/History/Benchmarks. `.tabbtn{flex:1}` (index.html) has no
// hardcoded child count, so a 5th icon costs each ~20% width, nothing more.
// The mobile hamburger's Community row and its `.subnav` preview
// (renderNavRows' onlyOther branch below) naturally stop appearing there
// once this flips - onlyOther now returns nothing to show, and the on-
// screen subtabbar is real Community navigation now, not a fallback for a
// preview that's gone. The desktop sidebar (onlyOther=false) is unaffected,
// since it already showed every item including the preview regardless.
// Immersive club redesign (2026-09-08 handoff, IMPLEMENTATION_SPEC.md §3).
// One source of truth for which real `tab` value gets the full-bleed scene
// treatment and which photo/sheet-tone it takes - render() reads this to
// stamp #app[data-scene], and every scene modifier class + photo URL lives
// only in CSS (index.html), never here, so this object never grows past a
// lookup table. Keyed by this app's REAL tab ids (confirmed against
// getNavItems() below), not the spec sample's illustrative names:
// "calendar" is the reference's "History" screen (month grid + day list),
// "history" is the reference's "Progress" screen (already labelled
// "התקדמות" and already the PR/chart tab) - see CHANGES.md for the mapping
// reasoning. "wod" (Library) and Settings are intentionally absent: Library
// gets its own scene once implemented, Settings stays a solid surface per
// IMPLEMENTATION_SPEC.md §8's own instruction not to immerse it.
// ONLY list a tab here once its render function actually returns the
// .scene-page/.scene-sheet markup. body[data-scene]'s CSS (header goes
// transparent/absolute, brand-stripe hides, bottom bar goes dark) applies
// unconditionally the moment a tab's key is a member of this object -
// registering a tab before its content is restructured breaks that tab's
// EXISTING layout instead of leaving it untouched (found live: registering
// "community" here before Community had scene markup floated its header
// over ordinary dialog content and blocked a real button underneath it -
// community-recap-classmates.mjs's browser-check scenario caught this
// exact failure). Add tabs here in the same commit as their render-function
// restructure, never ahead of it.
const PAGE_SCENES = Object.freeze({
  add: { className: "scene-page--add" },
  calendar: { className: "scene-page--history" },
  history: { className: "scene-page--progress" },
  wod: { className: "scene-page--library" },
  medals: { className: "scene-page--medals" },
  community: { className: "scene-page--community" },
  home: { className: "scene-page--home" },
  me: { className: "scene-page--home" },
});
// A plain top-level `const` does NOT become a window property the way a
// `var`/function declaration does - cloud.js (its own IIFE) reaches this
// through window, per its own established convention for every other
// cross-file reference, so it has to be assigned explicitly.
window.PAGE_SCENES = PAGE_SCENES;
function getNavItems() {
  // Three tabs (BL-101, brand/s4/ia.md): היום, יומן, מעגלים. Me opens from the avatar on every
  // tab and is not a tab; there is no hamburger and no centre plus. The other routes keep their
  // ids (tabAddBtn, tabHistoryBtn, tabCalendarBtn, tabWodBtn, tabMeBtn) in the route list that
  // renderNavMenuList() writes, which no control opens any more; the יומן segments, Home's log
  // button and the avatar are how a member reaches them.
  const items = [
    { id: "home", tab: "home", group: "today", rowId: "tabHomeBtn", label: "היום", tint: "teal", icon: ICONS.todayIcon, main: true },
    { id: "journal", tab: lastJournalTab, group: "journal", rowId: "tabJournalBtn", label: "יומן", tint: "blue", icon: ICONS.journalIcon, main: true },
    { id: "community", tab: "community", group: "circles", rowId: "tabCommunityBtn", label: "מעגלים", tint: "teal", icon: ICONS.circlesIcon, main: true },
    { id: "add", tab: "add", rowId: "tabAddBtn", label: "רישום", tint: "energy", icon: ICONS.logIcon, main: false },
    { id: "calendar", tab: "calendar", rowId: "tabCalendarBtn", label: "ימים", tint: "yellow", icon: ICONS.calendarIcon, main: false },
    { id: "history", tab: "history", rowId: "tabHistoryBtn", label: "שיאים", tint: "blue", icon: ICONS.chartIcon, main: false },
    { id: "wod", tab: "wod", rowId: "tabWodBtn", label: "WOD", tint: "purple", icon: ICONS.stopwatchIcon, main: false },
    { id: "me", tab: "me", rowId: "tabMeBtn", label: "אני", tint: "teal", icon: ICONS.communityIcon, main: false },
  ];
  return items;
}
// Any code (the circles layer, an invite landing, a notification tap) that
// needs to open a tab by name goes through here: same effect as tapping it.
window.switchAppTab = function (name) {
  if (!VALID_TABS.includes(name)) return;
  // Leaving Me disarms its delete-everything confirm (COMM-339, Settings folded into Me in BL-107b).
  if (name !== "me") confirmClear = false;
  tab = name;
  closeNavMenu();
  render();
  pageScrollTo(0);
};
function renderBottomTabBar() {
  const group = TAB_GROUP[tab] || "";
  return getNavItems().filter((item) => item.main).map((item) => {
    const isActive = item.group === group;
    return `
      <button class="tabbtn${isActive ? " active" : ""}" id="${item.rowId}" data-action="switch-tab" data-tab="${item.tab}" role="tab" aria-selected="${isActive}" aria-controls="content" tabindex="${isActive ? "0" : "-1"}"${isActive ? ' aria-current="page"' : ""}>
        ${item.icon}
        <span>${esc(item.label)}</span>
      </button>`;
  }).join("");
}
// BL-127: the desktop layout (index.html, "Desktop"). From 1024px the tabs move to a side rail on the
// start side with the avatar (Me), and screens split into two columns. One width test, in CSS and here.
const DESKTOP_MQ = "(min-width: 1024px)";
function isDesktopLayout() {
  try { return !!(window.matchMedia && window.matchMedia(DESKTOP_MQ).matches); } catch (e) { return false; }
}
// The CSS reads html[data-layout="desktop"] inside its own (min-width:1024px) query. theme-init.js
// stamps it before first paint; this keeps it in step. (jsdom applies width queries against a fixed
// 1024px window, so the attribute is what keeps the jsdom suite on the phone layout it models.)
function syncLayoutAttr() {
  const root = document.documentElement;
  if (isDesktopLayout()) root.setAttribute("data-layout", "desktop"); else root.removeAttribute("data-layout");
}
window.isDesktopLayout = isDesktopLayout;
/** Two columns on a wide screen; on a phone the wrappers are display:contents, so nothing moves. */
function dkSplit(a, b, name) {
  return `<div class="dk-split${name ? " dk-split--" + name : ""}"><div class="dk-col dk-col--a">${a}</div><div class="dk-col dk-col--b">${b}</div></div>`;
}
window.dkSplit = dkSplit;
// The side rail: the same three tabs as the bottom bar (getNavItems), then Me. Buttons, not tabs:
// the bottom bar owns the tablist roles and ids, and only one of the two shows at a time.
function renderSideRail() {
  const group = TAB_GROUP[tab] || "";
  const btn = (item, isActive, extra) => `<button type="button" class="rail-btn${isActive ? " active" : ""}" data-action="switch-tab" data-tab="${item.tab}" data-rail="${item.id}"${isActive ? ' aria-current="page"' : ""}${extra || ""}>${item.icon}<span>${esc(item.label)}</span></button>`;
  const tabs = getNavItems().filter((item) => item.main).map((item) => btn(item, item.group === group)).join("");
  const meBtn = document.getElementById("meAvatarBtn");
  const face = meBtn ? (meBtn.querySelector(".header-avatar__face") || meBtn).textContent : "🙂";
  const dot = meBtn && meBtn.classList.contains("has-news") ? '<span class="rail-me__dot" aria-hidden="true"></span>' : "";
  const me = `<button type="button" class="rail-btn rail-me${tab === "me" ? " active" : ""}" data-action="switch-tab" data-tab="me" data-rail="me"${tab === "me" ? ' aria-current="page"' : ""} aria-label="אני: הפרופיל וההגדרות"><span class="rail-me__face" aria-hidden="true">${esc(face || "🙂")}</span>${dot}<span aria-hidden="true">אני</span></button>`;
  return `<div class="rail-tabs">${tabs}</div>${me}`;
}
// The יומן segments (BL-101, brand/s4/ia.md): ימים (calendar and history), שיאים (records),
// מדליות (opens the medals), WOD. At the top of each יומן screen; the S4 profile header and
// screens come in BL-104.
function renderJournalSegments() {
  const segs = [["calendar", "ימים"], ["history", "שיאים"], ["medals", "מדליות"], ["wod", "WOD"]];
  return `<nav class="journal-seg seg" aria-label="יומן">${segs.map(([t, label]) => `<button type="button" data-action="switch-tab" data-tab="${t}" aria-pressed="${tab === t}"${tab === t ? ' aria-current="page"' : ""}>${esc(label)}</button>`).join("")}</nav>`;
}
// The avatar in the header, on every tab (BL-101): the member's emoji once signed in, else the
// first letter of the private log's name, else a neutral face. One tap opens Me.
// The emoji picked at first run (BL-107b), for a member with no circles profile; 🙂 until then.
const LOCAL_EMOJI_KEY = "haimunia-demo:emoji";
function localEmoji() {
  try { const v = localStorage.getItem(LOCAL_EMOJI_KEY); return v && v.length <= 16 ? v : "🙂"; } catch (e) { return "🙂"; }
}
function renderHeaderAvatar() {
  const btn = document.getElementById("meAvatarBtn");
  if (!btn) return;
  const emoji = typeof window.communityProfileEmoji === "function" ? window.communityProfileEmoji() : "";
  const name = shownMemberName();
  // BL-107b: the avatar is an emoji, never a letter: the circles' emoji, else the one picked at first run.
  const face = emoji || localEmoji();
  // BL-116 (BL-111): the emoji in its own span, in the emoji fonts (index.html .header-avatar__face).
  let faceEl = btn.querySelector(".header-avatar__face");
  if (!faceEl) { btn.textContent = ""; faceEl = document.createElement("span"); faceEl.className = "header-avatar__face"; faceEl.setAttribute("aria-hidden", "true"); btn.appendChild(faceEl); }
  if (faceEl.textContent !== face) faceEl.textContent = face;
  btn.classList.toggle("is-current", tab === "me");
  // יומן has its own big avatar in its header (BL-104), so the small one steps aside there.
  btn.hidden = TAB_GROUP[tab] === "journal";
  // There is no bell (S4): news waits in Me, and the avatar carries a dot while there is some.
  const social = typeof window.communityUnreadCount === "function" ? window.communityUnreadCount() : 0;
  const news = social + unseenReleaseNotes().length;
  btn.classList.toggle("has-news", news > 0);
  btn.setAttribute("aria-label", (name ? `אני, ${name}: הפרופיל וההגדרות` : "אני: הפרופיל וההגדרות") + (news ? (social ? `, ${social === 1 ? "התראה חדשה" : social + " התראות חדשות"}` : ", יש עדכון") : ""));
}
// Renders the nav menu's user-info card + the 5 primary rows (+ Community's
// own sub-tab preview, when signed in). Called unconditionally from
// render() on every render, the same "always regenerated, just glued into
// a normally-hidden container" treatment renderSettingsBody() already relies on
// - so the tabAddBtn/tabHistoryBtn/etc. ids these rows carry stay resolvable
// at all times, exactly like the old static tabbar's buttons always were.
// One name (audit M7): signed in with a profile, the name the circles see;
// otherwise the private log's own name.
// BL-120: the local name for the circles layer (a let is not shared across separately evaluated scripts).
window.localUserName = function () { return userName || ""; };
function shownMemberName() {
  const p = typeof window.communityProfileName === "function" ? window.communityProfileName() : "";
  return p || userName;
}
// The drill-in marker every row in the nav menu and the desktop sidebar ends
// with. One function, because it was already typed out twice in
// renderNavSettingsRow() below and is now on renderNavRows' rows too - three
// copies of the same eight attributes is how the fourth one ends up subtly
// different. scaleX(-1) because ICONS.chevron points right and "forward" is
// leftward in an RTL document; see the note above renderWodBenchmarksSection
// for the same rule stated for the literal "›".
function navChevronHtml() {
  return `<span style="transform:scaleX(-1); display:inline-flex; color:var(--color-text-muted); flex-shrink:0;" aria-hidden="true">${ICONS.chevron}</span>`;
}
// The nav menu's rows: one pass over getNavItems(). withIds carries the real
// tabAddBtn/tabHistoryBtn/etc ids and the "tabbtn" class. onlyOther restricts
// the list to the non-main items (the five main ones live in the bottom bar).
function renderNavRows(withIds, onlyOther) {
  const items = onlyOther ? getNavItems().filter((item) => !item.main) : getNavItems();
  return items.map((item) => {
    const isActive = tab === item.tab;
    const idAttr = withIds ? ` id="${item.rowId}"` : "";
    const tabbtnClass = withIds ? " tabbtn" : "";
    return `
      <button class="navrow${tabbtnClass}${isActive ? " active" : ""}"${idAttr} data-action="switch-tab" data-tab="${item.tab}" role="tab" aria-selected="${isActive}" aria-controls="content">
        <span class="icon-chip icon-chip-${item.tint}">${item.icon}</span>
        <span class="nav-label">${esc(item.label)}</span>
        ${navChevronHtml()}
      </button>`;
  }).join("");
}
// Exposed so cloud.js can correct the top-level tab before it re-renders (a
// push-notification or deep-link tap can fire while another tab is up).
window.switchToCommunityTopTab = function () { tab = "community"; };
// A tapped reminder or weekly-summary push opens a core tab (notifications.js, sw.js).
window.haimuniaOpenTab = function (name) { if (VALID_TABS.includes(name)) { tab = name; render(); pageScrollTo(0); } };
function renderNavSettingsRow() {
  // Fresh-eyes audit: on the desktop sidebar (renderDesktopSidebar below)
  // this section header renders in the same persistent column as
  // Community's own "חשבון" subtab (cloud.js, the member's profile/privacy
  // tab) once Community is open - two rows reading "חשבון" a few pixels
  // apart, naming two different things. This one is a single link to
  // app-level Settings, not an account, so the label changes rather than
  // Community's - that one is a normal, unambiguous name for itself on
  // every OTHER screen it appears on.
  return `
    <div class="divider-label">כללי</div>
    <button class="navrow" data-action="open-release-notes">
      <span class="icon-chip icon-chip-steel" aria-hidden="true">✨</span>
      <span class="nav-label">מה חדש באפליקציה</span>
      ${unseenReleaseNotes().length ? `<span class="tab-badge" aria-label="${unseenReleaseNotes().length} חדשים">${unseenReleaseNotes().length}</span>` : ""}
      ${navChevronHtml()}
    </button>
    <button class="navrow" data-action="open-settings">
      <span class="icon-chip icon-chip-steel">${ICONS.settingsIcon}</span>
      <span class="nav-label">הגדרות</span>
      ${navChevronHtml()}
    </button>
    <!-- Owner's call, 2026-09-17: "should be in the hamburger, so people will
         have easy access to report". It was one row inside Settings, under
         עזרה - three taps and a scroll from anywhere, which is three taps too
         many for the one thing a member does when the app is misbehaving. The
         moment you most need to report a fault is the moment you are least
         inclined to go looking for where to do it.
         It STAYS in Settings as well. This is not a move: the two places
         answer different questions - "something is broken right now" belongs
         on the menu you already have open, and "where do I get help" belongs
         under עזרה with the rest of it. Both routes call the same openSupport().
         In renderNavSettingsRow rather than renderNavMenuList so the desktop
         sidebar gets it too - they share this function, and a desktop user
         reporting a fault should not have to find a hamburger that is not
         there.
         No dispatcher change was needed: openSupport() closes the nav menu on
         its first line already. I added a closeNavMenu() here anyway and wrote
         a comment about the stacked overlays it prevented, then reverted it to
         confirm the test caught it - and nothing failed, because there was
         nothing to catch. -->
    <button class="navrow" data-action="open-support">
      <span class="icon-chip icon-chip-steel">${ICONS.helpIcon}</span>
      <span class="nav-label">פנייה</span>
      ${navChevronHtml()}
    </button>`;
}
// The foot of Me (BL-101): what used to live in the menu, now one place every member reaches
// from the avatar, signed in or not: what's new, Settings, support, the version and the credit.
// BL-107b: Settings is folded into Me (renderSettingsBody draws Me's app groups), so the foot is the
// wordmark, the credit once and the version on its own line. Nothing above it repeats.
function renderMeFooter() {
  return `<div class="me-foot"><p class="me-foot__credit"><span class="bl-wm"><svg class="bl-mark" viewBox="0 0 64 64" width="18" height="18" aria-hidden="true"><use href="#boxlogMark"/></svg>${esc(brandName())}</span></p>
    <p class="me-foot__credit" dir="ltr">&copy; Shahaf Rachmany, all rights reserved</p>
    <p class="me-foot__version"><bdi>${esc("גרסה " + APP_VERSION)}</bdi></p></div>`;
}
// S4 rows (brand/s4/proto.html "pageMe"): a group heading over one card of rows. A row is an icon
// tile, a title and a quiet line, and a chevron, a switch or a control at its end.
const S4_ROW_ICONS = {
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 11v6M9 14l3 3 3-3"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 17v-6M9 14l3-3 3 3"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.2 9.2a3 3 0 0 1 5.6 1c0 2-2.8 2.5-2.8 4"/><path d="M12 17.5h.01"/></svg>',
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
};
const S4_CHEV = '<svg class="s4-row__chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
/** One S4 row. attrs carry the action; end is "chev", "" or markup. */
function s4Row({ icon = "", title, sub = "", attrs = "", end = "chev", tag = "button", cls = "" }) {
  const ico = icon ? `<span class="s4-row__ico" aria-hidden="true">${S4_ROW_ICONS[icon] || icon}</span>` : "";
  const tail = end === "chev" ? S4_CHEV : end;
  const type = tag === "button" ? ' type="button"' : "";
  return `<${tag} class="s4-row${cls ? " " + cls : ""}"${type} ${attrs}>${ico}<span class="s4-row__main"><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}</span>${tail}</${tag}>`;
}
// The circles layer (circles-ui.js) draws Me's own groups with the same rows.
window.S4_CHEV = S4_CHEV;
function s4Group(title, body, attrs) {
  return `<section class="s4-group"${attrs || ""}>${title ? `<h2 class="s4-group__h">${esc(title)}</h2>` : ""}${body}</section>`;
}
function renderNavMenuList() {
  // Fresh-eyes audit: for a regular member every main destination already
  // lives in the bottom tab bar (renderNavRows' onlyOther=true correctly
  // renders nothing extra), so this sheet was profile row + one settings
  // link + a full screen of empty navy below it - not a bug, but not a
  // finished screen either. A footer line gives the space a reason to be
  // there without inventing a duplicate action Settings already owns.
  // BL-101: no control opens this list any more (no hamburger). It keeps one button per route
  // with its old id, so deep links, notifications and scripts that name a route by id still
  // reach it; members reach the same screens from the tabs, the יומן segments and the avatar.
  const extraRows = renderNavRows(true, true);
  return (extraRows ? `<div class="nav-destinations" role="tablist" aria-label="מסכים">${extraRows}</div>` : "");
}
// COMM-229. sw.js's notificationclick handler opens a fresh window at
// ?notif=<deep link> when no app window was already open to focus (see
// sw.js). Captured once here at boot, the same way ?tab= already is, and
// handed to the community layer once its own session is ready
// (window.communityHandlePushDeepLink, defined in cloud.js - cloud.js
// evaluates before this file per index.html's script order, but it only
// reads this global from inside an async continuation that resolves after
// every synchronous top-level script - including this one - has run).
// Stripped from the URL immediately so a reload never re-fires it.
const urlNotif = new URLSearchParams(location.search).get("notif");
if (urlNotif) {
  window.__pendingPushDeepLink = urlNotif;
  try {
    const url = new URL(location.href);
    url.searchParams.delete("notif");
    history.replaceState(null, "", url.pathname + (url.search || "") + url.hash);
  } catch (e) { /* not fatal - the pending link still gets consumed once */ }
}
// Live report: "when I move my finger from the left side it opens another
// app or something." manifest.json ships display:standalone - an installed
// PWA's WKWebView still recognizes iOS's own edge-swipe-back gesture even
// though it shows no browser chrome for it. Before this, the ONLY history
// entries this app ever pushed were the dialog-open reservations further
// below (registerAppDialog/syncAppDialogHistoryState), consumed back to
// zero the instant a dialog closed - so on any ordinary screen with nothing
// open, history had nowhere to go, and the edge-swipe gesture fell straight
// through the page to the OS (backgrounding the installed app / the app
// switcher - "opens another app"). Establishing one un-consumable anchor
// entry here, at boot, and re-planting it on any pop that isn't the dialog
// system's own reserved one (see the popstate listener far below, and this
// one), keeps every edge-swipe attempt landing back inside the app instead
// of ever finding real history to fall through to. Placed after the notif-
// param cleanup above (and after cloud.js's own invite-code cleanup, which
// runs first - cloud.js is a `defer` script ordered before this one, see
// index.html): an invite code is a live credential that MUST be scrubbed by
// replaceState() before anything pushes a fresh entry, or the scrubbed URL
// would sit safely on top while the original, credential-bearing entry
// stayed reachable underneath it forever.
try { history.pushState({ appAnchor: true }, ""); } catch (e) { /* history API unavailable in this embedding */ }
window.addEventListener("popstate", () => {
  // appDialogHistoryPushed (declared later in this file) is only ever read
  // here, never written - by the time any popstate can fire, the whole
  // script has finished its first pass and the variable is long since
  // initialized, so the forward reference below is safe.
  if (appDialogHistoryPushed) return; // the dialog-close listener owns this pop instead
  try { history.pushState({ appAnchor: true }, ""); } catch (e) {}
});
let selectedId = MOVEMENTS[0].id;
// COMM-360. selectedId always needs to point at a real movement internally
// (ladder/superset switching, saveSet's exerciseId, movementById lookups
// throughout the log screen) - it can't just be null. This flag is the real
// "has the user actually picked one" signal: false means selectedId is only
// a placeholder, the log screen shows a pick-a-movement prompt instead of
// naming it, and saveSet() refuses to save against it. Flips true from
// choosePickedMovement() (the picker) and startEditEntry() (opening a real
// past set is as explicit a choice as picking one); reset on clearAllData().
let movementExplicitlyChosen = false;
let weight = 20, reps = 5, sets = 1;
// "reps" (weight×reps×sets, the original/default) or "duration" (a timed
// hold/carry — see sanitizeEntry). durationSeconds is that mode's own value,
// kept separate from reps so switching modes never clobbers the other.
let logEntryType = "reps", durationSeconds = 20;
let logDate = todayISO();
// Live bug hunt (2026-09-11): logDate/wodLogDate below are set once (here,
// or on reset-to-today) and read again whenever a set/WOD is actually
// saved - if a session spans midnight and the member never touches the
// date field (the ordinary flow), the stale value silently mis-dates the
// entry with no visible sign anything went wrong. Mirrors
// movementExplicitlyChosen's shape: false means "still tracking today
// live, read it fresh at save time"; true (set only when the field is
// actually touched, or an existing dated entry is opened for edit) means
// "an explicit date was chosen, honor it exactly." See saveSet()/saveWod().
let logDateExplicitlyChosen = false;
// A ladder groups the next saves (different weight/reps each) under one
// groupId, scoped to one exercise/day — see toggleLadderMode() and saveSet().
// Setting ladderPartnerId turns the same group into a superset: exactly two
// exercises alternating rounds under one groupId (see switchLadderExercise
// and openPicker's "partner" target). ladderPrimaryId is fixed at whatever
// selectedId was when the ladder started — selectedId itself keeps changing
// as the user switches between the two exercises, so it can't double as
// "the other one" once they match; these two ids are the stable pair to
// switch between. ladderBlockLabel is an optional free tag ("A"/"B"/"C"/"D")
// for real-world A/B/C session-block programming — set once per group,
// carried by every round saved into it.
let ladderMode = false, ladderGroupId = null, ladderPrimaryId = null, ladderPartnerId = null, ladderBlockLabel = null;
let editingEntryId = null;
// Never allow a future-dated set, even if a user bypasses the date input's
// max attribute (e.g. via devtools) or the device clock is off.
function clampLogDate(v) {
  const clean = cleanISODate(v);
  if (!clean) return todayISO();
  return clean > todayISO() ? todayISO() : clean;
}
// BL-22: the date sheet dots every day that holds a set or a WOD.
if (typeof setDateSheetMarkedDays === "function") setDateSheetMarkedDays(() => new Set([...entries.map((e) => e.date), ...wodEntries.map((w) => w.date)]));
let historyId = null;
let historySearch = "";
const now0 = new Date();
let calYear = now0.getFullYear();
let calMonth = now0.getMonth();
let calSelectedDate = todayISO();

// WOD tab state
let wodEntries = [];
let customWods = [];
let wodSubTab = "log"; // BL-115: "log" with no WOD picked is the library
// COMM-360: null (not WOD_LIBRARY[0].id/"Fran") until the user actually
// picks one, unlike selectedId - there's no internal logic depending on
// this always being a valid WOD, so a real null works. wodById(null) is
// undefined, which renderWodLogSection() and the bottom-bar visibility
// check (render()) already treat as "show the pick-a-WOD empty state, no
// save action".
let selectedWodId = null;
let wodMinutes = 3, wodSeconds = 0, wodRounds = 5, wodReps = 0, wodWeight = 20;
// EMOM-only: one rep count per movement in the selected WOD's rotation,
// index-aligned with its emomMovements — kept in sync with that WOD's own
// movement count by renderWodLogSection whenever it renders.
let wodEmomReps = [];
// Design spec §3.6. THIS WAS `= true`, AND THAT WAS A DATA-INTEGRITY BUG,
// not a copy one. Rx means "as prescribed, at the full prescribed weights".
// A beginner is almost always scaled. Defaulting the toggle to Rx meant the
// app silently recorded her session as harder than it actually was — into a
// history she then cannot audit, because neither word is defined anywhere in
// the product. Every "Rx — <benchmark>" badge sat on the same false premise.
//
// null is a third state and it is the point: nothing is chosen yet, the save
// CTA is disabled, and the member has to say which it was. Read `=== false`
// rather than `!wodRx` everywhere it gates the scaled-weight inputs, because
// null is not "scaled" — it is "unanswered".
let wodRx = null;
let wodScaledWeight = 20;
let wodNotes = "";
// Free-text tag for a partner WOD ("with Dana", a team name, ...) — per
// entry (who you partnered with varies attempt to attempt), unlike
// timeCapSeconds below which describes the WOD itself.
let wodPartnerTag = "";
let wodLogDate = todayISO();
// Live bug hunt (2026-09-11): see logDateExplicitlyChosen's comment above —
// same fix, same shape, for the WOD tab's own date field.
let wodLogDateExplicitlyChosen = false;
let editingWodEntryId = null;
let emomStateWodId = null;
let wodHistoryId = null;
let wodHistorySearch = "";
let wodBuilderOpen = false;
let builderFormat = null;
let builderMovements = bag();
let builderMoveSearch = "";
// EMOM-only: how many minutes the rotation runs. Movement order/targets for
// an EMOM come from builderMovements itself (insertion order = rotation
// order) — see createWodFromBuilder.
let builderEmomMinutes = 10;
// Optional, any non-EMOM format — reference-only, never enforced. 0 = no cap.
let builderTimeCapMinutes = 0;
let confirmClear = false;
let storageOK = true;
let storageLoadFailed = false; // BL-27: the device read failed (not a save)
let storageErrMsg = "";
// Surface write failures instead of swallowing them — a user whose saves are
// silently failing otherwise believes the log is being kept.
function noteStorageError(e) {
  storageOK = false;
  const quota = e && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED");
  storageErrMsg = quota
    ? "אין מקום אחסון פנוי, ייצאו גיבוי ומחקו נתונים ישנים"
    : "השמירה במכשיר נכשלה, הנתונים האחרונים אולי לא נשמרו";
  console.error("storage write failed:", e);
}

// Bodyweight tab state
let bodyweightEntries = [];
let bwWeight = 70;
let bodyweightExpanded = false;

// Body measurements (custom types the user defines, e.g. waist/chest — cm)
let measureTypes = [];
let measureEntries = [];
let measureExpandedId = null;
let measureAddOpen = false;
let measureValues = bag(); // per-type stepper input value, keyed by typeId

let importMessage = "";
let importMsgTimeout = null;
// BL-107b: these confirmations (a note saved, a backup imported, a set saved from a sheet) used to be
// drawn only inside the Settings sheet, so outside it they were never seen. They are a toast now,
// wherever the member is.
function setImportMessage(msg) {
  importMessage = msg;
  if (msg) showToast(msg);
  clearTimeout(importMsgTimeout);
  importMsgTimeout = setTimeout(() => { importMessage = ""; render(); }, 5000);
}

// ---------- Derived helpers ----------
function entriesFor(id, excludeId) { return entries.filter((e) => e.exerciseId === id && e.id !== excludeId); }
// ONE PASS, for a screen that needs MANY exercises' lists in a row.
//
// entriesFor() is a full scan of `entries`, which is right for the Log tab
// asking about the one movement in front of the member. The History tab asks
// about every movement they have ever logged, THREE TIMES each - once for
// bestLiftedSetFor, once for bestEst1RM, once for bestDurationFor - and it
// re-renders on every keystroke of its own search box. At 60 movements and
// 2000 entries that is 360,000 comparisons per keystroke to draw a list of
// collapsed rows.
//
// Built per render and thrown away. No cache and no invalidation, so nothing
// here can ever go stale - the cost of rebuilding it is the one pass the
// screen was going to make anyway.
function entriesByExercise() {
  const byId = new Map();
  for (const e of entries) {
    let list = byId.get(e.exerciseId);
    if (!list) byId.set(e.exerciseId, (list = []));
    list.push(e);
  }
  return byId;
}
// The index is only safe to substitute when the caller wants the WHOLE list
// for an exercise. `excludeId` (used when re-scoring a PR while editing the
// entry that holds it) has to fall through to the real scan, or the excluded
// row would silently count itself.
function exerciseEntryList(id, excludeId, index) {
  if (index && excludeId === undefined) return index.get(id) || [];
  return entriesFor(id, excludeId);
}
// Actual logged working sets from the last N days, most recent first, capped
// so a movement trained daily doesn't flood the entry screen. No warm-up
// concept anywhere here — every row is a real set someone saved.
// BL-107: ONE set formatter for every surface, in S4's form: "62.5 ק״ג · 3×5" (sets × reps), a
// bodyweight set as "3×10 חזרות", a hold as "3×1:00" (" · 20 ק״ג" when loaded). Plain text: put it on
// the page through bidiText()/bidiUnit(), which isolate each number run, so a Hebrew line can never
// paint "3×5" as "5×3" or move the kilograms to the wrong side.
function setText(e) {
  if (!e) return "";
  const n = Math.max(1, Math.round(Number(e.sets) || 1));
  const w = Math.round((Number(e.weight) || 0) * 100) / 100;
  const kg = w > 0 ? `${w} ק״ג` : "";
  if (e.type === "duration") return `${n}×${formatDuration(e.durationSeconds)}${kg ? ` · ${kg}` : ""}`;
  return kg ? `${kg} · ${n}×${e.reps}` : `${n}×${e.reps} חזרות`;
}
// BL-06: N local calendar days ago, by setDate() like daysSinceISODate(). Subtracting N x 24 h lands a day early for the
// hour after the spring DST change (a 23-hour day).
function localISODateDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return localISODate(d);
}
function recentEntriesFor(id, days = 14, cap = 5) {
  const cutoff = localISODateDaysAgo(days);
  return entriesFor(id).filter((e) => e.date >= cutoff).slice(0, cap);
}
// PERCENTAGE WORK OFF THE ESTIMATE.
//
// This app is post-workout management, not a bar-side calculator: you open it
// to record what you did and to work out what to aim for next time. So the
// percentages live under the estimate on the log screen, where a lift is
// being reviewed, and are framed as the NEXT session rather than this one.
//
// The reference is bestEst1RM(), an Epley estimate from real logged sets, and
// NOT a tested single. That is a deliberate trade: it works for every member
// on day one with nothing to fill in, at the cost of being an estimate - a
// number derived from a 5-rep set can sit a few kg either side of a true max.
// The panel says so once, plainly, rather than presenting the figures as
// measured. It is a starting point to adjust from, which is how percentage
// work is used in practice anyway.
//
// Rounded to 2.5 kg because that is what a barbell can actually hold - the
// smallest common plate pair is 1.25 kg a side. An unrounded "77.3 ק״ג" is a
// number nobody can load, and rounding at the point of display keeps the
// arithmetic honest above it.
const PCT_STEPS = [95, 90, 85, 80, 75, 70, 65, 60];
function roundToPlate(kg) { return Math.round(kg / 2.5) * 2.5; }
function formatPlateKg(kg) { return Number.isInteger(kg) ? String(kg) : kg.toFixed(1); }

// ---- The percentage CHIPS, gated on club_features.strength_percentages ----
//
// The same idea as the table above, on the same screen, one step further: a
// row of tappable chips that fills the weight stepper, so a member planning
// 5x5 at 75% does not read a number off a list and then dial it in by hand
// (~22 taps of a 2.5 kg stepper from the empty bar). The chips REPLACE the
// table when the club turns the key on - see renderLogTab. Two percentage
// surfaces on one screen, disagreeing about their rounding, is exactly the
// drift this codebase is prone to.
//
// STRENGTH_PCT_CHIPS is PCT_STEPS' twin and deliberately a superset of it:
// the same 5% ladder, carried down to 50%, because a chip row can hold ten
// options where the collapsed table was a list to read. Descending for the
// reason PCT_STEPS is descending - the heaviest number is the one being
// planned around, so it is read first.
//
// PCT_STEPS and roundToPlate() are left exactly as they are, and that is the
// deliberate half of the drift: they now serve ONLY the pre-key table, where
// "rounded to 2.5 kg, the smallest jump a barbell can hold" is the whole
// argument and there is no member setting to respect. When the key is on, the
// member has answered that question themselves and roundToIncrement() takes
// their answer. Both are reachable, neither is dead, and when the key is on
// club-wide the table and its rounding can be retired together.
const STRENGTH_PCT_CHIPS = [95, 90, 85, 80, 75, 70, 65, 60, 55, 50];
// Nearest multiple of `inc`, float dust rounded out of the answer. 82.5 * 0.7
// is 57.750000000000004 in IEEE 754 and the naive Math.round(x / inc) * inc
// hands back 57.50000000000001 for some inputs - formatPlateKg() would print
// that as "57.5" while an === against 57.5 would not recognise it, which is
// the kind of gap that only ever shows up in the one test nobody wrote. Two
// decimals is well inside every increment offered.
//
// An unknown increment falls back to 2.5 rather than trusting the argument:
// this is fed from a stored setting, and a hand-edited IndexedDB row must not
// be able to put "0" in the divisor.
function roundToIncrement(kg, inc) {
  const step = PCT_INCREMENTS.includes(inc) ? inc : 2.5;
  if (typeof kg !== "number" || !isFinite(kg) || kg <= 0) return 0;
  return Math.round(Math.round(kg / step) * step * 100) / 100;
}
function bestEst1RM(id, excludeId, index) {
  // Duration entries carry est1RM: 0 (see sanitizeEntry) so they can't win
  // this max by accident, but they're filtered explicitly anyway so an
  // exercise logged only as holds correctly reports "no 1RM" (null), not 0.
  const list = exerciseEntryList(id, excludeId, index).filter((e) => e.type !== "duration");
  return list.length ? Math.max(...list.map((e) => e.est1RM)) : null;
}
// The heaviest set actually put on the bar, as opposed to bestEst1RM() just
// above, which is a formula output nobody has ever lifted. The all-time
// records list used to headline the estimate — someone whose heaviest real
// set was 60×5 was told their Back Squat record was "70 kg", while the row
// they could expand said 1RM — / 5RM 60 right underneath it. A UX audit had
// three separate reviewers name that as the single thing most likely to
// make every other number in the app untrustworthy, so the two numbers are
// now separate functions with separate labels everywhere they appear.
// Ties go to the higher rep count, then the later session: same load for
// more reps is the better lift.
function bestLiftedSetFor(id, excludeId, index) {
  const list = exerciseEntryList(id, excludeId, index).filter((e) => e.type !== "duration");
  if (!list.length) return null;
  return list.reduce((best, e) => {
    if (e.weight !== best.weight) return e.weight > best.weight ? e : best;
    if (e.reps !== best.reps) return e.reps > best.reps ? e : best;
    return (e.ts || 0) > (best.ts || 0) ? e : best;
  });
}
function repRecordFor(id, repCount, excludeId) {
  const list = entriesFor(id, excludeId).filter((e) => e.reps === repCount);
  return list.length ? Math.max(...list.map((e) => e.weight)) : null;
}
function bestDurationFor(id, excludeId, index) {
  const list = exerciseEntryList(id, excludeId, index).filter((e) => e.type === "duration");
  return list.length ? Math.max(...list.map((e) => e.durationSeconds)) : null;
}
// Which entry type the Log tab's toggle should default to when an exercise
// is (re)selected — follows whatever this exercise was logged as last time,
// so a hold-only movement like a plank doesn't keep resetting to reps mode.
function inferEntryTypeFor(id) {
  const last = entriesFor(id)[0];
  return last && last.type === "duration" ? "duration" : "reps";
}
// Called right after selectedId changes to a fresh exercise (not while
// editing an existing entry — startEditEntry restores type from the entry
// itself instead).
function syncLogEntryTypeToSelection() {
  logEntryType = inferEntryTypeFor(selectedId);
  if (logEntryType === "duration") {
    const last = entriesFor(selectedId)[0];
    durationSeconds = last.durationSeconds || 20;
  }
}
function activeExercises() {
  const ids = [...new Set(entries.map((e) => e.exerciseId))];
  return ids.map(movementById).filter(Boolean);
}


// ---------- Achievements ----------
// Everything here is derived from data already on this device. No server, no
// account, no comparison between athletes — tiers count personal PRs/weeks,
// never absolute kg, so a bronze/silver/gold badge means the same effort
// regardless of who's training.
const ACHIEVEMENT_PR_CATEGORIES = ["Squat", "Deadlift", "Press", "Olympic", "Pull"];
// Same ladder shape everywhere a tier repeats a behavior at a rising bar:
// an accessible first step, then a clean x5 climb - so "gold" always means
// a comparable order of magnitude more effort than "bronze", not an
// arbitrary per-category number.
// Bronze was `need: 1`, which made the rule literally "1 שיא אישי בקבוצת
// Squat" — so the very first set anyone ever logged in a category minted a
// medal, because with no history every set beats everything on file. That is
// the mechanism behind "5 badges in the first ninety seconds". Design spec
// 5.3.1 moves the first rung to 3, in step with the matching rule in
// saveSet(): nothing is a personal record until there is something to beat.
const PR_TIERS = [{ tier: "bronze", need: 3 }, { tier: "silver", need: 5 }, { tier: "gold", need: 25 }];
// Streaks stay on a calendar ladder instead (month / quarter / half-year) -
// weeks don't take well to a x5 climb, but a shared unit everyone recognizes
// is its own kind of "connected."
const STREAK_TIERS = [{ tier: "bronze", need: 4 }, { tier: "silver", need: 12 }, { tier: "gold", need: 26 }];
// BL-120: the first medal comes with the first logged workout ("האימון הראשון").
const SESSION_MILESTONES = [1, 10, 50, 100, 365];
const TENURE_MILESTONES = [
  { id: "month1", days: 30, label: "חודש במעקב" },
  { id: "month6", days: 182, label: "חצי שנה במעקב" },
  { id: "year1", days: 365, label: "שנה במעקב" },
];

// Point values follow the same non-linear curve trophy/badge systems (PSN,
// Peloton) use so a tier's weight matches its real rarity instead of every
// badge counting the same: bronze≈2.5x, gold≈7.5x. Every family feeds the
// same score, which is the actual "connect everything" move here - a PR
// badge and an Rx badge both move the same number.
const TIER_POINTS = { bronze: 10, silver: 25, gold: 75 };
const MILESTONE_POINTS = 25;
const RX_POINTS = 15;
const CAPSTONE_POINTS = 200;
// Named like the box's own progression, not borrowed esports tiers - and
// deliberately a different vocabulary than bronze/silver/gold so "you're
// Gold level" (badge tier) and "you're at מתקדם" (overall level) never read
// as the same claim. Thresholds step up non-linearly (Peloton: 0-99 / 100-
// 1999 / 2000-14999), scaled to this app's much smaller point pool.
const ATHLETE_LEVELS = [
  { min: 0, name: "מתחיל" },
  { min: 50, name: "מתמיד" },
  { min: 200, name: "מנוסה" },
  { min: 500, name: "מתקדם" },
  { min: 900, name: brandChampionTitle() },
];
function athleteLevel(score) {
  let level = ATHLETE_LEVELS[0];
  for (const l of ATHLETE_LEVELS) { if (score >= l.min) level = l; }
  const idx = ATHLETE_LEVELS.indexOf(level);
  const next = ATHLETE_LEVELS[idx + 1] || null;
  return { name: level.name, min: level.min, next };
}

// Fresh-eyes audit: a brand-new member's very first set unlocked "השיא
// הראשון" (First PR) and the Progress tab read "3 שיאים החודש" after
// exactly one session — because e.isPR (set in saveSet()) is honest
// against everything on file, and with nothing on file yet a movement's
// first few entries trivially beat "nothing". saveSet()'s own
// MIN_ENTRIES_BEFORE_PR already encodes the right rule for the full-screen
// celebration ("nothing is a personal record until there is something to
// beat"); this applies that same rule to every OTHER place a PR gets
// counted or badged, instead of each reading the raw flag independently
// and drifting from it. Referenced before its declaration further down
// this file — safe, since this only runs inside a function body, well
// after MIN_ENTRIES_BEFORE_PR's const binding exists.
// BL-122: by day, not by entry. A session is one entry per set, so the gate counts entries on EARLIER
// days (a lift's first day has nothing to beat however many sets it has), and a day holds at most one
// record per lift: its best set, when it beats the best of every earlier day. Sorted by date, then ts,
// the same order donePrFor and src/progress.js repMaxPrs use, so a backdated set agrees everywhere.
function celebratablePrEntryIds() {
  const ids = new Set();
  const byMovement = bag();
  // Duration entries carry est1RM: 0 (see sanitizeEntry) — skip them so a
  // hold-only movement (e.g. a dead hang under Pull) can't register a
  // phantom 0kg "PR" the first time it's logged.
  for (const e of entries) { if (e.type !== "duration") (byMovement[e.exerciseId] ||= []).push(e); }
  for (const movId of Object.keys(byMovement)) {
    const list = byMovement[movId].sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.ts || 0) - (b.ts || 0));
    let max = -Infinity, prior = 0;
    for (let i = 0; i < list.length;) {
      let j = i, top = list[i];
      while (j < list.length && list[j].date === list[i].date) { if (list[j].est1RM > top.est1RM) top = list[j]; j++; }
      if (top.est1RM > max) {
        if (prior >= MIN_ENTRIES_BEFORE_PR) ids.add(top.id);
        max = top.est1RM;
      }
      prior += j - i;
      i = j;
    }
  }
  return ids;
}
// Live bug hunt (2026-09-11): entry.isPR is the raw, honest-against-
// everything-on-file flag saveSet() computes at save time - correct for
// renderDetailCard()'s own history chart, which never reads this field and
// recomputes its PR dots fresh every render, but three OTHER surfaces (the
// day list's flame icon, the calendar's per-day dot/aria-label, and its
// "ימי שיא" stat) read the stored flag directly. That flag isn't gated by
// MIN_ENTRIES_BEFORE_PR the way celebratablePrEntryIds() already gates
// every other PR-count/badge surface (so a movement's trivial first-ever
// entry shows a "record" flame), and it's never retroactively cleared when
// a later edit changes the real running max, unlike celebratablePrEntryIds()
// which recomputes from scratch on every call. Duration entries are outside
// celebratablePrEntryIds() itself (see its own comment above) and keep
// reading the raw flag — there's no equivalent gate for that metric.
function isFlameworthyEntry(entry, celebratableIds) {
  return entry.type === "duration" ? !!entry.isPR : celebratableIds.has(entry.id);
}
function categoryPRCounts() {
  const counts = bag();
  const celebratable = celebratablePrEntryIds();
  for (const e of entries) {
    if (!celebratable.has(e.id)) continue;
    const mov = movementById(e.exerciseId);
    if (!mov || !ACHIEVEMENT_PR_CATEGORIES.includes(mov.category)) continue;
    counts[mov.category] = (counts[mov.category] || 0) + 1;
  }
  return counts;
}
function loggedDates() { return [...entries.map((e) => e.date), ...wodEntries.map((e) => e.date)]; }
function totalSessions() { return new Set(loggedDates()).size; }
// WHOLE LOCAL CALENDAR DAYS between an ISO date and today.
//
// Live bug hunt (2026-09-11): raw ms-division drifts by the DST offset around
// a spring-forward/fall-back transition, which can flip a day count
// off-by-one right at local midnight once the drift accumulates.
// It counts local calendar days with setDate(), not milliseconds.
//
// Extracted from daysSinceBoxStart() when the benchmark retest reminder
// needed the same arithmetic. A second copy of a DST-correct day count is the
// exact shape of this codebase's characteristic defect - a right line with a
// missed twin (CLAUDE.md, "Sibling drift") - and the twin here would have
// been silent: a reminder one day early, twice a year, for one member.
function daysSinceISODate(iso) {
  if (!iso) return null;
  const start = new Date(iso + "T00:00:00");
  if (!isFinite(start.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  start.setHours(0, 0, 0, 0);
  return Math.round((today.getTime() - start.getTime()) / 86400000);
}
function daysSinceBoxStart() {
  if (!boxStartDate) return null;
  return daysSinceISODate(boxStartDate);
}
function earnedRxWodIds() { return new Set(wodEntries.filter((e) => e.rx).map((e) => e.wodId)); }
function loggedCategories() {
  const cats = new Set();
  for (const e of entries) { const m = movementById(e.exerciseId); if (m) cats.add(m.category); }
  return cats;
}
function isWellRounded() {
  const cats = loggedCategories();
  return ACHIEVEMENT_PR_CATEGORIES.every((c) => cats.has(c));
}

function allGoldPRsEarned() { return ACHIEVEMENT_PR_CATEGORIES.every((cat) => (categoryPRCounts()[cat] || 0) >= 25); }
// UX audit: the welcome dialog asks when you started at the box, and a date
// typed there used to be sufficient, on its own, to earn every וותק badge
// whose threshold it cleared — three full-screen celebrations inside the
// first ninety seconds, before a single set had been logged. The date is
// self-reported and costs nothing to type, so it can't be the whole bar.
// The badge still measures tenure, exactly as its rule text says; it just
// won't unlock for someone who has never trained in the app. One session is
// deliberately a low bar — this is about "praise that costs nothing", not
// about making seniority hard to earn.
function tenureMilestoneEarned(m) {
  const d = daysSinceBoxStart();
  return d !== null && d >= m.days && totalSessions() >= 1;
}
function allTenureEarned() {
  return TENURE_MILESTONES.every(tenureMilestoneEarned);
}
// Mirrors how a PlayStation Platinum trophy works: one capstone that unlocks
// only once every other top-shelf badge is in, rather than its own separate
// bar to clear. It's the one badge that ties every family together.
function capstoneEarned() {
  return allGoldPRsEarned() && weeksMetEver() >= 26 && isWellRounded() && allTenureEarned();
}

// BL-10R: medal names in Hebrew (the stored category keys stay English).
const MEDAL_CAT_HE = { Squat: "סקוואט", Deadlift: "דדליפט", Press: "לחיצות", Olympic: "הרמות אולימפיות", Pull: "משיכות" };
const ACHIEVEMENTS = [
  {
    id: "capstone", group: "capstone", glyph: "home",
    // BL-107: no champion title and no metals: the last medal is named for what it takes.
    name: "כל הדרך",
    rule: "כל מדליות השיאים, 26 שבועות ביעד, אתלט שלם וכל מדליות הוותק",
    earned: capstoneEarned,
    points: CAPSTONE_POINTS,
  },
  ...ACHIEVEMENT_PR_CATEGORIES.flatMap((cat) => PR_TIERS.map((t) => ({
    id: `pr-${cat}-${t.tier}`, group: "pr", tier: t.tier, cat, glyph: "bar",
    // BL-107: named by the count, not by a metal (ia.md: no tiers, no points).
    name: `${MEDAL_CAT_HE[cat] || CATEGORY_LABELS[cat]}: ${t.need} שיאים`,
    // The caption is read directly under the medal's own name, so it does
    // not repeat it: the name already says which group and which tier, and
    // "Squat — ברונזה / 3 שיאים אישיים בקבוצת Squat" spent its only line of
    // 11px text saying "Squat" a second time instead of saying what the
    // three are. Same edit, same reason, on every rule below that restated
    // its own name.
    rule: "כל שיא אישי בתרגילים האלה נספר",
    earned: () => (categoryPRCounts()[cat] || 0) >= t.need,
    points: TIER_POINTS[t.tier],
    // need/current: fresh-eyes audit, "next up" nudge. Explicit fields
    // (not re-derived from `rule`'s free text or `earned`'s closure) so
    // nearestUpcomingAchievement() can compute a real distance-to-unlock
    // generically across every countable achievement group, without
    // parsing Hebrew strings or duplicating each group's own metric.
    need: t.need, current: () => categoryPRCounts()[cat] || 0,
  }))),
  ...STREAK_TIERS.map((t) => ({
    id: `streak-${t.tier}`, group: "streak", tier: t.tier, glyph: "chevrons",
    name: `${t.need} שבועות ביעד`,
    // BL-106: lifetime weeks met (the one count), never a run; a missed week takes nothing away.
    rule: "שבוע שלא הושג לא מוחק כלום",
    earned: () => weeksMetEver() >= t.need,
    points: TIER_POINTS[t.tier],
    need: t.need, current: () => weeksMetEver(),
  })),
  ...SESSION_MILESTONES.map((n) => ({
    id: `sessions-${n}`, group: "milestone", glyph: "home",
    name: `${n === 1 ? "האימון הראשון" : n + " אימונים"}`,
    rule: n === 1 ? "נרשם אימון ראשון ביומן" : "ימים שונים שנרשם בהם אימון",
    earned: () => totalSessions() >= n,
    points: MILESTONE_POINTS,
    need: n, current: () => totalSessions(),
  })),
  ...TENURE_MILESTONES.map((m) => ({
    id: `tenure-${m.id}`, group: "milestone", glyph: "flame",
    name: m.label,
    rule: "נספר לפי תאריך ההתחלה שרשמתם",
    earned: () => tenureMilestoneEarned(m),
    points: MILESTONE_POINTS,
    // Design spec 5.2, tier C. Tenure is a fact about the calendar, not
    // something the member did in a session — it still unlocks, still shows
    // in the list and still scores points, it just never interrupts with a
    // full-screen card. Nothing else in ACHIEVEMENTS carries this flag.
    silent: true,
  })),
  {
    id: "well-rounded", group: "milestone", glyph: "chevrons",
    name: "אתלט שלם",
    rule: "תרגיל אחד לפחות מכל סוג (סקוואט, דדליפט, לחיצות, הרמות אולימפיות, משיכות)",
    earned: () => isWellRounded(),
    points: MILESTONE_POINTS,
  },
  ...WOD_LIBRARY.map((w) => ({
    id: `rx-${w.id}`, group: "rx", glyph: "bar",
    name: `Rx: ${w.name}`,
    rule: "רישום ראשון כ-Rx",
    earned: () => earnedRxWodIds().has(w.id),
    points: RX_POINTS,
  })),
];

// BL-106 (S4 "journalMedals"): a calm round tile on the group's member tint with a line icon,
// the name and the rule; a locked medal is an outlined well with a lock. Token colours only, no
// metal. Earned and locked come from the same rules as before.
const MEDAL_TINT = { pr: "sun", streak: "sage", milestone: "sky", rx: "lilac", capstone: "sun" };
const MEDAL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="14" r="6"/><path d="M8.5 9.2L6 3h4l2 4 2-4h4l-2.5 6.2"/></svg>';
const MEDAL_LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/></svg>';
// BL-117: the server's medal codes (member_achievements) that are the same medal as one here.
// Those mark the local medal earned and carry its share control; a code with no local twin is
// drawn as an earned medal of its own. One list of medals, in יומן only.
function localMedalIdFor(code) {
  const m = /^(sessions|consistency_weeks|anniversary_year)_(\d+)$/.exec(String(code || ""));
  if (code === "well_rounded") return "well-rounded";
  if (code === "first_workout") return "sessions-1";
  if (!m) return "";
  const n = Number(m[2]);
  if (m[1] === "sessions") return SESSION_MILESTONES.includes(n) ? `sessions-${n}` : "";
  if (m[1] === "consistency_weeks") { const t = STREAK_TIERS.find((x) => x.need === n); return t ? `streak-${t.tier}` : ""; }
  return n === 1 ? "tenure-year1" : "";
}
// BL-120: a countable medal ahead says how far along it is ("2 מתוך 3"), never a bar.
function medalProgressHtml(ach) {
  if (typeof ach.need !== "number" || typeof ach.current !== "function") return "";
  const have = Math.max(0, Math.min(ach.need, Math.floor(Number(ach.current()) || 0)));
  return `<div class="medal-progress" data-medal-progress="${have}/${ach.need}"><span class="num">${have}</span> מתוך <span class="num">${ach.need}</span></div>`;
}
function renderMedal(ach, earned, server) {
  const tint = MEDAL_TINT[ach.group] || "sky";
  const symbol = `<span class="medal-mark${earned ? ` t-${tint}` : ""}" aria-hidden="true">${earned ? MEDAL_ICON : MEDAL_LOCK}</span>`;
  // title is a nice-to-have for desktop; it never shows on a touch screen,
  // so EVERY badge prints the rule as a visible caption.
  //
  // Real device report (2026-09-15, first time this app was ever opened on a
  // phone): the caption used to be `earned ? "" : rule`, so the one medal the
  // athlete had actually won was the only one on the screen with no text under
  // it at all - "Squat — ברונזה" and nothing else, sitting next to a locked
  // "Deadlift — ברונזה / 3 שיאים אישיים בקבוצת Deadlift" that explained
  // itself fully. Exactly backwards: the earned medal is the one you want to
  // read, because the rule is the record of what you did to get it. The
  // desktop `title` above carried that text and a touch screen never shows a
  // title, which is the same defect the comment directly above this one was
  // already written about - the fix had simply only ever been applied to the
  // locked half.
  const share = server && typeof window.communityMedalShareHtml === "function" ? window.communityMedalShareHtml(server) : "";
  return `<div class="medal-badge ${ach.group === "capstone" ? "capstone-badge" : ""} ${earned ? "earned" : "locked"}" title="${esc(ach.rule)}"${server ? ` data-achievement-id="${esc(server.id)}"` : ""}>
    ${symbol}
    <div class="medal-name">${esc(ach.name)}</div>
    <div class="medal-rule">${esc(ach.rule)}</div>${!earned ? medalProgressHtml(ach) : ""}${share ? `<div class="medal-share">${share}</div>` : ""}
  </div>`;
}
function renderAchievementsContent() {
  const earnedMap = bag();
  // Live bug hunt (2026-09-11): a.earned() recomputes from scratch on every
  // render (categoryPRCounts() etc. walk `entries` chronologically), so an
  // unrelated edit to an OLDER entry - a plain correction, nowhere near the
  // badge itself - could drop the running PR count back under a tier's
  // threshold and silently re-lock an already-celebrated medal, regressing
  // the score/level computed from this same map below with it. A medal is
  // meant to be permanent once earned - seenAchievementIds already tracks
  // exactly that ("has this ever been true"), added to the moment a badge is
  // first detected (claimNewlyEarned()) and never removed - so it doubles as
  // the "stays earned" record with no new persisted state needed.
  for (const a of ACHIEVEMENTS) earnedMap[a.id] = a.earned() || seenAchievementIds.has(a.id);

  // BL-107 (S4): one calm list, what was earned first, then what is still ahead. No sections by
  // category, no next-medal bar, no tiers. Each medal keeps its id, so what was earned stays earned.
  const boxStartPrompt = boxStartDate ? "" : `
    <button data-action="open-profile-from-achievements" class="row ach-start">
      <span class="row__main"><b>תאריך התחלה</b><span>פותח את מדליות הוותק</span></span><span class="chev" aria-hidden="true">${ICONS.chevronsLeft}</span>
    </button>`;
  // BL-117: what the server holds for me counts as earned here too (one state), and a code with no
  // medal of its own here is drawn as one; Me no longer keeps a second list.
  const server = typeof window.communityEarnedMedals === "function" ? window.communityEarnedMedals() : [];
  const serverFor = {};
  const serverOnly = [];
  for (const m of server) {
    const id = localMedalIdFor(m.code);
    if (id && !serverFor[id]) { serverFor[id] = m; earnedMap[id] = true; } else serverOnly.push(m);
  }
  const earned = ACHIEVEMENTS.filter((a) => earnedMap[a.id]);
  const earnedHtml = earned.map((a) => renderMedal(a, true, serverFor[a.id] || null))
    .concat(serverOnly.map((m) => renderMedal({ id: m.code, group: "milestone", name: m.title, rule: m.explanation || "" }, true, m))).join("");
  // BL-115: never a wall of locks. Ahead are the three closest (countable ones by how much is left,
  // as a share of the goal), then the rest is one quiet line. The 59 definitions stay (the server
  // and earned medals keep their ids); only what is drawn changes.
  const left = (a) => (typeof a.need === "number" && typeof a.current === "function" ? Math.max(0, a.need - a.current()) / a.need : 2);
  const locked = ACHIEVEMENTS.filter((a) => !earnedMap[a.id] && a.group !== "capstone" && a.group !== "rx");
  // BL-117: only the next tier of each family is ahead (the PRs of one group, weeks met, sessions,
  // tenure): "50 אימונים" waits until "10 אימונים" is earned. ACHIEVEMENTS lists tiers in order.
  const family = (a) => (a.group === "pr" ? `pr-${a.cat}` : a.group === "streak" ? "streak" : /^sessions-/.test(a.id) ? "sessions" : /^tenure-/.test(a.id) ? "tenure" : a.id);
  const nextTiers = locked.filter((a, i) => locked.findIndex((b) => family(b) === family(a)) === i);
  const ahead = nextTiers.sort((a, b) => left(a) - left(b)).slice(0, 3);
  const later = ACHIEVEMENTS.filter((a) => !earnedMap[a.id]).length - ahead.length;
  // BL-106 (S4): מדליות is a יומן segment, a page of its own (the "medals" route), not a sheet.
  return `
    <section class="scene-page scene-page--medals" aria-labelledby="pageTitle-medals">
      ${renderJournalHeader("pageTitle-medals")}
      <div class="scene-sheet">
    <p class="records-note">בלי ניקוד. מה שהושג נשאר.</p>
    <h2 class="day-h">הושגו</h2>
    ${earnedHtml ? `<div class="ach-grid">${earnedHtml}</div>` : `<div class="empty">עוד אין מדליה. הראשונה מגיעה עם האימונים הראשונים.</div>`}
    <h2 class="day-h">בהמשך</h2>
    ${boxStartPrompt ? `<div class="rows ach-start-rows">${boxStartPrompt}</div>` : ""}
    <div class="ach-grid">${ahead.map((a) => renderMedal(a, false)).join("")}</div>
    ${later > 0 ? `<p class="records-note ach-later">ועוד ${later === 1 ? "מדליה אחת" : `<span class="num">${later}</span> מדליות`} בהמשך הדרך.</p>` : ""}
      </div>
    </section>
  `;
}
// BL-106: the medals open as the יומן segment (the "medals" route), never a sheet. Kept as the one
// way in for any caller that names it.
function openAchievements() { tab = "medals"; render(); pageScrollTo(0); }

// Which badges the athlete has already been shown a celebration for, so a
// save only pops the modal for what's genuinely new this time.
const SEEN_ACHIEVEMENTS_KEY = "haimunia-demo:seenAchievements";
let seenAchievementIds = new Set();
async function loadSeenAchievements() {
  try {
    const v = await bootSetting(SEEN_ACHIEVEMENTS_KEY);
    if (Array.isArray(v)) {
      seenAchievementIds = new Set(v);
      seenAchievementsLoaded = true;
      // BL-115: whatever the log already earns at open was earned by past workouts (history synced or
      // restored since the list was written, or a medal a release added), so it joins the list
      // quietly. Otherwise the first save after it announces "5 מדליות חדשות" for old work.
      backfillSeenAchievements();
      return;
    }
  } catch (e) { /* fall through to baseline */ }
  // First time this ships: baseline whatever's already earned silently, so
  // existing progress doesn't trigger a flood of celebrations on next open.
  seenAchievementIds = new Set(ACHIEVEMENTS.filter((a) => a.earned()).map((a) => a.id));
  seenAchievementsLoaded = true;
  dbSetSetting(SEEN_ACHIEVEMENTS_KEY, [...seenAchievementIds]).catch(() => {});
}
// Silently adds what is earned now. Only after the stored list was read: the list is also the
// "stays earned" record, so writing it from an empty set at start-up would drop medals.
let seenAchievementsLoaded = false;
function backfillSeenAchievements() {
  if (!seenAchievementsLoaded) return;
  let added = false;
  for (const a of ACHIEVEMENTS) if (!seenAchievementIds.has(a.id) && a.earned()) { seenAchievementIds.add(a.id); added = true; }
  if (added) dbSetSetting(SEEN_ACHIEVEMENTS_KEY, [...seenAchievementIds]).catch(() => {});
}
function newlyEarnedAchievements() {
  return ACHIEVEMENTS.filter((a) => a.earned() && !seenAchievementIds.has(a.id));
}
// COMM-130/131. The non-attendance community achievement engine, client
// half. ach_evaluate is service-role only and no server event is emitted for
// a privately logged lift, so the offline numbers this app already computes
// (session count, week streak, summed PR count, first Rx, tenure) are what
// reach member_achievements - through the ach_claim RPC, only when the member
// is in the community. This never posts anything: a claimed unlock only
// offers a share, see COMM-134 in cloud.js. Codes and thresholds mirror
// docs/community/achievement-seed.md; the schema follow-up inserts the rows.
function communityMilestoneCodes() {
  const codes = [];
  const sessions = totalSessions();
  for (const n of [1, 10, 25, 50, 100, 250]) {
    if (sessions >= n) codes.push(n === 1 ? "first_workout" : `sessions_${n}`);
  }
  // BL-106: the consistency codes count lifetime weeks met (weeksMetEver, the one count), not a run of
  // weeks: a missed week takes nothing away. The codes keep their ids, so what was claimed stays claimed.
  const metWeeks = weeksMetEver();
  for (const n of [4, 12, 26, 52]) if (metWeeks >= n) codes.push(`consistency_weeks_${n}`);
  const prTotal = Object.values(categoryPRCounts()).reduce((s, n) => s + n, 0);
  for (const n of [1, 10, 25, 50, 100]) {
    if (prTotal >= n) codes.push(n === 1 ? "first_pr" : `pr_${n}`);
  }
  if (isWellRounded()) codes.push("well_rounded");
  if (earnedRxWodIds().size >= 1) codes.push("first_rx");
  // Same gate as tenureMilestoneEarned() above, for the same reason: an
  // anniversary claimed off a self-typed signup date with nothing logged
  // behind it is exactly the unearned praise the audit flagged, and this
  // one leaves a permanent row in member_achievements.
  const tenure = daysSinceBoxStart();
  if (tenure !== null && sessions >= 1) {
    for (const y of [1, 2, 3, 5]) if (tenure >= y * 365) codes.push(`anniversary_year_${y}`);
  }
  return codes;
}
const COMMUNITY_CLAIMED_KEY = "haimunia-demo:communityClaimedAchievements";
// WHOSE training log this device holds. The log itself is deliberately
// device-local and server-less ("נשמר במכשיר הזה בלבד"), and that is a feature -
// but the community layer is a separate identity that can change under it, and
// on a shared phone the two drifted apart with no one noticing.
//
// FOUND BY WALKING IT (round 10): a coach logged a WOD on her own phone, signed
// out of the community, and handed the phone to a teammate, who signed in as
// himself. The club-WOD card then offered HIM her 18:30 Rx as his own result to
// publish - and publishing it wrote her effort to club_wod_results under his
// user_id. He had not trained. She had nothing on the board. Plausible on a
// coach demoing the app, on training partners sharing a phone, on a gym kiosk.
//
// The binding is deliberately NOT destructive and does NOT hide the member's own
// history. Nothing local is deleted or concealed on the strength of an identity
// guess - the only thing gated is the CLUB-FACING bridge, which is where the
// actual harm was: presenting one person's numbers to another as theirs, and
// publishing them under the wrong name.
const LOG_OWNER_KEY = "haimunia-demo:logOwnerUserId";
let logOwnerUserId = null;
let logOwnedByOther = false;
// Called by cloud.js whenever a community identity becomes known, alongside
// adoptCommunityDisplayName(). Three cases, and the FIRST is the common one:
//   nothing stored  -> adopt. Training locally and joining the club later is the
//                      normal path, and that log genuinely is the new member's.
//   same id         -> their own device. Nothing changes.
//   different id    -> this log was built by somebody else. Club-facing reads
//                      go quiet until they are the signed-in member again.
window.haimuniaBindLogOwner = async function (userId) {
  const id = typeof userId === "string" && userId ? userId : null;
  if (!id) return;
  if (logOwnerUserId === null) {
    try { logOwnerUserId = (await dbGetSetting(LOG_OWNER_KEY)) || null; } catch (e) { logOwnerUserId = null; }
  }
  if (!logOwnerUserId) {
    logOwnerUserId = id;
    dbSetSetting(LOG_OWNER_KEY, id).catch(noteStorageError);
  }
  const wasOwnedByOther = logOwnedByOther;
  logOwnedByOther = logOwnerUserId !== id;
  if (wasOwnedByOther !== logOwnedByOther) render();
};
// Whether the club-facing bridges may speak for this log. Exported so the
// notice in the club card and the bridges themselves cannot disagree.
window.haimuniaLogIsOwnedByAnotherMember = function () { return logOwnedByOther; };
let communityClaimedCodes = new Set();
async function loadCommunityClaimed() {
  try {
    const v = await bootSetting(COMMUNITY_CLAIMED_KEY);
    if (Array.isArray(v)) communityClaimedCodes = new Set(v);
  } catch (e) { /* first run, nothing claimed yet */ }
}
// Sends only the codes not sent before from this device. ach_claim is
// idempotent for non-repeatable codes, so a stale local set never
// double-writes server-side; the guard just keeps the call small and quiet.
// Live bug hunt, round 10 (2026-09-11): fresh codes used to be marked
// claimed (and persisted to disk) BEFORE knowing whether the server had
// actually received them, and the RPC call was never awaited - confirmed
// live, an achievement crossed while offline was permanently marked
// claimed on this device, the rejected RPC surfaced as an uncaught "Failed
// to fetch", and the real Community-side record (member_achievements) was
// never written - and never retried, even once connectivity came back,
// because the code was already (wrongly) considered claimed. Now only
// marks a code claimed once claimCommunityAchievements() confirms the
// server actually processed the request (returns an array, even an empty
// one) rather than failing (returns null, the same shape as an offline
// fetch or a caught exception) - see that function's own comment.
async function syncCommunityMilestones() {
  if (typeof window.isCommunitySignedIn !== "function" || !window.isCommunitySignedIn()) return;
  if (typeof window.claimCommunityAchievements !== "function") return;
  const fresh = communityMilestoneCodes().filter((c) => !communityClaimedCodes.has(c));
  if (!fresh.length) return;
  let written;
  try { written = await window.claimCommunityAchievements(fresh); } catch (e) { written = null; }
  if (!Array.isArray(written)) return; // offline/failed - fresh stays unclaimed, retried on the next sync
  for (const c of fresh) communityClaimedCodes.add(c);
  dbSetSetting(COMMUNITY_CLAIMED_KEY, [...communityClaimedCodes]).catch(noteStorageError);
}

// Marks everything newly earned as seen (so nothing pops later out of
// context) and returns only the badges allowed to interrupt. A silent badge
// is still earned, still listed and still scored — see the `silent` flag on
// the tenure milestones and design spec 5.2 tier C.
function claimNewlyEarned() {
  const newlyEarned = newlyEarnedAchievements();
  if (!newlyEarned.length) return [];
  for (const a of newlyEarned) seenAchievementIds.add(a.id);
  dbSetSetting(SEEN_ACHIEVEMENTS_KEY, [...seenAchievementIds]).catch(noteStorageError);
  return newlyEarned.filter((a) => !a.silent);
}
function checkForNewAchievements() {
  syncCommunityMilestones();
  const loud = claimNewlyEarned();
  if (!loud.length) return;
  announceNewMedals(loud);
}
// BL-107: a new medal is one line, never a second overlay. On the done screen when it is open
// (S4 has one celebration surface), otherwise in the toast, after what was saved.
function newMedalsLine(badges) {
  return badges.length === 1 ? `מדליה חדשה: \u2068${badges[0].name}\u2069` : `${badges.length} מדליות חדשות`;
}
function announceNewMedals(badges, savedLabel) {
  if (!badges || !badges.length) return;
  const line = newMedalsLine(badges);
  if (momentState && momentState.model && momentState.step !== "share") {
    momentState.model.medalLine = line;
    paintMoment();
    return;
  }
  showToast(savedLabel ? `${savedLabel}. ${line}` : line);
  render();
}
// prLabel: a short "Exercise — 92.5 kg" style string when this save itself
// was a personal record, or null. Badges and a plain PR can land in the
// same save (a PR that also crosses a tier threshold) - one popup covers
// both instead of firing twice back to back.
// BL-27: `undo`, when given, takes the new record back out; the save's toast then offers בטלו.
function celebrateAfterSave(prLabel, savedLabel, undo) {
  syncCommunityMilestones();
  const newBadges = claimNewlyEarned();
  if (newBadges.length) {
    announceNewMedals(newBadges, prLabel ? null : savedLabel);
    if (!prLabel) return;
    showCelebration(prLabel, []);
    return;
  }
  if (!prLabel) {
    // FOUND BY WALKING IT (round 10): an ordinary save - not a first entry, not
    // a PR, not a new badge - gave the member almost nothing back. The button
    // stayed enabled with the same weight and reps still loaded, and the only
    // change on screen was one more line in the session list. A member unsure
    // whether the tap registered tapped again and logged the set twice.
    //
    // A confirmation, not a dedupe: two identical sets ARE a normal thing to
    // log (three sets of 90x5 is three real rows), so refusing or merging the
    // second one would break the most ordinary flow in the app to fix a
    // feedback problem. Telling the member the save landed is the actual fix.
    // render() is what PAINTS a toast - showToast() only stores it (see the
    // note beside the restore-failed toast). Both callers here have already
    // rendered by this point, so without this the confirmation would sit in
    // pendingToast until some unrelated render happened to flush it, which is
    // to say: it would look implemented and do nothing.
    if (savedLabel) { if (typeof undo === "function") offerUndo(savedLabel, undo); else showToast(savedLabel); render(); }
    return;
  }
  showCelebration(prLabel, newBadges);
}
// Design spec §1.2 S4 / §5.2 tier A, entry 1: the member's first-ever saved
// entry, framed as ARRIVAL rather than as a record.
//
// Two things this deliberately is not. It is not a medal - with no history
// every set is trivially a personal best, and a card that says שיא אישי on
// day one is precisely how a member learns the phrase means nothing (which
// is what the beginner persona concluded, in those words). And it is not an
// extra interruption: before this, the first save produced no acknowledgment
// at all, because §5.3's PR gates correctly withhold one. The app's single
// most important moment had no response to it. This is that response, and
// it is the only full-screen card a member can receive on day one.
//
// It also earns the right to ask the next question: S5's backup-consent card
// renders on the screen behind this one, so the app has given something
// before it asks for anything.
function celebrateFirstLog(label) {
  firstLogCelebrated = true;
  dbSetSetting(FIRST_LOG_CELEBRATED_KEY, true).catch(noteStorageError);
  // Claimed, not skipped: claimNewlyEarned() is what marks a badge seen, so
  // routing around it would silently swallow anything that legitimately
  // unlocked on this same save. Since BL-120 entry one earns "האימון הראשון"
  // (sessions-1), and it rides along inside this one card rather than
  // queueing a second one behind it. Still no שיא אישי on day one.
  syncCommunityMilestones();
  const badges = claimNewlyEarned();
  showCelebration(label, badges, {
    arrival: true,
    title: "הרישום הראשון שלכם נשמר",
    sub: "מכאן זה מצטבר. כל אימון שתרשמו יופיע ביומן ובגרפים.",
  });
}
let celebrationOpenerEl = null;
// UX audit: a celebration rendered on top of the 5-screen onboarding
// explainer and hid it — both are .modal-overlay at the same z-index:50, so
// two open at once stack by DOM order, not by which one is logically on top
// (cloud.js hit the identical class of bug, see COMM-234 there). The
// walkthrough is a flow you step through, not something to be interrupted,
// so a celebration that lands while it is open is held and replayed on
// close instead of being dropped: the badge is already marked seen by the
// time we get here, so dropping it would silently swallow it.
//
// Generalised past the one overlay that was caught: the rule is that at most
// one .modal-overlay carries .open at a time, so the celebration waits for
// ANY registered app dialog, not just the explainer. The dialog registry
// (registerAppDialog / APP_DIALOGS, further down this file) already knows
// which ones are open, so this is a gate in front of existing infrastructure
// rather than new bookkeeping.
//
// Two entries are excluded, both deliberately:
//   - "celebration" itself, or it could never open.
//   - "welcome", the boot-time first-run sheet. It owns focus and traps it,
//     so no logging action is reachable while it is up; and its own exit
//     path (saveWelcomeForm) closes it before running the achievement check,
//     so gating on it would only ever defer popups that cannot occur through
//     the UI. Onboarding, which that same exit path opens straight after, IS
//     included — that is the stack the audit actually photographed.
const CELEBRATION_NON_BLOCKING_DIALOGS = ["celebration", "welcome"];
let deferredCelebration = null;
function blockingDialogOpen() {
  for (const key in APP_DIALOGS) {
    if (CELEBRATION_NON_BLOCKING_DIALOGS.indexOf(key) >= 0) continue;
    try { if (APP_DIALOGS[key].isOpen()) return true; } catch (e) { /* overlay not in the DOM yet */ }
  }
  return false;
}
// The post-workout moment waits behind a blocking dialog the same way a badge does.
let deferredMoment = null;
function flushDeferredCelebration() {
  if (deferredMoment && !blockingDialogOpen()) {
    const held = deferredMoment;
    deferredMoment = null;
    openWorkoutMoment(held.model, held.opts);
    return;
  }
  if (!deferredCelebration || blockingDialogOpen()) return;
  const held = deferredCelebration;
  deferredCelebration = null;
  showCelebration(held.prLabel, held.badges, held.opts);
}
// opts, when given, overrides the two lines of framing this card writes
// about itself: { title, sub }. Only the arrival card (§5.2 tier A #1) uses
// it, and it exists because that card must NOT say שיא אישי - see
// celebrateFirstLog() for why that distinction is the whole point.
function showCelebration(prLabel, badges, opts) {
  if (blockingDialogOpen()) {
    // Merge rather than replace: the welcome form can fire more than one of
    // these before it closes, and one popup covering both is the same rule
    // celebrateAfterSave() already follows for a PR that also lands a badge.
    const held = deferredCelebration || { prLabel: null, badges: [] };
    const ids = new Set(held.badges.map((a) => a.id));
    deferredCelebration = { prLabel: prLabel || held.prLabel, badges: held.badges.concat(badges.filter((a) => !ids.has(a.id))), opts: opts || held.opts };
    return;
  }
  const title = document.getElementById("celebrationTitle");
  if (title) title.textContent = (opts && opts.title) ? opts.title : (badges.length ? "כל הכבוד!" : "שיא אישי חדש!");
  const prLine = document.getElementById("celebrationPrLine");
  if (prLine) {
    prLine.textContent = prLabel || "";
    prLine.style.display = prLabel ? "block" : "none";
  }
  const medalsEl = document.getElementById("celebrationMedals");
  if (medalsEl) medalsEl.innerHTML = badges.map((a) => renderMedal(a, true)).join("");
  const shareEl = document.getElementById("celebrationShare");
  if (shareEl) {
    // Achievement unlocks aren't durable local records the way strength/WOD
    // entries are, so they can't join communityShareCandidates() — this is
    // a transient share offer, only for the badges just earned, only shown
    // if the community layer is actually signed in.
    const canShare = badges.length && typeof window.isCommunitySignedIn === "function" && window.isCommunitySignedIn();
    shareEl.innerHTML = canShare
      ? badges.map((a) => `<button class="link-btn" data-action="share-achievement" data-id="${esc(a.id)}" data-title="${esc(a.name)}" data-rule="${esc(a.rule)}">שיתוף ${esc(a.name)} במעגל</button>`).join(" · ")
      : "";
  }
  const sub = document.getElementById("celebrationSub");
  if (sub) {
    sub.textContent = (opts && opts.sub) ? opts.sub : (badges.length
      ? (badges.length > 1 ? `${badges.length} מדליות חדשות. מה שהושג נשאר.` : "מדליה חדשה. מה שהושג נשאר.")
      : "");
  }
  document.body.style.overflow = "hidden";
  celebrationOpenerEl = document.activeElement;
  // Recorded as the card opens, and carried through the deferral queue by
  // opts, so closeCelebration() below can tell an arrival card from an
  // ordinary badge one without asking the DOM what it looks like.
  celebrationShowingArrival = !!(opts && opts.arrival);
  const overlayEl = document.getElementById("celebrationOverlay");
  // Fresh-eyes audit, trainee persona: this card fires exactly once per
  // member, ever, and the report was specifically that it read over a
  // busy, translucent scrim - the log form's weight slider and %-of-1RM
  // chips were still visible (and, since the base .modal-overlay carries
  // no pointer-events change, still genuinely interactive) directly behind
  // the one message this app most wants to land cleanly. Every OTHER
  // celebration keeps the standard scrim unchanged - only this one-time
  // arrival gets the opaque backdrop, via a class rather than editing the
  // shared .modal-overlay rule every dialog in the app uses.
  overlayEl.classList.toggle("arrival-card", celebrationShowingArrival);
  overlayEl.classList.add("open");
  setTimeout(() => focusFirstAppDialogEl("celebrationOverlay"), 50);
}
function closeCelebration() {
  document.body.style.overflow = "";
  document.getElementById("celebrationOverlay").classList.remove("open", "arrival-card");
  restoreFocus(celebrationOpenerEl);
  celebrationOpenerEl = null;
  // THE moment S5 has been waiting for: not "the overlay stopped being
  // visible" but "the member answered the arrival card". Clearing the debt
  // here, and only for the card that actually owed it, is what makes S5's
  // ordering a fact rather than a race - see shouldShowBackupConsent().
  if (celebrationShowingArrival) {
    celebrationShowingArrival = false;
    firstLogArrivalPending = false;
  }
  // The consent card was suppressed on the render that ran during the save,
  // so the screen underneath is a render behind. This is what makes
  // "arrival answered -> the card is there" true rather than "there on the
  // next thing that happens to render".
  render();
}

// ---------- The post-workout moment ----------
// What a member sees after logging, in the order they want it: did it save,
// what did I achieve (the PR first), how does today compare with last time, where
// am I this week, and one thing to share. The numbers come from src/progress.js;
// this draws them. Three levels, in proportion to how rare the thing is:
//   0  a quiet check on the save button (no screen)
//   1  a PR: the PR card slides in
//   2  the week is met, or a benchmark PR: the PR card and a short burst
// Every animation is a CSS animation on a token duration, so prefers-reduced-motion
// turns all of it into an instant state change. Haptics: Android only, never iOS,
// and never under reduced motion.
// The stepper's starting value when a member first sets a target. It is never a target by itself:
// with none set, nothing counts against 3 (BL-117: no "עוד 2", no x/3, no weeks met).
const DEFAULT_WEEKLY_TARGET = 3;
const MOMENT_WEEK_KEY = "haimunia-demo:momentWeekMet";
let momentState = null;
// BL-123: a personal weekly target, for a member with no circle target (no circle, no account, or a
// circle where none was chosen). Set from Home's week strip and kept on this device only: it is never
// sent, so the circle never sees it. 1 to 7 workouts, since a workout is a training day.
const PERSONAL_TARGET_KEY = "haimunia-demo:personalWeeklyTarget";
const PERSONAL_TARGET_MAX = 7;
function personalWeeklyTarget() {
  try {
    const n = Math.floor(Number(localStorage.getItem(PERSONAL_TARGET_KEY)));
    return n >= 1 && n <= PERSONAL_TARGET_MAX ? n : 0;
  } catch (e) { return 0; }
}
function setPersonalWeeklyTarget(n) {
  const v = Math.floor(Number(n)) || 0;
  try {
    if (v >= 1 && v <= PERSONAL_TARGET_MAX) localStorage.setItem(PERSONAL_TARGET_KEY, String(v));
    else localStorage.removeItem(PERSONAL_TARGET_KEY);
  } catch (e) { /* private mode: the target lasts until reload */ }
}
/**
 * The one weekly target (BL-123): the circle's when the member chose one there, else the personal one,
 * else 0 (nothing is measured against a target). Every place a target shows reads it through here:
 * the ring and the done screen (weeklyTargetForRing), Home's week strip (homeSummary().target) and
 * the circle hero (c4StatsHtml in src/community/circles-ui.js).
 */
function effectiveWeeklyTarget(circleTarget) {
  const t = Number(circleTarget);
  return t > 0 ? t : personalWeeklyTarget();
}
window.effectiveWeeklyTarget = effectiveWeeklyTarget;
window.personalWeeklyTarget = personalWeeklyTarget;
/** The member's weekly target: the shown circle's, else the personal one, or 0 when none is set. */
function weeklyTargetForRing() {
  return effectiveWeeklyTarget(typeof window.communityWeeklyTarget === "function" ? window.communityWeeklyTarget() : 0);
}
function hapticsAllowed() {
  try {
    if (typeof navigator.vibrate !== "function") return false;
    const ua = navigator.userAgent || "";
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return false;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    return true;
  } catch (e) { return false; }
}
const HAPTIC = { tap: 10, success: [12, 40, 18], pr: [20, 60, 30], week: [20, 60, 30, 60, 40] };
function haptic(kind) { if (hapticsAllowed()) { try { navigator.vibrate(HAPTIC[kind]); } catch (e) { /* optional */ } } }
function weekMetSeen(weekStart) {
  try { return !!(JSON.parse(localStorage.getItem(MOMENT_WEEK_KEY) || "{}")[weekStart]); } catch (e) { return false; }
}
function markWeekMetSeen(weekStart) {
  try {
    const seen = JSON.parse(localStorage.getItem(MOMENT_WEEK_KEY) || "{}");
    seen[weekStart] = true;
    // Keep the map small: only the recent weeks matter.
    const keep = Object.keys(seen).sort().slice(-12);
    localStorage.setItem(MOMENT_WEEK_KEY, JSON.stringify(Object.fromEntries(keep.map((k) => [k, true]))));
  } catch (e) { /* the burst may repeat once; harmless */ }
}
// extra: { wodPr: { name, result, benchmark, rx } } when the save was a WOD.
function buildMomentModel(date, extra) {
  const target = weeklyTargetForRing();
  const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
  const model = BoxLogProgress.workoutMoment({
    entries, date, target, trainingDays: days, minPrior: MIN_ENTRIES_BEFORE_PR,
    nameOf: (id) => { const m = movementById(id); return m ? m.name : id; },
    benchmarkPr: !!(extra && extra.wodPr && extra.wodPr.benchmark),
  });
  model.wodPr = extra && extra.wodPr ? extra.wodPr : null;
  if (model.wodPr && model.level === 0) model.level = 1;
  return model;
}
const MOMENT_STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2 3 7 7 .6-5.3 4.7 1.6 7.2L12 17.8 5.7 21.5l1.6-7.2L2 9.6 9 9z"/></svg>';
function momentSet(w, r) { return `<span class="num">${bidiUnit(setText({ weight: w, reps: r, sets: 1 }))}</span>`; }
// ---- The done screen (BL-103, brand/s4 flow.png frames 4 and 5) -----------------------------
// A calm sheet: the check draws, what was saved, and on a record the estimated 1RM counting up
// from the old best with the gain; the week line when the target is met; which circles will see
// it (a pick when there are several); WhatsApp with a personal line, סיום, and "ביטול הרישום".
// Reduced motion: no draw, no count, the final value.
const DONE_ICONS = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  wa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a8.5 8.5 0 0 1-12.6 7.4L3.5 20l1.2-3.7A8.5 8.5 0 1 1 20 11.5z"/><path d="M9 9.5c.5 2 2.3 3.9 4.6 4.6l1.2-1.2 1.7.8c-.3 1-1.2 1.7-2.3 1.6-3.3-.4-6-3.1-6.4-6.4 0-1.1.6-2 1.6-2.3l.8 1.7z"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2 3 7 7 .6-5.3 4.7 1.6 7.2L12 17.8 5.7 21.5l1.6-7.2L2 9.6 9 9z"/></svg>',
};
const halfKg = (n) => kgText(Math.round(Number(n) * 2) / 2);
// The record a saved set made: the estimated 1RM against the best before it, else the rep record.
function donePrFor(entry, model) {
  if (!entry || entry.type === "duration") return null;
  const p = model.prs.find((x) => x.id === entry.id);
  if (!p) return null;
  const est = Number(entry.est1RM) || estimate1RM(entry.weight, entry.reps);
  const prev = entriesFor(entry.exerciseId, entry.id).filter((e) => e.type !== "duration" && e.date <= entry.date)
    .reduce((m, e) => Math.max(m, Number(e.est1RM) || estimate1RM(e.weight, e.reps) || 0), 0);
  if (prev > 0 && est > prev) return { kind: "e1rm", to: est, from: prev, pct: (est / prev - 1) * 100 };
  return { kind: "rep", to: p.weight, from: p.prev || 0, pct: Number(p.pct) || 0, reps: p.reps };
}
function doneCirclesHtml(m) {
  const day = m.entry ? m.entry.date : m.date;
  // With a record, the chips also carry the record's share (the circles that take records start ticked).
  const list = typeof window.communityDoneCircles === "function" ? window.communityDoneCircles(day, !!m.donePr || !!m.prs[0]) : null;
  if (!list || !list.length) return `<p class="done-note">נשמר אצלכם. כשיהיה מעגל, הוא יראה מכאן והלאה.</p>`;
  if (list.length === 1) return `<p class="done-note">יופיע במעגל \u2068${esc(list[0].name)}\u2069</p>`;
  // BL-109: a circle the day was removed from earlier gets the record only; the chip says so under the row.
  const recOnly = list.filter((c) => c.on && c.recordOnly);
  const recNote = recOnly.length ? `<p class="done-note" data-done-record-only>${recOnly.map((c) => `ב\u2068${esc(c.name)}\u2069 יופיע רק השיא. האימון של היום הוסר משם קודם.`).join(" ")}</p>` : "";
  return `<p class="done-gl" id="doneCirclesLabel">יופיע אצל</p><div class="cchips" role="group" aria-labelledby="doneCirclesLabel">${list.map((c) => `<button type="button" class="cchip" data-action="done-circle" data-id="${esc(c.id)}" data-day="${esc(day)}" aria-pressed="${c.on ? "true" : "false"}"><span class="cchip__ck" aria-hidden="true">${c.on ? DONE_ICONS.check : ""}</span>${c.emoji ? `<span aria-hidden="true">${esc(c.emoji)}</span>` : ""}${bidiText(c.name)}</button>`).join("")}</div>${recNote}`;
}
function renderMomentBody(m) {
  if (momentState && momentState.step === "share") return renderDoneShare(m);
  const e = m.entry || null;
  const mov = e ? movementById(e.exerciseId) : null;
  const pr = m.donePr || null;
  const title = m.wodPr ? `שיא חדש ב-⁨${m.wodPr.name}⁩` : pr ? "שיא אישי חדש" : m.prs[0] ? "שיא אישי חדש" : momentState && momentState.manual ? "סיכום האימון" : "האימון נשמר";
  // The name and the numbers each keep their own direction inside the Hebrew line (S4 "describe").
  const subHtml = e && mov ? `<bdi>${esc(mov.name)}</bdi> · <span class="num">${bidiUnit(setText(e))}</span>`
    : m.wodPr ? `<span class="num">${esc(m.wodPr.result)}</span>` : `${esc(fmtDate(m.date))}${m.sets ? ` · ${esc(String(m.sets))} סטים` : ""}`;
  let band = "";
  if (pr) {
    const label = pr.kind === "e1rm" ? "1RM משוער חדש" : `שיא ב-${pr.reps} חזרות`;
    const gain = pr.pct > 0 ? `<span class="prband__up"><span class="num">+${esc(pr.pct.toFixed(1))}%</span> מהשיא הקודם${pr.from > 0 ? ` (<span class="num">${esc(halfKg(pr.from))}</span>)` : ""}</span>` : "";
    band = `<section class="moment-pr prband" role="status" aria-label="${esc(`${label}: ${halfKg(pr.to)} ק״ג`)}"><span class="prband__rg" aria-hidden="true"></span><span class="prband__rg" aria-hidden="true"></span><span class="prband__rg" aria-hidden="true"></span>
      <span class="pr-badge sr-only">${DONE_ICONS.star}<span>שיא חדש</span></span>
      <p class="prband__label">${esc(label)}</p><p class="prband__big"><span class="num" id="momentPrNum" data-from="${esc(String(pr.from))}" data-to="${esc(String(pr.to))}">${esc(halfKg(pr.to))}</span></p><p class="prband__unit">ק״ג</p>${gain}</section>`;
  } else if (m.prs[0] || m.wodPr) {
    const p = m.prs[0];
    band = `<section class="moment-pr prband" role="status"><span class="pr-badge">${DONE_ICONS.star}<span>שיא חדש</span></span>
      <p class="prband__label">${bidiText(m.wodPr ? m.wodPr.name : p.name)}</p><p class="prband__big"><span class="num">${esc(m.wodPr ? m.wodPr.result : kgText(p.weight))}</span></p>${m.wodPr ? "" : `<p class="prband__unit">${esc("ק״ג × " + p.reps)}</p>`}</section>`;
  }
  // BL-115: the headline says what happened (saved, or a record); the week's target is this sub-line.
  const weeks = m.week.weekJustMet ? `<p class="done-week">היעד השבועי הושג. ${esc(BoxLogProgress.weeksMetLine(weeksMetEver()))}, סך הכול.</p>` : "";
  const medal = m.medalLine ? `<p class="done-medal" role="status">${bidiText(m.medalLine)}</p>` : "";
  return `<div class="done"><div class="done-tick" aria-hidden="true">${DONE_ICONS.check}</div>
    <h2 class="moment-headline" id="momentTitle" tabindex="-1">${bidiText(title)}</h2>
    <p class="done-sub">${subHtml}</p>${band}${weeks}${medal}</div>${momentState && momentState.shareNote ? `<p class="done-note" role="status" data-done-share-note="1">${esc(momentState.shareNote)}</p>` : ""}${doneCirclesHtml(m)}`;
}
// The WhatsApp step: the card as it will look, a personal line, send.
function renderDoneShare(m) {
  const e = m.entry || null;
  const mov = e ? movementById(e.exerciseId) : null;
  const name = shownMemberName();
  const emoji = typeof window.communityProfileEmoji === "function" ? window.communityProfileEmoji() : "";
  const whatHtml = e && mov ? `<bdi>${esc(mov.name)}</bdi> · <span class="num">${bidiUnit(setText(e))}</span>` : m.prs[0] ? `<bdi>${esc(m.prs[0].name)}</bdi>` : "";
  const line = momentState.line || "";
  return `<div class="done-share"><div class="done-share__head"><h2 class="moment-headline" id="momentTitle" tabindex="-1">שיתוף בוואטסאפ</h2>
      <button type="button" class="icon-round" data-action="done-share-back" aria-label="חזרה">${DONE_ICONS.close}</button></div>
    <div class="share-card" aria-hidden="true"><div class="share-card__top"><span class="bl-wm share-card__wm"><svg class="bl-mark" viewBox="0 0 64 64"><use href="#boxlogMark"/></svg>${esc(brandName())}</span><span class="share-card__date num">${esc(fmtDate(e ? e.date : m.date))}</span></div>
      <p class="share-card__name">${emoji ? `<span>${esc(emoji)}</span> ` : ""}${bidiText(name)}</p>
      <p class="share-card__what">${whatHtml}${m.donePr || m.prs[0] ? ' <span class="tag">שיא חדש</span>' : ""}</p>
      ${line ? `<p class="share-card__line">"${bidiText(line)}"</p>` : ""}</div>
    <label class="done-field"><span>שורה אישית (לא חובה)</span><input type="text" id="doneShareLine" maxlength="80" dir="auto" value="${esc(line)}" autocomplete="off"></label></div>`;
}
function renderMomentActions(m) {
  if (momentState && momentState.step === "share") {
    const busy = momentState.share === "sending";
    return `<button type="button" class="primary-btn" data-action="done-share-send"${busy ? ' disabled aria-busy="true"' : ""}>${busy ? "מכינים…" : "שליחה"}</button>`;
  }
  const canShare = typeof window.communityMomentPrFile === "function" && (!!m.entry || !!m.prs[0] || !!m.wodPr);
  const undo = m.entry ? `<button type="button" class="rest-link" data-action="done-undo">ביטול הרישום</button>` : "";
  return `<div class="row-btns">${canShare ? `<button type="button" class="secondary-btn" data-action="done-share">${DONE_ICONS.wa}וואטסאפ</button>` : ""}<button type="button" class="primary-btn" data-action="close-moment">סיום</button></div>${undo}`;
}
// Is the done screen open for this saved set (every save from Home's card, and a record or a met
// week from the full log)? Then its chips are the only share prompt (BL-103): no PR sheet, no bar.
function doneScreenFor(entryId) {
  return !!(momentState && momentState.model && momentState.model.entry && momentState.model.entry.id === entryId);
}
function paintMoment() {
  if (!momentState) return;
  document.getElementById("momentBody").innerHTML = renderMomentBody(momentState.model);
  document.getElementById("momentActions").innerHTML = renderMomentActions(momentState.model);
}
// The record counts up from the old best (about a second, easing out); reduced motion shows the final value.
function countUpPr() {
  const el = document.getElementById("momentPrNum");
  if (!el) return;
  const from = Number(el.dataset.from), to = Number(el.dataset.to);
  const still = !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still || !(from > 0) || !(to > from) || typeof requestAnimationFrame !== "function") { el.textContent = halfKg(to); return; }
  const t0 = performance.now();
  el.textContent = halfKg(from);
  const step = (t) => {
    if (!el.isConnected) return;
    const k = Math.min(1, (t - t0) / 1100);
    el.textContent = halfKg(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function openWorkoutMoment(model, opts) {
  const overlay = document.getElementById("momentOverlay");
  if (!overlay || !model) return;
  if (blockingDialogOpen()) { deferredMoment = { model, opts }; return; }
  momentState = { model, share: "none", step: "done", line: "", file: null, opener: document.activeElement, manual: !!(opts && opts.manual) };
  paintMoment();
  overlay.classList.toggle("moment-celebrate", model.level >= 1 && !(opts && opts.manual && model.level === 0));
  overlay.classList.toggle("burst", model.level === 2);
  overlay.dataset.level = String(model.level);
  document.body.style.overflow = "hidden";
  overlay.classList.add("open");
  countUpPr();
  if (model.week.weekJustMet) markWeekMetSeen(BoxLogProgress.weekStartOf(model.date));
  haptic(model.level === 2 ? "week" : model.level === 1 ? "pr" : "success");
  setTimeout(() => { const h = document.getElementById("momentTitle"); if (h) h.focus(); }, 50);
}
// The card for WhatsApp, drawn now with the member's line, then the system share sheet (or a download).
async function sendDoneShare() {
  const st = momentState;
  if (!st || st.share === "sending" || typeof window.communityMomentPrFile !== "function" || !window.boxlogShareCards) return;
  const input = document.getElementById("doneShareLine");
  st.line = input ? String(input.value || "").trim().slice(0, 80) : st.line;
  st.share = "sending";
  paintMoment();
  const m = st.model, e = m.entry || null, mov = e ? movementById(e.exerciseId) : null, p = m.prs[0];
  let rec;
  if (m.wodPr) rec = { movement: m.wodPr.name, memberName: userName };
  else if (m.donePr || p) {
    const pr = m.donePr;
    rec = pr && pr.kind === "e1rm"
      ? { movement: mov ? mov.name : p.name, new_value_numeric: pr.to, previous_value_numeric: pr.from, estimated: true, memberName: userName }
      : { movement: mov ? mov.name : p.name, new_value_numeric: p ? p.weight : e.weight, previous_value_numeric: p ? p.prev : 0, estimated: false, memberName: userName };
  } else rec = { movement: mov ? mov.name : "", kind: "set", sets: e ? e.sets || 1 : 1, reps: e ? e.reps : 0, new_value_numeric: e ? e.weight : 0, estimated: false, memberName: userName };
  rec.line = st.line;
  let result = "failed";
  try {
    const file = await window.communityMomentPrFile(rec);
    if (file) result = await window.boxlogShareCards.shareCard(file, st.line, { includeText: !!st.line });
  } catch (err) { result = "failed"; }
  if (momentState !== st) return;
  // What happened to the image is said on the done sheet itself (a toast would sit under the sheet,
  // unseen, and was not painted until some later render).
  st.shareNote = result === "shared" ? "התמונה נשלחה לאפליקציה שבחרתם."
    : result === "downloaded" ? "התמונה נשמרה במכשיר, אפשר לצרף אותה ידנית."
    : result === "failed" ? "לא הצלחנו לשתף את התמונה במכשיר הזה." : "";
  // Back to the done step either way: the circle chips, סיום and the undo are still the member's.
  st.share = "none";
  st.step = "done";
  paintMoment();
}
function closeMoment() {
  const overlay = document.getElementById("momentOverlay");
  if (!overlay) return;
  overlay.classList.remove("open", "moment-celebrate", "burst");
  releaseScrollLockIfLastDialog();
  const opener = momentState && momentState.opener;
  momentState = null;
  if (opener && typeof opener.focus === "function" && document.contains(opener)) opener.focus();
  // A badge earned by the same save waited behind this screen.
  flushDeferredCelebration();
  render();
}
// Level 0, the quiet check: the save button itself says it landed, for a moment.
let savedFlashTimer = null;
function flashSaved() {
  const btn = document.getElementById("bottomBarBtn"), label = document.getElementById("saveBtnLabel");
  if (!btn || !label) return;
  const original = label.textContent;
  btn.classList.add("is-saved");
  label.textContent = "נשמר ✓";
  haptic("success");
  clearTimeout(savedFlashTimer);
  savedFlashTimer = setTimeout(() => { btn.classList.remove("is-saved"); render(); }, 1400);
  return original;
}
/** Another set of the same lift on the same day with an estimate or a weight at least this one's (BL-122). */
function sameDaySetAtLeast(set, excludeId) {
  const est = Number(set.est1RM) || estimate1RM(set.weight, set.reps);
  return entries.some((e) => e.id !== excludeId && e.exerciseId === set.exerciseId && e.date === set.date && e.type !== "duration"
    && ((Number(e.est1RM) || estimate1RM(e.weight, e.reps)) >= est || e.weight >= set.weight));
}
// After a set is saved: the moment for a PR or a met week, otherwise the quiet check.
function momentAfterSet(entry, isEdit) {
  if (isEdit) return false;
  const model = buildMomentModel(entry.date);
  // BL-122: one record a lift a day. A set that another set of the same day already matched or beat
  // (a backdated day included, where the stored isPR flags say nothing) stays quiet.
  const thisSetIsPr = model.prs.some((p) => p.id === entry.id) && !sameDaySetAtLeast(entry, entry.id)
    && !entries.some((e) => e.id !== entry.id && e.exerciseId === entry.exerciseId && e.date === entry.date && e.isPR);
  const weekStart = BoxLogProgress.weekStartOf(entry.date);
  const weekBurst = model.week.weekJustMet && !weekMetSeen(weekStart);
  // BL-103: a save from Home's card always ends on the done screen (it carries the undo and
  // the share); a save from the full log keeps the quiet check unless it made a record or the week.
  const fromHome = homeSaveInFlight;
  if (!thisSetIsPr && !weekBurst && !fromHome) return false;
  model.level = weekBurst ? 2 : thisSetIsPr ? 1 : 0;
  if (!thisSetIsPr) model.prs = [];
  model.entry = entry;
  model.donePr = thisSetIsPr ? donePrFor(entry, model) : null;
  openWorkoutMoment(model);
  return true;
}

// ---------- Update notifications ----------
// Short, user-facing changelog — deliberately separate from CHANGES.md,
// which is developer-facing, technical, and in English. Only add an entry
// here when something a member would actually notice shipped; not every
// version bump needs one. Same list backs both the auto-shown "what's new"
// popup and the bell icon's persistent history — see openNotifications().
const RELEASE_NOTES = [
  // Date is a placeholder for whenever this branch actually merges and
  // deploys - update it to the real ship date at that point, not the date
  // this entry was written.
  { version: "4.0.0", date: "2026-09-01", items: [
    "מעגלים! זוג או כמה חברים, סגור לכל השאר. אימונים ושיאים נשלחים רק למעגלים שבחרתם",
    "תגובות בשלושה סוגים: פיסט באמפ, אש ומחיאות כפיים",
    "השבוע של המעגל: כל אחד מול היעד של עצמו, בלי דירוג",
    "עיצוב חדש לתפריט הראשי ולהגדרות, נוח יותר גם בנייד וגם במסך רחב",
    "מסך מותאם למחשב, לא רק לנייד",
  ] },
  { version: "2.24.0", date: "2026-08-25", items: [
    "אפשר לרשום סופרסט: שני תרגילים לסירוגין תחת אותו סולם, עם תווית בלוק (A/B/C/D) לתוכניות מסודרות",
    "פורמט EMOM חדש באימונים: בונים סבב תרגילים מתחלף ורושמים חזרות לכל תרגיל בנפרד",
    "אפשר להוסיף מגבלת זמן ותג פרטנר לאימונים",
  ] },
  { version: "2.23.0", date: "2026-08-25", items: [
    "אפשר לרשום גם תרגילי החזקה בזמן (כמו פלאנק או תלייה), לא רק משקל וחזרות",
  ] },
  { version: "2.22.0", date: "2026-08-25", items: [
    "הקשה על \"אימון אחרון\" ממלאת אוטומטית את המשקל והחזרות",
    "סטים בסולם (כמה סטים ברצף, כל אחד במשקל שונה), עכשיו קל יותר למצוא ולהשתמש",
  ] },
];
function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}
const LAST_SEEN_VERSION_KEY = "haimunia-demo:lastSeenVersion";
let lastSeenVersion = null;
async function loadLastSeenVersion() {
  try {
    const v = await bootSetting(LAST_SEEN_VERSION_KEY);
    lastSeenVersion = typeof v === "string" ? v : null;
  } catch (e) { lastSeenVersion = null; }
}
function markNotificationsSeen() {
  lastSeenVersion = APP_VERSION;
  dbSetSetting(LAST_SEEN_VERSION_KEY, APP_VERSION).catch(noteStorageError);
}
function unseenReleaseNotes() {
  if (!lastSeenVersion) return [];
  return RELEASE_NOTES.filter((r) => compareVersions(r.version, lastSeenVersion) > 0);
}
// Live report: opening "מה חדש" always dumped the FULL history back to the
// oldest entry ever written (RELEASE_NOTES only ever grows), so a member
// who had already caught up saw the exact same wall of months-old entries
// every single time - "currently it's super old". lastSeenVersion already
// existed (it drives the header badge and the one-time "חדש" tag below) but
// nothing used it to stop SHOWING an entry once it had been seen - only to
// stop highlighting it as new. Self-cleaning fix: render only entries newer
// than lastSeenVersion, i.e. exactly what unseenReleaseNotes() already
// computes for the badge count. Must be read before openNotifications()
// calls markNotificationsSeen() (it already is - render happens first) or
// this would always render empty.
function renderNotificationsList() {
  const el = document.getElementById("notificationsList");
  if (!el) return;
  const toShow = unseenReleaseNotes();
  if (!toShow.length) {
    // Local var rather than the ternary inline: test/app-innerhtml-sinks.test.mjs
    // (SEC-018) checks each innerHTML sink's ${...} expressions by exact
    // text, and only recognizes esc()/Number()-wrapped values, bare digits,
    // or an allow-listed identifier - not an inline ternary of literals.
    const notifEmptyMessage = RELEASE_NOTES.length ? "אין עדכונים חדשים" : "אין עדכונים עדיין";
    el.innerHTML = `<div class="empty">${notifEmptyMessage}</div>`;
    return;
  }
  // Every entry rendered here is by definition unseen (that is now the only
  // way to reach this branch), so the old per-item "חדש" tag - previously
  // needed to distinguish new from old within one long, undifferentiated
  // list - would just repeat on every row and is dropped.
  el.innerHTML = toShow.slice().reverse().map((r) => `
    <div class="cat-group">
      <div class="cat-head flex items-center gap-8">
        <span class="cat-name mono" style="direction:ltr; unicode-bidi:isolate;">${esc(r.version)}</span>
        <span style="color:var(--color-text-muted); font-size:11px; margin-inline-start:auto;">${esc(fmtDate(r.date))}</span>
      </div>
      <ul style="margin:6px 0 4px; padding-inline-start:20px; color:var(--color-text); font-size:13.5px; line-height:1.6;">
        ${r.items.map((i) => `<li>${esc(i)}</li>`).join("")}
      </ul>
    </div>`).join("");
}
// Fresh-eyes audit: this one always-visible header control used to be
// wired only to the offline "what's new" release notes, so a member could
// have unread reactions/comments/achievement notifications and no signal
// for them anywhere outside the Community tab's own small bell chip - the
// least exciting thing in the app (a changelog) had the most prominent,
// every-screen real estate, and the most exciting thing (someone responded
// to you) had none. Real community notifications now take priority here;
// release notes moved into Settings (see the "מה חדש" row there) as a
// permanent link that no longer needs to fight for header space to stay
// discoverable.
function updateNotificationsBadge() {
  const badge = document.getElementById("notificationsBadge");
  const btn = document.getElementById("notificationsBellBtn");
  if (!badge) return;
  const social = typeof window.communityUnreadCount === "function" ? window.communityUnreadCount() : 0;
  const count = social > 0 ? social : unseenReleaseNotes().length;
  badge.textContent = count > 9 ? "9+" : String(count);
  badge.style.display = count > 0 ? "flex" : "none";
  if (btn) btn.setAttribute("aria-label", social > 0 ? `התראות, ${social} חדשות` : "עדכוני גרסה");
  // Audit L6 (2026-11): an icon with nothing behind it read as a mystery. It
  // shows only with a count on it; "מה חדש" is a text row in the menu and in
  // Settings at all times.
  // BL-107b: no bell in S4; the count shows as a dot on the avatar (renderHeaderAvatar) and in Me.
  if (btn) btn.hidden = true;
  try { renderHeaderAvatar(); } catch (e) { /* the avatar is drawn on the next render */ }
}
// Prefers the real community notification center when there's something
// unread there; falls back to the offline release-notes overlay otherwise
// (including when Community isn't configured at all, or the member isn't
// signed into it - window.openCommunityNotifCenter simply isn't a function
// yet in either case, same guard used everywhere else this app checks for
// cloud.js).
function openHeaderNotifications() {
  const social = typeof window.communityUnreadCount === "function" ? window.communityUnreadCount() : 0;
  if (social > 0 && typeof window.openCommunityNotifCenter === "function" && window.openCommunityNotifCenter()) return;
  // onlyIfUnseen, and a toast when there is nothing: see openNotifications().
  // The bell is a notifications control, not a changelog link - answering it
  // with an empty "מה חדש" sheet was the reported defect. The badge is
  // refreshed first because the commonest way to get here with social > 0 and
  // no centre to open is a stale count.
  if (openNotifications({ onlyIfUnseen: true })) return;
  updateNotificationsBadge();
  // render(), because showToast() only STORES the pending toast - the same
  // pairing every other showToast() call site in this file uses.
  showToast("אין התראות חדשות");
  render();
}
// A real, user-reported bug: on Chrome/Android, "every time I open the app
// it looks a bit up, then a scroll fixes it" - the bottom tab bar
// specifically, confirmed by the user. Root cause: while a boot-time modal
// (welcome / onboarding / release-notes) is open, document.body.style.overflow
// is "hidden" (each open*() below sets it), which keeps the page unscrollable
// - and Chrome will not collapse its own URL bar while the page can't scroll.
// Closing the modal restores scrollability, but the browser only re-collapses
// its chrome in response to an actual scroll gesture, not automatically. Until
// that happens, #bottomBar/#bottomTabBar (position:fixed; bottom:0) are laid
// out against the taller, stale viewport and sit visibly higher than their
// real resting place - exactly "a bit up" - until the user's own first scroll
// fixes it. A version bump (like this session's) makes this hit almost every
// returning member on their next open, since openNotifications() below is
// what shows them "what's new".
//
// Fix: nudge the browser into recalculating immediately instead of waiting
// for the user. #app's own bottom padding (200px + safe-area-inset-bottom)
// guarantees real scrollable room even on a short tab, so this always has
// somewhere to move. rAF-deferred so it runs after the overflow unlock (and
// this modal's close animation, if any) has actually taken effect.
function nudgeViewportAfterModalClose() {
  requestAnimationFrame(() => {
    window.scrollBy(0, 1);
    window.scrollBy(0, -1);
  });
}
let notificationsOpenerEl = null;
// `onlyIfUnseen` - NEVER OPEN AN EMPTY CHANGELOG THE MEMBER DID NOT ASK FOR.
//
// Reported from a real phone: "the מה חדש sheet opens on the log screen with
// only אין עדכונים חדשים". Reproduced in Chromium, and the path is the bell,
// not the boot gate: openHeaderNotifications() below prefers the COMMUNITY
// notification centre when there is something unread there and falls back to
// this sheet when window.openCommunityNotifCenter is missing or returns
// false - which is exactly the state of a device where the badge is counting
// real community notifications but the centre cannot open (community not
// configured on this device, signed out, module off). The member taps a
// badge that says three things are waiting and gets a full-screen changelog
// that says nothing is.
//
// The guard goes INSIDE this function rather than at that one call site, so
// it also covers the boot gate and any caller added later: a sheet opened on
// the app's own initiative has to have something to say. The one caller that
// deliberately passes nothing is Settings' "מה חדש" row, where an empty
// sheet is the honest answer to a direct question.
//
// Returns whether it opened, so a caller can fall through to its own answer.
function openNotifications(opts) {
  if (opts && opts.onlyIfUnseen && !unseenReleaseNotes().length) return false;
  notificationsOpenerEl = document.activeElement;
  renderNotificationsList();
  document.body.style.overflow = "hidden";
  document.getElementById("notificationsOverlay").classList.add("open");
  if (unseenReleaseNotes().length) { markNotificationsSeen(); updateNotificationsBadge(); }
  setTimeout(() => focusFirstAppDialogEl("notificationsOverlay"), 50);
  return true;
}
function closeNotifications() {
  document.body.style.overflow = "";
  nudgeViewportAfterModalClose();
  document.getElementById("notificationsOverlay").classList.remove("open");
  restoreFocus(notificationsOpenerEl);
  notificationsOpenerEl = null;
}

// ---------- פנייה: contact the owner from inside the app ----------
// Owner decision 2026-10-28: support without an email address or a phone
// number. The member writes a message; it is filed in bug_reports through
// bug_report_submit, and the owner reads it in the Supabase dashboard. The
// same route carries requests for access to, or deletion of, a member's data
// (privacy.html). Nothing leaves the device but the message, the app version
// and the account the server already knows from the session. The server
// rebuilds the diagnostics column as {"app_version"} whatever is sent, so a
// future client cannot widen it by accident.
function supportSignedIn() {
  return typeof window.cloudSignedIn === "function" && window.cloudSignedIn();
}
// The one device fact that travels, and the one the member can read first.
function supportDiagnosticsPayload() {
  return { app_version: APP_VERSION };
}
function renderSupportContent() {
  // A פנייה is filed under the member's account, so it needs one. The training
  // log works without; asking for help does not have to.
  if (!supportSignedIn()) {
    return `
    <div class="settings-block">
      <div class="settings-block-title">פנייה</div>
      <div class="footer-note" style="margin-bottom:0;">${esc("פנייה נשלחת מתוך החשבון שלכם, בלי מייל ובלי טלפון. כדי לכתוב פנייה צריך להיכנס לחשבון.")}</div>
      <button class="chip-btn" data-action="open-me" style="margin-top:10px;">כניסה לחשבון</button>
    </div>`;
  }
  return `
    <div class="settings-block">
      <div class="settings-block-title">פנייה</div>
      <div class="footer-note" style="margin-bottom:8px;">${esc("תקלה, שאלה, או בקשה לקבל את המידע שלכם או למחוק אותו. כותבים כאן, בלי מייל ובלי טלפון.")}</div>
      <label class="field"><span class="field-label">מה תרצו לספר?</span>
        <textarea class="text-input" id="supportMessage" rows="5" dir="auto" maxlength="4000" placeholder="למשל: לחצתי על שיתוף ולא קרה כלום"></textarea>
      </label>
      <div class="chip-row"><button class="chip-btn primary" data-action="support-send-club">שליחה</button></div>
      <div class="footer-note" id="supportSendNote" role="status" aria-live="polite" style="margin-bottom:0;"></div>
    </div>
    <div class="settings-block">
      <div class="settings-block-title">מה נשלח</div>
      <div class="footer-note" style="margin-bottom:0;">${esc("רק הטקסט שכתבתם, מספר הגרסה (" + APP_VERSION + ") והחשבון שממנו כתבתם, כדי שאפשר יהיה לענות ולטפל בבקשות גישה ומחיקה. לא נשלחים פרטי המכשיר ולא יומן האימונים.")}</div>
    </div>`;
}
let supportOpenerEl = null;
function openSupport() {
  closeNavMenu();
  supportOpenerEl = document.activeElement;
  document.getElementById("supportBody").innerHTML = renderSupportContent();
  document.body.style.overflow = "hidden";
  document.getElementById("supportOverlay").classList.add("open");
  setTimeout(() => focusFirstAppDialogEl("supportOverlay"), 50);
}
function closeSupport() {
  nudgeViewportAfterModalClose();
  document.getElementById("supportOverlay").classList.remove("open");
  // After the class is removed, so this dialog no longer counts as open.
  // Support is reachable from a row INSIDE the still-open Settings sheet, and
  // clearing the lock unconditionally let the page scroll behind it.
  releaseScrollLockIfLastDialog();
  restoreFocus(supportOpenerEl);
  supportOpenerEl = null;
}
function supportNote(text) {
  const el = document.getElementById("supportSendNote");
  if (el) el.textContent = text;
}
async function supportSendToClub() {
  const field = document.getElementById("supportMessage");
  const typed = ((field || {}).value || "").trim();
  if (!typed) return supportNote("כתבו כמה מילים לפני השליחה.");
  if (typeof window.communitySubmitBugReport !== "function") return supportNote("השליחה לא זמינה כרגע.");
  supportNote("שולחים…");
  let ok = false;
  try { ok = await window.communitySubmitBugReport(typed, supportDiagnosticsPayload()); } catch (e) { ok = false; }
  if (ok) {
    if (field) field.value = "";
    supportNote("הפנייה נשלחה. תודה!");
    return;
  }
  // The text stays in the field: nothing is lost on a failed send.
  supportNote("לא הצלחנו לשלוח. הטקסט נשאר כאן, אפשר לנסות שוב בעוד רגע (עד 5 פניות בשעה).");
}

// ---------- First-time onboarding ----------
const HAS_ONBOARDED_KEY = "haimunia-demo:hasOnboarded";
let hasOnboarded = true; // default true so existing devices never see it by accident
async function loadOnboardedFlag() {
  try {
    const v = await bootSetting(HAS_ONBOARDED_KEY);
    hasOnboarded = v === true;
  } catch (e) { hasOnboarded = true; }
}
let onboardingOpenerEl = null;
// Design spec §1.2 S3. The explainer's CONTENT is untouched - it is one of
// the best-written things in the product and two personas said so. What
// changes is that it is no longer a gate (nothing opens it but a tap), its
// primary button no longer duplicates the welcome sheet's label, and it now
// says out loud that it can be reached again. That last line is the whole
// reason a member can afford to skip it.
//
// Both are applied here rather than in index.html because index.html is
// owned by another pass right now; they are also the kind of thing that
// belongs in the markup, and the handoff notes says so.
function applyOnboardingCopy() {
  const overlay = document.getElementById("onboardingOverlay");
  if (!overlay) return;
  const primary = overlay.querySelector("[data-action='close-onboarding'].save-btn");
  if (primary) primary.textContent = "הבנתי, קדימה";
  if (primary && !document.getElementById("onboardingReopenNote")) {
    // createElement/textContent rather than insertAdjacentHTML: this is a
    // fixed Hebrew sentence with no interpolation, and building it as DOM
    // keeps it out of the innerHTML sink census entirely.
    const note = document.createElement("div");
    note.id = "onboardingReopenNote";
    note.style.cssText = "color:var(--color-text-muted); font-size:12.5px; text-align:center; margin-top:10px;";
    note.textContent = "אפשר לחזור לזה מתי שרוצים, בהגדרות.";
    primary.insertAdjacentElement("afterend", note);
  }
}
function openOnboarding() {
  onboardingOpenerEl = document.activeElement;
  applyOnboardingCopy();
  document.body.style.overflow = "hidden";
  document.getElementById("onboardingOverlay").classList.add("open");
  setTimeout(() => focusFirstAppDialogEl("onboardingOverlay"), 50);
}
function closeOnboarding() {
  hasOnboarded = true;
  dbSetSetting(HAS_ONBOARDED_KEY, true).catch(noteStorageError);
  document.body.style.overflow = "";
  nudgeViewportAfterModalClose();
  document.getElementById("onboardingOverlay").classList.remove("open");
  restoreFocus(onboardingOpenerEl);
  onboardingOpenerEl = null;
  flushDeferredCelebration();
  // The tour card on רישום disappears the moment the tour has been taken,
  // and the settings row that replaces it is already rendered - so the
  // screen behind this overlay is stale by the time we get here.
  render();
}

// ---------- First-run sequencing (design spec §1) ----------
//
// THE FINDING. A new member's first load used to stack four surfaces that
// each wanted something before the app had given them anything: the welcome
// sheet (name AND box-start date), the five-screen explainer as a gate, an
// achievement celebration, and the install banner. Two of those carried a
// primary button reading the identical string בואו נתחיל, which is why the
// flow read as "not progressing" rather than as two steps. The stacking half
// of that was fixed in 8afbc57 (one modal queue); this is the SEQUENCE half.
//
// THE RULE, and it is the only rule here: one surface at a time, and nothing
// costs the member anything until the app has given them something. Concretely
// that means each ask is deferred to the moment the member can actually answer
// it from experience rather than on faith:
//
//   name          -> S1, the one blocking sheet, one field, skippable
//   the tour      -> S2, a card on the logging screen, never a gate, and
//                    permanently re-openable from Settings
//   box-start date-> off first run entirely (Settings + the achievements
//                    screen's own prompt card, which is where a member is
//                    actually looking at the tenure badges it unlocks)
//   cloud backup  -> S5, after the first entry exists, because "back up your
//                    workouts" is a meaningless question to someone who has
//                    no workouts
//   install       -> S6, day two, because "keep this app" is a meaningless
//                    question on the first minute of the first day
//
// Everything below is bookkeeping for those five deferrals.

// The calendar date of the very first open. S6 needs it to answer "is this a
// different day from the day they installed", which is not the same question
// as "has time passed" and cannot be reconstructed from the entry log (a
// member can log a set dated last week on their first day).
const FIRST_OPEN_DATE_KEY = "haimunia-demo:firstOpenDate";
let firstOpenDate = null;
async function loadFirstOpenDate() {
  try {
    const v = await bootSetting(FIRST_OPEN_DATE_KEY);
    firstOpenDate = v ? cleanISODate(v) : null;
  } catch (e) { /* treated as "unknown" - see maybeShowInstallBanner() */ }
}

// Cloud-backup consent (S5). null means never asked; "yes"/"later" are the
// member's own answer; "grandfathered" is a device that predates this
// sequence and must never be interrogated about a decision it already made
// implicitly - the same bootstrap rule hasOnboarded and lastSeenVersion
// follow at the bottom of init().
const BACKUP_CONSENT_KEY = "haimunia-demo:backupConsent";
let backupConsent = null;
async function loadBackupConsent() {
  try {
    const v = await bootSetting(BACKUP_CONSENT_KEY);
    backupConsent = (v === "yes" || v === "later" || v === "grandfathered") ? v : null;
  } catch (e) { backupConsent = "grandfathered"; }
}
function setBackupConsent(choice) {
  backupConsent = choice;
  dbSetSetting(BACKUP_CONSENT_KEY, choice).catch(noteStorageError);
  // The circles' medal prompt waits for this answer (src/community/share-prompt.js).
  try { window.dispatchEvent(new Event("haimunia-backup-consent-answered")); } catch (e) { /* no events: the prompt is offered at the next medal */ }
}
// Read by cloud.js's maybeAutoStartBackup(): while this is true the member
// has data worth backing up but has not yet been asked, so no anonymous
// account may be created on their behalf. Exposed as a window function
// rather than a variable because cloud.js is a separate script with no
// import relationship to this one - the same shape every other cross-file
// hook in this pair uses (window.cloudSyncActive, window.isCommunitySignedIn).
window.haimuniaBackupConsentPending = function () { return backupConsent === null; };
// True while the Log screen owes the member the backup question: never answered,
// there is something to back up, and a backend to back it up to. Unlike
// shouldShowBackupConsent() this stays true while the first-entry card is still up,
// which is exactly when a medal prompt must not open over the question.
window.haimuniaBackupQuestionOwed = function () {
  return backupConsent === null && totalLoggedEntries() >= 1 && cloudBackupConfigured();
};

// One Tier-A celebration exists on day one and this is it (§5.2). Keyed by
// its own flag rather than by entries.length === 1, so deleting that first
// entry and logging another does not re-run the arrival moment.
const FIRST_LOG_CELEBRATED_KEY = "haimunia-demo:firstLogCelebrated";
let firstLogCelebrated = false;
async function loadFirstLogCelebrated() {
  try { firstLogCelebrated = (await bootSetting(FIRST_LOG_CELEBRATED_KEY)) === true; }
  catch (e) { firstLogCelebrated = true; }
}
// "The arrival card is owed and has not been answered yet." Distinct from
// firstLogCelebrated, which means "the arrival card has been SHOWN, ever" -
// the sequencing question S5 asks is about the answer, not the showing.
//
// Deliberately in-memory only, and deliberately NOT persisted. A member who
// reloads while the card is up will never dismiss that card - it is not
// coming back, since firstLogCelebrated is on disk and true - so on the next
// boot nothing is owed and the consent question is free to be asked. A
// persisted flag would strand it forever.
let firstLogArrivalPending = false;
// Which card the celebration overlay is currently showing, so closing an
// ordinary badge celebration cannot clear a debt owed by the arrival card.
// (Reachable only if the arrival card is deferred behind another dialog and
// something else celebrates first - vanishingly unlikely through the UI, but
// "unlikely" is exactly what the bug above was too.)
let celebrationShowingArrival = false;

function totalLoggedEntries() { return entries.length + wodEntries.length; }
// Exported for the community layer's notification-permission gate
// (pushAskGateReason, src/community/notifications.js), which will not ask a
// member for permission to interrupt them until the app holds at least one
// thing of theirs. Same window.haimunia* handle every other app.js -> cloud.js
// fact already travels on; the training log itself stays entirely in this
// file.
window.haimuniaTotalLoggedEntries = totalLoggedEntries;

// S2. The tour card retires itself two ways - the member took the tour, or
// they have logged three entries and demonstrably do not need it. After that
// the explainer lives only behind Settings › סיור באפליקציה, which is the
// actual fix: the audit's complaint was never that the explainer is bad (two
// personas praised the copy) but that it showed exactly once, as a gate,
// with no way back to it.
// BL-122: sessions, not entries (a session is one entry per set), so one workout does not retire the tour.
function shouldShowTourCard() { return !hasOnboarded && totalSessions() < 3; }

// S5. Asked once, only after there is something to back up, and only where
// there is a backend configured to back up TO - renderBackupSettingsPanel()
// returns "" when cloud-config.js is unset, and asking for consent to a
// feature that cannot run would be a question with no true answer.
// (cloud.js exposing a cheap boolean would be better than building a panel
// to test it for emptiness - noted in the handoff, not worth blocking on.)
function cloudBackupConfigured() {
  if (typeof window.renderBackupSettingsPanel !== "function") return false;
  try { return window.renderBackupSettingsPanel() !== ""; } catch (e) { return false; }
}
function shouldShowBackupConsent() {
  if (backupConsent !== null) return false;
  if (totalLoggedEntries() < 1) return false;
  // S4 is owed an answer before S5 may ask its own question.
  //
  // THIS USED TO READ `celebrationIsOpen()` AND THAT WAS A BUG, exposed when
  // cloud.js's consent guard removed an async hop from the first-save path.
  // "The arrival overlay has the .open class at this instant" and "the member
  // has dismissed the arrival card" are different claims, and only the second
  // is what S5 means. The first is a race: the consent card is evaluated by
  // the render() inside saveSet(), which runs BEFORE celebrateFirstLog() —
  // so whether it saw an open overlay depended entirely on how many
  // microtasks happened to sit between the two, and an unrelated change in
  // cloud.js was enough to flip it.
  //
  // firstLogArrivalPending is set synchronously at the moment the save
  // decides it owes an arrival card, before that render can run, and cleared
  // when the card is actually dismissed. No amount of re-interleaving can
  // move it, because nothing observes the DOM to compute it.
  if (firstLogArrivalPending) return false;
  return cloudBackupConfigured();
}

// The backup consent card's two buttons live in app.js's own markup, but the
// thing they control lives in cloud.js, reachable only through its
// data-community-action vocabulary. Rather than hang both attributes on one
// button - the document click handler's comment states as an invariant that
// no element carries both, and it is right to - this hands cloud.js a
// detached element carrying exactly the attribute it reads. Its own
// trackFeedClick() no-ops on an action that is not a feed action, which
// backup-enable/backup-optout are not.
//
// Inert when the community layer never loaded (cloud-config.js unset), which
// is the same state that makes cloudBackupConfigured() false, so the card
// this serves is not on screen in the first place.
function dispatchCommunityAction(name) {
  if (typeof handleCommunityClick !== "function") return;
  const proxy = document.createElement("button");
  proxy.dataset.communityAction = name;
  handleCommunityClick(proxy);
}

async function addMovement(name, category) {
  const trimmed = cleanStr(name, LIMITS.nameLen);
  if (!trimmed) return;
  // BL-120: a Hebrew name of a built-in lift is that lift, never a second one.
  const existing = movementByAnyName(trimmed);
  if (existing) {
    choosePickedMovement(existing.id);
    closePicker();
    render();
    return;
  }
  // Collision-free and charset-safe. The old slug scheme collapsed to a bare
  // "custom--<ts>" for Hebrew names, since the regex stripped every character.
  const id = uid("custom");
  const movement = { id, name: trimmed, category: MOVEMENT_CATEGORIES.includes(category) ? category : "Other" };
  customMovements.push(movement);
  try { await dbAddMovement(movement); showToast(`נוסף תרגיל: \u2068${trimmed}\u2069`); } catch (e) { noteStorageError(e); }
  choosePickedMovement(id);
  closePicker();
  render();
}
// COMM-132. On a detected strength or rep PR, and only when the community
// layer reports a signed-in session, announce it on the product event bus so
// the PR share prompt (COMM-133, cloud.js) can offer - never force - a post.
// Detection itself is unchanged and still runs offline; this only adds the
// signal. Fires at most once per saved entry id, so re-editing the same
// record into another PR never opens a second prompt for it, and does
// nothing at all when the community is not signed in.
const communityPrEmitted = new Set();
function emitCommunityPrCreated(entry, mov, detail) {
  if (!entry || !mov || !detail) return;
  if (communityPrEmitted.has(entry.id)) return;
  if (typeof window.isCommunitySignedIn !== "function" || !window.isCommunitySignedIn()) return;
  const bus = window.HaimuniaEvents;
  const events = window.PRODUCT_EVENTS;
  if (!bus || !events || !events.PR_CREATED) return;
  const kg = (n) => `${Math.round(n * 10) / 10} ק״ג`;
  let newResult, prevResult = "", improvement = "";
  if (detail.repRecordPR) {
    newResult = setText({ weight: detail.weight, reps: detail.reps, sets: 1 });
    if (detail.prevRepRecord) {
      prevResult = setText({ weight: detail.prevRepRecord, reps: detail.reps, sets: 1 });
      improvement = `+${kg(detail.weight - detail.prevRepRecord)}`;
    }
  } else {
    newResult = `~${kg(detail.est)} (1RM משוער)`;
    if (detail.prevEst1RM) {
      prevResult = `~${kg(detail.prevEst1RM)} (1RM משוער)`;
      improvement = `+${kg(detail.est - detail.prevEst1RM)}`;
    }
  }
  // Keys match exactly what the posts-cluster PR prompt reads
  // (record_id, movement, new_result, previous_result, improvement).
  // Server recomputes improvement from the record before any post.
  //
  // new_value_numeric is the one raw number this event has before formatting
  // (detail.weight for a rep-record PR, detail.est for an estimated-1RM PR);
  // the fields above are display strings for the share prompt.
  const record = {
    record_id: entry.id, movement: mov.name, new_result: newResult,
    new_value_numeric: detail.repRecordPR ? detail.weight : detail.est,
    // The figure it beat, so the PR card can show the improvement as a percent
    // without the previous weight ever leaving this device. An estimated 1RM
    // is flagged so the card never prints it as a lifted weight.
    previous_value_numeric: detail.repRecordPR ? detail.prevRepRecord : detail.prevEst1RM,
    estimated: !detail.repRecordPR,
    // See the comment on emitPR at the call site: the share prompt must not
    // open for a trivial record. Defaults true (treat as trivial / don't praise) if the
    // caller ever forgets to set priorForExercise, since silence is the
    // safe failure here, not an unearned invitation to share.
    trivial: !(detail.priorForExercise >= MIN_ENTRIES_BEFORE_PR),
  };
  if (prevResult) record.previous_result = prevResult;
  if (improvement) record.improvement = improvement;
  // BL-103: when the done screen is up for this save, its circle chips are the one share
  // prompt. The record waits there and goes to the ticked circles on "סיום"; the old prompt stays shut.
  if (doneScreenFor(entry.id)) { record.viaDone = true; momentState.prRecord = record; }
  communityPrEmitted.add(entry.id);
  try { bus.emit(events.PR_CREATED, { record }); } catch (e) { /* bus dropped it */ }
}
// How many times the athlete's own heaviest set FOR THIS EXERCISE a new set
// has to be before saving asks "are you sure". Measured against their own
// history, never an absolute kg number, for the same reason the badge tiers
// are: 100 kg is a warm-up for one member and impossible for another.
// 3x a personal best on the same lift is a jump nobody makes in one session;
// a fat-fingered extra zero is 10x.
//
// Deliberately scoped to the one exercise, not to every lift on file. An
// all-time-across-everything reference misfires in exactly the case that
// matters most: the athlete's FIRST set of a new movement, where there is
// nothing to compare against and any honest number can be a large multiple
// of some unrelated lift. Design spec 5.3.3 states the rule as ">= 3x the
// member's best-ever for that exercise, and they have >= 1 prior entry".
const ABSURD_WEIGHT_MULTIPLE = 3;
// THE OTHER HALF OF THE SAME GUARD, and the case the multiple structurally
// cannot cover: the first set of a movement. With no history the reference
// is 0, `reference > 0` makes the whole condition false, and the set saves
// unquestioned — so a first-ever set could carry any number at all,
// including a slipped decimal, and the ONE set most worth questioning was
// the one set never questioned. It is also the most expensive one to get
// wrong: it founds the record. Every later PR, tier and celebration for that
// movement is measured against it, the first-log celebration fires on it,
// and the only way back is to find the entry and edit it.
//
// The comment above argues against absolute kg numbers, and it is right:
// 100 kg is a warm-up for one member and impossible for another. This is
// that argument's one exception, kept narrow in two ways. It applies ONLY
// where there is no proportion to use instead (the moment an athlete has one
// prior set of this movement, their own history takes over again), and each
// number sits far above anything anyone in this room lifts rather than at
// what a member "should" — a ceiling that questioned a real athlete's real
// lift would be worse than the typo it caught. Per category, because a
// deadlift and a strict press are not the same question. Still a
// confirmation and never a rejection: "כן, זה נכון" saves the number as
// typed, exactly as it does for the proportional half.
const FIRST_SET_WEIGHT_CEILING = { Squat: 300, Deadlift: 350, Press: 200, Olympic: 220, Pull: 200, Other: 250 };
// A movement with no category, an unrecognised one, or one that arrived
// through an imported backup (catColor's own "__proto__" reasoning, hence
// the hasOwnProperty lookup) gets the most forgiving ceiling there is —
// computed from the table rather than restated, so adding a category cannot
// leave this number quietly stale. With no category the lift could be any of
// them, and the wrong direction to err is the one that questions a real set.
const UNKNOWN_CATEGORY_WEIGHT_CEILING = Math.max(...Object.values(FIRST_SET_WEIGHT_CEILING));
function firstSetWeightCeiling(category) {
  return Object.prototype.hasOwnProperty.call(FIRST_SET_WEIGHT_CEILING, category)
    ? FIRST_SET_WEIGHT_CEILING[category]
    : UNKNOWN_CATEGORY_WEIGHT_CEILING;
}
// ONE predicate for both save paths. saveSet() and saveWod() each carried
// their own copy of `!sanityConfirmed && best > 0 && weight >= best * N`,
// and the second copy only exists because round 10 noticed the first one had
// not been carried across — exactly the drift this repo keeps finding. The
// first-set half is therefore written once, here, rather than twice.
function weightNeedsSanityCheck(weight, reference, ceiling) {
  if (!isFinite(weight) || weight <= 0) return false;
  return reference > 0 ? weight >= reference * ABSURD_WEIGHT_MULTIPLE : weight >= ceiling;
}
// How many prior entries of the same kind an exercise needs before a result
// can be celebrated as a personal record. Design spec 5.3.1: with nothing on
// file every set trivially beats everything, so calling the first one a
// record is what teaches the member the word means nothing. Matches the
// bronze rung of PR_TIERS, which moved from need 1 to need 3 for the same
// reason.
const MIN_ENTRIES_BEFORE_PR = 3;
// Returns the athlete's own reference weight for one exercise, or 0 when
// there is no history to be proportional to — a first-ever set of a movement
// has no basis for suspicion and is never questioned.
function heaviestLoggedWeightFor(id, excludeId) {
  const list = entriesFor(id, excludeId).filter((e) => e.type !== "duration");
  return list.length ? Math.max(...list.map((e) => e.weight)) : 0;
}
// UX audit: a 300 kg squat typo — ten times the previous set — saved with no
// check at all and then triggered a full celebration and a bronze medal. The
// order was exactly backwards: question it before it lands, don't applaud it
// after. This is a confirmation, never a rejection; "כן, לשמור" always saves
// the number as typed, because the one thing worse than an unchallenged typo
// is an app that refuses to believe a real PR.
// Live bug hunt (2026-09-11): rapid double-tap on the save CTA - a real,
// easy-to-hit case on a touchscreen, especially post-workout with tired/
// sweaty hands - fired this function twice before the first call's render()
// had visibly changed anything to signal "already saved", each creating its
// own fresh uid() entry. Not a storage race (dbPut is awaited, but the
// SYNCHRONOUS entry-creation/array-push above it runs to completion on
// every call regardless); a plain in-flight guard around the whole
// function is what's needed, same shape as cloud.js's reactionBusy for the
// exact same class of bug on the cheer button. try/finally so every
// existing early-return path (unchosen movement, invalid numbers, the
// absurd-weight sanity-confirm prompt) still releases the guard - none of
// those are "a save is in flight", only the path that reaches the actual
// entries.unshift() below is.
let savingSet = false;
async function saveSet(sanityConfirmed) {
  if (savingSet) return;
  savingSet = true;
  try {
  // COMM-360: refuse to save against the placeholder movement nobody
  // actually picked - the empty-state prompt has no save affordance of its
  // own, but defend anyway (same reasoning as saveWod()'s own guard).
  if (!movementExplicitlyChosen) return;
  // Live bug hunt (2026-09-11): read today's date fresh unless the member
  // actually chose one - see logDateExplicitlyChosen's declaration.
  const date = logDateExplicitlyChosen ? clampLogDate(logDate) : todayISO();
  const editId = editingEntryId;
  const existing = editId ? entries.find((e) => e.id === editId) : null;
  // Editing keeps the row's original group/label; a fresh save only joins
  // the active ladder/superset (if any) — see toggleLadderMode().
  const groupId = existing ? (existing.groupId ?? null) : (ladderMode ? ladderGroupId : null);
  const blockLabel = existing ? (existing.blockLabel ?? null) : (ladderMode ? ladderBlockLabel : null);
  let entry, isPR, celebrationLabel, prDetail = null;
  if (logEntryType === "duration") {
    if (!isFinite(durationSeconds) || durationSeconds <= 0 || !isFinite(sets)) return;
    const prevBest = bestDurationFor(selectedId, editId) || 0;
    isPR = durationSeconds > prevBest;
    entry = {
      id: existing ? existing.id : uid("set"),
      ts: existing ? existing.ts : Date.now(),
      // ts is FIRST SAVED (and the History sort key). updatedAt is LAST MODIFIED,
      // and it must advance on every save or the conflict rule degenerates: two
      // devices editing the same existing entry both carried the identical frozen
      // ts, so `incomingTs >= existing.ts` was always true and whoever synced last
      // won unconditionally — no conflict was ever detected for these two types.
      updatedAt: Date.now(),
      exerciseId: selectedId, type: "duration", weight, reps: 0, sets,
      durationSeconds, date, isPR, est1RM: 0, groupId, blockLabel,
    };
    celebrationLabel = setText({ type: "duration", weight, sets, durationSeconds });
  } else {
    if (!isFinite(weight) || !isFinite(reps) || !isFinite(sets)) return;
    const reference = heaviestLoggedWeightFor(selectedId, editId);
    const mov = movementById(selectedId);
    if (!sanityConfirmed && weightNeedsSanityCheck(weight, reference, firstSetWeightCeiling(mov && mov.category))) {
      const movSuffix = mov ? "-\u2068" + mov.name + "\u2069" : "תרגיל הזה";
      askAppConfirm({
        title: `${weight} ק״ג, לוודא?`,
        // Two references, one question. With history the honest comparison is
        // the athlete's own best; without it there is nothing to compare to
        // and saying so is the whole message - a dialog that claimed a
        // previous best of 0 ק״ג would be a lie in the one place the app is
        // asking the member to trust it.
        message: reference > 0
          ? `הסט הכי כבד שלכם ב${movSuffix} עד היום הוא ${reference} ק״ג.`
          : `זה הסט הראשון שלכם ב${movSuffix}, אז אין עדיין סט קודם להשוות אליו, והמשקל הזה גבוה מהטווח הרגיל.`,
        confirmLabel: "כן, זה נכון", cancelLabel: "תיקון",
        action: "save-set",
      });
      return;
    }
    const prevRepRecord = repRecordFor(selectedId, reps, editId) || 0;
    const prevEst1RM = bestEst1RM(selectedId, editId) || 0;
    const est = estimate1RM(weight, reps);
    isPR = weight > prevRepRecord || est > prevEst1RM;
    prDetail = { repRecordPR: weight > prevRepRecord, est1rmPR: est > prevEst1RM, weight, reps, est, prevRepRecord, prevEst1RM };
    entry = {
      id: existing ? existing.id : uid("set"),
      ts: existing ? existing.ts : Date.now(),
      updatedAt: Date.now(), // last modified — see saveSet for why this is not ts
      exerciseId: selectedId, type: "reps", weight, reps, sets, date, isPR, est1RM: est,
      durationSeconds: 0, groupId, blockLabel,
    };
    celebrationLabel = setText({ weight, reps, sets });
  }
  // Live bug hunt (2026-09-11): dbPut() used to run AFTER entries was
  // already mutated (unshift/sort) and nothing rolled that back on
  // failure - confirmed live with a forced QuotaExceededError: the set
  // still incremented entriesCount, still fired the full first-log
  // celebration and PR flagging, and firstLogCelebrated still got
  // permanently stamped true in a DIFFERENT (unaffected) store - all while
  // the actual entry silently never persisted, so a reload showed it
  // simply gone. Writing FIRST and bailing out before any in-memory
  // mutation or celebration decision means a failed save has NO visible
  // side effect beyond the existing storage-error banner - never a
  // celebration for a set that doesn't exist.
  // BL-63: an edit to a set deleted since this tab loaded it is not saved (delete wins).
  if (existing && await deletedLocallySince("strength_entry", existing.id, recordLastChange(existing))) { dropDeletedElsewhere("set", existing.id); return; }
  try { await dbPut(entry); storageOK = true; } catch (e) { noteStorageError(e); render(); return; }
  // Three separate gates stand between "the arithmetic says record" and a
  // full-screen card, all from the same finding: praise that costs nothing
  // teaches the member that praise from this app means nothing.
  //
  // 1. Editing NEVER re-fires a celebration, in either direction. Correcting
  //    the audit's 300 kg typo down to 30 fired "שיא אישי חדש!" a second
  //    time, for the LOWER number, because repRecordFor/bestEst1RM exclude
  //    the row being edited — with the inflated value out of the way, every
  //    corrected value looks like a record against what is left. A
  //    correction is not an achievement, whatever the arithmetic says.
  // 2. Nothing is a personal record until there is something to beat: design
  //    spec 5.3.1 puts that at 3 prior entries for the same exercise, in
  //    step with PR_TIERS' bronze rung moving from need 1 to need 3. With no
  //    history every set is trivially a record, which is exactly how a
  //    member earns five medals before they have done anything.
  // The stored isPR flag stays honest under all of this (against everything
  // else on file this really is the best set, and the chart and the flame
  // read that flag); only the praise is withheld. celebratablePrEntryIds()
  // (above) applies this same MIN_ENTRIES_BEFORE_PR rule wherever a PR gets
  // counted or badged instead — "שיאים החודש" and the achievement engine's
  // prTotal both read through it now, not the raw flag.
  // BL-122: entries on EARLIER days, so the sets of a lift's first session never count as "before".
  const priorForExercise = entriesFor(selectedId, editId).filter((e) => (e.type === "duration") === (logEntryType === "duration") && e.date < date).length;
  // BL-122: one record a lift a day. A set that beats an earlier set of the same day that was already
  // a record is not praised or shared again (the counts read celebratablePrEntryIds, one a day too).
  const firstPrToday = logEntryType === "duration"
    ? !entriesFor(selectedId, editId).some((e) => e.date === date && e.isPR && e.type === "duration")
    : !sameDaySetAtLeast({ exerciseId: selectedId, date, weight, reps, est1RM: estimate1RM(weight, reps) }, editId)
      && !entriesFor(selectedId, editId).some((e) => e.date === date && e.isPR && e.type !== "duration");
  const celebratePR = isPR && !existing && firstPrToday && priorForExercise >= MIN_ENTRIES_BEFORE_PR;
  // The community PR event takes only the never-on-an-edit half of the >= 3
  // gate. The share prompt is praise, so the record carries `trivial`
  // (from priorForExercise, attached below) and the prompt stays closed for a
  // member's first sets; the event itself still fires.
  const emitPR = isPR && !existing && firstPrToday;
  if (emitPR && prDetail) prDetail.priorForExercise = priorForExercise;
  // 3. And when an edit takes a row that WAS the record below the bar, say
  //    so once, plainly, in the smallest surface available — the member is
  //    owed the correction, not an apology and not a second party.
  if (existing && existing.isPR && !isPR) {
    showToast("הסט עודכן. סימון השיא עבר מהתוצאה הקודמת.");
  }
  entries = entries.filter((e) => e.id !== entry.id);
  entries.unshift(entry);
  entries.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  editingEntryId = null;
  // BL-122: a new set starts the rest timer, when the member turned it on. An edit does not.
  if (!existing) startRestTimer();
  // Mid-ladder, keep the date fixed so every rung lands on the same day —
  // otherwise this reset-to-today would silently misdate rungs 2+ of a
  // ladder logged for a past date.
  if (!ladderMode) { logDate = todayISO(); logDateExplicitlyChosen = false; }
  // Only a real rep-max record earns the in-place flash: an estimate is not a lift.
  if (celebratePR && (!prDetail || prDetail.repRecordPR)) flashPR();
  // Decided HERE, before the render below, not after it. That render is what
  // evaluates S5's consent card, so the debt has to already exist by the time
  // it runs — computing it afterwards is what made the ordering depend on
  // microtask interleaving instead of on a fact.
  const isFirstLogArrival = !ladderMode && !firstLogCelebrated && totalLoggedEntries() === 1;
  if (isFirstLogArrival) firstLogArrivalPending = true;
  render();
  // The full-screen popup is disruptive mid-ladder — an ascending ladder's
  // rungs routinely all beat the previous best est1RM, which would otherwise
  // mean one popup per rung. The barbell flash above still shows a PR inline
  // either way; if this same set unlocks a badge later (once ladder mode is
  // off), that celebration still fires normally then.
  if (!ladderMode) {
    const mov = movementById(entry.exerciseId);
    // The arrival card (§1.2 S4) replaces the ordinary post-save path for
    // exactly one save in a member's life, so the two can never stack. The
    // condition was evaluated above, before render(), and is reused rather
    // than recomputed — recomputing it here would work today and would put
    // the "decided before the render" property back at the mercy of whatever
    // runs in between.
    if (isFirstLogArrival) {
      celebrateFirstLog(mov ? `\u2068${mov.name}\u2069: ${celebrationLabel}` : celebrationLabel);
    } else {
      // The moment opens first, so a badge earned by the same save waits behind it
      // (showCelebration defers while a blocking dialog is open). A save that earns
      // neither gets the quiet check and the toast, nothing more.
      const loud = momentAfterSet(entry, !!existing);
      if (!loud) flashSaved();
      celebrateAfterSave(null, loud ? null : (mov ? `נשמר: \u2068${mov.name}\u2069, ${celebrationLabel}` : "נשמר"), existing ? null : () => deleteEntry(entry.id));
    }
    if (emitPR && prDetail) emitCommunityPrCreated(entry, mov, prDetail);
    // THE FEED FILLS ITSELF FROM REAL TRAINING. Last, deliberately, and after
    // the PR announcement above: the community layer only offers the plain
    // "לשתף עם המועדון?" prompt when nothing richer is already claiming this
    // moment - a PR prompt, an achievement celebration, or the full-screen
    // card celebrateAfterSave() may have just opened - so this has to run
    // once every one of them has had its say. It is a courtesy signal and
    // nothing more: it writes nothing, it is a no-op when cloud.js was never
    // loaded (the member never opened the Community tab), and it cannot open
    // anything the member has switched off.
    //
    // AN EDIT REFRESHES, IT NEVER STARTS. Correcting Tuesday's typo on
    // Thursday is not a session, so an edit only updates the day's summary in
    // the circles that already hold it (a typo'd weight must not stay on the
    // circle's screen); it does not post a day that was never shared.
    offerCommunityWorkoutShare("strength_entry", entry.id, !!existing);
  }
  } finally { savingSet = false; }
}
// A ladder (working-set session: same exercise/day, different weight+reps
// each rung) is just consecutive saveSet() calls tagged with one groupId —
// see saveSet(). Turning ladder mode on starts a fresh group; turning it
// off (here or via endLadder()) only stops future saves from joining it,
// rounds already saved keep their tag.
function toggleLadderMode() {
  if (ladderMode) {
    const count = currentLadderRounds().length;
    const wasSuperset = !!ladderPartnerId;
    endLadder();
    if (count > 0) {
      const label = wasSuperset ? "הסופרסט" : "הסולם";
      setImportMessage(count === 1 ? `${label} נשמר: סט אחד` : `${label} נשמר: ${count} סטים`);
    }
    render();
    return;
  }
  ladderMode = true;
  ladderGroupId = uid("ladder");
  ladderPrimaryId = selectedId;
  ladderPartnerId = null;
  ladderBlockLabel = null;
  render();
}
function endLadder() {
  if (!ladderMode) return;
  ladderMode = false;
  ladderGroupId = null;
  ladderPrimaryId = null;
  ladderPartnerId = null;
  ladderBlockLabel = null;
}

// Keyed by the same `${recordType}:${id}` shape as the outbox row's own id
// below, not a single global flag: a bare boolean blocked queueSyncRecord()
// for EVERY record, not just the one being applied, so a local edit to a
// different record made while a remote pull was mid-flight (there are
// several `await`s inside applyRemotePrivateRecord below) was silently
// dropped from the outbox and never pushed to the cloud - a real, silent
// backup gap, not just a redundant echo-back of the record that just
// arrived (which is the one case this guard is actually for).
const syncApplyingRemote = new Set();
async function queueSyncRecord(recordType, record, deleted = false) {
  if (!record || !record.id) return;
  if (!isBackupRecordType(recordType)) return;
  if (syncApplyingRemote.has(`${recordType}:${record.id}`)) return;
  // userId binds this row to the member who made it. Live bug hunt, fresh
  // round 2 (2026-09-15): without it, flushOutbox() stamped whoever was
  // signed in at DRAIN time, so a write made offline by one member and
  // flushed after a different member signed in on the same phone was
  // uploaded under the wrong account - one member's backup silently lost an
  // entry, another's silently gained one. Read at queue time, which is the
  // only moment the answer is certainly right.
  const owner = (typeof window.communityMemberId === "function" ? window.communityMemberId() : null);
  const row = { id: `${recordType}:${record.id}`, recordType, recordId: record.id, payload: deleted ? {} : record, deleted, queuedAt: Date.now(), userId: owner };
  try {
    await dbPutSyncOutboxRow(row);
    window.dispatchEvent(new Event("haimunia-sync-needed"));
  } catch (e) { noteStorageError(e); }
}
async function queueAllLocalRecordsForSync() {
  const groups = [["movement", customMovements], ["custom_wod", customWods], ["strength_entry", entries], ["wod_entry", wodEntries], ["measure_type", measureTypes], ["measurement", measureEntries]];
  for (const [type, list] of groups) for (const record of list) await queueSyncRecord(type, record);
}
// Real conflict detection, not blind last-write-wins: for the four
// record types that actually carry a timestamp (ts, set at creation/
// edit time), a remote write only overwrites the local copy if it's at
// least as new. Two devices editing the same entry offline no longer
// silently clobber whichever one happens to sync last - the older edit
// is simply not applied (its own outbox row still exists locally and
// will push out again, so it isn't lost, just not allowed to regress
// this device's copy). Deletes and the three definition-only record
// types (movement/custom_wod/measure_type, which have no ts and are
// rarely edited concurrently) keep the previous always-apply behavior.
function shouldApplyRemote(recordType, recordId, incomingTs) {
  if (typeof incomingTs !== "number") return true;
  const existing =
    recordType === "strength_entry" ? entries.find((e) => e.id === recordId) :
    recordType === "wod_entry" ? wodEntries.find((e) => e.id === recordId) :
    recordType === "bodyweight" ? bodyweightEntries.find((e) => e.id === recordId) :
    recordType === "measurement" ? measureEntries.find((e) => e.id === recordId) : null;
  if (!existing) return true;
  // Compare LAST-MODIFIED, not first-saved. saveSet/saveWod deliberately keep
  // ts frozen at creation so History stays in the order things happened, which
  // left ts useless as a recency signal for edits. Records written before
  // updatedAt existed fall back to ts — the only stamp they have, and the same
  // behavior as before for rows nobody has edited since.
  const existingMod = isFinite(existing.updatedAt) ? existing.updatedAt : existing.ts;
  return incomingTs >= existingMod;
}
async function applyRemotePrivateRecord(row) {
  if (!row || !row.record_type || !row.record_id) return;
  if (!isBackupRecordType(row.record_type)) return;
  const deleted = !!row.deleted_at;
  const payload = row.payload || {};
  const clean = row.record_type === "movement" ? sanitizeMovement(payload)
    : row.record_type === "custom_wod" ? sanitizeCustomWod(payload)
    : row.record_type === "strength_entry" ? sanitizeEntry(payload)
    : row.record_type === "wod_entry" ? sanitizeWodEntry(payload)
    : row.record_type === "bodyweight" ? sanitizeBodyweight(payload)
    : row.record_type === "measure_type" ? sanitizeMeasureType(payload)
    : row.record_type === "measurement" ? sanitizeMeasurement(payload) : null;
  if (!deleted && !clean) return;
  if (!deleted && clean && !shouldApplyRemote(row.record_type, row.record_id, isFinite(clean.updatedAt) ? clean.updatedAt : clean.ts)) return;
  // BL-63: delete wins. A live copy of a record this device deleted applies
  // only if its last change is newer than the tombstone. The device-authored
  // stamp decides when the payload has one; the server's updated_at only for
  // the types that carry none (movement, custom_wod, measure_type).
  if (!deleted && clean) {
    const stamp = recordLastChange(clean);
    const remoteChange = stamp !== null ? stamp : Date.parse(row.updated_at);
    if (await deletedLocallySince(row.record_type, row.record_id, remoteChange)) return;
  }
  const key = `${row.record_type}:${row.record_id}`;
  syncApplyingRemote.add(key);
  try {
    if (row.record_type === "movement") deleted ? await dbDeleteMovementRecord(row.record_id) : await dbAddMovement(clean);
    else if (row.record_type === "custom_wod") deleted ? await dbDeleteCustomWod(row.record_id) : await dbAddCustomWod(clean);
    else if (row.record_type === "strength_entry") deleted ? await dbDelete(row.record_id) : await dbPut(clean);
    else if (row.record_type === "wod_entry") deleted ? await dbDeleteWodEntry(row.record_id) : await dbPutWodEntry(clean);
    else if (row.record_type === "bodyweight") deleted ? await dbDeleteBodyweight(row.record_id) : await dbPutBodyweight(clean);
    else if (row.record_type === "measure_type") deleted ? await dbDeleteMeasureType(row.record_id) : await dbAddMeasureType(clean);
    else if (row.record_type === "measurement") deleted ? await dbDeleteMeasurement(row.record_id) : await dbPutMeasurement(clean);
  } finally { syncApplyingRemote.delete(key); }
}

function endEntryEditIfActive() {
  if (!editingEntryId) return;
  editingEntryId = null;
  logDate = todayISO();
  logDateExplicitlyChosen = false;
}

function endWodEditIfActive() {
  if (!editingWodEntryId) return;
  editingWodEntryId = null;
  wodLogDate = todayISO();
  wodLogDateExplicitlyChosen = false;
}
// Adds (or would-be-adds) a second exercise to the active ladder, turning it
// into a superset — exactly two exercises alternating rounds under one
// groupId. A no-op if the picked exercise is the same as the primary one
// (a superset needs two distinct movements) or no ladder is running.
function setLadderPartner(id) {
  if (!ladderMode || !id || id === ladderPrimaryId) return;
  ladderPartnerId = id;
  render();
}
// Switches which of the superset's two exercises the next save is for,
// without ending the ladder (unlike the normal exercise picker, which
// always ends it — see pick-movement). ladderPrimaryId/ladderPartnerId are
// the fixed pair to switch between — selectedId itself can't play that role
// since it becomes equal to whichever one is currently active.
function switchLadderExercise(id) {
  if (!ladderMode || !ladderPartnerId) return;
  if (id !== ladderPrimaryId && id !== ladderPartnerId) return;
  selectedId = id;
  syncLogEntryTypeToSelection();
  render();
}
function setLadderBlockLabel(label) {
  if (!ladderMode) return;
  ladderBlockLabel = ["A", "B", "C", "D"].includes(label) ? label : null;
  render();
}
function setLogEntryType(t) {
  const type = t === "duration" ? "duration" : "reps";
  if (type === logEntryType) return;
  logEntryType = type;
  endLadder();
  render();
}
function currentLadderRounds() {
  if (!ladderGroupId) return [];
  return entries.filter((e) => e.groupId === ladderGroupId).sort((a, b) => (a.ts || 0) - (b.ts || 0));
}
// This app is filled in after a workout, not during one — reconstructing a
// session from memory (or a whiteboard scribble) usually means numbers
// close to last time, not random ones. Tapping the "last session" card
// copies them into the steppers as a starting point instead of everyone
// re-dragging from whatever was left over from the previous save.
// LOGGING A SET IN THE FEWEST TAPS. The loudest complaint from users of other
// training apps is friction, so the log screen starts where the member left off:
// opening it with history selects the lift they logged last and fills weight,
// reps and sets from that session (decisions.md: "Prefill from the last session
// of that lift"). One more tap saves the same set again; one tap on a recent-lift
// chip switches lifts and prefills those. scripts/browser-check/log-taps.mjs
// counts it: 5 taps before, 2 after.
function lastSetFor(id, wantDuration) {
  return entriesFor(id).find((e) => (e.type === "duration") === wantDuration) || null;
}
function applyLastSessionValues(id) {
  const wantDuration = logEntryType === "duration";
  const last = lastSetFor(id, wantDuration);
  if (!last) return;
  weight = last.weight;
  sets = last.sets;
  if (wantDuration) durationSeconds = last.durationSeconds; else reps = last.reps;
}
function recentLiftIds(limit) {
  const seen = [];
  for (const e of entries) {
    if (!seen.includes(e.exerciseId) && movementById(e.exerciseId)) seen.push(e.exerciseId);
    if (seen.length >= limit) break;
  }
  return seen;
}
// Called from render() on the log screen. Never overrides a choice the member made,
// never runs mid-ladder or while editing a set.
function startLogFromLastLift() {
  if (movementExplicitlyChosen || ladderMode || editingEntryId || !entries.length) return;
  const last = entries[0];
  if (!last || !movementById(last.exerciseId)) return;
  selectedId = last.exerciseId;
  movementExplicitlyChosen = true;
  logEntryType = last.type === "duration" ? "duration" : "reps";
  applyLastSessionValues(selectedId);
}
function prefillFromLast() {
  // Matches the currently toggled mode, not just whatever was logged most
  // recently — prefilling reps numbers into a duration hold (or vice versa)
  // would be meaningless.
  const wantDuration = logEntryType === "duration";
  const last = entriesFor(selectedId).find((e) => (e.type === "duration") === wantDuration);
  if (!last) return;
  weight = last.weight;
  sets = last.sets;
  if (wantDuration) durationSeconds = last.durationSeconds;
  else reps = last.reps;
  render();
}
// ---------- Confirm + undo for the offline log ----------
// cloud.js already owns exactly this pattern for the community half
// (askConfirm / closeConfirm / runConfirm + renderConfirmSheet, pinned by
// test/community-confirm-flow.test.mjs), built precisely because three
// different destructive-action patterns had grown side by side. It lives
// inside that file's IIFE and never reaches window, so this side of the wall
// cannot call it — what follows is the same pattern, the same markup, the
// same two-button shape, deliberately NOT a third visual language and
// deliberately not window.confirm(), which that same work removed.
//
// The finding that brought it here was an asymmetry, not a missing dialog:
// blocking a club member confirms, deleting a post confirms, and deleting
// the only data in this app that cannot be recreated — a logged set — did
// not. A second finding was that no confirmation in the app names its
// subject, so every message built below says which exercise and which set.
let appConfirmDialog = null;
// #content is rebuilt wholesale by render(), so the element that opened the
// dialog is a stale node by the time we close it. The opener is re-found by
// its own data-action/data-id pair instead, which survives the re-render
// whenever the control itself still exists (i.e. after a cancel).
let appConfirmOpener = null;
function askAppConfirm(opts) {
  appConfirmDialog = opts;
  appConfirmOpener = opts.opener || null;
  document.body.style.overflow = "hidden";
  render();
  setTimeout(() => focusFirstAppDialogEl("appConfirmOverlay"), 50);
}
function restoreAppConfirmFocus() {
  const o = appConfirmOpener;
  appConfirmOpener = null;
  if (!o) return;
  const el = document.querySelector(`[data-action="${cssSel(o.action)}"][data-id="${cssSel(o.id)}"]`);
  if (el && typeof el.focus === "function") el.focus();
}
function closeAppConfirm() {
  appConfirmDialog = null;
  // appConfirmDialog is already null, so this dialog no longer counts as open.
  // A confirm raised from inside another dialog (askDeleteCustomWod from the
  // WOD picker, say) must not unlock the page that dialog is still covering.
  releaseScrollLockIfLastDialog();
  render();
  restoreAppConfirmFocus();
}
function runAppConfirm() {
  const c = appConfirmDialog;
  appConfirmDialog = null;
  appConfirmOpener = null;
  releaseScrollLockIfLastDialog();
  if (!c) { render(); return; }
  if (c.action === "delete-entry") deleteEntry(c.payload.id);
  else if (c.action === "delete-wod-entry") deleteWodEntry(c.payload.id);
  else if (c.action === "delete-measure-type") deleteMeasureType(c.payload.id);
  else if (c.action === "delete-measurement-entry") deleteMeasurementEntry(c.payload.id);
  else if (c.action === "delete-custom-wod") deleteCustomWod(c.payload.id);
  else if (c.action === "save-set") saveSet(true);
  else if (c.action === "save-wod") saveWod(true);
  else render();
}
function renderAppConfirmSheet() {
  const c = appConfirmDialog;
  if (!c) return "";
  // Markup mirrors cloud.js's renderConfirmSheet() field for field, so the
  // two halves of the app can never drift into looking like two products.
  // BL-106 (S4): a bottom sheet with a grab bar; ביטול and the action side by side, ביטול first (focus lands on it).
  return `<div class="modal-overlay open confirm-overlay" id="appConfirmOverlay" data-action="close-app-confirm" role="dialog" aria-modal="true" aria-labelledby="appConfirmTitle">
      <div class="modal-sheet confirm-sheet">
        <h2 id="appConfirmTitle" class="confirm-sheet__title">${bidiText(c.title)}</h2>
        <div class="confirm-sheet__body">${bidiText(c.message)}</div>
        <div class="confirm-sheet__btns">
          <button class="chip-btn" data-action="app-confirm-no">${esc(c.cancelLabel || "ביטול")}</button>
          <button class="chip-btn primary${c.destructive ? " danger" : ""}" data-action="app-confirm-yes">${esc(c.confirmLabel || "אישור")}</button>
        </div>
      </div>
    </div>`;
}

// The audit asked for a confirmation AND a short undo, and it's right to
// want both: a confirmation stops the accident, an undo repairs the one
// that got through anyway (a confirmed delete of the wrong row). Five
// seconds is the window every mail client settled on — long enough to read
// the row you just removed, short enough that it never has to be dismissed.
// Restoring is a plain re-put of the record we already hold in memory, so
// nothing has to be reconstructed from the UI.
// One non-blocking toast, used for two jobs that are the same shape: the
// undo the audit asked for alongside the delete confirmation, and design
// spec 5.2's tier B, the response level between a full-screen card and
// silence. A confirmation stops the accident; an undo repairs the one that
// got through anyway. Five seconds is the window every mail client settled
// on — long enough to read the row you just removed, short enough that it
// never has to be dismissed. `action` is optional: a toast with none is
// pure notification (the revoked-badge message), and restoring a deleted
// record is a plain re-put of the object we already hold in memory, so
// nothing has to be reconstructed from the UI.
// `onExpire` is the third job, and the one the community half needs. Every
// undo above REVERSES a write that already happened — the record is back in
// IndexedDB before the toast is even drawn. A community delete cannot work
// that way (see deferCommunityDelete(), cloud.js): the write is HELD for the
// toast's window instead, so something has to say "the window closed and
// nobody tapped בטלו — send it now". That is this callback, and it fires
// exactly once per toast: on the timeout, or when a newer toast replaces
// this one, and never when the action ran. One clock, owned here, rather
// than a second timer in cloud.js that would eventually disagree with this
// one about when five seconds are up.
const TOAST_WINDOW_MS = 5000;
let pendingToast = null;
let toastTimeout = null;
// `ran` is what separates "the member tapped בטלו" from every other way a
// toast ends. Only the latter releases a held write.
function settleToast(ran) {
  const t = pendingToast;
  clearTimeout(toastTimeout);
  toastTimeout = null;
  pendingToast = null;
  if (t && !ran && typeof t.onExpire === "function") t.onExpire();
  return t;
}
function showToast(label, action, onExpire) {
  settleToast(false);
  pendingToast = { label, action: action || null, onExpire: onExpire || null };
  toastTimeout = setTimeout(() => { settleToast(false); render(); }, TOAST_WINDOW_MS);
}
function offerUndo(label, restore, onExpire) {
  showToast(label, { label: "בטלו", run: restore }, onExpire);
}
function runToastAction() {
  const t = settleToast(true);
  if (t && t.action) t.action.run();
  else render();
}
// A held write must not leave with the page. pagehide is the last event this
// app is guaranteed on a real phone (iOS Safari does not fire beforeunload,
// and a backgrounded tab's setTimeout is throttled to the point where the
// five seconds may simply never elapse), so the window is closed by hand
// there and whatever it was holding goes out immediately.
// The repaint matters on the visibilitychange path and not on pagehide: a
// tab that comes back would otherwise still be showing a toast whose window
// has already closed, offering an undo that can no longer undo anything.
window.addEventListener("pagehide", () => { settleToast(false); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && settleToast(false)) render();
});
// Paints only the toast, for a write whose own area re-renders by itself (focus stays put).
function paintToast() {
  const dock = document.getElementById("appToastDock");
  if (dock) dock.innerHTML = renderToastBar();
}
function renderToastBar() {
  if (!pendingToast) return "";
  // Painted into #appToastDock (index.html), a position:absolute child of
  // #bottomNavWrap, so it sits entirely ABOVE the save bar and the tab bar
  // rather than on top of them.
  //
  // UX REVIEW, FINDING 1. This used to be its own `position:fixed;
  // bottom:calc(env(safe-area-inset-bottom,0px) + 84px); z-index:45`
  // element. 84px was a hand-tuned offset against a bottom nav that is
  // 138px tall on the viewport it was tuned for, so it cleared neither
  // half of it: measured at 390x844 the toast occupied y=704-760 while
  // #bottomBarBtn - the save button that had just been tapped - sits at
  // y=716-768, a 44px overlap, and document.elementFromPoint() at the save
  // button's own centre returned this card for the full five-second window. The member
  // saw "the set was saved" written across the control they would use to
  // save the next one, and a tap aimed at it hit the toast instead. The
  // offset is gone rather than enlarged: the dock derives the clearance
  // from the wrapper's own height, which is the only number that stays
  // correct when the save bar is hidden, when an install dock is stacked
  // in, or on a device with a large safe-area inset. See #appToastDock.
  //
  // No z-index of its own any more: inside the wrapper it inherits 30, so
  // it is above the page content and still below every .modal-overlay
  // (z-index:50) - it must never paint over a dialog. pointer-events are
  // off on the full-width rail (and on the dock) and back on only for the
  // card itself, so it never eats a tap meant for the content underneath.
  // role="status" so a screen reader hears it without focus being yanked
  // out of the list being edited.
  // BL-106 (S4): ink on paper, the undo as a plain underlined word.
  return `<div id="appToastBar" class="toast-rail" role="status" aria-live="polite">
      <div class="toast-card">
        <span class="toast-card__text">${bidiText(pendingToast.label)}</span>
        ${pendingToast.action ? `<button class="toast-card__act" data-action="toast-action">${esc(pendingToast.action.label)}</button>` : ""}
      </div>
    </div>`;
}

// Live bug hunt (2026-09-11): used to seed the edit form straight from the
// in-memory `entries` array, which can go stale for the whole rest of a
// session on a device with two tabs/windows open against the same IndexedDB
// origin — there is no cross-tab sync for the pure-offline path (unlike the
// cloud-sync path's shouldApplyRemote() guard). A tab that booted before a
// sibling tab's edit landed would silently overwrite that edit the next
// time IT saved: saveSet() rebuilds the WHOLE record from whatever the form
// was seeded with, and dbPut() is a blind full-record replace with no
// version check — confirmed live, a Frankenstein record combining one tab's
// stale weight with the other's fresh reps, with zero warning either side.
// Re-reading the current on-disk record the instant editing actually begins
// closes that down to a genuine same-instant race (both tabs opening the
// SAME entry within the same moment) — much narrower than "stale for the
// rest of the session." Falls back to the in-memory copy if the disk read
// fails or somehow doesn't have it (should not normally happen).
// BL-63: DELETE WINS (lab persona R, two tabs on one IndexedDB). Every local
// delete writes a tombstone in its own transaction (src/db.js dbTombstone). A
// copy whose last change is not newer than the tombstone is stale: edit open
// and edit save refuse it, the tab drops it and says so, and nothing is
// written. A failed tombstone read changes nothing.
function recordLastChange(rec) {
  if (!rec) return null;
  const stamps = [rec.updatedAt, rec.ts].filter((v) => typeof v === "number" && isFinite(v));
  return stamps.length ? Math.max(...stamps) : null;
}
async function deletedLocallySince(recordType, id, lastChange) {
  let tomb = null;
  try { tomb = await dbGetDeletion(recordType, id); } catch (e) { return false; }
  if (!tomb || !isFinite(tomb.deletedAt)) return false;
  return !(typeof lastChange === "number" && isFinite(lastChange) && lastChange > tomb.deletedAt);
}
const DELETED_ELSEWHERE_TOAST = "הרישום הזה כבר נמחק, ולכן אי אפשר לערוך אותו.";
function dropDeletedElsewhere(kind, id) {
  if (kind === "wod") {
    wodEntries = wodEntries.filter((e) => e.id !== id);
    if (editingWodEntryId === id) { editingWodEntryId = null; wodLogDate = todayISO(); wodLogDateExplicitlyChosen = false; }
  } else {
    entries = entries.filter((e) => e.id !== id);
    if (editingEntryId === id) { editingEntryId = null; logDate = todayISO(); logDateExplicitlyChosen = false; }
  }
  showToast(DELETED_ELSEWHERE_TOAST);
  render();
}
async function startEditEntry(id) {
  let entry = entries.find((e) => e.id === id);
  if (!entry) return;
  try {
    const fresh = (await dbLoadAll()).find((e) => e.id === id);
    if (await deletedLocallySince("strength_entry", id, recordLastChange(fresh || entry))) { dropDeletedElsewhere("set", id); return; }
    if (fresh) {
      entry = fresh;
      // Self-heals the in-memory copy too, so History/Calendar reflect the
      // fresh value even before this edit is saved.
      const idx = entries.findIndex((e) => e.id === id);
      if (idx !== -1) entries[idx] = fresh;
    }
  } catch (e) { /* offline/storage error - fall back to the in-memory copy above */ }
  selectedId = entry.exerciseId;
  movementExplicitlyChosen = true; // COMM-360: opening a real past set is as explicit a choice as the picker
  logEntryType = entry.type === "duration" ? "duration" : "reps";
  weight = entry.weight;
  reps = entry.reps;
  sets = entry.sets;
  if (entry.durationSeconds) durationSeconds = entry.durationSeconds;
  logDate = entry.date;
  logDateExplicitlyChosen = true; // opening a real past entry's date is as explicit a choice as touching the date field
  editingEntryId = entry.id;
  tab = "add";
  // Editing an entry can switch exercise and date out from under an active
  // ladder the same way pick-movement/reset-log-date do — without this, the
  // toggle would keep advertising a ladder for a now-unrelated exercise/date.
  // Exception: fixing a typo in one of the active ladder's own rounds should
  // NOT end it — selectedId/logDate already match, and doing so would strand
  // anyone who just wants to correct set 3 and keep adding set 6 afterward.
  if (!ladderGroupId || entry.groupId !== ladderGroupId) endLadder();
  render();
}
function cancelEditEntry() {
  editingEntryId = null;
  logDate = todayISO();
  logDateExplicitlyChosen = false;
  render();
}
// Named for what it destroys, per the "no confirmation in this app says
// what it is about to delete" finding — the trigger is a 23×26px unlabelled
// bin icon sitting flush against an identically sized edit pencil, so the
// dialog is often the first place the athlete finds out which of the two
// they actually hit.
// BL-107 (S4 "edit" sheet): editing a set from יומן opens a sheet over the page, not the old log
// page. The tab bar stays on יומן; the steppers are Today's (same order, + above −, same steps).
// Saving goes through saveSet() with the log state borrowed for the one save and put back after,
// so a correction keeps every rule saveSet() owns (PR flags, the removed-record toast, sync).
let editSheet = null;
let editSheetOpener = null;
function openEditSheet(id) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  editSheetOpener = { action: "edit-entry", id };
  editSheet = { id, type: e.type === "duration" ? "duration" : "reps", weight: Number(e.weight) || 0, reps: Number(e.reps) || 1, sets: Math.max(1, Number(e.sets) || 1), durationSeconds: Number(e.durationSeconds) || 0 };
  document.body.style.overflow = "hidden";
  render();
  setTimeout(() => focusFirstAppDialogEl("editSheetOverlay"), 50);
}
function closeEditSheet() {
  editSheet = null;
  releaseScrollLockIfLastDialog();
  render();
  const o = editSheetOpener;
  editSheetOpener = null;
  const el = o && document.querySelector(`[data-action="${cssSel(o.action)}"][data-id="${cssSel(o.id)}"]`);
  if (el && typeof el.focus === "function") el.focus();
}
async function saveEditSheet() {
  const es = editSheet;
  const e = es && entries.find((x) => x.id === es.id);
  if (!e) { closeEditSheet(); return; }
  const keep = { selectedId, movementExplicitlyChosen, logEntryType, weight, reps, sets, durationSeconds, logDate, logDateExplicitlyChosen, editingEntryId };
  selectedId = e.exerciseId; movementExplicitlyChosen = true;
  logEntryType = es.type; weight = es.weight; reps = es.reps; sets = es.sets;
  if (es.type === "duration") durationSeconds = es.durationSeconds;
  logDate = e.date; logDateExplicitlyChosen = true; editingEntryId = e.id;
  editSheet = null;
  try { await saveSet(); }
  finally {
    // A save stopped by the unusual-weight question finishes from that question, with this state.
    if (!appConfirmDialog) {
      selectedId = keep.selectedId; movementExplicitlyChosen = keep.movementExplicitlyChosen; logEntryType = keep.logEntryType;
      weight = keep.weight; reps = keep.reps; sets = keep.sets; durationSeconds = keep.durationSeconds;
      logDate = keep.logDate; logDateExplicitlyChosen = keep.logDateExplicitlyChosen; editingEntryId = keep.editingEntryId;
    }
  }
  releaseScrollLockIfLastDialog();
  render();
}
function editSheetStepper(k, label, value) {
  return `<div class="stepper" role="group" aria-label="${esc(label)}">
    <button type="button" data-action="edit-inc" data-k="${k}" data-d="1" aria-label="${esc("הוספה ל" + label)}">${HOME_ICONS.plus}</button>
    <div class="stepper__val"><span class="num">${esc(String(value))}</span><small>${esc(label)}</small></div>
    <button type="button" data-action="edit-inc" data-k="${k}" data-d="-1" aria-label="${esc("הורדה מ" + label)}">${HOME_ICONS.minus}</button></div>`;
}
function renderEditSheet() {
  const es = editSheet;
  const e = es && entries.find((x) => x.id === es.id);
  if (!e) return "";
  const mov = movementById(e.exerciseId);
  const nums = es.type === "duration"
    ? `<div class="steppers">${editSheetStepper("w", "משקל · ק״ג", Math.round(es.weight * 100) / 100)}</div><p class="edit-sheet__note">זמן ההחזקה: <span class="num">${bidiUnit(formatDuration(es.durationSeconds))}</span></p>`
    : `<div class="steppers">${editSheetStepper("w", "משקל · ק״ג", Math.round(es.weight * 100) / 100)}<div class="steppers__pair">${editSheetStepper("r", "חזרות", es.reps)}${editSheetStepper("s", "סטים", es.sets)}</div></div>`;
  return `<div class="modal-overlay open confirm-overlay" id="editSheetOverlay" data-action="close-edit-sheet" role="dialog" aria-modal="true" aria-labelledby="editSheetTitle">
      <div class="modal-sheet confirm-sheet edit-sheet">
        <h2 id="editSheetTitle" class="confirm-sheet__title">עריכת אימון</h2>
        <p class="confirm-sheet__body"><b><bdi>${esc(mov ? mov.name : "?")}</bdi></b> · ${esc(fmtDate(e.date))}</p>
        ${nums}
        <div class="edit-sheet__btns">
          <button type="button" class="chip-btn primary" data-action="save-edit-sheet">שמירת שינויים</button>
          <button type="button" class="chip-btn danger" data-action="delete-entry" data-id="${esc(e.id)}">מחיקה</button>
        </div>
      </div>
    </div>`;
}
function askDeleteEntry(id) {
  const entry = entries.find((e) => e.id === id);
  if (!entry) return;
  const mov = movementById(entry.exerciseId);
  askAppConfirm({
    title: "מחיקת סט",
    message: `\u2068${mov ? mov.name : "הסט"}\u2069: ${setText(entry)}, ${fmtDate(entry.date)}. הסט יימחק מהמכשיר; אפשר יהיה לבטל למשך כמה שניות.`,
    confirmLabel: "מחיקה", destructive: true,
    action: "delete-entry", payload: { id },
    opener: { action: "delete-entry", id },
  });
}
async function deleteEntry(id) {
  const removed = entries.find((e) => e.id === id);
  entries = entries.filter((e) => e.id !== id);
  if (editSheet && editSheet.id === id) { editSheet = null; editSheetOpener = null; }
  if (editingEntryId === id) { editingEntryId = null; logDate = todayISO(); logDateExplicitlyChosen = false; }
  try { await dbDelete(id); } catch (e) { noteStorageError(e); }
  if (removed) {
    const mov = movementById(removed.exerciseId);
    offerUndo(`נמחק: \u2068${mov ? mov.name : "הסט"}\u2069, ${setText(removed)}`, () => restoreEntry(removed));
    refreshCommunityWorkoutDay(removed.date);
  }
  render();
}
// Same insert-and-resort shape saveSet() uses, so a restored row lands back
// in exactly the position it was deleted from.
// BL-63: undo removes the tombstone FIRST, then re-puts with a fresh
// last-modified stamp, so the restore is newer than the delete everywhere: in
// this tab's own check, on another device's pull, and on the server
// (private_records_reject_stale_write and private_records_delete_wins).
async function restoreEntry(entry) {
  try { await dbRemoveDeletion("strength_entry", entry.id); } catch (e) { noteStorageError(e); }
  entry = { ...entry, updatedAt: Date.now() };
  entries = entries.filter((e) => e.id !== entry.id);
  entries.unshift(entry);
  entries.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  try { await dbPut(entry); storageOK = true; } catch (e) { noteStorageError(e); }
  render();
}

// ---------- Bodyweight ----------
// Live bug hunt (2026-09-11): confirmed live with two tabs sharing one
// IndexedDB origin - both booted with an empty in-memory bodyweightEntries,
// tab A saved 80kg for today, tab B (never reloaded) then saved 82kg for
// the same today and, because this upserted by scanning tab B's own STALE
// in-memory array (never existing here), created a SECOND row instead of
// updating tab A's - two permanent rows for one calendar date, the older
// one silently orphaned and still feeding the weight chart. Re-reading the
// on-disk store for today's row right before deciding update-vs-insert
// closes it, the same shape startEditEntry() above already uses for the
// strength-set edit version of this bug. Also now writes BEFORE mutating
// in-memory state (same reasoning as saveSet()'s own fix above): a failed
// write must have no visible side effect.
async function saveBodyweight() {
  // A bodyweight of zero is not a reading. Live bug hunt, fresh round 4
  // (2026-09-15) - sibling drift, the shape this round went looking for.
  //
  // saveMeasurement() right below refuses `value <= 0` AND renders its own
  // save button disabled until the value is positive. saveBodyweight()
  // checked only isFinite(), and 0 is perfectly finite - so holding the minus
  // stepper down to its floor and tapping save wrote a real row of 0 ק״ג for
  // today, put "0 ק״ג" in the card header as the member's latest weight, and
  // baked a zero point into the bodyweight trend chart. No warning, no undo
  // prompt, nothing to suggest anything had gone wrong.
  //
  // Both halves of the guard are added here, matching the sibling exactly
  // rather than approximately: the button now goes disabled at zero, and this
  // function refuses it anyway in case the button is ever bypassed.
  if (!isFinite(bwWeight) || bwWeight <= 0) return;
  const today = todayISO();
  let existing = bodyweightEntries.find((e) => e.date === today);
  try {
    const fresh = (await dbLoadBodyweight()).find((e) => e.date === today);
    if (fresh) existing = fresh;
  } catch (e) { /* offline/storage error - fall back to the in-memory copy above */ }
  const entry = existing
    ? { ...existing, weight: bwWeight, ts: Date.now() }
    : { id: uid("bw"), date: today, ts: Date.now(), weight: bwWeight };
  try { await dbPutBodyweight(entry); storageOK = true; } catch (e) { noteStorageError(e); render(); return; }
  bodyweightEntries = bodyweightEntries.filter((e) => e.id !== entry.id);
  bodyweightEntries.unshift(entry);
  // BL-27: say it landed, and let a wrong tap be taken back (the earlier reading of today returns).
  const before = existing ? { ...existing } : null;
  offerUndo(`משקל הגוף נשמר: ${Math.round(entry.weight * 100) / 100} ק״ג`, () => undoBodyweightSave(entry.id, before));
  render();
}
async function undoBodyweightSave(id, before) {
  try {
    if (before) await dbPutBodyweight({ ...before, ts: Date.now() });
    else await dbDeleteBodyweight(id);
  } catch (e) { noteStorageError(e); render(); return; }
  bodyweightEntries = bodyweightEntries.filter((e) => e.id !== id);
  if (before) bodyweightEntries.unshift({ ...before });
  render();
}

// ---------- Body measurements (custom, user-named, cm) ----------
function measureTypesSorted() { return measureTypes.slice().sort((a, b) => a.name.localeCompare(b.name)); }
function measureEntriesFor(typeId) { return measureEntries.filter((e) => e.typeId === typeId); }
function latestMeasurement(typeId) {
  const list = measureEntriesFor(typeId).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return list.length ? list[0] : null;
}
async function addMeasureType(name) {
  const trimmed = cleanStr(name, LIMITS.nameLen);
  if (!trimmed) return;
  const existing = measureTypes.find((t) => t.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) {
    measureExpandedId = existing.id;
    measureAddOpen = false;
    renderMeasureArea();
    return;
  }
  const type = { id: uid("meas-type"), name: trimmed };
  measureTypes.push(type);
  try { await dbAddMeasureType(type); showToast(`נוספה מדידה: \u2068${trimmed}\u2069`); } catch (e) { noteStorageError(e); }
  measureValues[type.id] = 0;
  measureExpandedId = type.id;
  measureAddOpen = false;
  renderMeasureArea();
  paintToast();
}
// Named for what it destroys, same as askDeleteEntry above: this was the
// audit's own framing — the least-guarded destructive action left in the
// app once the entry-delete path was fixed, since it cascades away every
// measurement ever logged under a type with no confirmation at all.
function askDeleteMeasureType(id) {
  const type = measureTypes.find((t) => t.id === id);
  if (!type) return;
  const count = measureEntriesFor(id).length;
  const countText = count > 0 ? ` יימחקו גם ${count} המדידות שנרשמו עבורו.` : "";
  askAppConfirm({
    title: "מחיקת מדד",
    message: `${type.name}.${countText} המדד יימחק מהמכשיר; אפשר יהיה לבטל למשך כמה שניות.`,
    confirmLabel: "מחיקה", destructive: true,
    action: "delete-measure-type", payload: { id },
    opener: { action: "delete-measure-type", id },
  });
}
async function deleteMeasureType(id) {
  const type = measureTypes.find((t) => t.id === id);
  const removedEntries = measureEntriesFor(id);
  measureTypes = measureTypes.filter((t) => t.id !== id);
  measureEntries = measureEntries.filter((e) => e.typeId !== id);
  if (measureExpandedId === id) measureExpandedId = null;
  try {
    await dbDeleteMeasureType(id);
    for (const e of removedEntries) await dbDeleteMeasurement(e.id);
  } catch (e) { noteStorageError(e); }
  if (type) offerUndo(`${type.name} נמחק`, () => restoreMeasureType(type, removedEntries));
  render();
}
// Mirrors restoreEntry(): a plain re-put of the type and its measurements,
// already held in memory, back into the same collections.
async function restoreMeasureType(type, removedEntries) {
  // BL-63: tombstones first, then the re-put (see restoreEntry). Measurements restamp ts on every save.
  try {
    await dbRemoveDeletion("measure_type", type.id);
    for (const e of removedEntries) await dbRemoveDeletion("measurement", e.id);
  } catch (e) { noteStorageError(e); }
  removedEntries = removedEntries.map((e) => ({ ...e, ts: Date.now() }));
  measureTypes = measureTypes.filter((t) => t.id !== type.id);
  measureTypes.push(type);
  measureEntries = measureEntries.filter((e) => e.typeId !== type.id);
  for (const e of removedEntries) measureEntries.unshift(e);
  try {
    await dbAddMeasureType(type);
    for (const e of removedEntries) await dbPutMeasurement(e);
    storageOK = true;
  } catch (e) { noteStorageError(e); }
  render();
}
// Live bug hunt (2026-09-11): same cross-tab duplicate-row race as
// saveBodyweight() above (identical upsert-by-stale-in-memory-array shape),
// confirmed live for a custom measurement type the same way. Same fix:
// re-read the on-disk store for today's row before deciding
// update-vs-insert, and write before mutating in-memory state.
async function saveMeasurement(typeId) {
  const value = measureValues[typeId];
  if (typeof value !== "number" || !isFinite(value) || value <= 0) return;
  const today = todayISO();
  let existing = measureEntries.find((e) => e.typeId === typeId && e.date === today);
  try {
    const fresh = (await dbLoadMeasurements()).find((e) => e.typeId === typeId && e.date === today);
    if (fresh) existing = fresh;
  } catch (e) { /* offline/storage error - fall back to the in-memory copy above */ }
  const entry = existing
    ? { ...existing, value, ts: Date.now() }
    : { id: uid("meas"), typeId, date: today, value, ts: Date.now() };
  try { await dbPutMeasurement(entry); storageOK = true; } catch (e) { noteStorageError(e); renderMeasureArea(); return; }
  measureEntries = measureEntries.filter((e) => e.id !== entry.id);
  measureEntries.unshift(entry);
  // BL-27: the same toast and undo as the body weight above.
  const type = measureTypes.find((t) => t.id === typeId);
  const before = existing ? { ...existing } : null;
  offerUndo(`${type ? `\u2068${type.name}\u2069` : "המדידה"}: ${value} ס״מ נשמרה`, () => undoMeasurementSave(entry.id, before));
  renderMeasureArea();
  paintToast();
}
async function undoMeasurementSave(id, before) {
  try {
    if (before) await dbPutMeasurement({ ...before, ts: Date.now() });
    else await dbDeleteMeasurement(id);
  } catch (e) { noteStorageError(e); render(); return; }
  measureEntries = measureEntries.filter((e) => e.id !== id);
  if (before) measureEntries.unshift({ ...before, ts: Date.now() });
  render();
}
// Live bug hunt (2026-09-11): this deleted a single measurement value
// immediately on tap, with no confirmation and no undo - the only
// destructive action left in the app without either, next to every sibling
// delete (a logged set, a WOD entry, an entire measure TYPE) which has both.
// One accidental tap on the trash icon lost a real, hand-entered data point
// with no recovery. Mirrors askDeleteEntry/deleteEntry/restoreEntry above.
function askDeleteMeasurementEntry(id) {
  const entry = measureEntries.find((e) => e.id === id);
  if (!entry) return;
  const type = measureTypes.find((t) => t.id === entry.typeId);
  askAppConfirm({
    title: "מחיקת מדידה",
    message: `${type ? type.name : "המדידה"}: ${entry.value} ס״מ, ${fmtDate(entry.date)}. המדידה תימחק מהמכשיר; אפשר יהיה לבטל למשך כמה שניות.`,
    confirmLabel: "מחיקה", destructive: true,
    action: "delete-measurement-entry", payload: { id },
    opener: { action: "delete-measurement-entry", id },
  });
}
async function deleteMeasurementEntry(id) {
  const removed = measureEntries.find((e) => e.id === id);
  measureEntries = measureEntries.filter((e) => e.id !== id);
  try { await dbDeleteMeasurement(id); } catch (e) { noteStorageError(e); }
  if (removed) {
    const type = measureTypes.find((t) => t.id === removed.typeId);
    offerUndo(`${type ? type.name : "המדידה"}: ${removed.value} ס״מ נמחקה`, () => restoreMeasurementEntry(removed));
  }
  // Full render(), not renderMeasureArea(): the undo toast just offered
  // above is painted by render()'s own write to #appToastDock (see
  // render()), not the measurements section - renderMeasureArea() alone
  // would leave the toast built in memory but never actually painted,
  // exactly the same reason deleteMeasureType() (the sibling this mirrors)
  // already calls the full render().
  render();
}
// Same insert-and-resort shape restoreEntry() uses for a logged set.
async function restoreMeasurementEntry(entry) {
  try { await dbRemoveDeletion("measurement", entry.id); } catch (e) { noteStorageError(e); } // BL-63, see restoreEntry
  entry = { ...entry, ts: Date.now() };
  measureEntries = measureEntries.filter((e) => e.id !== entry.id);
  measureEntries.unshift(entry);
  try { await dbPutMeasurement(entry); storageOK = true; } catch (e) { noteStorageError(e); }
  render();
}

const USER_NAME_KEY = "haimunia-demo:userName";
let userName = null;
async function loadUserName() {
  try {
    const stored = await bootSetting(USER_NAME_KEY);
    if (stored !== null && stored !== undefined) { userName = cleanStr(stored, LIMITS.nameLen); return; }
  } catch (e) { /* fall through to migration */ }
  // one-time migration off localStorage
  let legacy = null;
  try { legacy = localStorage.getItem(USER_NAME_KEY); } catch (e) {}
  if (legacy !== null) {
    userName = cleanStr(legacy, LIMITS.nameLen);
    try { await dbSetSetting(USER_NAME_KEY, userName); } catch (e) {}
    try { localStorage.removeItem(USER_NAME_KEY); } catch (e) {}
  }
}

// Box-tenure badges need the athlete's actual join date, not their first log
// - someone can start using the app long after they joined the box, and
// firstLogDate would silently measure "time using this app" instead.
const BOX_START_KEY = "haimunia-demo:boxStartDate";
let boxStartDate = null;
async function loadBoxStartDate() {
  try {
    const v = await bootSetting(BOX_START_KEY);
    boxStartDate = v ? cleanISODate(v) : null;
  } catch (e) { /* keep the default */ }
}

function renderUserGreeting() {
  const el = document.getElementById("userGreeting");
  if (!el) return;
  // Composed above the assignment on purpose: test/app-innerhtml-sinks.test.mjs
  // reads the innerHTML LINE and requires every interpolation on it to be
  // esc()/Number()/an allow-listed constant. Same escaping either way -
  // bidiText() calls esc() itself - so the isolation is built here and the
  // sink keeps a bare identifier.
  const greetingHtml = userName ? `<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">שלום ${bidiText(userName)}</span>${ICONS.chevronsLeft}` : "";
  el.innerHTML = greetingHtml;
  el.setAttribute("aria-label", userName ? `שלום ${userName}, פתיחת מדליות והישגים` : "פתיחת מדליות והישגים");
}
let welcomeEditing = false;
let welcomeOpenerEl = null;
function openWelcomeModal(editing) {
  welcomeEditing = !!editing;
  welcomeOpenerEl = document.activeElement;
  document.body.style.overflow = "hidden";
  const overlay = document.getElementById("welcomeOverlay");
  if (overlay) overlay.classList.add("open");
  const title = document.getElementById("welcomeTitle");
  const subtitle = document.getElementById("welcomeSubtitle");
  const saveLabel = document.getElementById("welcomeSaveLabel");
  const skipBtn = document.getElementById("welcomeSkipBtn");
  // The name is an isolate with a non-breaking hyphen: "ל-BOX-LOG" as plain text broke into "BOX--" / "LOG".
  if (title) title.textContent = welcomeEditing ? "עריכת פרופיל" : "ברוכים הבאים ל\u05BE\u2066BOX\u2011LOG\u2069";
  if (subtitle) subtitle.textContent = "איך נקרא לכם?";
  // Design spec §1.2 S1. The rule this enforces: no two consecutive primary
  // buttons in a flow may carry the same label. The explainer's primary
  // (set in openOnboarding()) used to read the identical בואו נתחיל, and
  // tapping through two identical buttons in a row is why the first run read
  // as a screen that had not advanced rather than as two separate steps.
  if (saveLabel) saveLabel.textContent = welcomeEditing ? "שמירה" : "יאללה, נתחיל";
  if (skipBtn) {
    skipBtn.textContent = welcomeEditing ? "ביטול" : "דילוג";
    skipBtn.dataset.action = welcomeEditing ? "cancel-welcome-name" : "skip-user-name";
    // .link-btn is sized for a line of text inside a paragraph; this one is
    // the only exit from a focus-trapping sheet on the first screen a member
    // ever sees, so it gets a real 44px target regardless of its font size.
    skipBtn.style.minHeight = "44px";
    skipBtn.style.padding = "10px 16px";
  }
  const input = document.getElementById("welcomeNameInput");
  if (input) {
    input.value = welcomeEditing ? (userName || "") : "";
    setTimeout(() => input.focus(), 50);
  }
  welcomeEmoji = localEmoji() === "🙂" ? "💪" : localEmoji();
  renderWelcomeEmojis();
  // The box-start date leaves first run entirely (§1.4). It exists only to
  // unlock the three tenure badges, and asking a brand-new member for it
  // before they have trained even once is what produced the audit's
  // hollow-praise finding: two badges awarded for typing a date, which
  // taught the beginner persona that praise from this app means nothing.
  // It stays here in EDIT mode, because this same sheet is the profile
  // editor reached from Settings and from the achievements screen's own
  // prompt card - which is the right place to ask, since the member is
  // looking at the tenure badges it unlocks when they see it.
  const boxLabel = document.getElementById("welcomeBoxStartLabel");
  const boxInput = document.getElementById("welcomeBoxStartInput");
  if (boxLabel) boxLabel.style.display = welcomeEditing ? "" : "none";
  if (boxInput) {
    boxInput.style.display = welcomeEditing ? "" : "none";
    boxInput.dataset.max = todayISO();
    boxInput.value = welcomeEditing ? (boxStartDate || "") : "";
    if (typeof syncDateField === "function") syncDateField(boxInput);
  }
}
// The first run's emoji choice (BL-107b, proto "onboard 0"): kept on this device only.
const WELCOME_EMOJIS = ["💪", "🐢", "🦊", "🌿", "🪨", "🐻", "⚡", "🌊", "🔥", "🏃"];
let welcomeEmoji = "💪";
function renderWelcomeEmojis() {
  const el = document.getElementById("welcomeEmojis");
  if (!el) return;
  // Built as nodes, not an HTML string: nothing here reaches an innerHTML sink.
  el.replaceChildren(...WELCOME_EMOJIS.map((e) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.action = "welcome-emoji";
    b.dataset.emoji = e;
    b.setAttribute("aria-pressed", String(welcomeEmoji === e));
    b.setAttribute("aria-label", e);
    b.textContent = e;
    return b;
  }));
}
function pickWelcomeEmoji(e) {
  if (!WELCOME_EMOJIS.includes(e)) return;
  welcomeEmoji = e;
  renderWelcomeEmojis();
  const btn = document.querySelector(`#welcomeEmojis [data-emoji="${cssSel(e)}"]`);
  if (btn) btn.focus();
}
function closeWelcomeModal() {
  document.body.style.overflow = "";
  nudgeViewportAfterModalClose();
  const overlay = document.getElementById("welcomeOverlay");
  if (overlay) overlay.classList.remove("open");
  restoreFocus(welcomeOpenerEl);
  welcomeOpenerEl = null;
}
function saveUserName(name) {
  const trimmed = cleanStr(name, LIMITS.nameLen);
  userName = trimmed;
  dbSetSetting(USER_NAME_KEY, trimmed).catch(noteStorageError);
  closeWelcomeModal();
  renderUserGreeting();
}
// The name the member gave the CLUB, adopted for the private log rather than
// asking a second time (2026-09-16). Only when the log has no name yet, so a
// name deliberately chosen for the private log is never overwritten by a
// later community profile edit.
window.adoptCommunityDisplayName = function (name) {
  const trimmed = cleanStr(name, LIMITS.nameLen);
  if (!trimmed || userName !== null) return;
  saveUserName(trimmed);
};
function saveBoxStartDate(v) {
  const cleaned = v ? cleanISODate(v) : null;
  const today = todayISO();
  boxStartDate = (cleaned && cleaned <= today) ? cleaned : null;
  dbSetSetting(BOX_START_KEY, boxStartDate).catch(noteStorageError);
}
// Saves both welcome-modal fields together, so hitting Enter in the name
// field or skipping the name doesn't discard a box-start-date the user
// already picked.
function saveWelcomeForm(name) {
  const boxInput = document.getElementById("welcomeBoxStartInput");
  // In first-run mode the date field is hidden (see openWelcomeModal), so
  // this reads the empty string and saveBoxStartDate() nulls it - the same
  // no-op it performs for anyone who leaves the field blank while editing.
  // Reading it unconditionally is deliberate: it keeps ONE save path, so
  // editing the profile can never silently discard a date the member typed.
  saveBoxStartDate(boxInput ? boxInput.value : "");
  try { localStorage.setItem(LOCAL_EMOJI_KEY, welcomeEmoji); } catch (e) { /* private mode: 🙂 stays */ }
  const firstRun = !welcomeEditing;
  saveUserName(name);
  // BL-27: an edit of the profile says it landed (the first run has its own next screen).
  if (!firstRun) showToast("הפרופיל נשמר");
  // BL-120: the first screen after the welcome sheet is Home's quick card ("רשמו את הסט הראשון").
  if (firstRun && tab === "add" && !urlTabRaw) tab = "home";
  // Design spec §1.2. This function used to open the five-screen explainer
  // straight after the welcome sheet - a second full-screen gate whose
  // primary button carried the same label as the one just tapped. The
  // explainer is now pulled by the member from the tour card on רישום
  // (shouldShowTourCard) or from Settings, and nothing at all opens between
  // the welcome sheet and the logging screen.
  //
  // The celebration ordering this comment used to explain is now moot from
  // here (there is no second overlay to stack against), but the deferral
  // machinery it describes is unchanged and still governs every other
  // dialog - see showCelebration()'s blockingDialogOpen() gate.
  //
  // Still checked here, because "edit profile" is the surface where a
  // box-start date is actually entered, and a date entered by a member who
  // already has sessions on file can legitimately qualify for tenure badges
  // (which, since the audit, are silent anyway - §5.2 tier C).
  checkForNewAchievements();
  render();
}

// Design spec §3.6: "after the first explicit choice, that choice becomes
// THIS MEMBER'S remembered default for the next WOD. Not a global Rx
// default." So the app stops guessing and starts remembering: unanswered
// until they answer once, then pre-filled with their own answer — which for
// most members is scaled, and for a competitor is Rx, without either being
// imposed on the other.
const WOD_RX_DEFAULT_KEY = "haimunia-demo:wodRxDefault";

// RX+ (2026-09-19). A THIRD ANSWER IN THE SAME FIELD.
//
// Rx+ is the standard CrossFit answer above Rx: the workout as prescribed and
// then heavier - a competitor's weights, or the movement's harder variant. The
// club asks for it because filing it as plain Rx flattens a real difference in
// effort, and filing it as a separate boolean beside `rx` would make every
// reader of an entry ask two questions to learn one fact.
//
// So it is the SAME field, with a third value: true (Rx), false (Scaled),
// "plus" (Rx+). That shape is what makes it safe to add here. Everything that
// asks `e.rx ?` - the Rx-per-WOD achievements, formatWodEntry's scaled-weight
// suffix, the club comparison key's rx/scaled bucket - reads "plus" as Rx,
// which is what Rx+ is: Rx, and more. Only the places that mean the WORD get
// a third branch, and they all go through wodEffortLabel/wodEffortTag below
// rather than repeating the ternary, because that ternary had five copies and
// this is exactly how the fifth one gets missed.
//
// AT THE CLOUD BOUNDARY IT IS Rx. club_wod_results.rx is a boolean column and
// this branch adds no migration, so the three bridges that cross into cloud.js
// coerce with `!== false`: an Rx+ result publishes to the club board as Rx,
// which is true, rather than as a string the RPC would silently read as Rx
// anyway (202609080002's jsonb_typeof guard) without anybody having decided
// that here. The distinction is kept where it was asked for - the member's own
// record and their own history.
const WOD_EFFORT_PLUS = "plus";
// The guard behind the save CTA, in one predicate instead of three copies of
// `wodRx !== true && wodRx !== false`. null still means unanswered, and
// unanswered still refuses to save (design spec §3.6).
function wodEffortAnswered(rx) { return rx === true || rx === false || rx === WOD_EFFORT_PLUS; }
// The full label, where a row names the choice in words.
function wodEffortLabel(rx) {
  if (rx === WOD_EFFORT_PLUS) return "מוגבר (Rx+)";
  return rx ? "מלא (Rx)" : "מותאם (Scaled)";
}
// The suffix form, where Rx is the unmarked case and only a departure from it
// is worth the ink. Includes its own separator so a caller cannot forget it.
function wodEffortTag(rx) {
  if (rx === WOD_EFFORT_PLUS) return " · Rx+";
  return rx ? "" : " · מותאם";
}
let wodRxDefault = null;
async function loadWodRxDefault() {
  try {
    const v = await bootSetting(WOD_RX_DEFAULT_KEY);
    wodRxDefault = wodEffortAnswered(v) ? v : null;
  } catch (e) { wodRxDefault = null; }
  // A remembered answer pre-selects the toggle; no answer leaves it unset.
  wodRx = wodRxDefault;
}
function setWodRx(rx) {
  // Refuses anything that is not one of the three answers rather than storing
  // it: this writes the member's remembered default to disk, and a value
  // loadWodRxDefault() would then reject is a silently forgotten preference.
  if (!wodEffortAnswered(rx)) return;
  wodRx = rx;
  wodRxDefault = rx;
  dbSetSetting(WOD_RX_DEFAULT_KEY, rx).catch(noteStorageError);
}

const BAR_WEIGHT_KEY = "haimunia-demo:barWeight";
async function loadBarWeight() {
  try {
    const stored = await bootSetting(BAR_WEIGHT_KEY);
    if (BAR_OPTIONS.includes(stored)) barWeight = stored;
  } catch (e) { /* keep the default */ }
}
function setBarWeight(kg) {
  if (!BAR_OPTIONS.includes(kg)) return;
  barWeight = kg;
  dbSetSetting(BAR_WEIGHT_KEY, kg).catch(noteStorageError);
  // Total can never be less than the bar itself - bump it up if needed so the
  // barbell visual actually changes even if the user never touches "weight".
  if (weight < barWeight) weight = barWeight;
  updateLogQuickUI("weight");
  const barRow = document.getElementById("barWeightRow");
  if (barRow) barRow.outerHTML = renderBarWeightRow();
}

// THE MEMBER'S SMALLEST JUMP, for the percentage chips (COMM/strength-pct).
//
// A sibling of barWeight above and stored the same way, because it is the
// same kind of fact: what THIS member's equipment can actually express. 2.5 kg
// is the default and the standard answer - a pair of 1.25s - but a box with
// microplates works in 1 kg, and a member running the percentages off
// dumbbells or a machine stack works in 2. Rounding 72.3 to a number nobody
// in the room can load is the failure this setting exists to avoid, and the
// app cannot know which one that is.
//
// Deliberately NOT in the Settings sheet: it is only ever meaningful next to
// the chips it rounds, it is the only control there whose effect is invisible
// anywhere else, and the chips themselves only exist when the club has turned
// the key on. So it lives inside the gated block, at the point of use.
const PCT_INCREMENTS = [1, 2, 2.5];
const PCT_INCREMENT_KEY = "haimunia-demo:pctIncrement";
let pctIncrement = 2.5;
async function loadPctIncrement() {
  try {
    const stored = await bootSetting(PCT_INCREMENT_KEY);
    if (PCT_INCREMENTS.includes(stored)) pctIncrement = stored;
  } catch (e) { /* keep the default */ }
}
function setPctIncrement(inc) {
  if (!PCT_INCREMENTS.includes(inc)) return;
  pctIncrement = inc;
  dbSetSetting(PCT_INCREMENT_KEY, inc).catch(noteStorageError);
}

// ---- Appearance: theme, transparency ------------------------------------
// The two choices live in localStorage, not IndexedDB: theme-init.js reads
// them synchronously before first paint, they are not training data, and
// "clear all data" leaves them alone. src/theme.js owns the keys, the
// allowed values and the attribute stamping; this file only holds the state
// and draws the controls. Every color is a token (tokens.css), so choosing a
// theme is one attribute and the whole app re-resolves at once. One brand,
// One brand (S4, BL-100): the palette picker retired in BL-90; light, dark and system stay.
const THEME_KEY = BoxLogTheme.KEYS.theme;
let themePref = BoxLogTheme.DEFAULTS.theme;
let transparencyPref = BoxLogTheme.DEFAULTS.transparency;
function loadThemePref() {
  const stored = BoxLogTheme.read(localStorage);
  themePref = stored.theme; transparencyPref = stored.transparency;
}
function resolvedTheme() { return BoxLogTheme.resolveTheme(themePref); }
function syncThemeColorMeta() { BoxLogTheme.syncChromeColor(document); }
function applyThemePref() {
  BoxLogTheme.apply(document, { theme: themePref, transparency: transparencyPref });
}
// The whole Appearance field is replaced, in every place it is drawn (the
// settings sheet and Me), and focus goes back to the control that was used.
function refreshAppearanceFields() {
  const active = document.activeElement;
  const rootEl = active && active.closest ? active.closest("[data-appearance-root]") : null;
  const scope = rootEl ? rootEl.dataset.appearanceRoot : null;
  const focusKey = rootEl && active.dataset && active.dataset.pref ? active.dataset.action + ":" + active.dataset.pref : null;
  document.querySelectorAll("[data-appearance-root]").forEach((el) => { el.outerHTML = renderAppearanceSection(el.dataset.appearanceRoot); });
  if (!focusKey) return;
  const [kind, val] = focusKey.split(":");
  const root = `[data-appearance-root="${scope}"]`;
  const again = document.querySelector(`${root} [data-action="${kind}"][data-pref="${val}"]`);
  if (again) again.focus();
}
function setThemePref(pref) {
  if (pref !== "light" && pref !== "dark" && pref !== "auto") return;
  themePref = pref;
  BoxLogTheme.write("theme", pref, localStorage);
  applyThemePref();
  refreshAppearanceFields();
}
function setTransparencyPref(v) {
  if (v !== "on" && v !== "off") return;
  transparencyPref = v;
  BoxLogTheme.write("transparency", v, localStorage);
  applyThemePref();
  refreshAppearanceFields();
}
// One shape for both controls: a labelled radiogroup. Selection is carried
// by border and weight, never by color alone.
function renderAppearanceSection(scope) {
  // Drawn in the settings sheet and on Me; ids carry a suffix so they never repeat.
  const sx = scope ? "-" + scope : "";
  const themeNote = BoxLogTheme.darkSupported() ? "" : `<div class="appearance-note">הדפדפן הזה תומך רק בערכת נושא בהירה.</div>`;
  const glassOff = BoxLogTheme.reducedTransparency() || !BoxLogTheme.blurSupported();
  const glassNote = BoxLogTheme.reducedTransparency()
    ? "המכשיר מבקש פחות שקיפות, אז הכרטיסים נשארים אטומים."
    : !BoxLogTheme.blurSupported() ? "הדפדפן הזה לא יודע לטשטש רקע, אז הכרטיסים נשארים אטומים."
    : "כרטיסים ופסים שקופים למחצה, עם טשטוש של מה שמאחוריהם.";
  const radio = (action, val, label, on, disabled) => `<button class="segmented-opt" data-action="${action}" data-pref="${val}" role="radio" aria-checked="${on}"${disabled ? " disabled" : ""}>${label}</button>`;
  return `<div id="appearanceField${sx}" data-appearance-root="${esc(scope || "")}">
    <div id="themeRowLabel${sx}" class="appearance-label">ערכת נושא</div>
    <div id="themeRow${sx}" class="segmented" role="radiogroup" aria-labelledby="themeRowLabel${sx}">
      ${BoxLogTheme.THEMES.map((t) => radio("set-theme", t.id, t.name, themePref === t.id, false)).join("")}
    </div>${themeNote}
    <div id="transparencyRowLabel${sx}" class="appearance-label">שקיפות</div>
    <div id="transparencyRow${sx}" class="segmented" role="radiogroup" aria-labelledby="transparencyRowLabel${sx}">
      ${radio("set-transparency", "off", "כבויה", transparencyPref === "off" || glassOff, glassOff)}${radio("set-transparency", "on", "פעילה", transparencyPref === "on" && !glassOff, glassOff)}
    </div>
    <div class="appearance-note">${esc(glassNote)}</div>
  </div>`;
}
// Kept for the callers that drew the old three-state row.
function renderThemeRow() { return renderAppearanceSection(); }

const LAST_EXPORT_KEY = "haimunia-demo:lastExportAt";
let lastExportAt = null;
async function loadLastExport() {
  try {
    const v = await bootSetting(LAST_EXPORT_KEY);
    if (v) { lastExportAt = Number(v); return; }
  } catch (e) {}
  try {
    const legacy = localStorage.getItem(LAST_EXPORT_KEY);
    if (legacy) {
      lastExportAt = Number(legacy);
      await dbSetSetting(LAST_EXPORT_KEY, lastExportAt).catch(() => {});
      localStorage.removeItem(LAST_EXPORT_KEY);
    }
  } catch (e) {}
}
function markExported() {
  lastExportAt = Date.now();
  dbSetSetting(LAST_EXPORT_KEY, lastExportAt).catch(() => {});
}
function daysSinceLastExport() {
  if (!lastExportAt || !isFinite(lastExportAt)) return null;
  return Math.floor((Date.now() - lastExportAt) / 86400000);
}
const BACKUP_APP_ID = "box-log";
const BACKUP_VERSION = 1;

// Live bug hunt, round 9 (2026-09-11): session notes (saveSessionNote(),
// stored as sessionNote:<date> rows in the settings store) were never in
// this payload at all - confirmed live, a real hand-typed training note
// survived on disk but was absent from every backup, including the
// auto-downloaded safety backup clearAllData() takes right before wiping
// everything. The Settings screen's own copy frames export as "the full
// training log", and a member's free-text reflections on a session are
// training-log content by any reasonable reading of that, unlike the
// name/box-start-date exclusion (which IS explicitly disclosed in that
// same copy). Now async: dbGetAllSettings() is the only way to read every
// sessionNote:* row without knowing every date in advance.
async function buildBackupPayload() {
  const settingsRows = await dbGetAllSettings().catch(() => []);
  const sessionNotes = bag();
  for (const row of settingsRows) {
    if (row && typeof row.key === "string" && row.key.startsWith("sessionNote:") && row.value) {
      sessionNotes[row.key.slice("sessionNote:".length)] = row.value;
    }
  }
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    entries,
    customMovements,
    wodEntries,
    customWods,
    bodyweightEntries,
    measureTypes,
    measureEntries,
    sessionNotes,
    customWodMovementTags,
  };
}

function downloadBackup(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the download a tick to start before tearing down the blob URL.
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}

async function exportData() {
  const ok = downloadBackup(await buildBackupPayload(), `box-log-backup-${todayISO()}.json`);
  markExported();
  // BL-27: the download is the only other sign, and a phone may show none.
  showToast(ok !== false ? "הגיבוי ירד. שמרו את הקובץ במקום שתמצאו אותו." : "ההורדה נכשלה. נסו שוב.");
  render();
}

// ---- Bridge for the cloud backup panel (src/dormancy.js) --------------
// cloud.js owns the account (anonymous or not, recovery or not); app.js owns
// the training log and the export. Neither can answer "is this member's only
// copy about to become unreachable" alone, so app.js publishes the two facts
// it holds, the same way window.haimuniaBackupConsentPending already does.
//
// The record types counted here are exactly the seven groups queueSyncRecord()
// mirrors to private_records (app.js:~1655), because the question being asked
// is "what would be stranded in the cloud", not "what is on this device".
window.haimuniaTrainingDataSummary = function () {
  var count = 0;
  [entries, wodEntries, bodyweightEntries, measureEntries, customMovements, customWods, measureTypes]
    .forEach(function (group) { count += Array.isArray(group) ? group.length : 0; });
  return { entryCount: count, daysSinceExport: daysSinceLastExport() };
};

// Lets the backup panel offer the download without reaching into app.js's
// internals. Returns whether a file was actually produced, so the caller can
// avoid claiming success on a browser with no URL.createObjectURL.
window.haimuniaExportBackup = async function () {
  var ok = downloadBackup(await buildBackupPayload(), `box-log-backup-${todayISO()}.json`);
  if (ok) markExported();
  return ok;
};

const MAX_BACKUP_BYTES = 25 * 1024 * 1024;

function triggerImport() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json,.json";
  input.addEventListener("change", () => {
    if (input.files && input.files[0]) importDataFromFile(input.files[0]);
  });
  input.click();
}

// A backup file is untrusted input — it may have been edited, corrupted, or
// received from someone else. Every record is rebuilt field by field from a
// whitelist; nothing from the file object is ever stored or rendered as-is.
async function importDataFromFile(file) {
  const bad = (msg) => { setImportMessage(msg || "הייבוא נכשל: הקובץ אינו קובץ גיבוי תקין"); render(); };

  if (!file || file.size > MAX_BACKUP_BYTES) {
    return bad("הייבוא נכשל: הקובץ גדול מדי (מעל 25MB)");
  }

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (e) { return bad(); }
  if (!data || typeof data !== "object" || Array.isArray(data)) return bad();
  if (data.app !== BACKUP_APP_ID) return bad(`הייבוא נכשל: הקובץ אינו גיבוי של ${brandName()}`);
  if (Number(data.version) > BACKUP_VERSION) {
    return bad("הייבוא נכשל: הגיבוי נוצר בגרסה חדשה יותר של האפליקציה");
  }

  // LIMITS.importItems bounds untrusted input size here, at the one place
  // it's actually meant to apply - a hand-edited or malicious backup file.
  const clean = {
    customMovements: sanitizeList(data.customMovements, sanitizeMovement, LIMITS.importItems),
    customWods: sanitizeList(data.customWods, sanitizeCustomWod, LIMITS.importItems),
    entries: sanitizeList(data.entries, sanitizeEntry, LIMITS.importItems),
    wodEntries: sanitizeList(data.wodEntries, sanitizeWodEntry, LIMITS.importItems),
    bodyweightEntries: sanitizeList(data.bodyweightEntries, sanitizeBodyweight, LIMITS.importItems),
    // (wodEntries is filtered against the WOD catalogue below, once the
    // imported customWods are known - see dropOrphanWodEntries.)
    measureTypes: sanitizeList(data.measureTypes, sanitizeMeasureType, LIMITS.importItems),
    measureEntries: sanitizeList(data.measureEntries, sanitizeMeasurement, LIMITS.importItems),
  };
  // AN IMPORTED RESULT MUST POINT AT A WOD THAT EXISTS. Live bug hunt, fresh
  // round 8 (2026-09-15).
  //
  // Nothing validated wodId on the way in, so a backup carrying a result for
  // a WOD that no longer exists - a deleted custom WOD, an older-shape file, a
  // hand-edited one - imported cleanly and then sat in the calendar forever as
  // "? מלא (Rx) 8:20". Its edit pencil was a SILENT no-op, because
  // startEditWodEntry() bails on `if (!w) return;`, so the only way out was
  // delete, with nothing on screen explaining what the row even was.
  //
  // restoreWodEntry() already refuses to bring back an entry whose WOD is
  // gone, and says why - that guard was written after this exact failure mode
  // was found on the undo path. Import never got it.
  //
  // Checked AFTER the imported customWods are in hand, since a result may
  // legitimately reference a custom WOD that arrives in the same file.
  // WOD_LIBRARY (built-ins) + club WODs already synced + the custom WODs
  // arriving in THIS file. allWods() cannot be used yet: customWods is not
  // assigned until the import commits.
  const knownWodIds = new Set(
    WOD_LIBRARY.map((w) => w.id)
      .concat((clean.customWods || []).map((w) => w && w.id))
  );
  const orphanWodEntries = (clean.wodEntries || []).filter((e) => e && !knownWodIds.has(e.wodId));
  if (orphanWodEntries.length) {
    clean.wodEntries = clean.wodEntries.filter((e) => e && knownWodIds.has(e.wodId));
  }

  // Live bug hunt, round 9 (2026-09-11): sessionNotes/customWodMovementTags
  // restore, the same fix buildBackupPayload() got above. Kept out of the
  // incoming/rejected/ok/failed counters below - those "X רישומים" counts
  // are specifically about the seven array-shaped training-record groups; a
  // session note and a WOD-builder movement suggestion are neither.
  const incomingTags = sanitizeList(data.customWodMovementTags, sanitizeWodMovementTag, LIMITS.importItems);
  const incomingNotes = bag();
  if (data.sessionNotes && typeof data.sessionNotes === "object" && !Array.isArray(data.sessionNotes)) {
    for (const [date, text] of Object.entries(data.sessionNotes)) {
      const cleanDate = cleanISODate(date);
      const cleanText = cleanMultilineStr(text, LIMITS.notesLen);
      if (cleanDate && cleanText) incomingNotes[cleanDate] = cleanText;
    }
  }
  const incoming = Object.values(clean).reduce((n, l) => n + l.length, 0);
  const rawCount = ["customMovements", "customWods", "entries", "wodEntries", "bodyweightEntries", "measureTypes", "measureEntries"]
    .reduce((n, k) => n + (Array.isArray(data[k]) ? data[k].length : 0), 0);
  const rejected = Math.max(0, rawCount - incoming);

  // Design spec §3.7 / §4.4, same class as the "אזור מסוכן" rename below:
  // these four member-facing counts used to be measured in "רשומות", which
  // is the DATABASE word for a row. The member never wrote a רשומה - they
  // wrote a רישום, which is what this app calls it absolutely everywhere
  // else (the tab is literally named רישום, and so are רישום סט / יומן
  // האימונים / הרישום הראשון). Reached straight from the settings backup
  // card's "ייבוא גיבוי", so it is the same screen as the rename.
  if (incoming === 0) return bad("הייבוא נכשל: לא נמצאו רישומים תקינים בקובץ");

  // The import merges into existing data and cannot be undone from inside the
  // app, so confirm first and drop a rollback backup on the way in.
  const hasExisting = entries.length || wodEntries.length || bodyweightEntries.length || customMovements.length || customWods.length || measureTypes.length;
  // Live bug hunt (2026-09-11): a 1-record backup (a very real case - a
  // single manually-recreated entry, or a trimmed test file) confirmed as
  // "לייבא 1 רישומים?" - missing singular.
  const incomingLabel = incoming === 1 ? "רישום אחד" : `${incoming} רישומים`;
  const question = hasExisting
    ? `הייבוא יוסיף ${incomingLabel} לנתונים הקיימים ולא ניתן לבטל אותו.\nלפני כן יורד גיבוי של המצב הנוכחי.\n\nלהמשיך?`
    : `לייבא ${incomingLabel}?`;
  if (!window.confirm(question)) { setImportMessage("הייבוא בוטל"); render(); return; }

  if (hasExisting) {
    try { downloadBackup(await buildBackupPayload(), `box-log-rollback-${todayISO()}.json`); } catch (e) {}
  }

  let ok = 0, failed = 0;
  const write = async (list, fn) => {
    for (const rec of list) {
      try { await fn(rec); ok++; } catch (e) { failed++; if (failed === 1) noteStorageError(e); }
    }
  };
  await write(clean.customMovements, dbAddMovement);
  await write(clean.customWods, dbAddCustomWod);
  await write(clean.entries, dbPut);
  await write(clean.wodEntries, dbPutWodEntry);
  await write(clean.bodyweightEntries, dbPutBodyweight);
  await write(clean.measureTypes, dbAddMeasureType);
  await write(clean.measureEntries, dbPutMeasurement);
  for (const [date, text] of Object.entries(incomingNotes)) {
    try { await dbSetSetting(`sessionNote:${date}`, text); } catch (e) {}
  }
  for (const tag of incomingTags) {
    try { await dbAddWodMovementTag(tag); } catch (e) {}
  }

  await reloadFromDb();

  const parts = [ok === 1 ? "יובא רישום אחד" : `יובאו ${ok} רישומים`];
  // Say what was dropped, rather than letting a count quietly not add up.
  if (orphanWodEntries.length) {
    parts.push(orphanWodEntries.length === 1
      ? "רישום אימון אחד דולג: האימון שלו כבר לא קיים"
      : `${orphanWodEntries.length} רישומי אימון דולגו: האימונים שלהם כבר לא קיימים`);
  }
  if (rejected) parts.push(`${rejected} נפסלו`);
  if (failed) parts.push(`${failed} נכשלו בשמירה`);
  setImportMessage(parts.join(", "));
  render();
}

// Single source of truth for pulling state out of IndexedDB. Everything is
// re-sanitized on the way in, so records written by an older build of the app
// cannot poison the render path either.
async function reloadFromDb() {
  const before = entries.length + wodEntries.length;
  try {
    entries = sanitizeList(await dbLoadAll(), sanitizeEntry).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    customMovements = sanitizeList(await dbLoadMovements(), sanitizeMovement);
    wodEntries = sanitizeList(await dbLoadWodEntries(), sanitizeWodEntry).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    customWods = sanitizeList(await dbLoadCustomWods(), sanitizeCustomWod);
    bodyweightEntries = sanitizeList(await dbLoadBodyweight(), sanitizeBodyweight).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (bodyweightEntries[0]) bwWeight = bodyweightEntries[0].weight;
    measureTypes = sanitizeList(await dbLoadMeasureTypes(), sanitizeMeasureType);
    measureEntries = sanitizeList(await dbLoadMeasurements(), sanitizeMeasurement);
    customWodMovementTags = sanitizeList(await dbLoadWodMovementTags(), sanitizeWodMovementTag);
    storageOK = true;
    storageErrMsg = "";
    // BL-115: history that arrives in bulk (a restore, an import, another device's sync) earns its
    // medals quietly, the way the first open does (loadSeenAchievements): the next save must not
    // announce "5 מדליות חדשות" for what was already done before it.
    if (entries.length + wodEntries.length > before + 1) backfillSeenAchievements();
    return true;
  } catch (e) {
    noteStorageError(e);
    // BL-27: a failed READ is not a failed save. Said as such, with נסו שוב, so the empty
    // screens under it are never taken for "nothing logged yet".
    storageLoadFailed = true;
    return false;
  }
}
// One banner for a storage problem, on every screen that draws it (three, BL-27).
function storageBannerHtml() {
  if (storageOK && !storageLoadFailed) return "";
  const text = storageLoadFailed ? "טעינת האימונים מהמכשיר נכשלה. מה שנשמר לא נמחק." : storageErrMsg;
  return `<div class="footer-note"${storageLoadFailed ? ' data-load-failed="device"' : ""} style="color:var(--color-danger); background:color-mix(in srgb, var(--color-danger) 10%, var(--color-surface)); border:1px solid var(--color-danger); border-radius:12px; padding:10px 14px; margin-bottom:12px;" role="alert">${esc(text)}${storageLoadFailed ? ` <button type="button" class="link-btn" data-action="retry-device-load">נסו שוב</button>` : ""}</div>`;
}
async function retryDeviceLoad() {
  if (await reloadFromDb()) storageLoadFailed = false;
  render();
}

async function clearAllData() {
  // The one truly irreversible action in the app used to have no safety
  // net, unlike import (which downloads a rollback file for a far less
  // destructive merge). Auto-download the same backup export would
  // produce, before anything is actually wiped.
  const hasData = entries.length || wodEntries.length || customMovements.length || customWods.length || bodyweightEntries.length || measureTypes.length || measureEntries.length;
  if (hasData) downloadBackup(await buildBackupPayload(), `box-log-backup-before-delete-${todayISO()}.json`);
  endLadder();
  entries = [];
  wodEntries = [];
  customMovements = [];
  customWods = [];
  bodyweightEntries = [];
  measureTypes = [];
  measureEntries = [];
  measureValues = bag();
  customWodMovementTags = [];
  try {
    await dbClear();
    await dbClearWodEntries();
    await dbClearMovements();
    await dbClearCustomWods();
    await dbClearBodyweight();
    await dbClearMeasureTypes();
    await dbClearMeasurements();
    await dbClearWodMovementTags();
    // Live bug hunt, round 9 (2026-09-11): the two write queues (private
    // records to Supabase backup, Community's own outbox) were never
    // touched here at all - confirmed live, real record payloads survived
    // a full delete-all in both stores, with a real risk of a member's
    // already-deleted data syncing back to the cloud later if they turn
    // backup on afterward. HaimuniaOutbox.clearAll() already existed for
    // the Community store and was simply never called from here.
    await dbClearSyncOutbox();
    await dbClearDeletions(); // BL-63: tombstones are ids and times only, but "delete everything" means everything
    if (window.HaimuniaOutbox) await window.HaimuniaOutbox.clearAll().catch(() => {});
    // "delete everything" must also drop the stored name and export marker.
    await dbClearSettings();
    try { localStorage.removeItem(USER_NAME_KEY); localStorage.removeItem(LAST_EXPORT_KEY); } catch (e) {}
    userName = null;
    boxStartDate = null;
    seenAchievementIds = new Set();
    lastExportAt = null;
    // dbClearSettings() above has already wiped these on disk; this is the
    // in-memory half, and without it the flags survive the wipe and the
    // member is dropped back at the welcome sheet with a first run that has
    // already been marked as spent — no tour card, no arrival card, and an
    // install banner eligible immediately. A device that has just been
    // returned to empty is a first run by every definition the sequence
    // uses, so say so. (hasOnboarded was already in this position before
    // the §1 work and was already wrong; it is fixed here with the rest.)
    hasOnboarded = false;
    firstLogCelebrated = false;
    firstLogArrivalPending = false;
    celebrationShowingArrival = false;
    backupConsent = null;
    firstOpenDate = todayISO();
    await dbSetSetting(FIRST_OPEN_DATE_KEY, firstOpenDate).catch(() => {});
    // The install dismissal is deliberately NOT cleared here, for the same
    // reason the theme preference is not: it is a standing answer about this
    // browser, not training data, and "delete my workouts" is not permission
    // to re-ask a question the member already declined.
  } catch (e) {
    noteStorageError(e);
  }
  selectedId = MOVEMENTS[0].id;
  movementExplicitlyChosen = false; // COMM-360: back to "nothing chosen yet", same as a cold load
  historyId = null;
  selectedWodId = null; // COMM-360
  wodHistoryId = null;
  bwWeight = 70;
  barWeight = 20;
  // A member setting, wiped with the rest of them by dbClearSettings() above -
  // this is the in-memory half, same as barWeight. clubFeatureFlags is
  // deliberately NOT reset here: the club's switches are not this member's
  // data, and "delete my workouts" is not an instruction to turn a club
  // module off. The cached copy does go with the settings store, so the next
  // cold start reads off until cloud.js answers again.
  pctIncrement = 2.5;
  // dbClearSettings() above wiped the remembered Rx choice on disk; this is
  // the in-memory half. Back to unanswered, which is what a member with no
  // history is - the whole point of §3.6 is that the app must not guess.
  wodRx = null;
  wodRxDefault = null;
  measureExpandedId = null;
  measureAddOpen = false;
  benchmarkExpandedId = null;
  logDate = todayISO();
  logDateExplicitlyChosen = false;
  editingEntryId = null;
  wodLogDate = todayISO();
  wodLogDateExplicitlyChosen = false;
  editingWodEntryId = null;
  confirmClear = false;
  // BL-27: the wipe says it happened, and where the safety copy went.
  showToast(hasData ? "כל הנתונים נמחקו מהמכשיר. קובץ גיבוי ירד לפני המחיקה." : "כל הנתונים נמחקו מהמכשיר.");
  renderUserGreeting();
  render();
  // Live bug hunt (2026-09-11): "מחיקת כל הנתונים" is triggered from inside
  // Settings, which is still open at this point - opening Welcome on top of
  // it left TWO modal-overlays open at once (verified live:
  // document.querySelectorAll(".modal-overlay.open") returned both ids
  // simultaneously), violating the single-dialog-open invariant
  // scene-dialog-stacking.mjs guards elsewhere. Welcome is escapable:false
  // by design (a first run is meant to be stepped through, not dismissed),
  // so with Settings still open underneath, a back-press/Escape right after
  // a full data wipe silently closed the HIDDEN Settings sheet instead of
  // doing anything the member could see - exactly the moment back doing
  // nothing is most confusing. Close Settings first; closeSettings() is
  // already a safe no-op if it wasn't the one that triggered this.
  if (userName === null) { closeSettings(); openWelcomeModal(); }
}



function allWods() {
  return WOD_LIBRARY.concat(customWods);
}
function wodById(id) { return allWods().find((w) => w.id === id); }
function wodEntriesFor(id, excludeId) { return wodEntries.filter((e) => e.wodId === id && e.id !== excludeId); }
function recentWodEntriesFor(id, days = 14, cap = 5) {
  const cutoff = localISODateDaysAgo(days);
  return wodEntriesFor(id).filter((e) => e.date >= cutoff).slice(0, cap);
}
function activeWods() {
  const ids = [...new Set(wodEntries.map((e) => e.wodId))];
  return ids.map(wodById).filter(Boolean);
}
function formatClock(totalSeconds) {
  const m = Math.floor(totalSeconds / 60), s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
function scoreValue(e) {
  if (e.scoreType === "time") return e.timeSeconds;
  if (e.scoreType === "amrap") return e.rounds * 1000 + e.reps;
  if (e.scoreType === "emom") return 0; // no single comparable score — see bestWodScore
  return e.weight;
}
// WHICH END OF THE RANGE WINS, in one place. A time is a race (7:42 beats
// 9:01); rounds, reps and kilos are all "more is better". bestWodScore()
// carried this as an inline `scoreType === "time"` branch, and the benchmark
// tracker needs exactly the same rule over exactly the same score types —
// which is how this codebase ends up with a right line and a missed copy of
// it (CLAUDE.md, "Sibling drift"). One function, both callers.
function scoreLowerIsBetter(scoreType) { return scoreType === "time"; }
// Live bug hunt (2026-09-11): rx (optional) restricts the comparison to
// entries of that same Rx/Scaled status. Callers that don't pass it get the
// old unfiltered behavior; saveWod()'s own PR check and formatWodBest()
// below now both pass it, since Rx and Scaled are already treated as
// meaningfully different everywhere else in the app (a dedicated toggle,
// the "· מותאם" tag, a separate scaledWeight field) but this comparison
// used to ignore that entirely - a Scaled attempt could flash "new record"
// and overwrite an Rx best just because they share a scoreType.
function bestWodScore(id, excludeId, rx) {
  const w = wodById(id);
  // EMOM has no cross-attempt scoring yet: consistency (did every round)
  // matters more than a single number, and there's no agreed way to reduce
  // "10 reps of A, 8 of B" to one comparable value. No PR concept for it.
  if (w.scoreType === "emom") return null;
  let list = wodEntriesFor(id, excludeId);
  // Rx+ gets its own bucket, on the same argument that separated Rx from
  // Scaled here in the first place: a heavier version of the workout is a
  // different effort, and a PR against it is not a PR against the prescribed
  // one. Strict equality does that for all three with no extra branch.
  if (wodEffortAnswered(rx)) list = list.filter((e) => e.rx === rx);
  if (!list.length) return null;
  const values = list.map(scoreValue);
  return scoreLowerIsBetter(w.scoreType) ? Math.min(...values) : Math.max(...values);
}
// WHICH EFFORT BUCKET A MEMBER'S BEST ACTUALLY CAME FROM: Rx first, then Rx+,
// then Scaled, stopping at the first bucket they have an attempt in. Split out
// of formatWodBest() below when the benchmark tracker needed the same answer —
// the headline number and the chart under it have to come from one bucket, and
// two copies of this loop is the way they quietly stop doing so.
function bestWodEffort(id) {
  for (const effort of [true, WOD_EFFORT_PLUS, false]) {
    if (bestWodScore(id, null, effort) !== null) return effort;
  }
  return null;
}
function formatWodEntry(e, opts) {
  // opts.noWeight: the same result with every kilogram left out, for a circle
  // whose member has not chosen to show weights. A weight-scored WOD has no
  // result left once its weight is gone, so it returns "".
  const noWeight = !!(opts && opts.noWeight);
  const base = e.scoreType === "time" ? formatClock(e.timeSeconds)
    : e.scoreType === "amrap" ? `${e.rounds}+${e.reps}`
    : e.scoreType === "emom" ? (e.emomReps || []).join(" · ")
    : noWeight ? "" : `${e.weight} ק״ג`;
  return (!noWeight && !e.rx && e.scaledWeight) ? `${base} @ ${e.scaledWeight} ק״ג` : base;
}
function lastScaledAttempt(id) {
  const list = wodEntriesFor(id).filter((e) => !e.rx).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return list.length ? list[0] : null;
}
function formatWodBest(id) {
  const w = wodById(id);
  // Live bug hunt (2026-09-11): prefer the Rx best - the standard/
  // prescribed version of the WOD - falling back to the Scaled best only
  // when there's no Rx attempt on file at all. See bestWodScore()'s comment.
  // RX+ (2026-09-19) made this a three-step fallback, and it had to: Rx+ is
  // its own bucket in bestWodScore() now, so a member whose only attempts at
  // a WOD are Rx+ had an Rx best of null, a Scaled best of null, and read
  // "—" next to results they had actually logged. Rx stays first (it is the
  // prescribed version, the one comparable to everybody else's), Rx+ second
  // because it is also at-or-above prescribed, Scaled last.
  const effort = bestWodEffort(id);
  if (effort === null) return "—";
  return formatWodScore(w.scoreType, bestWodScore(id, null, effort));
}
// The score-to-text half of formatWodBest(), on its own so the benchmark
// tracker prints a time, a rounds+reps and a load the same way the WOD tab
// does rather than growing a second set of formats for the same four types.
function formatWodScore(scoreType, value) {
  if (value === null || !isFinite(value)) return "—";
  if (scoreType === "time") return formatClock(value);
  if (scoreType === "amrap") return `${Math.floor(value / 1000)}+${value % 1000}`;
  return `${value} ק״ג`;
}

async function addCustomWod(name, scoreType, desc, extra) {
  const trimmed = cleanStr(name, LIMITS.nameLen);
  if (!trimmed) return;
  if (!WOD_SCORE_TYPES.includes(scoreType)) return;
  const existing = allWods().find((w) => w.name.toLowerCase() === trimmed.toLowerCase());
  // Live bug hunt (2026-09-11): this branch silently discarded everything the
  // member just built (format, movements, EMOM rotation, time cap...) and
  // swapped in the pre-existing WOD of that name instead, with no message at
  // all - confirmed live via the WOD builder. Redirecting to the existing WOD
  // is kept (a name is still a name), but it's no longer silent.
  if (existing) { showToast(`כבר קיים אימון בשם "${trimmed}". נבחר האימון הקיים, והשינויים שבניתם לא נשמרו.`); choosePickedWod(existing.id); closeWodPicker(); closeWodBuilder(); render(); return; }
  const id = uid("customwod");
  // extra carries scoreType-specific structured fields (currently just EMOM's
  // movement rotation — see sanitizeCustomWod) that, unlike every other
  // format, aren't fully representable as free text alone.
  const wod = { id, name: trimmed, category: "Custom", scoreType, desc: cleanStr(desc, LIMITS.notesLen), ...(extra || {}) };
  customWods.push(wod);
  try { await dbAddCustomWod(wod); } catch (e) { noteStorageError(e); }
  choosePickedWod(id);
  closeWodPicker();
  closeWodBuilder();
  render();
}

function strengthShareCandidate(entry) {
  const movement = movementById(entry.exerciseId);
  if (!movement) return null;
  const duration = entry.type === "duration";
  return { type: "strength_entry", id: entry.id, title: movement.name,
    resultText: setText(entry),
    // The same result with no kilograms in it: what a circle receives when its
    // member has not chosen to show weights there.
    resultTextNoWeight: setText(Object.assign({}, entry, { weight: 0 })).replace(/ חזרות$/, ""),
    comparisonKey: `movement:${entry.exerciseId}:${duration ? "duration" : "est1rm"}`,
    scoreValue: duration ? entry.durationSeconds : entry.est1RM, scoreDirection: "higher", occurredOn: entry.date, rx: null };
}
function wodShareCandidate(entry) {
  const wod = wodById(entry.wodId);
  if (!wod) return null;
  return { type: "wod_entry", id: entry.id, title: wod.name, resultText: formatWodEntry(entry),
    resultTextNoWeight: formatWodEntry(entry, { noWeight: true }),
    comparisonKey: entry.scoreType === "emom" ? null : `wod:${entry.wodId}:${entry.scoreType}:${entry.rx ? "rx" : "scaled"}`,
    scoreValue: entry.scoreType === "emom" ? null : scoreValue(entry),
    // Same coercion as communityWodLogFor(), same reason - the community
    // layer's rx is a boolean everywhere it lands. The comparison key above
    // already buckets Rx+ with Rx through its own `entry.rx ?`.
    scoreDirection: entry.scoreType === "emom" ? null : scoreLowerIsBetter(entry.scoreType) ? "lower" : "higher",
    occurredOn: entry.date, rx: entry.rx !== false };
}
function communityShareCandidates() {
  const strength = entries.slice(0, 5).map(strengthShareCandidate).filter(Boolean);
  const wods = wodEntries.slice(0, 5).map(wodShareCandidate).filter(Boolean);
  return strength.concat(wods).sort((a, b) => b.occurredOn.localeCompare(a.occurredOn)).slice(0, 8);
}
// Unlike communityShareCandidates() (the 8 most recent, for a compact
// "what can I share right now" list), this finds any single entry by id
// regardless of age — needed once sharing is triggered from Calendar or
// Progress, which can show a result from any date, not just the last few.
function communityShareCandidateFor(type, id) {
  if (type === "strength_entry") {
    const entry = entries.find((e) => e.id === id);
    return entry ? strengthShareCandidate(entry) : null;
  }
  if (type === "wod_entry") {
    const entry = wodEntries.find((e) => e.id === id);
    return entry ? wodShareCandidate(entry) : null;
  }
  return null;
}

// A circle's unit of "a workout" is a training DAY, not a logged set: circle_week
// counts posts, and a five-lift session logged as five sets would otherwise
// count as five workouts against a target of three. So what is shared is the
// day's summary - one line per lift or WOD logged that date, each in a form
// with and without kilograms - and src/community/circles-core.js decides, per
// circle, which of the two forms (or neither) leaves the device. Body weight
// is a different record type and is not read here.
function communityDaySummary(day) {
  if (!day) return null;
  const lines = [];
  for (const e of entries) {
    if (e.date !== day) continue;
    const c = strengthShareCandidate(e);
    if (c) lines.push({ title: c.title, text: c.resultText, textNoWeight: c.resultTextNoWeight, rx: null });
  }
  for (const e of wodEntries) {
    if (e.date !== day) continue;
    const c = wodShareCandidate(e);
    if (c) lines.push({ title: c.title, text: c.resultText, textNoWeight: c.resultTextNoWeight, rx: c.rx });
  }
  return { day, lines };
}
function communityDayItemFor(type, id) {
  const base = type === "strength_entry" ? entries.find((e) => e.id === id)
    : type === "wod_entry" ? wodEntries.find((e) => e.id === id) : null;
  return base && base.date ? communityDaySummary(base.date) : null;
}
window.communityDaySummary = communityDaySummary;
// The dates the member trained, from the private log on this device: Home's
// "this week" is counted here, with no server involved.
window.communityTrainingDays = function () {
  const days = new Set();
  for (const e of entries) if (e.date) days.add(e.date);
  for (const e of wodEntries) if (e.date) days.add(e.date);
  return Array.from(days);
};
window.communityDayItemFor = communityDayItemFor;

// The one call saveSet() and saveWod() make into the community layer after a
// save that actually landed on disk. src/community/circles.js owns every
// decision behind it - which circles the member's share settings send this day
// to, what each of them may receive, the per-day skip, the offline queue; this
// end only knows what was saved.
//
// Read off window and guarded, like claimCommunityAchievements and
// renderShareControl: cloud.js is loaded lazily and a device that has never
// opened the Community tab must keep logging exactly as it did before. A bare
// identifier here would be a ReferenceError in the middle of a save.
function offerCommunityWorkoutShare(type, id, isEdit) {
  if (typeof window.postWorkoutToCircles !== "function") return;
  // quiet: the done screen is up for this save and says where it goes, so no "shared" bar too (BL-103).
  // BL-122: a later set from Home's card (the card already holds sets of this lift) is quiet too: the
  // day was shared with the first set.
  const laterSet = type === "strength_entry" && homeComposer.step === "num" && homeSetEntries(homeComposer).length > 0;
  try { window.postWorkoutToCircles(type, id, { refreshOnly: !!isEdit, quiet: doneScreenFor(id) || laterSet }); } catch (e) { /* the community layer owns its own failures; a save never fails for one */ }
}
// A deleted set changes the day it was on: the circles that hold that day's
// summary get the shorter one, or lose it when nothing is left.
function refreshCommunityWorkoutDay(day) {
  if (typeof window.refreshWorkoutDayInCircles !== "function" || !day) return;
  try { window.refreshWorkoutDayInCircles(day); } catch (e) { /* see above */ }
}

const TEXT_SCALE_KEY = "haimunia-demo:textScale";
let textScalePref = "normal";
function loadTextScalePref() {
  let stored = "normal";
  try { stored = localStorage.getItem(TEXT_SCALE_KEY) || "normal"; } catch (e) {}
  textScalePref = stored === "large" ? "large" : "normal";
}
function applyTextScalePref() {
  if (textScalePref === "large") document.documentElement.setAttribute("data-text-scale", "large");
  else document.documentElement.removeAttribute("data-text-scale");
}
function setTextScalePref(pref) {
  if (pref !== "normal" && pref !== "large") return;
  textScalePref = pref;
  try { localStorage.setItem(TEXT_SCALE_KEY, pref); } catch (e) {}
  applyTextScalePref();
  // Same whole-field replacement as setThemePref(), same reasoning.
  const field = document.getElementById("textScaleField");
  if (field) field.outerHTML = renderTextScaleRow();
}
// Same migration as renderThemeRow() above, same reasoning.
//
// Two steps, not the three design spec 4.3 asks for. `xlarge` was REMOVED
// from this control after direct member feedback that it was too big, and
// test/text-scale.test.mjs plus scripts/browser-check/text-scale.mjs both
// pin its absence. The spec's third step is also specified at 1.35 of a
// type-only scale, which this control does not implement — it still drives
// `zoom` on <html>, i.e. the whole page — so re-adding it here as a zoom
// step would reverse a documented product decision AND ship it through the
// wrong mechanism. Left alone deliberately, raised rather than guessed.
function renderTextScaleRow() {
  const opts = [["normal", "רגיל"], ["large", "גדול"]];
  return `<div id="textScaleField" style="margin-bottom:8px;">
    <div id="textScaleRowLabel" style="font-size:13px; font-weight:700; color:var(--color-text); margin-bottom:8px;">גודל טקסט</div>
    <div id="textScaleRow" class="segmented" role="radiogroup" aria-labelledby="textScaleRowLabel" style="margin-top:0;">
      ${opts.map(([val, label]) => `<button class="segmented-opt" data-action="set-text-scale" data-pref="${val}" role="radio" aria-checked="${textScalePref === val}">${label}</button>`).join("")}
    </div>
    <div style="color:var(--color-text-muted); font-size:13px; margin-top:8px;">כך ייראה הטקסט באפליקציה</div>
  </div>`;
}

// Security hunt round 8: this was the one delete-* action in the whole
// dispatcher with no askAppConfirm step - a single tap deleted a custom
// WOD outright, and its ✕ sat pixel-adjacent to the pick-wod button
// beside it (see the .movement-btn gap fix in index.html). Named for what
// it destroys, same convention as askDeleteEntry/askDeleteMeasureType.
function askDeleteCustomWod(id) {
  const wod = customWods.find((item) => item.id === id);
  if (!wod) return;
  askAppConfirm({
    title: "מחיקת אימון",
    message: `${wod.name}. האימון המותאם אישית יימחק לצמיתות.`,
    confirmLabel: "מחיקה", destructive: true,
    action: "delete-custom-wod", payload: { id },
    opener: { action: "delete-custom-wod", id },
  });
}
async function deleteCustomWod(id) {
  const wod = customWods.find((item) => item.id === id);
  if (!wod || wod.category !== "Custom" || wodEntriesFor(id).length) return false;
  customWods = customWods.filter((item) => item.id !== id);
  if (selectedWodId === id) selectedWodId = null;
  if (wodHistoryId === id) wodHistoryId = null;
  renderWodPickerList("");
  render();
  try { await dbDeleteCustomWod(id); } catch (e) {
    customWods.push(wod);
    noteStorageError(e);
    render();
    return false;
  }
  // BL-27: every other delete in the app offers בטלו; this one did not.
  offerUndo(`נמחק: \u2068${wod.name}\u2069`, () => restoreCustomWod(wod));
  render();
  return true;
}
async function restoreCustomWod(wod) {
  try { await dbRemoveDeletion("custom_wod", wod.id); await dbAddCustomWod(wod); } catch (e) { noteStorageError(e); render(); return; }
  if (!customWods.some((w) => w.id === wod.id)) customWods.push(wod);
  render();
}

// ---------- WOD builder ----------
let wodBuilderOpenerEl = null;
// Live bug hunt (2026-09-11): "בניית אימון מותאם אישית" is reachable from
// INSIDE the WOD picker (open-wod-builder, dispatched with the picker still
// open underneath) - this never closed it first, same root-cause shape as
// the earlier achievements/nav-menu bug (openAchievements()/openSettings()
// both call closeNavMenu() first for exactly this reason). With both
// wodPickerOpen and wodBuilderOpen true at once, currentAppDialog() (first
// match by registration order) kept treating the now-INVISIBLE picker as
// "the" open dialog: Escape closed the hidden picker while the visible
// builder stayed open (a second Escape was needed), Shift+Tab from the
// builder's first control tabbed into the hidden picker's controls instead
// of wrapping within the builder, and the picker's own close() reset
// document.body.style.overflow to "" one press early even though the
// builder - a full-screen modal - should still be blocking scroll.
// closeWodPicker() is a safe no-op when the picker was never open (the
// other entry point, "יצירת אימון משלי", opens the builder directly).
function openWodBuilder(prefillName) {
  closeWodPicker();
  wodBuilderOpen = true;
  wodBuilderOpenerEl = document.activeElement;
  builderFormat = null;
  builderMovements = bag();
  builderMoveSearch = "";
  builderEmomMinutes = 10;
  builderTimeCapMinutes = 0;
  document.body.style.overflow = "hidden";
  const overlay = document.getElementById("wodBuilderOverlay");
  overlay.style.height = (window.visualViewport ? window.visualViewport.height : window.innerHeight) + "px";
  overlay.classList.add("open");
  document.getElementById("wodBuilderName").value = prefillName || "";
  document.getElementById("wodBuilderName").removeAttribute("aria-invalid");
  const nameHint = document.getElementById("wodBuilderNameHint");
  if (nameHint) { nameHint.textContent = ""; nameHint.style.display = "none"; }
  const moveSearch = document.getElementById("wodBuilderMoveSearch");
  if (moveSearch) moveSearch.value = "";
  renderWodBuilderMovements("");
  renderWodBuilderFormats();
  setTimeout(() => focusFirstAppDialogEl("wodBuilderOverlay"), 50);
}
function closeWodBuilder() {
  wodBuilderOpen = false;
  document.body.style.overflow = "";
  const overlay = document.getElementById("wodBuilderOverlay");
  if (overlay) overlay.classList.remove("open");
  restoreFocus(wodBuilderOpenerEl);
  wodBuilderOpenerEl = null;
}
function renderWodBuilderFormats() {
  document.querySelectorAll("#wodBuilderFormats .format-chip").forEach((btn) => {
    const active = btn.dataset.format === builderFormat;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", String(active));
    btn.style.borderColor = "";
  });
  const hint = document.getElementById("wodBuilderFormatHint");
  if (hint) {
    hint.textContent = "חובה לבחור אחד";
    hint.style.color = "var(--color-text-muted)";
  }
  const isEmom = builderFormat === "emom";
  const emomEl = document.getElementById("wodBuilderEmomOptions");
  if (emomEl) {
    emomEl.innerHTML = isEmom ? `
      <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin-bottom:6px;">כמה דקות</div>
      <div class="steppers" style="margin-bottom:16px;">${renderStepper("emomMinutes", "דקות", builderEmomMinutes, 1, 1, "builder-emom-minutes")}</div>
    ` : "";
  }
  const movesLabel = document.getElementById("wodBuilderMovesLabel");
  if (movesLabel) movesLabel.textContent = isEmom ? "תרגילים (סדר הסיבוב לפי סדר הבחירה)" : "תרגילים (אופציונלי)";
  // Reference-only, shown for every format except EMOM (which already has
  // its own minutes) — never enforced or scored against, see saveWod().
  const capEl = document.getElementById("wodBuilderTimeCapOptions");
  if (capEl) {
    capEl.innerHTML = (builderFormat && !isEmom) ? `
      <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin-bottom:6px;">מגבלת זמן (אופציונלי, 0 = ללא)</div>
      <div class="steppers" style="margin-bottom:16px;">${renderStepper("timeCapMinutes", "דקות", builderTimeCapMinutes, 1, 0, "builder-time-cap")}</div>
    ` : "";
  }
}
function renderWodBuilderMovements(query) {
  const el = document.getElementById("wodBuilderMovements");
  if (!el) return;
  if (typeof query === "string") builderMoveSearch = query;
  const q = builderMoveSearch.trim().toLowerCase();
  const filtered = allWodMovementTags().filter((m) => m.name.toLowerCase().includes(q));
  const exactMatch = allWodMovementTags().some((m) => m.name.toLowerCase() === q);
  const byCategory = bag();
  filtered.forEach((m) => { (byCategory[m.category] = byCategory[m.category] || []).push(m); });
  const addRow = builderMoveSearch.trim() && !exactMatch
    ? `<div style="border:1px solid var(--color-accent); border-radius:12px; padding:10px 12px; margin-bottom:10px;">
         <div style="font-weight:700; font-size:13px; color:var(--color-accent); margin-bottom:8px;">הוספת "${bidiText(builderMoveSearch.trim())}": לאיזו קטגוריה?</div>
         <div class="flex wrap gap-8">
           ${WOD_MOVE_CATEGORIES.map((cat) => `<button class="format-chip" style="flex:0 0 auto; padding:8px 14px;" data-action="add-builder-movement-tag" data-name="${esc(builderMoveSearch.trim())}" data-category="${cat}">${esc(wodMoveCatLabel(cat))}</button>`).join("")}
         </div>
       </div>`
    : `<button class="movement-btn" data-action="focus-wod-builder-search" style="border-color:var(--color-accent); margin-bottom:10px;">
         <span style="font-weight:700; font-size:14px; color:var(--color-accent);">+ הוספת תרגיל/סקילס חדש</span>
       </button>`;
  if (Object.keys(byCategory).length === 0) {
    const noneHtml = builderMoveSearch.trim() ? `<div style="color:var(--color-text-muted); text-align:center; padding:16px 0; font-size:13px;">לא נמצא תרגיל התואם ל-"${bidiText(builderMoveSearch)}"</div>` : "";
    el.innerHTML = addRow + noneHtml;
    return;
  }
  el.innerHTML = addRow + Object.entries(byCategory).map(([cat, items]) => `
    <div class="cat-group">
      <div class="cat-head"><div class="dot" style="background:${esc(catColor(cat))}"></div><h3 class="cat-name">${esc(wodMoveCatLabel(cat))}</h3></div>
      ${items.map((m) => {
        const entry = builderMovements[m.name];
        const checked = !!(entry && entry.checked);
        const data = entry || { reps: 10, weight: 0, type: "reps", durationSeconds: 20 };
        const isEmom = builderFormat === "emom";
        const hasWeight = WOD_MOVE_CATEGORIES_WITH_WEIGHT.has(m.category);
        const isDuration = data.type === "duration";
        // An EMOM station can be a rest minute ("סבב ללא תרגיל"), and a
        // non-rest station is reps or a timed hold, optionally at a weight -
        // the older app's model, which members already have on disk (see
        // sanitizeWodShape). Outside EMOM the rest flag means nothing, so it
        // is neither shown nor read.
        const isRest = isEmom && !!data.isRest;
        // Unchecking a station keeps its entry (checked:false) instead of
        // deleting it, so re-checking restores its original position in
        // the rotation instead of silently moving it to the end.
        const rotationNum = isEmom && checked ? activeBuilderMovementNames().indexOf(m.name) + 1 : null;
        return `
        <button class="movecheck-row ${checked ? "checked" : ""}" data-action="toggle-builder-movement" data-name="${esc(m.name)}" role="checkbox" aria-checked="${checked}">
          <span style="font-weight:600; font-size:14px;">${rotationNum ? `${rotationNum}. ` : ""}${bidiText(m.name)}${isRest ? ` <span style="background:var(--color-border); color:var(--color-text); border-radius:6px; padding:2px 6px; font-size:10.5px; font-weight:700;">מנוחה</span>` : ""}</span>
          <div class="movecheck-box">${checked ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--color-on-accent)" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>' : ""}</div>
        </button>
        ${checked && isEmom ? `
        <div class="flex gap-8" style="margin:-2px 0 6px; padding:0 2px;">
          <button class="format-chip ${isRest ? "active" : ""}" style="flex:0 0 auto; padding:6px 12px; font-size:11.5px;" data-action="toggle-builder-movement-rest" data-name="${esc(m.name)}" role="checkbox" aria-checked="${isRest}">מנוחה: סבב ללא תרגיל</button>
        </div>` : ""}
        ${checked && !isRest ? `
        <div class="flex gap-8" style="margin:-2px 0 6px; padding:0 2px;" role="radiogroup" aria-label="חזרות או זמן: ${esc(m.name)}">
          <button class="format-chip ${!isDuration ? "active" : ""}" style="flex:0 0 auto; padding:6px 12px; font-size:11.5px;" data-action="toggle-builder-movement-type" data-name="${esc(m.name)}" data-type="reps" role="radio" aria-checked="${!isDuration}">חזרות</button>
          <button class="format-chip ${isDuration ? "active" : ""}" style="flex:0 0 auto; padding:6px 12px; font-size:11.5px;" data-action="toggle-builder-movement-type" data-name="${esc(m.name)}" data-type="duration" role="radio" aria-checked="${isDuration}">זמן</button>
        </div>
        <div class="flex" style="gap:8px; margin:0 0 10px; padding:0 2px;">
          ${isDuration ? renderStepper(m.name, "שניות", data.durationSeconds, 5, 1, "builder-movement-duration") : renderStepper(m.name, isEmom ? "חזרות בכל סבב" : "חזרות", data.reps, 1, 0, "builder-movement-reps")}
          ${hasWeight ? renderStepper(m.name, "ק״ג", data.weight, 2.5, 0, "builder-movement-weight") : ""}
        </div>` : ""}`;
      }).join("")}
    </div>`).join("");
}
// Selected, in original rotation order — filters out unchecked entries
// rather than reading Object.keys(builderMovements) directly, since an
// unchecked station stays in the object (see toggleBuilderMovement) so a
// re-check can restore its position instead of moving it to the end.
function activeBuilderMovementNames() {
  return Object.keys(builderMovements).filter((name) => builderMovements[name].checked);
}
function toggleBuilderMovement(name) {
  if (Object.prototype.hasOwnProperty.call(builderMovements, name)) builderMovements[name].checked = !builderMovements[name].checked;
  else builderMovements[name] = { reps: 10, weight: 0, type: "reps", durationSeconds: 20, checked: true };
  renderWodBuilderMovements();
}
function setBuilderMovementType(name, type) {
  if (!builderMovements[name]) return;
  builderMovements[name].type = type === "duration" ? "duration" : "reps";
  renderWodBuilderMovements();
}
function toggleBuilderMovementRest(name) {
  if (!builderMovements[name]) return;
  builderMovements[name].isRest = !builderMovements[name].isRest;
  renderWodBuilderMovements();
}
// Changing the format is a step change: a station flagged as EMOM rest
// carries no reps, but nothing outside EMOM reads that flag, so leaving it
// set would silently publish the station as a normal "10 Burpees" line in a
// For Time / AMRAP description.
function setBuilderFormat(format) {
  const wasEmom = builderFormat === "emom";
  builderFormat = format;
  if (wasEmom && format !== "emom") {
    Object.keys(builderMovements).forEach((n) => { builderMovements[n].isRest = false; });
  }
  renderWodBuilderFormats();
  renderWodBuilderMovements();
}
function createWodFromBuilder() {
  const nameInput = document.getElementById("wodBuilderName");
  const name = nameInput ? cleanStr(nameInput.value, LIMITS.nameLen) : "";
  const nameHint = document.getElementById("wodBuilderNameHint");
  if (!name) {
    if (nameInput) { nameInput.setAttribute("aria-invalid", "true"); nameInput.focus(); }
    if (nameHint) { nameHint.textContent = "יש להזין שם לאימון"; nameHint.style.display = "block"; }
    return;
  }
  if (nameInput) nameInput.removeAttribute("aria-invalid");
  if (nameHint) { nameHint.textContent = ""; nameHint.style.display = "none"; }
  if (!builderFormat) {
    const hint = document.getElementById("wodBuilderFormatHint");
    if (hint) {
      hint.textContent = "יש לבחור פורמט למעלה כדי להמשיך";
      hint.style.color = "var(--color-danger)";
    }
    document.querySelectorAll("#wodBuilderFormats .format-chip").forEach((btn) => {
      btn.style.borderColor = "var(--color-danger)";
    });
    return;
  }
  if (builderFormat === "emom") {
    const emomMovements = activeBuilderMovementNames();
    if (emomMovements.length === 0) {
      const hint = document.getElementById("wodBuilderFormatHint");
      if (hint) { hint.textContent = "יש לבחור לפחות תרגיל אחד לסיבוב"; hint.style.color = "var(--color-danger)"; }
      return;
    }
    // Every field that does not belong to a station's own type is zeroed,
    // so a duration station's never-shown default "reps: 10" is not stored
    // as if it meant something. The type array is what the log form reads to
    // decide which stepper (or none, for rest) each slot gets.
    const emomMovementTypes = emomMovements.map((n) => builderMovements[n].isRest ? "rest" : builderMovements[n].type === "duration" ? "duration" : "reps");
    const emomTargetReps = emomMovements.map((n, i) => emomMovementTypes[i] === "reps" ? builderMovements[n].reps : 0);
    const emomTargetDurations = emomMovements.map((n, i) => emomMovementTypes[i] === "duration" ? (builderMovements[n].durationSeconds || 0) : 0);
    const emomTargetWeights = emomMovements.map((n, i) => emomMovementTypes[i] === "rest" ? 0 : (builderMovements[n].weight || 0));
    addCustomWod(name, "emom", emomWodDesc(builderEmomMinutes, emomMovements, emomMovementTypes, emomTargetReps, emomTargetDurations, emomTargetWeights), {
      emomMinutes: builderEmomMinutes, emomMovements, emomMovementTypes, emomTargetReps, emomTargetDurations, emomTargetWeights,
    });
    return;
  }
  const activeMovements = {};
  for (const n of activeBuilderMovementNames()) activeMovements[n] = builderMovements[n];
  addCustomWod(name, builderFormat, builderMovementsToDesc(activeMovements), {
    timeCapSeconds: builderTimeCapMinutes > 0 ? builderTimeCapMinutes * 60 : null,
  });
}
// Pure by design, same reasoning as builderMovementsToDesc — a compact,
// human-readable summary of the rotation for the WOD picker/log header.
function emomWodDesc(minutes, movements, types, targetReps, targetDurations, targetWeights) {
  return `EMOM ${minutes}: ${movements.map((n, i) => {
    const type = types?.[i] || "reps";
    if (type === "rest") return "Rest";
    const weight = targetWeights?.[i];
    const suffix = weight ? ` @ ${weight}kg` : "";
    return type === "duration" ? `${formatDuration(targetDurations?.[i])} ${n}${suffix}` : `${targetReps?.[i] || 0} ${n}${suffix}`;
  }).join(" / ")}`;
}
// Pure by design (no DOM/state reads) so it's directly testable — the
// builder's per-movement reps/weight/duration fields are never stored as
// structured data on the WOD itself, only baked into this free-text desc.
function builderMovementsToDesc(movements) {
  return Object.entries(movements)
    .map(([name, d]) => d.type === "duration"
      ? `${formatDuration(d.durationSeconds)} ${name}${d.weight ? ` @ ${d.weight}kg` : ""}`
      : `${d.reps} ${name}${d.weight ? ` @ ${d.weight}kg` : ""}`)
    .join(", ");
}

// Same in-flight guard as saveSet() above, same live-report double-tap bug
// reproduced against the WOD save CTA too.
let savingWod = false;
async function saveWod(sanityConfirmed) {
  if (savingWod) return;
  savingWod = true;
  try {
  const w = wodById(selectedWodId);
  // COMM-360: no WOD chosen yet (selectedWodId now defaults to null, not a
  // real WOD) - the empty state has no save button, but defend anyway.
  if (!w) return;
  // Design spec §3.6: no default, so there is a real state in which this form
  // is not answered yet. The CTA is disabled in that state (see render()),
  // and this is the guard behind it - a WOD may not be filed as Rx or as
  // scaled because of what the app assumed.
  if (!wodEffortAnswered(wodRx)) return;
  if (!isFinite(wodMinutes) || !isFinite(wodSeconds) || !isFinite(wodRounds) || !isFinite(wodReps) || !isFinite(wodWeight) || !isFinite(wodScaledWeight)) return;
  if (w.scoreType === "emom" && !wodEmomReps.every((r) => isFinite(r))) return;
  const editId = editingWodEntryId;
  const existing = editId ? wodEntries.find((e) => e.id === editId) : null;
  // Live bug hunt (2026-09-11): rx-scoped now - see bestWodScore()'s comment.
  const prevBest = bestWodScore(selectedWodId, editId, wodRx);
  // Same guard as saveSet(), and missed here for the same reason the rest of
  // this function's siblings were not: a load-format WOD is a max-lift
  // benchmark, so it takes a raw weight and reaches the identical celebration
  // overlay. Without this, a 400 typed where 40 was meant threw a full-screen
  // "שיא אישי חדש" and wrote a permanent fake record, with no way back except
  // finding and editing the entry.
  //
  // The first-attempt half arrived with the same fix as saveSet()'s, through
  // the shared predicate: prevBest is rx-scoped, so "no previous best" is not
  // only a brand-new WOD - a member's first Rx attempt at a WOD they have
  // scaled ten times has no Rx best either, and reached the celebration with
  // nothing standing between it and a typo. A load WOD names no movement
  // category (the built-in library has no load entries at all; these are
  // Custom and Club WODs), so it takes the unknown-category ceiling, which is
  // the most forgiving one by construction.
  if (w.scoreType === "load" && !sanityConfirmed
      && weightNeedsSanityCheck(wodWeight, prevBest, firstSetWeightCeiling(null))) {
    // savingWod is cleared by this function's own finally, not here.
    askAppConfirm({
      title: `${wodWeight} ק״ג, לוודא?`,
      message: prevBest > 0
        ? `התוצאה הטובה שלכם ב-${w.name} עד היום היא ${prevBest} ק״ג.`
        : `זו התוצאה הראשונה שלכם ב-${w.name}, אז אין עדיין תוצאה להשוות אליה, והמשקל הזה גבוה מהטווח הרגיל.`,
      confirmLabel: "כן, זה נכון", cancelLabel: "תיקון",
      action: "save-wod",
    });
    return;
  }
  const entry = {
    id: existing ? existing.id : uid("wod"),
    ts: existing ? existing.ts : Date.now(),
    updatedAt: Date.now(), // last modified — see saveSet for why this is not ts
    // Live bug hunt (2026-09-11): same fix as saveSet() - see
    // logDateExplicitlyChosen's declaration.
    date: wodLogDateExplicitlyChosen ? clampLogDate(wodLogDate) : todayISO(),
    wodId: selectedWodId,
    scoreType: w.scoreType,
    rx: wodRx,
  };
  if (w.scoreType === "time") entry.timeSeconds = wodMinutes * 60 + wodSeconds;
  else if (w.scoreType === "amrap") { entry.rounds = wodRounds; entry.reps = wodReps; }
  // Only the loggable stations are stored: a rest minute has nothing to
  // log, and the older app (whose entries members already have on disk)
  // wrote emomReps this way. startEditWodEntry() re-expands it.
  else if (w.scoreType === "emom") entry.emomReps = wodEmomReps.filter((_, i) => w.emomMovementTypes?.[i] !== "rest");
  else entry.weight = wodWeight;
  entry.notes = wodNotes.trim() || null;
  entry.scaledWeight = wodRx === false ? wodScaledWeight : null;
  entry.partnerTag = cleanStr(wodPartnerTag, LIMITS.partnerTag) || null;

  // EMOM has no cross-attempt scoring (yet) — see bestWodScore/scoreValue.
  const val = scoreValue(entry);
  // NOTHING TO BEAT IS NOT A RECORD. Live bug hunt, fresh round 8
  // (2026-09-15) - HIGH, and it fired constantly rather than at an edge.
  //
  // `prevBest === null ||` made a WOD's FIRST-EVER attempt a personal record
  // by definition. Every member's first Fran, first Grace, first anything
  // opened the full-screen celebration, stored isPR: true in IndexedDB, and
  // left a permanent flame on the entry and a record dot on the calendar day
  // - for a result with no history to compare against.
  //
  // The strength side says this in its own words: "nothing is a personal
  // record until there is something to beat", and enforces it with
  // MIN_ENTRIES_BEFORE_PR. The WOD side inverted the same question. A
  // threshold is not needed here - a WOD result is one attempt, not a set, so
  // "is there a previous best" IS the question - but the answer had the wrong
  // sign.
  // ONE LINE, deliberately: test/hunt-round8-wod-log.test.mjs pins this
  // decision by slicing the source from `const isPR` to the next newline, so
  // wrapping it hides the `prevBest !== null &&` that guard exists to protect.
  const isPR = w.scoreType === "emom" ? false : (prevBest !== null && (scoreLowerIsBetter(w.scoreType) ? val < prevBest : val > prevBest));
  entry.isPR = isPR;

  // Live bug hunt (2026-09-11): same write-before-mutate fix as saveSet()
  // above - a failed write must have no visible side effect (no PR flash,
  // no first-log celebration for a WOD entry that doesn't exist on disk).
  // BL-63: the same rule for a workout entry (delete wins).
  if (existing && await deletedLocallySince("wod_entry", existing.id, recordLastChange(existing))) { dropDeletedElsewhere("wod", existing.id); return; }
  try { await dbPutWodEntry(entry); storageOK = true; } catch (e) { noteStorageError(e); render(); return; }
  wodEntries = wodEntries.filter((e) => e.id !== entry.id);
  wodEntries.unshift(entry);
  wodEntries.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  wodNotes = "";
  wodPartnerTag = "";
  editingWodEntryId = null;
  wodLogDate = todayISO();
  wodLogDateExplicitlyChosen = false;
  // NEVER on an edit. Live bug hunt, fresh round 3 (2026-09-15) - HIGH.
  // bestWodScore() excludes the row being edited from its own comparison
  // pool, so correcting a typo (59:00 down to a real 5:30) looked like a
  // brand-new personal record and reopened the full-screen celebration.
  //
  // saveSet() has carried exactly this guard, and a comment describing
  // exactly this bug, since the strength side hit it first: "Correcting the
  // audit's 300 kg typo down to 30 fired 'שיא אישי חדש!' a second time".
  // The WOD side was simply never given the same gate.
  const celebratePR = isPR && !existing;
  // And say so when an edit REMOVES one. saveSet() has told members this
  // since the strength side hit it ("you updated the set - the mark on the
  // previous result was removed"); the WOD side dropped the flame in silence.
  // Live bug hunt, fresh round 8 (2026-09-15).
  if (existing && existing.isPR && !isPR) showToast("האימון עודכן. סימון השיא עבר מהתוצאה הקודמת.");
  if (celebratePR) flashWodPR(entry.rx);
  // Same ordering rule as saveSet(): the debt is claimed before the render
  // that evaluates S5's consent card, never after it.
  const isFirstLogArrival = !firstLogCelebrated && totalLoggedEntries() === 1;
  if (isFirstLogArrival) firstLogArrivalPending = true;
  render();
  // A logged WOD is just as much a first entry as a logged set - a member
  // who starts on the אימונים tab gets the same arrival moment (§1.2 S4).
  if (isFirstLogArrival) {
    celebrateFirstLog(`${w.name}: ${formatWodEntry(entry)}`);
  } else {
    // A benchmark PR is level 2, any other WOD PR level 1; both open the moment.
    if (celebratePR) {
      const model = buildMomentModel(entry.date, { wodPr: { name: w.name, result: formatWodEntry(entry), benchmark: BENCHMARK_WOD_IDS.includes(w.id), rx: entry.rx } });
      openWorkoutMoment(model);
      celebrateAfterSave(null, null);
    } else {
      flashSaved();
      celebrateAfterSave(null, `נשמר: ${w.name}, ${formatWodEntry(entry)}`, existing ? null : () => deleteWodEntry(entry.id));
    }
  }
  // Same call, same position and the same reasoning as saveSet()'s - a logged
  // WOD is exactly as much a shareable session as a logged set, and the two
  // save paths drifting on this is the defect CLAUDE.md's "sibling drift"
  // rule names. See offerCommunityWorkoutShare() for what it does and does
  // not do - including the refresh-only behaviour on an edit.
  offerCommunityWorkoutShare("wod_entry", entry.id, !!existing);
  } finally { savingWod = false; }
}
// Live bug hunt (2026-09-11): same two-tab staleness fix as startEditEntry()
// above - see its own comment.
async function startEditWodEntry(id) {
  let entry = wodEntries.find((e) => e.id === id);
  if (!entry) return;
  try {
    const fresh = (await dbLoadWodEntries()).find((e) => e.id === id);
    if (await deletedLocallySince("wod_entry", id, recordLastChange(fresh || entry))) { dropDeletedElsewhere("wod", id); return; } // BL-63
    if (fresh) {
      entry = fresh;
      const idx = wodEntries.findIndex((e) => e.id === id);
      if (idx !== -1) wodEntries[idx] = fresh;
    }
  } catch (e) { /* offline/storage error - fall back to the in-memory copy above */ }
  const w = wodById(entry.wodId);
  if (!w) return;
  selectedWodId = entry.wodId;
  emomStateWodId = entry.scoreType === "emom" ? entry.wodId : null;
  wodRx = entry.rx;
  wodNotes = entry.notes || "";
  wodPartnerTag = entry.partnerTag || "";
  wodScaledWeight = entry.scaledWeight || 20;
  if (entry.scoreType === "time") { wodMinutes = Math.floor((entry.timeSeconds || 0) / 60); wodSeconds = (entry.timeSeconds || 0) % 60; }
  else if (entry.scoreType === "amrap") { wodRounds = entry.rounds || 0; wodReps = entry.reps || 0; }
  else if (entry.scoreType === "emom") {
    // entry.emomReps holds only the non-rest stations (see saveWod), so it
    // is re-expanded against the WOD's own rotation - rest slots get 0 - to
    // line up with w.emomMovements again. Reading it as-is shifted every
    // value after a rest slot onto the wrong station, and a re-save wrote
    // the shift to disk.
    const compact = (entry.emomReps || []).slice();
    let ci = 0;
    wodEmomReps = w.emomMovements.map((_, i) => (w.emomMovementTypes?.[i] === "rest" ? 0 : compact[ci++]) ?? 0);
  }
  else wodWeight = entry.weight || 0;
  wodLogDate = entry.date;
  wodLogDateExplicitlyChosen = true; // opening a real past WOD entry's date is as explicit a choice as touching the date field
  editingWodEntryId = entry.id;
  tab = "wod";
  wodSubTab = "log";
  render();
}
function cancelEditWodEntry() {
  editingWodEntryId = null;
  wodLogDate = todayISO();
  wodLogDateExplicitlyChosen = false;
  wodNotes = "";
  wodPartnerTag = "";
  render();
}
// A logged WOD result is the same irreplaceable, hand-entered training data
// a logged set is, deleted from the same kind of unlabelled bin icon — it
// gets the identical confirm + undo rather than being the one destructive
// action left asymmetric.
function askDeleteWodEntry(id) {
  const entry = wodEntries.find((e) => e.id === id);
  if (!entry) return;
  const w = wodById(entry.wodId);
  askAppConfirm({
    title: "מחיקת אימון",
    message: `${w ? w.name : "האימון"}: ${formatWodEntry(entry)}, ${fmtDate(entry.date)}. הרישום יימחק מהמכשיר; אפשר יהיה לבטל למשך כמה שניות.`,
    confirmLabel: "מחיקה", destructive: true,
    action: "delete-wod-entry", payload: { id },
    opener: { action: "delete-wod-entry", id },
  });
}
async function deleteWodEntry(id) {
  const removed = wodEntries.find((e) => e.id === id);
  wodEntries = wodEntries.filter((e) => e.id !== id);
  if (editingWodEntryId === id) { editingWodEntryId = null; wodLogDate = todayISO(); wodLogDateExplicitlyChosen = false; }
  try { await dbDeleteWodEntry(id); } catch (e) { noteStorageError(e); }
  if (removed) {
    const w = wodById(removed.wodId);
    offerUndo(`${w ? w.name : "האימון"}: ${formatWodEntry(removed)} נמחק`, () => restoreWodEntry(removed));
    refreshCommunityWorkoutDay(removed.date);
  }
  render();
}
async function restoreWodEntry(entry) {
  // Live bug hunt (2026-09-11): the WOD this entry belongs to can be deleted
  // AFTER this undo was offered - deleteCustomWod()'s own history guard only
  // sees wodEntries as they are at the moment of deletion, and an entry
  // sitting in the undo window has already been filtered out of that array.
  // Restoring it anyway created a permanently orphaned entry: invisible in
  // the History subtab (activeWods() drops it via wodById()), shown as
  // "? מלא" forever in the calendar, and its own edit pencil a silent no-op.
  // Refuse instead, with an honest toast.
  if (!wodById(entry.wodId)) {
    showToast("אי אפשר לשחזר: האימון עצמו נמחק בינתיים.");
    render(); // showToast() only stores the pending toast - render() is what actually paints it
    return;
  }
  try { await dbRemoveDeletion("wod_entry", entry.id); } catch (e) { noteStorageError(e); } // BL-63, see restoreEntry
  entry = { ...entry, updatedAt: Date.now() };
  wodEntries = wodEntries.filter((e) => e.id !== entry.id);
  wodEntries.unshift(entry);
  wodEntries.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  try { await dbPutWodEntry(entry); storageOK = true; } catch (e) { noteStorageError(e); }
  render();
}

let wodPrFlashTimeout = null;
// SAY WHICH LEVEL THE RECORD IS AT (2026-09-15).
//
// bestWodScore(id, excludeId, rx) has always kept an Rx best and a scaled best
// as separate ladders, so a scaled athlete's PR is already a real PR in our
// data - which is better than Wodify, where only Rx metcons can be PRs at all.
// The UI just never said so: the same "שיא חדש!" appeared either way, which
// leaves a scaled athlete to wonder whether the app is humouring them.
//
// The research on this is consistent: scaled athletes read an unmarked board
// as "everyone else did the real one", and competitive athletes suppress
// honest scaled logging to protect a leaderboard position. Both failures end
// in the same place - people not logging - which is the one outcome this app
// cannot afford, since every downstream feature is built on the log.
function flashWodPR(rx) {
  const el = document.getElementById("wodFlashBox");
  if (!el) return;
  const label = el.querySelector("[data-wod-flash-label]");
  // Named rather than qualified: "שיא אישי מסוקיילד" states the level as a
  // fact about the record. A hedge like "שיא (מסוקיילד)" reads as an asterisk.
  if (label) label.textContent = rx === false ? "שיא אישי מסוקיילד!" : "שיא חדש!";
  el.style.display = "flex";
  clearTimeout(wodPrFlashTimeout);
  wodPrFlashTimeout = setTimeout(() => { if (el) el.style.display = "none"; }, 1400);
}

let prFlashTimeout = null;
function flashPR() {
  const el = document.getElementById("barWrap");
  if (!el) return;
  el.classList.add("pr");
  const flash = document.getElementById("prFlash");
  if (flash) flash.style.display = "flex";
  clearTimeout(prFlashTimeout);
  prFlashTimeout = setTimeout(() => {
    el.classList.remove("pr");
    if (flash) flash.style.display = "none";
  }, 1400);
}

function showUpdateBanner() {
  const el = document.getElementById("updateBanner");
  if (el) el.style.display = "block";
  dismissInstallBanner();
}

// ---------- Icons ----------
const ICONS = {
  // The inner arc used to carve a circular hole under nonzero winding, so
  // this rendered as a crescent, not a flame.
  flame: '<svg width="15" height="15" viewBox="0 0 100 100" fill="var(--color-accent)" stroke="none"><path d="M50 14 C40 32 30 40 30 56 C30 72 40 84 50 84 C60 84 70 72 70 56 C70 46 64 40 60 44 C60 30 56 20 50 14 Z"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
  edit: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  dumbbell: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--color-border)" stroke-width="2" stroke-linecap="round"><path d="M4 9v6M20 9v6M2 10v4M22 10v4M7 12h10"/></svg>',
  chevron: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>',
  up: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-success)" stroke-width="2.2" stroke-linecap="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>',
  down: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" stroke-width="2.2" stroke-linecap="round"><path d="M3 7l6 6 4-4 8 8"/><path d="M14 17h7v-7"/></svg>',
  flat: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
  // BL-106 (S4): one plain chevron for "goes somewhere", not the doubled one. The name stays.
  chevronsLeft: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:middle;"><path d="m15 6-6 6 6 6"/></svg>',
  // The two log-screen empty-state glyphs. Drawn to cloud.js's
  // EMPTY_STATE_ICONS conventions on purpose - 28-box, 1.8 stroke, round
  // caps and joins, currentColor - so the log screen's empty state and the
  // coach dashboard's look like one set. Kept here rather than borrowed
  // from cloud.js for the mirror image of the reason stated there: app.js
  // is the offline log and must not depend on the community module loading.
  emptyBarbell: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5M7 6.5v11M17 6.5v11M20 9.5v5M7 12h10"/></svg>',
  emptyDay: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4.5" width="16" height="16" rx="2.5"/><path d="M9 2.8h6M8.5 10.5h7M8.5 15h4"/></svg>',
  ladder: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3v18M18 3v18M6 8h12M6 13h12M6 18h12"/></svg>',
  repeat: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  // A help circle, sized 20x20 to match settingsIcon: both render inside the
  // 30px .icon-chip in the nav menu and the desktop sidebar, and the 22x22
  // tab-bar glyphs overflow it. Added rather than reusing an existing icon -
  // the nearest candidates were the gear, which would put two identical
  // glyphs on adjacent rows, and the pencil, which says "write something"
  // rather than "get help".
  helpIcon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.2 9.2a3 3 0 0 1 5.6 1c0 2-2.8 2.5-2.8 4"/><path d="M12 17.5h.01"/></svg>',
  bell: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  calendarIcon: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  chartIcon: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V12M12 20V4M20 20v-7"/></svg>',
  stopwatchIcon: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6M12 2v3"/></svg>',
  logIcon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  // BL-101: the three S4 tab icons (brand/s4/proto.html), 26px in the bar.
  todayIcon: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M8 3v4M16 3v4M3.5 10h17"/><circle cx="12" cy="15" r="2" fill="currentColor"/></svg>',
  journalIcon: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 8h6M9 11.5h4"/></svg>',
  circlesIcon: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/></svg>',
  homeIcon: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11l8-7 8 7M6 10v10h12V10M10 20v-6h4v6"/></svg>',
  communityIcon: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6"/><circle cx="17" cy="9" r="2.3"/><path d="M16.3 14c2.6.2 4.5 2.1 5 5"/></svg>',
  settingsIcon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  // Redesign, Phase 3 fix: byte-identical gear glyph to settingsIcon above,
  // just 22x22 instead of 20x20 - settingsIcon was sized for the 30px
  // .icon-chip context (nav menu / settings row) and reusing it directly
  // for the bottom tab bar's "ניהול" icon made it render 2px smaller than
  // its five 22x22 siblings in the same row. Keep settingsIcon itself
  // untouched so its existing .icon-chip usage doesn't shift.
  manageTabIcon: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};

// The chips, behind the key. Every chip is a BUTTON that fills the weight
// stepper, for the same reason the "last 14 days" chips below became buttons:
// a number the member has to read and then dial in by hand is ~22 taps of a
// 2.5 kg stepper away from being useful, and they are standing in a gym.
//
// Built entirely from existing tokens and existing classes (.format-chip,
// .mono, .footer-note, --surface2/--border/--steel/--chalk/--brass), so it
// themes itself and adds no CSS rule that could be missed from a dark block.
//
// It says what it is computed from, in the same words the table does, because
// that sentence is a product rule and not a caption: a member has to be able
// to tell an Epley estimate from a tested single before loading a bar to it.
function renderStrengthPctChips(est) {
  const chipStyle = "background:var(--color-surface-sunken); border:1px solid var(--color-border); border-radius:10px; padding:6px 10px; font-size:12.5px; font-weight:700; color:var(--color-text-muted); min-height:44px; cursor:pointer;";
  return `
    <div style="margin-bottom:12px;" id="strengthPctChips">
      <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin-bottom:6px;" id="strengthPctLabel">משקלי עבודה: אחוז מ־1RM משוער (${est} ק״ג)</div>
      <div class="flex wrap gap-8" role="group" aria-labelledby="strengthPctLabel">
        ${STRENGTH_PCT_CHIPS.map((pct) => {
          const loadKg = roundToIncrement(est * pct / 100, pctIncrement);
          const shown = formatPlateKg(loadKg);
          return `<button type="button" class="mono" data-action="set-weight-from-pct" data-pct="${pct}" data-kg="${esc(String(loadKg))}" style="${chipStyle}">${pct}% <span style="color:var(--color-text);">${shown}</span><span class="sr-only"> ק״ג, מילוי מהיר</span></button>`;
        }).join("")}
      </div>
      <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin:10px 0 6px;" id="pctIncrementLabel">עיגול לקפיצה של</div>
      <div class="flex gap-8" role="radiogroup" aria-labelledby="pctIncrementLabel">
        ${PCT_INCREMENTS.map((inc) => `<button class="format-chip ${pctIncrement === inc ? "active" : ""}" data-action="set-pct-increment" data-inc="${inc}" role="radio" aria-checked="${pctIncrement === inc}">${formatPlateKg(inc)} ק״ג</button>`).join("")}
      </div>
      <div class="footer-note" style="margin:10px 0 0;">מחושב מ־1RM משוער (${est} ק״ג), הערכה מהסטים שרשמתם, לא מקס שנבדק. נקודת פתיחה להתאמה.</div>
    </div>`;
}
function renderBarWeightRow() {
  return `<div id="barWeightRow">
    <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin-bottom:6px;" id="barWeightLabel">משקל המוט</div>
    <div class="flex gap-8" style="margin-bottom:12px;" role="radiogroup" aria-labelledby="barWeightLabel">
      ${BAR_OPTIONS.map((kg) => `<button class="format-chip ${barWeight === kg ? "active" : ""}" data-action="set-bar-weight" data-kg="${kg}" role="radio" aria-checked="${barWeight === kg}">${kg} ק״ג</button>`).join("")}
    </div>
  </div>`;
}
function renderBarbell(w) {
  const plates = calcPlates(w);
  const left = [...plates].reverse();
  const right = plates;
  const renderSide = (list) => list.map((p) =>
    `<div class="plate" style="width:${p.w}px;height:${p.h}px;background:${p.color};"></div>`
  ).join("");
  return `
    <div class="barbell">
      <div class="bar-row">
        ${renderSide(left)}
        <div class="collar"></div><div class="sleeve"></div>
        <div class="bar-center">${w}</div>
        <div class="sleeve"></div><div class="collar"></div>
        ${renderSide(right)}
      </div>
      <span class="bar-caption">${w < barWeight ? `מתחת למשקל המוט (${barWeight} ק״ג)` : `מוט ${barWeight} ק״ג + ${plates.length} משקולות`}</span>
    </div>`;
}

// How many points it takes before a line is a TREND rather than a pair of
// dots. Three, and the number is already the app's own answer: the "עוד N
// נתונים ותראו כאן מגמה" note below used it before this compact state
// existed.
const CHART_MIN_TREND_POINTS = 3;
// One or two points, drawn as a compact readout instead of a plot.
//
// Real-phone report: "a progress chart with one or two points fills a whole
// empty area". It did, exactly: the plot is a fixed padTop + plotH +
// padBottom = 174px tall whatever n is, so a member who has logged one set
// of a movement opened its card onto 174px of blank chart with a single dot
// in it and a note underneath explaining that it is not a trend yet. The
// note was the previous pass at this defect and it treated the symptom - it
// said the right thing, under the wrong thing.
//
// The data is genuine and stays, and so does the note: what goes is the
// EMPTY AREA around them. Each point becomes a row of its own - the value
// the plot would have drawn, and the date it would have labelled - which at
// n=1 or 2 is the entire information content of that 174px, in about 60px.
//
// role="img" + aria-label, not a table: this replaces a chart, the summary
// it carries is the same chartLabel() the plot uses, and
// test/chart-accessible-name.test.mjs asserts a single-point chart still has
// a real accessible name. It is a <div> rather than an <svg> because there
// is no longer a drawing - see that test, which was updated with this
// change rather than worked around.
function renderCompactChart(data, chartLabel) {
  const rows = data.slice().reverse().map((d) => `
    <div class="chart-compact-row">
      <span class="mono chart-compact-value${d.isPR ? " pr" : ""}">${bidiUnit(String(d.est1RM))}</span>
      <span class="chart-compact-date">${bidiUnit(d.dateLabel)}</span>
    </div>`).join("");
  const missing = CHART_MIN_TREND_POINTS - data.length;
  return `<div class="chart-compact" role="img" aria-label="${esc(chartLabel)}">${rows}</div>
    <div style="color:var(--color-text-muted); font-size:11.5px; text-align:center; margin-top:6px;">עוד ${missing} ${missing === 1 ? "נתון" : "נתונים"} ותראו כאן מגמה</div>`;
}
function renderChart(data) {
  if (!data.length) return `<div class="flex col items-center" style="padding:32px 0; gap:8px;">${ICONS.dumbbell}<span style="color:var(--color-text-muted); font-size:13px;">אין עדיין נתונים לתרגיל הזה</span></div>`;
  const n = data.length;
  // Every point gets its own date label now (rotated, to fit more before they
  // overlap). Few points still render at the original full-width 300 viewBox;
  // once labels would start crowding, the chart grows wide instead of
  // cramming, and scrolls horizontally so every date stays readable.
  const padTop = 20, padBottom = 44, plotH = 110, padX = 24, spacing = 44;
  const h = padTop + plotH + padBottom;
  const naturalW = padX * 2 + Math.max(0, n - 1) * spacing;
  const wide = naturalW > 300;
  const w = wide ? naturalW : 300;
  // Time runs left to right, oldest at the left (BL-104, brand/s4: "all charts draw time left to
  // right, so a gain rises"; decisions.md 2026-12-10). The text around a chart stays RTL. This
  // reverses the 2026 mirror (oldest right): S4 reads a chart as a chart, the way every
  // instrument and the owner's other apps draw time, and says so in words under it.
  const xs = data.map((d, i) => padX + i * ((w - 2 * padX) / Math.max(1, n - 1)));
  const ys = data.map((d) => d.est1RM);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const range = maxY - minY || 1;
  const pts = data.map((d, i) => ({
    x: xs[i],
    y: padTop + plotH - ((d.est1RM - minY) / range) * plotH,
    isPR: d.isPR,
    label: d.dateLabel,
  }));
  const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  // A PR is a ringed, filled dot with a star-and-word label above it: shape and text, never color alone.
  const dots = pts.map((p) => p.isPR
    ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6" fill="var(--color-pr-fill)" stroke="var(--chart-pr)" stroke-width="2.5"/><text x="${p.x.toFixed(1)}" y="${(p.y - 11).toFixed(1)}" font-size="9.5" font-weight="800" fill="var(--color-pr)" text-anchor="middle">★ שיא</text>`
    : `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" fill="var(--color-surface)" stroke="var(--chart-line)" stroke-width="2"/>`).join("");
  const labelY = padTop + plotH + 12;
  // Rotation and anchor mirror with the axis above: rotate(+45)/anchor start
  // tilts each date away from its point in the same direction the plot now
  // runs, instead of leaning back across the line it belongs to.
  const labels = pts.map((p) => `<text x="${p.x.toFixed(1)}" y="${labelY}" font-size="9" fill="var(--color-text-muted)" text-anchor="start" transform="rotate(45 ${p.x.toFixed(1)} ${labelY})">${esc(p.label)}</text>`).join("");
  // COMM-359. This SVG carries the same progression a sighted user reads
  // visually (range, trend, which points are PRs) with nothing exposed to
  // assistive tech before this - role="img" + a computed summary stands in
  // for the actual chart; no unit is assumed here since this one function
  // renders est1RM, bodyweight and body-measurement charts alike.
  const prCount = pts.filter((p) => p.isPR).length;
  const first = data[0], lastPoint = data[n - 1];
  const chartLabel = n === 1
    ? `גרף התקדמות: נתון יחיד, ${lastPoint.dateLabel}: ${lastPoint.est1RM}`
    : `גרף התקדמות: ${n} נתונים בין ${first.dateLabel} (${first.est1RM}) ל-${lastPoint.dateLabel} (${lastPoint.est1RM})` + (prCount ? `, כולל ${prCount === 1 ? "שיא אישי אחד" : `${prCount} שיאים אישיים`}` : "");
  // Before any of the plot is emitted, and after chartLabel: a chart with
  // fewer than three points is not drawn at all. See renderCompactChart().
  if (n < CHART_MIN_TREND_POINTS) return renderCompactChart(data, chartLabel);
  const svg = `<svg role="img" aria-label="${esc(chartLabel)}" viewBox="0 0 ${w} ${h}" style="${wide ? `width:${w}px;` : "width:100%;"} height:${h}px; display:block;">
    <polyline points="${polyline}" fill="none" stroke="var(--chart-line)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}${labels}
  </svg>`;
  // Which way the picture runs is not self-evident from a line alone, and
  // the app's own best habit is telling the member what a number is built
  // from. Only worth saying once there are two points to have a direction.
  // Unconditional now: nothing below this line runs for n < 3.
  const axisNote = `<div style="color:var(--color-text-muted); font-size:11px; text-align:center; margin-top:4px;">משמאל לימין: מהישן לחדש.</div>`;
  // A wide chart in an RTL scroll box opens at its right edge, which is now the newest data:
  // where the member wants to be. No direction override is needed.
  return (wide ? `<div style="overflow-x:auto; -webkit-overflow-scrolling:touch;">${svg}</div>` : svg) + axisNote;
}

// showExercise: true for a superset (two exercises in the same group) so
// each round is legible on its own — a plain single-exercise ladder omits
// it, matching the existing compact "reps×weight" style.
function ladderRoundSummary(r, showExercise) {
  const prefix = showExercise ? `${movementById(r.exerciseId) ? movementById(r.exerciseId).name : "?"}: ` : "";
  return `${prefix}${setText(Object.assign({}, r, { sets: 1 }))}`;
}

// Design spec §1.2 S2. The five-screen explainer, demoted from a gate to a
// pull. A gate is answered by whoever is in a hurry with a dismissal; a card
// on an otherwise empty screen is answered by whoever actually wants it, and
// it is still there tomorrow for whoever did not.
//
// PLACEMENT NOTE, and it is a deliberate departure from the spec's wording.
// §1.2 S2 says "directly under the page title, above מה עשינו היום?". That
// puts a tour advertisement above the app's primary control on the first
// screen a member ever sees, which is the same mistake the install banner
// makes, one size smaller - and it contradicts the spec's own next sentence,
// which describes this as "the second-most prominent thing after the
// exercise picker". It renders directly BELOW the picker instead: on a
// first-run screen that is otherwise a paragraph of grey text and a large
// void, nothing above the fold competes with it, and the app's whole job
// stays the first thing on the page.
//
// PROMINENCE, revisited. The sentence above ("nothing above the fold
// competes with it") was true only because the picker above it was styled
// as flatly as this card was. Now that the picker reads as the primary
// action it is meant to be, an optional one-minute explainer wearing a
// brass border, a filled surface and a card shadow was the second-loudest
// thing on the screen and out of proportion to what it offers. It keeps its
// place, its copy and its 64px target - only the three accents are gone
// (.tour-offer, index.html).
function renderTourCard() {
  if (!shouldShowTourCard()) return "";
  return `
    <button class="exercise-row tour-offer" data-action="open-onboarding" style="min-height:64px; margin-bottom:12px;">
      <div style="text-align:right;">
        <div style="font-weight:700; font-size:13.5px; color:var(--color-text);">סיור קצר במסכים</div>
        <!-- "שלוש" is a claim about the explainer's contents, so it is pinned
             rather than trusted: scripts/browser-check/first-run-sequence.mjs
             asserts the overlay has exactly three rows, one per tab (BL-120). -->
        <div style="color:var(--color-text-muted); font-size:12.5px; margin-top:2px;">דקה, ומכירים את שלוש הלשוניות</div>
      </div>
      <span style="color:var(--color-text-muted); flex-shrink:0;">${ICONS.chevronsLeft}</span>
    </button>`;
}

// Design spec §1.2 S5. Its own moment, after the app has proved it is worth
// backing anything up to, and phrased as a question with two real answers.
//
// The two buttons are deliberately identical in size, weight and contrast -
// same class, same flex basis, neither one styled as the recommended path.
// Consent where the accept button is large and orange and the decline is a
// grey line of text is not consent, and every persona flagged that this
// decision was currently being made silently on the member's behalf.
//
// Not a modal, and it renders below the day's entries: an unanswered
// question must never be in front of the member's way to log a set.
function renderBackupConsentCard() {
  if (!shouldShowBackupConsent()) return "";
  return `
    <div class="card" style="margin-top:12px;">
      <div style="font-weight:700; font-size:14px; color:var(--color-text); margin-bottom:4px;">לגבות את האימונים?</div>
      <div style="color:var(--color-text-muted); font-size:12.5px; margin-bottom:12px;">הגיבוי פרטי, רק אתם רואים אותו, ומאפשר לשחזר הכול אם מחליפים מכשיר.</div>
      <div class="flex items-center gap-10">
        <button class="chip-btn" data-action="backup-consent-yes" style="flex:1; min-height:44px;">כן, לגבות</button>
        <button class="chip-btn" data-action="backup-consent-no" style="flex:1; min-height:44px;">לא עכשיו</button>
      </div>
    </div>`;
}

function renderLogTab() {
  const selected = movementById(selectedId);
  const isDuration = logEntryType === "duration";
  const isBarbell = isBarbellMovement(selectedId);
  const est = isDuration ? null : bestEst1RM(selectedId);
  const bestHold = isDuration ? bestDurationFor(selectedId) : null;
  // Matches whichever mode is toggled — a duration exercise's most recent
  // reps-mode entry (or vice versa) isn't "last session" for this toggle.
  const last = entriesFor(selectedId).find((e) => (e.type === "duration") === isDuration);
  const isToday = logDate === todayISO();
  const dayEntries = entries.filter((e) => e.date === logDate);
  const dayLabel = isToday ? "היום" : fmtDate(logDate);

  // Immersive club redesign: dayEntries.length also decides the intro's
  // completion mark/subtitle (VISUAL_QA_PROTOCOL.md's Add-screen target:
  // "green completion mark, short subtitle" in the photo zone) - computed
  // here rather than duplicated, since dayEntries is already built above.
  const hasLoggedToday = dayEntries.length > 0;
  return `
    <section class="scene-page ${PAGE_SCENES.add.className}" aria-labelledby="pageTitle-add">
      <div class="scene-page__intro">
        <h1 id="pageTitle-add" class="scene-page__title">${hasLoggedToday ? `<span aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>` : ""}<span>סיכום אימון</span></h1>
        <p class="scene-page__subtitle">${hasLoggedToday ? "עבודה מעולה!" : "מוכנים להתחיל?"}</p>
      </div>
      <div class="scene-sheet">

    ${storageBannerHtml()}
    ${editingEntryId ? `
    <div style="background:var(--color-accent-soft); border:1px solid var(--color-accent); border-radius:12px; padding:10px 14px; margin-bottom:12px; display:flex; align-items:center; justify-content:space-between;">
      <span style="color:var(--color-accent); font-weight:700; font-size:13px;">עריכת סט קיים</span>
      <button data-action="cancel-edit-entry" style="color:var(--color-text-muted); font-size:12px; text-decoration:underline;">ביטול</button>
    </div>` : ""}

    <div class="scene-summary-meta"><bdi>${esc(fmtDate(logDate))}</bdi></div>

    ${dayEntries.length === 0 ? `
    <div class="day-empty">${ICONS.emptyDay}<span>${isToday ? "עדיין לא נרשמו סטים היום. כאן מתעדים את האימון שהושלם." : `עדיין לא נרשמו סטים ב-${esc(dayLabel)}.`}</span></div>` : `
    <h2 class="section-label">${isToday ? "סיכום האימון" : `סיכום ${esc(dayLabel)}`}</h2>
    <div class="chart-card" style="margin-bottom:8px;">${renderDayEntriesListHtml(dayEntries, [])}</div>
    <button class="chip-btn primary" data-action="open-moment" style="width:100%; margin-bottom:8px;">סיכום האימון והשבוע</button>
    <button class="link-btn link-btn--tap" data-action="view-log-date-calendar" style="display:flex; align-items:center; justify-content:space-between; width:100%; margin-bottom:0;">
      <span>הערות לאימון ופרטי היום · ${bidiText(setText(dayEntries[0]))}</span>
      <span class="flex items-center gap-6">לוח השנה${ICONS.chevronsLeft}</span>
    </button>`}

    <!-- .pick-hero only while nothing is chosen - see index.html for why the
         chosen state deliberately stays a calm row. The chosen branch's
         markup is untouched: several checks read the exercise name off
         ".exercise-select span", i.e. the FIRST span in this button, so
         nothing may be inserted ahead of it. -->
    <button class="exercise-select${movementExplicitlyChosen ? "" : " pick-hero"}" data-action="open-picker">
      ${movementExplicitlyChosen ? `
      <div class="flex items-center gap-8">
        <div class="dot" style="background:${esc(catColor(selected.category))}"></div>
        <span style="font-weight:800; font-size:16px;">${bidiText(selected.name)}</span>
      </div>
      <span class="flex items-center gap-6" style="color:var(--color-text-muted); font-size:12px; font-weight:600;">שינוי${ICONS.chevronsLeft}</span>` : `
      <span class="pick-hero-title">מה עשינו היום?</span>
      <span class="pick-hero-cta">בחירת תרגיל${ICONS.chevronsLeft}</span>`}
    </button>



    ${(() => {
      // One tap to switch lifts, prefilled from that lift's last session.
      const ids = recentLiftIds(6).filter((id) => !(movementExplicitlyChosen && id === selectedId));
      if (!ids.length || ladderMode || editingEntryId) return "";
      return `<div class="chip-row" role="group" aria-label="תרגילים אחרונים" style="margin:-4px 0 12px;">${ids.map((id) => `<button type="button" class="chip-btn" data-action="pick-recent-lift" data-id="${esc(id)}">${bidiText(movementById(id).name)}</button>`).join("")}</div>`;
    })()}

    ${renderTourCard()}

    <!-- The four-slot empty state (icon / forward-looking headline / one
         line of explanation / a when-line), the same pattern d540a34 landed
         in cloud.js's emptyStateHtml() and the coach dashboard uses.
         It replaces a single unstyled sentence floating in roughly 60% of a
         blank screen. The when-line is the load-bearing slot here: an empty
         log screen that says what is about to appear in it reads as ready,
         where one that says only "choose an exercise" reads as broken. -->
    ${!movementExplicitlyChosen ? `
    <div class="log-empty" data-empty-state="log-choose-exercise">
      <span class="log-empty-medal" aria-hidden="true">${ICONS.emptyBarbell}</span>
      <div class="log-empty-text">
        <h2 class="log-empty-head">כאן מתעדים את האימון של היום</h2>
        <div class="log-empty-body">בוחרים תרגיל בכרטיס שלמעלה, ומשקל, חזרות וסטים נפתחים בדיוק כאן.</div>
      </div>
      <div class="log-empty-when">מיד אחרי הבחירה יופיעו כאן גם השיא שלכם, האימון האחרון וההיסטוריה בתרגיל.</div>
    </div>` : `

    <h2 class="sr-only">רישום סט</h2>
    <div class="rx-toggle" role="radiogroup" aria-label="סוג רישום">
      <button class="rx-btn ${!isDuration ? "active-type" : ""}" data-action="set-log-entry-type" data-type="reps" role="radio" aria-checked="${!isDuration}">משקל וחזרות</button>
      <button class="rx-btn ${isDuration ? "active-type" : ""}" data-action="set-log-entry-type" data-type="duration" role="radio" aria-checked="${isDuration}"><span style="display:inline-flex; width:16px; height:16px; vertical-align:-3px; margin-left:4px;">${ICONS.stopwatchIcon}</span>החזקה בזמן</button>
    </div>

    <div class="flex items-center gap-8" style="margin-bottom:12px;">
      ${dateFieldHtml({ id: "logDateInput", value: logDate, label: "תאריך רישום הסט", dots: true })}
      ${logDate !== todayISO() ? `<button data-action="reset-log-date" class="reset-date-btn">היום</button>` : ""}
    </div>

    ${(est || bestHold || last) ? `
    <div class="stat-row">
      ${est ? `<div class="stat-card stat-hero"><div class="stat-label">${EST_SHORT}</div><div class="stat-value mono" style="color:var(--color-accent);">${estKgText(est)} ק״ג</div></div>` : ""}
      ${bestHold ? `<div class="stat-card stat-hero"><div class="stat-label">שיא החזקה</div><div class="stat-value mono" style="color:var(--color-accent);">${formatDuration(bestHold)}</div></div>` : ""}
      ${last ? `<button data-action="prefill-last" class="stat-card stat-hero" style="text-align:right;">
        <div class="flex items-center justify-between gap-6">
          <span class="stat-label">אימון אחרון</span>
          <span style="color:var(--color-text-muted);">${ICONS.repeat}</span>
        </div>
        <div class="stat-value mono">${bidiUnit(setText(last))}</div>
        <span class="sr-only">. מילוי הנתונים מהאימון האחרון</span>
      </button>` : ""}
    </div>` : ""}

    ${est && !isDuration ? renderStrengthPctChips(est) : ""}

    ${(() => {
      const recent = recentEntriesFor(selectedId);
      if (recent.length === 0) return "";
      return `
      <div style="margin-bottom:12px;">
        <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin-bottom:6px;">ב-14 הימים האחרונים</div>
        <div class="flex wrap gap-8">
          ${recent.map((e) => {
            // TAP TO PREFILL (2026-09-15). These chips existed already and were
            // read-only decoration: the member could SEE that they squatted
            // 100x5 on Sunday and then had to dial 100 back in by hand, which
            // from the default is ~32 taps of a 2.5kg stepper.
            //
            // This is the one mechanic Hevy and Strong both build their whole
            // logging loop around - a "previous" column you tap to copy
            // forward - and the reason reviewers call those apps fast. Ours is
            // strictly better suited to it: we log AFTER training, so the
            // member is reconstructing a session they have already done, and
            // the most likely value for today is a value from a recent day.
            //
            // Duration entries are deliberately not tappable: they carry no
            // weight/reps/sets triple to copy, so a tap would silently do
            // nothing, which is worse than a chip that plainly isn't a button.
            const fillable = !isDuration && typeof e.weight === "number" && typeof e.reps === "number";
            const label = `${esc(fmtDate(e.date))}: <span style="color:var(--color-text);">${bidiUnit(setText(e))}</span>`;
            if (!fillable) return `<span class="mono" style="background:var(--color-surface-sunken); border-radius:10px; padding:6px 10px; font-size:12.5px; font-weight:700; color:var(--color-text-muted);">${label}</span>`;
            return `<button type="button" class="mono" data-action="prefill-from-recent" data-weight="${esc(String(e.weight))}" data-reps="${esc(String(e.reps))}" data-sets="${esc(String(e.sets || 1))}" style="background:var(--color-surface-sunken); border:1px solid var(--color-border); border-radius:10px; padding:6px 10px; font-size:12.5px; font-weight:700; color:var(--color-text-muted); min-height:44px; cursor:pointer;">${label}<span class="sr-only">. מילוי מהיר</span></button>`;
          }).join("")}
        </div>
      </div>`;
    })()}

    ${isDuration || !isBarbell ? "" : renderBarWeightRow()}

    <div class="bar-wrap" id="barWrap">
      <div class="pr-flash" id="prFlash" style="display:none;">${ICONS.flame}<span>שיא חדש!</span></div>
      ${isDuration || !isBarbell ? "" : `<div id="barbellVisual">${renderBarbell(weight)}</div>`}
    </div>

    <div class="steppers">
      ${renderStepper("weight", "משקל (ק״ג)", weight, 2.5, isDuration || !isBarbell ? 0 : barWeight)}
      ${isDuration ? renderStepper("durationSeconds", "משך (שניות)", durationSeconds, 5, 1) : renderStepper("reps", "חזרות", reps, 1, 1)}
      ${renderStepper("sets", "סטים", sets, 1, 1)}
    </div>

    ${isDuration
      ? `<div class="est-line">‹ משך ההחזקה: <b id="durationLineValue">${formatDuration(durationSeconds)}</b></div>`
      : `<div class="est-line">‹ הסט הזה מעריך 1RM של <b id="estLineValue">${estimate1RM(weight, reps)} ק״ג</b></div>`}

    ${!isDuration && !editingEntryId && !ladderMode ? renderLogSetTools() : ""}

    ${(() => {
      const rounds = ladderMode ? currentLadderRounds() : [];
      const nextNum = rounds.length + 1;
      const isSuperset = !!ladderPartnerId;
      const modeLabel = isSuperset ? "סופרסט" : "סולם";
      const partner = ladderPartnerId ? movementById(ladderPartnerId) : null;
      // Most single-set sessions never touch ladder/superset, so it no
      // longer competes at full CTA weight with the actual set entry above
      // it - a plain link-sized entry point until it's actually active,
      // where the full control (live round count, block label, panel)
      // still gets the same weight it always did.
      if (!ladderMode) {
        return `<button data-action="toggle-ladder-mode" class="link-btn link-btn--tap" aria-pressed="false" style="display:block; margin-bottom:12px; font-size:12.5px;">${ICONS.ladder} רישום סולם / סופרסט</button>`;
      }
      return `
      <button data-action="toggle-ladder-mode" class="movement-btn active" aria-pressed="true" style="margin-bottom:0;">
        <div class="flex items-center gap-8">
          <span style="display:inline-flex; color:var(--color-accent); flex-shrink:0;">${ICONS.ladder}</span>
          <div style="text-align:right;">
            <div aria-live="polite" style="font-weight:700; font-size:14px; color:var(--color-accent);">${rounds.length ? `${modeLabel} פעיל: ${rounds.length === 1 ? "סט אחד נרשם" : `${rounds.length} סטים נרשמו`} · הבא: ${nextNum}` : `${modeLabel} פעיל: קבעו את הסט הראשון למטה`}</div>
          </div>
        </div>
        <span style="color:var(--color-accent); font-size:12px; font-weight:700; flex-shrink:0;">סיום</span>
      </button>
      <div style="border:1px solid var(--color-accent); border-top:none; border-radius:0 0 12px 12px; padding:10px 12px; margin-bottom:12px; margin-top:-1px;">
        <div class="flex items-center gap-8" style="margin-bottom:10px;" role="radiogroup" aria-label="תווית בלוק (לא חובה)">
          <span style="color:var(--color-text-muted); font-size:11px; font-weight:700;">בלוק:</span>
          ${["A", "B", "C", "D"].map((l) => `<button class="format-chip ${ladderBlockLabel === l ? "active" : ""}" style="flex:0 0 auto; padding:5px 12px; font-size:12px;" data-action="set-ladder-block-label" data-label="${l}" role="radio" aria-checked="${ladderBlockLabel === l}">${l}</button>`).join("")}
          ${ladderBlockLabel ? `<button class="format-chip" style="flex:0 0 auto; padding:5px 12px; font-size:12px;" data-action="set-ladder-block-label" data-label="">ללא</button>` : ""}
        </div>
        ${partner ? (() => {
          const primary = movementById(ladderPrimaryId);
          return `
        <div class="flex items-center gap-8" style="margin-bottom:10px;" role="radiogroup" aria-label="תרגיל נוכחי בסופרסט">
          <button class="format-chip ${selectedId === ladderPrimaryId ? "active" : ""}" style="padding:8px 10px; font-size:12.5px;" data-action="ladder-switch-exercise" data-id="${esc(ladderPrimaryId)}" role="radio" aria-checked="${selectedId === ladderPrimaryId}">${bidiText(primary ? primary.name : "?")}</button>
          <button class="format-chip ${selectedId === ladderPartnerId ? "active" : ""}" style="padding:8px 10px; font-size:12.5px;" data-action="ladder-switch-exercise" data-id="${esc(ladderPartnerId)}" role="radio" aria-checked="${selectedId === ladderPartnerId}">${bidiText(partner.name)}</button>
        </div>`;
        })() : `
        <button data-action="open-picker" data-target="partner" class="link-btn link-btn--tap" style="display:block; margin-bottom:10px; font-size:12.5px;">${ICONS.repeat} הוספת תרגיל שני (סופרסט)</button>`}
        ${rounds.length ? `<div class="flex wrap gap-8">
          ${rounds.map((r, i) => `
            <span class="flex items-center gap-6 mono" style="background:var(--color-surface-sunken); border-radius:10px; padding:6px 10px; font-size:13px; font-weight:700;">
              ${i + 1}. ${esc(ladderRoundSummary(r, isSuperset))}
              <button data-action="delete-entry" data-id="${esc(r.id)}" aria-label="מחיקת סט ${i + 1} מה${modeLabel}" style="color:var(--color-text-muted); padding:0; display:inline-flex;">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </span>`).join("")}
        </div>` : `<div style="color:var(--color-text-muted); font-size:12px;">אפשר לשנות משקל וחזרות לכל סט בנפרד. לחצו על כפתור השמירה בכל פעם שסט מוכן</div>`}
      </div>`;
    })()}
    `}



    ${renderBackupConsentCard()}
      </div>
    </section>
  `;
}

function renderStepper(field, label, value, step, min, action) {
  action = action || "step";
  // Every attribute below is escaped: `field` can be a user-authored movement
  // name coming from the WOD builder, and `value` can come off disk.
  const f = esc(field), a = esc(action), st = esc(step), mn = esc(min), v = esc(value);
  return `
    <div class="stepper">
      <span class="stepper-label">${esc(label)}</span>
      <div class="stepper-box">
        <button class="stepper-btn" data-action="${a}" data-field="${f}" data-dir="-1" data-step="${st}" data-min="${mn}" aria-label="הפחתה: ${esc(label)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>
        </button>
        <input class="stepper-val mono" type="text" inputmode="decimal" data-action="${a}" data-field="${f}" data-min="${mn}" value="${v}" aria-label="${esc(label)}" aria-describedby="stepErr-${a}-${f}" />
        <button class="stepper-btn" data-action="${a}" data-field="${f}" data-dir="1" data-step="${st}" data-min="${mn}" aria-label="הוספה: ${esc(label)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        </button>
      </div>
      <span class="field-error stepper-error" id="stepErr-${a}-${f}" role="status" hidden></span>
    </div>`;
}


function renderHistoryListArea() {
  const area = document.getElementById("historyListArea");
  if (!area) return;
  const q = historySearch.trim().toLowerCase();
  const active = activeExercises().filter((m) => m.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  if (activeExercises().length === 0) {
    // BL-82: the empty state is a drawing (the barbell), not a 16px icon. Composed above the sink.
    const progressEmptyArt = ICONS.dumbbell;
    const progressEmptyHtml = `<div class="flex col items-center" style="padding:40px 0; gap:8px;">${progressEmptyArt}<span style="color:var(--color-text-muted); font-size:13px;">רשמו סט כדי להתחיל לראות התקדמות</span></div>`;
    area.innerHTML = progressEmptyHtml;
    return;
  }
  if (active.length === 0) {
    const noneHtml = `<div style="color:var(--color-text-muted); text-align:center; padding:20px 0; font-size:13px;">לא נמצא תרגיל התואם ל-"${bidiText(historySearch)}"</div>`;
    area.innerHTML = noneHtml;
    return;
  }
  // No exercise auto-expands - reported directly: the first exercise's
  // full chart used to render open before any tap, which also meant it
  // was the FIRST thing on the page even when the member wanted a
  // completely different exercise's history. Every row starts collapsed;
  // only the one actually tapped (historyId === m.id, same as every
  // other row below) ever shows renderDetailCard's chart/RM table.
  // Built once for the whole list, not three times per row - see
  // entriesByExercise()'s own comment for the arithmetic.
  const byExercise = entriesByExercise();
  // BL-104: a lift opens its own page (S4 "pageLift") in place of the list.
  const open = historyId ? active.find((m) => m.id === historyId) : null;
  const pageHtml = open ? renderLiftPage(open, byExercise) : "";
  // BL-127: on a wide screen the list stays, the open lift marked, and its page opens beside it.
  const side = open && isDesktopLayout() ? document.getElementById("liftPageArea") : null;
  const listHtml = open && !side ? "" : `<p class="records-note">המספר בצד: ${EST_LABEL}, לפי הסט הכי טוב. העלייה נמדדת מהרישום הראשון.</p><div class="rows records">${active.map((m) => renderRecordRow(m, byExercise, !!open && m.id === open.id)).join("")}</div>`;
  if (side) side.innerHTML = pageHtml;
  area.innerHTML = open && !side ? pageHtml : listHtml;
}

// ---- יומן › שיאים (BL-104, brand/s4 records.png, from S2) --------------------------------------
// One row per lift: its best set, a sparkline of the estimated 1RM (time left to right, oldest
// left, so a gain rises), the best estimate, and the gain since the first entry in the sage ink
// ("ראשון" when there is one entry). A tap opens the lift's page.
const JOURNAL_CHEV = '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
function liftEstimates(list) {
  return list.filter((e) => e.type !== "duration").slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.ts || 0) - (b.ts || 0)))
    .map((e) => ({ e, v: Number(e.est1RM) || estimate1RM(e.weight, e.reps) || 0 }));
}
function sparkSvg(vals) {
  const W = 72, H = 28, mn = Math.min(...vals), mx = Math.max(...vals);
  if (vals.length === 1) return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><circle cx="${W / 2}" cy="${H / 2}" r="3.5"/></svg>`;
  const pts = vals.map((v, i) => `${(2 + i * (W - 4) / (vals.length - 1)).toFixed(1)},${(H - 3 - (v - mn) / ((mx - mn) || 1) * (H - 6)).toFixed(1)}`);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="M${pts.join("L")}"/></svg>`;
}
function liftGain(list) {
  const ests = liftEstimates(list);
  if (!ests.length) return null;
  const first = ests[0].v, best = Math.max(...ests.map((x) => x.v));
  return { ests, first, best, pct: first > 0 ? (best / first - 1) * 100 : 0, firstDate: ests[0].e.date };
}
function renderRecordRow(m, byExercise, current) {
  const cur = current ? ' aria-current="true"' : "";
  const list = byExercise && byExercise.get ? (byExercise.get(m.id) || entriesFor(m.id)) : entriesFor(m.id);
  const g = liftGain(list);
  if (!g) {
    const hold = bestDurationFor(m.id, undefined, byExercise);
    return `<button class="li" data-action="select-history" data-id="${esc(m.id)}"${cur}><span class="grow"><span class="t"><bdi>${esc(m.name)}</bdi></span><span class="s">הכי טוב: ${hold ? `<span class="num">${esc(formatDuration(hold))}</span>` : "—"}</span></span>${JOURNAL_CHEV}</button>`;
  }
  const top = bestLiftedSetFor(m.id, undefined, byExercise);
  const one = g.ests.length === 1;
  const gainHtml = one ? "ראשון" : g.pct > 0.05 ? `<span class="num">${esc(gainPctText(g.pct))}</span>` : "ללא שינוי";
  // Read aloud after the visible words (label in name): the estimate and the gain in full.
  const est = bestEst1RM(m.id, undefined, byExercise);
  // BL-120: the same rounding as the number on screen, and no leading ". ".
  const said = `${EST_SHORT} ${estKgText(est > 0 ? est : g.best)} ק״ג${one ? ", רישום ראשון" : g.pct > 0.05 ? `, עלייה של ${Math.round(g.pct)}% מהרישום הראשון` : ""}`;
  return `<button class="li" data-action="select-history" data-id="${esc(m.id)}"${cur}>
    <span class="grow"><span class="t"><bdi>${esc(m.name)}</bdi></span><span class="s">הכי טוב: ${top ? `<span class="mono">${bidiUnit(setText(top))}</span>` : "—"}</span></span>
    ${sparkSvg(g.ests.map((x) => x.v))}<span class="end" aria-hidden="true"><span class="num">${esc(estKgText(g.best))}</span><small>${gainHtml}</small></span><span class="sr-only">${esc(said)}</span>${JOURNAL_CHEV}</button>`;
}
// The lift's page (S4 "pageLift"): the best estimate with the gain since the first entry, the
// lift's chart and records (renderDetailCard), every set newest first, and "רישום היום".
// A progress chart plots progress over TIME (day to day), not every set —
// several sets logged in one session are reps of the same workout, not
// separate data points, and plotting one per set put multiple points on
// the exact same date (reported directly, screenshots showing "10.09"
// three times on one chart). Standard practice in every fitness tracker
// that does this well (Strong, Hevy, ...): one point per day, the best
// set of that day. Collapses `entries` to at most one per distinct date,
// keeping whichever entry scores highest under `valueOf` — the trend/PR
// math downstream already only cares about one number per day, so this
// is the one place that needs to change, not renderChart or the RM table
// (bestEst1RM/repRecordFor already take a global max across all sets
// regardless of day, which was never the part that was wrong).
function bestPerDay(entries, valueOf) {
  const byDate = new Map();
  for (const e of entries) {
    const current = byDate.get(e.date);
    if (!current || valueOf(e) > valueOf(current)) byDate.set(e.date, e);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// BL-120: the estimate in plain Hebrew, one label for the list, the page and the screen reader, and
// one rounding rule for its number everywhere (halfKg: to the nearest half kilo).
const EST_LABEL = "מקסימום משוער לחזרה אחת";
const EST_SHORT = "מקסימום משוער";
function estKgText(v) { return halfKg(v); }
// BL-107: one rounding rule for a lift's gain, the records list and the lift page alike: whole percent.
function gainPctText(pct) { return `+${Math.round(pct)}%`; }
// BL-107 (S4 "pageLift" chart): one calm line with its area, a dot per training day, the best day
// ringed, and the first and last dates level under it, time left to right. Nothing on every point.
function renderLiftChart(points, unit) {
  const n = points.length;
  if (!n) return "";
  const label0 = `גרף: ${n === 1 ? "נתון יחיד" : `${n} ימי אימון`}, ${points.map((p) => `${p.date}: ${p.v} ${unit}`).join(", ")}`;
  // Under three days there is no line to read: the same compact readout as every chart here.
  if (n < CHART_MIN_TREND_POINTS) return renderCompactChart(points.map((p) => ({ dateLabel: p.date, est1RM: p.v, isPR: false })), label0);
  const W = 320, H = 170, P = 18, B = 24;
  const vals = points.map((p) => p.v), mn = Math.min(...vals), mx = Math.max(...vals), span = (mx - mn) || 1;
  const x = (i) => P + i * (W - 2 * P) / (n - 1);
  const y = (v) => P + (1 - (v - mn) / span) * (H - P - B - 6);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${x(0).toFixed(1)},${H - B} ${line} ${x(n - 1).toFixed(1)},${H - B}`;
  const bestI = vals.indexOf(mx);
  const dots = points.map((p, i) => `<circle class="lift-chart__pt${i === bestI ? " is-best" : ""}" cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${i === bestI ? 5.5 : 3.5}"/>`).join("");
  const label = `גרף: ${n} ימי אימון, מ-${points[0].date} (${points[0].v} ${unit}) עד ${points[n - 1].date} (${points[n - 1].v} ${unit}), הכי גבוה ${mx} ${unit}`;
  return `<svg class="lift-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    <polygon class="lift-chart__ar" points="${area}"/><polyline class="lift-chart__ln" points="${line}"/>${dots}
    <text direction="ltr" x="${P}" y="${H - 6}" text-anchor="start">${esc(points[0].date)}</text><text direction="ltr" x="${W - P}" y="${H - 6}" text-anchor="end">${esc(points[n - 1].date)}</text></svg>
    <p class="lift-chart__note">כל נקודה היא יום אימון. משמאל לימין: מהישן לחדש.</p>`;
}
// The rep maxes as one row of small cards that wraps (320 px, 200% text): only the counts on file.
function renderRepMaxRow(m) {
  const cells = STANDARD_REPS.map((r) => ({ r, rec: repRecordFor(m.id, r) })).filter((c) => c.rec);
  if (!cells.length) return "";
  // BL-120: "5 חזרות", not "5RM".
  return `<p class="day-h">הכי כבד לפי מספר חזרות</p><ul class="rm-row">${cells.map((c) => `<li class="rm"><small>${c.r === 1 ? "חזרה אחת" : `${c.r} חזרות`}</small><b class="num">${bidiUnit(`${kgText(c.rec)} ק״ג`)}</b></li>`).join("")}</ul>`;
}
function renderLiftPage(m, byExercise) {
  const list = entriesFor(m.id);
  const g = liftGain(list);
  const back = `<div class="phead"><button type="button" class="icon-round" data-action="select-history" data-id="${esc(m.id)}" aria-label="חזרה לשיאים">${HOME_ICONS.back}</button><h2 class="phead__title"><bdi>${esc(m.name)}</bdi></h2></div>`;
  let summary = "";
  let lead = "";
  if (g) {
    const days = bestPerDay(list.filter((e) => e.type !== "duration"), (e) => e.est1RM).map((e) => ({ date: fmtDate(e.date), v: estKgText(Number(e.est1RM) || estimate1RM(e.weight, e.reps)) }));
    // BL-120: lead with what was lifted: the heaviest set, then the best per rep count, then the estimate.
    const top = bestLiftedSetFor(m.id);
    lead = top ? `<div class="card lift-top" data-lift-top="1"><p class="eyebrow">הסט הכבד ביותר</p><p class="lift-top__big mono">${bidiUnit(setText(top))}</p><p class="lift-card__since">${esc(fmtDate(top.date))}</p></div>` : "";
    summary = `<div class="card lift-card"><p class="eyebrow">${EST_LABEL}</p><p class="lift-card__big mono">${bidiUnit(`${estKgText(g.best)} ק״ג`)}</p>
    <p class="lift-card__since">${g.ests.length > 1 && g.pct > 0.05 ? `<span class="tag"><span class="num">${esc(gainPctText(g.pct))}</span></span> ` : ""}מאז ${esc(fmtDate(g.firstDate))}</p>${renderLiftChart(days.map((d) => ({ date: d.date, v: Number(d.v) })), "ק״ג")}</div>`;
  } else {
    const holds = bestPerDay(list.filter((e) => e.type === "duration"), (e) => e.durationSeconds).map((e) => ({ date: fmtDate(e.date), v: e.durationSeconds }));
    const best = bestDurationFor(m.id);
    if (best) summary = `<div class="card lift-card"><p class="eyebrow">ההחזקה הכי ארוכה</p><p class="lift-card__big mono">${bidiUnit(formatDuration(best))}</p>${renderLiftChart(holds, "שניות")}</div>`;
  }
  const sets = list.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.ts || 0) - (a.ts || 0)));
  // BL-115: "שיא" only on a set that beat the best before it (the same rule as the day rows), not on
  // every early set that was trivially the best so far.
  const celebratableIds = celebratablePrEntryIds();
  const rows = sets.map((e) => `<button class="row" data-action="edit-entry" data-id="${esc(e.id)}"><span class="row__main"><b><span class="num">${bidiUnit(setText(e))}</span>${isFlameworthyEntry(e, celebratableIds) ? ' <span class="tag">שיא</span>' : ""}</b><span><span class="num">${esc(fmtDate(e.date))}</span>${e.type !== "duration" && e.weight > 0 ? ` · ${EST_SHORT} <span class="num">${esc(estKgText(Number(e.est1RM) || estimate1RM(e.weight, e.reps)))}</span>` : ""}</span></span><span class="chev" aria-hidden="true">${ICONS.chevronsLeft}</span></button>`).join("");
  return `<div class="lift-page" data-lift-page="${esc(m.id)}">${back}${lead}${renderRepMaxRow(m)}${summary}
    <p class="day-h">כל הסטים</p><div class="rows">${rows}</div>
    <button type="button" class="secondary-btn lift-page__log" data-action="home-ex" data-id="${esc(m.id)}">רישום <bdi>${esc(m.name)}</bdi> היום</button></div>`;
}
// The יומן header (BL-104, from S2): the big avatar on its tint (a tap opens Me), the name, how
// many circles and how many training days. The h1 keeps each screen's id.
function renderJournalHeader(h1Id) {
  const name = shownMemberName() || "היומן שלי";
  const emoji = typeof window.communityProfileEmoji === "function" ? window.communityProfileEmoji() : "";
  const face = emoji || (shownMemberName() ? shownMemberName().trim().charAt(0) : "") || "🙂";
  const circles = typeof window.communityCircleIds === "function" ? window.communityCircleIds().length : 0;
  const days = new Set(entries.map((e) => e.date).concat(wodEntries.map((w) => w.date))).size;
  // BL-112: by state: no account (the log lives on this phone), signed in with no circle, in circles.
  const signedIn = typeof window.isCommunitySignedIn === "function" && window.isCommunitySignedIn();
  const where = !signedIn ? "ביומן במכשיר הזה" : circles === 0 ? "עוד בלי מעגל" : circles === 1 ? "במעגל אחד" : `ב-<span class="num">${circles}</span> מעגלים`;
  return `<header class="journal-head"><button type="button" class="journal-head__av" data-action="switch-tab" data-tab="me" aria-label="אני: הפרופיל וההגדרות"><span class="av av--lg">${esc(face)}</span></button>
    <div class="journal-head__text"><h1 id="${h1Id}" class="journal-head__name">${bidiText(name)}</h1><p class="journal-head__sub">${where} · <span class="num">${days}</span> ${days === 1 ? "אימון" : "אימונים"}</p></div></header>`;
}

// ---------- Calendar tab ----------
const MONTH_NAMES = ["ינואר","פברואר","מרץ","אפריל","מאי","יוני","יולי","אוגוסט","ספטמבר","אוקטובר","נובמבר","דצמבר"];

function isoDate(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// Whether any strength set or WOD attempt was logged on a given date —
// shared by the calendar's day dots and the header streak indicator so the
// two never define "counts as a trained day" differently.
function hasAnyEntryOn(iso, index) {
  if (index) return index.ent.has(iso) || index.wod.has(iso);
  return entries.some((e) => e.date === iso) || wodEntries.some((e) => e.date === iso);
}
// THE CALENDAR ASKED THE SAME QUESTION THIRTY-ONE TIMES.
//
// renderCalendarGrid() ran entries.filter(), wodEntries.filter() AND
// hasAnyEntryOn() - itself two more scans - once per day cell. Drawing one
// month was therefore ~124 full passes over both arrays, and it redraws on
// every month change and every day tap. computeCurrentStreak() was worse in
// a quieter way: it walks backward a day at a time calling hasAnyEntryOn(),
// so a 100-day streak cost 200 scans to display one number in the header.
//
// Same rule as entriesByExercise(): built per render, never cached, so there
// is no invalidation to get wrong. A Map lookup replaces a scan, and the one
// pass that builds it is cheaper than the two the old code did for a SINGLE
// day.
function buildDayIndex() {
  const ent = new Map();
  const wod = new Map();
  for (const e of entries) {
    let list = ent.get(e.date);
    if (!list) ent.set(e.date, (list = []));
    list.push(e);
  }
  for (const e of wodEntries) {
    let list = wod.get(e.date);
    if (!list) wod.set(e.date, (list = []));
    list.push(e);
  }
  return { ent, wod };
}
// No daily streak (docs/circles/decisions.md, "Targets and metrics": count weeks
// the target was met, no daily streaks; audit M3, 2026-11). The nav card shows
// weeks on target this year instead, from the same count Home uses.
function weeksMetEver() {
  // BL-106: the one count of weeks met, lifetime, never reset (src/progress.js weeksMetEver).
  const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
  return BoxLogProgress.weeksMetEver(days, weeklyTargetForRing(), todayISO());
}
// COMM-341. Training days / total sets / PR days for the month currently
// shown - a real feature (a monthly summary), not just decoration, so it
// lives next to renderCalendarGrid() and is recomputed on every month nav
// the grid itself already handles. "Total sets" counts strength entries
// only (one row in `entries` is one logged set); a WOD session is a
// different unit of work and isn't folded into that count. "PR days"
// counts a day once even if it carried multiple PRs.
function computeCalendarMonthStats(year, month) {
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
  const monthEntries = entries.filter((e) => e.date.startsWith(prefix));
  const monthWods = wodEntries.filter((e) => e.date.startsWith(prefix));
  const trainingDays = new Set([...monthEntries, ...monthWods].map((e) => e.date)).size;
  // Live bug hunt (2026-09-11): gate the strength half through
  // isFlameworthyEntry() - see its own comment. wodEntries.isPR is untouched
  // here, out of this bug's scope.
  const celebratableIds = celebratablePrEntryIds();
  const prDays = new Set([
    ...monthEntries.filter((e) => isFlameworthyEntry(e, celebratableIds)),
    ...monthWods.filter((e) => e.isPR),
  ].map((e) => e.date)).size;
  return { trainingDays, totalSets: monthEntries.length, prDays };
}
function renderCalendarGrid() {
  const grid = document.getElementById("calGrid");
  const label = document.getElementById("calMonthLabel");
  if (!grid || !label) return;
  label.textContent = `${MONTH_NAMES[calMonth]} ${calYear}`;
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const firstWeekday = new Date(calYear, calMonth, 1).getDay();
  const today = todayISO();
  // Live bug hunt (2026-09-11): see isFlameworthyEntry()'s comment - computed
  // once per grid render, not per day, since celebratablePrEntryIds() walks
  // every entry on file.
  const celebratableIds = celebratablePrEntryIds();
  // Same reasoning as celebratableIds directly above: once per grid, not
  // once per day. See buildDayIndex().
  const dayIndex = buildDayIndex();
  let cells = "";
  for (let i = 0; i < firstWeekday; i++) cells += `<div class="cal-cell empty"></div>`;
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = isoDate(calYear, calMonth, d);
    const dayEntries = dayIndex.ent.get(iso) || [];
    const dayWods = dayIndex.wod.get(iso) || [];
    const hasData = hasAnyEntryOn(iso, dayIndex);
    const hasPR = dayEntries.some((e) => isFlameworthyEntry(e, celebratableIds)) || dayWods.some((e) => e.isPR);
    const cls = ["cal-cell"];
    if (iso === today) cls.push("today");
    if (iso === calSelectedDate) cls.push("selected");
    if (hasData) cls.push("is-on"); // BL-104: a training day is a filled cobalt square (S4)
    // BL-107: a rest day the member marked is an outlined square (S4 legend אימון / מנוחה).
    const rest = !hasData && typeof window.boxlogIsRestDay === "function" && window.boxlogIsRestDay(iso);
    if (rest) cls.push("is-rest");
    const dayAria = `${d}${hasData ? (hasPR ? ", אימון עם שיא" : ", אימון") : rest ? ", מנוחה" : ""}`;
    cells += `<button class="${cls.join(" ")}" data-action="cal-select-day" data-date="${esc(iso)}" aria-label="${esc(dayAria)}" aria-pressed="${iso === calSelectedDate}" ${iso === today ? 'aria-current="date"' : ""}>
      <span class="cal-daynum" aria-hidden="true">${d}</span>
      ${hasData ? `<div class="cal-dot ${hasPR ? "pr" : ""}" aria-hidden="true"></div>` : ""}
    </button>`;
  }
  grid.innerHTML = cells;
  const countEl = document.getElementById("calMonthCount");
  if (countEl) {
    const n = computeCalendarMonthStats(calYear, calMonth).trainingDays;
    countEl.textContent = n ? (n === 1 ? "יום אימון אחד" : `${n} ימי אימון`) : "";
  }
  // BL-75: a month that is over and has a workout opens its recap from here.
  const recapEl = document.getElementById("calRecapLink");
  if (recapEl) {
    const shown = `${calYear}-${String(calMonth + 1).padStart(2, "0")}`;
    const over = shown < todayISO().slice(0, 7) && computeCalendarMonthStats(calYear, calMonth).trainingDays > 0;
    recapEl.innerHTML = over ? `<button type="button" class="link-btn" data-action="open-recap" data-month="${esc(shown)}">${esc("הסיכום של " + MONTH_NAMES[calMonth])}</button>` : "";
  }
  renderCalDetail();
}

// Partitions same-day entries into ladder groups (rows sharing a groupId)
// and singletons (an ordinary set, or a ladder row from an older backup
// with no groupId). Groups keep the incoming (most-recent-first) order;
// rounds within a group are oldest-first, i.e. the order they were logged.
function groupDayEntries(list) {
  const seen = new Set();
  const groups = [];
  for (const e of list) {
    const key = e.groupId || e.id;
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push(e.groupId
      ? list.filter((x) => x.groupId === e.groupId).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0))
      : [e]);
  }
  return groups;
}
// One free-text note per calendar date (how the whole session felt) —
// distinct from the per-WOD-entry scaling notes on wodEntries records.
// Keyed straight into the existing settings key-value store, same as every
// other small per-device flag; a note per day for years of use is trivial
// volume for it.
let calNoteDate = null; // which date calNoteText currently reflects
let calNoteText = "";
let calNoteLoading = false;
async function loadSessionNoteFor(date) {
  if (calNoteDate === date || calNoteLoading) return;
  calNoteLoading = true;
  try {
    const v = await dbGetSetting(`sessionNote:${date}`);
    calNoteText = typeof v === "string" ? v : "";
  } catch (e) { calNoteText = ""; }
  calNoteDate = date;
  calNoteLoading = false;
  if (tab === "calendar" && calSelectedDate === date) renderCalDetail();
  // BL-122: the one-line note on the logging card reads the same day's note.
  else {
    // The one-line note: fill the field in place, without drawing the screen again, unless the member
    // already started typing in it. A note with line breaks redraws (it becomes a link) when not in use.
    const line = document.querySelector(`[data-session-note="${date}"]`);
    if (line && /\n/.test(calNoteText) && document.activeElement !== line) render();
    else if (line && !line.value) line.value = calNoteText;
  }
}
async function saveSessionNote(date, text) {
  // Live bug hunt (2026-09-11): this field is a genuinely multi-line
  // textarea (rows="3", "הרגשה, אנרגיה, מה עבד ומה פחות..."), but cleanStr()
  // deletes \n/\r outright - confirmed live, a 3-line reflection was saved
  // with its line breaks silently stripped and the sentences fused together
  // word-to-word, with no warning shown. cleanMultilineStr() is the same
  // cleaner minus that one behavior, for fields where a line break is real
  // content, not something to discard.
  const cleaned = cleanMultilineStr(text, LIMITS.notesLen);
  calNoteText = cleaned;
  calNoteDate = date;
  try {
    await dbSetSetting(`sessionNote:${date}`, cleaned);
    setImportMessage("ההערה נשמרה");
  } catch (e) { noteStorageError(e); }
  render();
}
// Factored out of renderCalDetail (Direction 06) so the Add tab can show
// TODAY's actual logged sets - numbered, per-set edit/delete - the way the
// approved mockup's "סיכום האימון" card does, instead of a one-line "אחרון:
// X, Y סטים נרשמו" summary that made a member tap out to the calendar just
// to see what they had already done. Single implementation: the calendar's
// own day-detail and the log screen's today's-sets card must never drift
// into two different renderings of the identical underlying data.
function renderDayEntriesListHtml(dayEntries, dayWods) {
  if (dayEntries.length === 0 && dayWods.length === 0) return `<div class="empty">לא נרשם דבר ביום הזה.</div>`;
  // Live bug hunt (2026-09-11): see isFlameworthyEntry()'s comment.
  const celebratableIds = celebratablePrEntryIds();
  const tag = '<span class="tag">שיא</span>';
  const nameOf = (id) => (movementById(id) ? movementById(id).name : "?");
  // BL-107 (S4 journal days): one card of rows per day; a row opens the edit sheet. A ladder or a
  // superset is one row per round, under its name, so every rung stays individually correctable.
  const rows = groupDayEntries(dayEntries).map((group) => {
    if (group.length === 1) {
      const e = group[0];
      return `<button type="button" class="row cal-entry-row" data-action="edit-entry" data-id="${esc(e.id)}"><span class="row__main"><b><bdi>${esc(nameOf(e.exerciseId))}</bdi>${isFlameworthyEntry(e, celebratableIds) ? ` ${tag}` : ""}</b><span class="num">${bidiUnit(setText(e))}</span></span><span class="chev" aria-hidden="true">${ICONS.chevronsLeft}</span></button>`;
    }
    const exerciseIds = [...new Set(group.map((e) => e.exerciseId))];
    const isSuperset = exerciseIds.length > 1;
    const blockTag = group[0].blockLabel ? ` · בלוק ${esc(group[0].blockLabel)}` : "";
    return `<div class="row row--group"><span class="row__main"><b>${bidiText(exerciseIds.map(nameOf).join(" + "))}</b><span>${isSuperset ? "סופרסט" : "סולם"} · ${group.length} סטים${blockTag}</span></span></div>`
      + group.map((e, i) => `<button type="button" class="row row--round" data-action="edit-entry" data-id="${esc(e.id)}" aria-label="${esc(`עריכת סט ${i + 1}: ${ladderRoundSummary(e, isSuperset)}`)}"><span class="row__main"><span class="num">${bidiUnit(`${i + 1}. ${ladderRoundSummary(e, isSuperset)}`)}</span>${isFlameworthyEntry(e, celebratableIds) ? ` ${tag}` : ""}</span><span class="chev" aria-hidden="true">${ICONS.chevronsLeft}</span></button>`).join("");
  }).join("");
  const wods = dayWods.map((e) => {
    const w = wodById(e.wodId);
    return `<button type="button" class="row" data-action="edit-wod-entry" data-id="${esc(e.id)}"><span class="row__main"><b><bdi>${esc(w ? w.name : "?")}</bdi>${e.isPR ? ` ${tag}` : ""}</b><span><span class="num">${bidiUnit(formatWodEntry(e))}</span> · ${wodEffortLabel(e.rx)}${e.partnerTag ? ` · ${bidiText(e.partnerTag)}` : ""}</span>${e.notes ? `<span class="row__note">${bidiText(e.notes)}</span>` : ""}</span><span class="chev" aria-hidden="true">${ICONS.chevronsLeft}</span></button>`;
  }).join("");
  return `<div class="rows log-list">${rows}${wods}</div>`;
}

// BL-107 (S4 journal days): under the calendar card, the month's training days, newest first, each
// as a heading ("יום שני · 07.12") and a card of rows. The selected day comes first, with its note.
function calDayHeading(iso) {
  const d = new Date(iso + "T12:00:00");
  return `${d.toLocaleDateString("he-IL", { weekday: "long" })} · ${fmtDate(iso)}`;
}
function renderCalDetail() {
  const el = document.getElementById("calDetail");
  if (!el) return;
  if (calNoteDate !== calSelectedDate) loadSessionNoteFor(calSelectedDate);
  const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-`;
  const byDate = (d) => [entries.filter((e) => e.date === d).sort((a, b) => (b.ts || 0) - (a.ts || 0)), wodEntries.filter((e) => e.date === d).sort((a, b) => (b.ts || 0) - (a.ts || 0))];
  const days = [...new Set([...entries, ...wodEntries].filter((e) => e.date.startsWith(monthPrefix)).map((e) => e.date))].sort().reverse();
  const sel = calSelectedDate;
  const [selE, selW] = byDate(sel);
  const selHas = selE.length + selW.length > 0;
  const note = calNoteDate === sel ? calNoteText : "";
  const noteHtml = `<details class="day-note"${note ? " open" : ""}><summary>הערה ליום</summary>
      <textarea id="sessionNoteInput" class="text-input" dir="auto" maxlength="${LIMITS.notesLen}" rows="3" placeholder="הרגשה, אנרגיה, מה עבד" aria-label="הערה ליום">${esc(note)}</textarea>
      <button type="button" data-action="save-session-note" data-date="${esc(sel)}" class="chip-btn secondary">שמירת ההערה</button></details>`;
  const selBlock = `<section class="cal-day is-selected" aria-label="${esc(calDayHeading(sel))}"><h2 class="day-h">${esc(calDayHeading(sel))}</h2>
      ${selHas ? renderDayEntriesListHtml(selE, selW) : `<div class="empty">ביום הזה לא נרשם אימון.</div>`}${noteHtml}</section>`;
  const rest = days.filter((d) => d !== sel).map((d) => {
    const [de, dw] = byDate(d);
    return `<section class="cal-day" aria-label="${esc(calDayHeading(d))}"><h2 class="day-h">${esc(calDayHeading(d))}</h2>${renderDayEntriesListHtml(de, dw)}</section>`;
  }).join("");
  el.innerHTML = selBlock + rest;
}

function renderCalendarTab() {
  // BL-107 (S4 journal days): the calendar on a card (month, training-day count, אימון / מנוחה legend),
  // then the days. The month's numbers, the category panel and the list toggle are gone (ia.md).
  return `
    <section class="scene-page ${PAGE_SCENES.calendar.className}" aria-labelledby="pageTitle-calendar">
      ${renderJournalHeader("pageTitle-calendar")}
      <div class="scene-sheet">

    <div class="dk-split dk-split--calendar"><div class="dk-col dk-col--a">
    <div class="cal-panel card" data-calendar-view="grid">
      <div class="cal-header">
        <button class="cal-nav-btn" data-action="cal-prev" aria-label="חודש קודם">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>
        </button>
        <span class="cal-month"><span class="cal-month-label" id="calMonthLabel"></span><span class="cal-month-count" id="calMonthCount"></span></span>
        <button class="cal-nav-btn" data-action="cal-next" aria-label="חודש הבא">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
        </button>
      </div>
      <div class="cal-weekdays">${["א","ב","ג","ד","ה","ו","ש"].map((d) => `<div class="cal-weekday">${d}</div>`).join("")}</div>
      <div class="cal-grid" id="calGrid"></div>
      <div class="cal-legend">
        <span class="cal-legend-item"><span class="cal-key cal-key--on" aria-hidden="true"></span>אימון</span>
        <span class="cal-legend-item"><span class="cal-key cal-key--rest" aria-hidden="true"></span>מנוחה</span>
      </div>
      <div id="calRecapLink" class="cal-recap-link"></div>
    </div>
    </div><div class="dk-col dk-col--b"><div id="calDetail" role="region" aria-label="הימים בחודש"></div></div></div>
      </div>
    </section>
  `;
}
function renderBodyweightArea() {
  const el = document.getElementById("bodyweightArea");
  if (!el) return;
  const sorted = bodyweightEntries.slice().sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts);
  const last = bodyweightEntries.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
  const chartData = sorted.map((e) => ({ dateLabel: fmtDate(e.date), est1RM: e.weight, isPR: false }));
  const header = `
    <h2 class="section-label">משקל גוף</h2>
    <button class="exercise-row ${bodyweightExpanded ? "active" : ""}" data-action="toggle-bodyweight" style="${bodyweightExpanded ? "margin-bottom:0; border-bottom-left-radius:0; border-bottom-right-radius:0;" : ""}">
      <div class="flex items-center gap-8">
        <span style="display:inline-flex; transition:transform .2s; transform:rotate(${bodyweightExpanded ? "90deg" : "180deg"});">${ICONS.chevron}</span>
        <span style="font-weight:700; font-size:14px;">משקל גוף</span>
      </div>
      ${last ? `<span class="mono" style="color:var(--color-accent); font-weight:700; font-size:14px;">${bidiUnit(`${last.weight} ק״ג`)}</span>` : `<span style="color:var(--color-text-muted); font-size:12px;">אין עדיין מדידות</span>`}
    </button>`;
  const detail = bodyweightExpanded ? `
    <div class="chart-card" style="margin-top:-4px; border-top-left-radius:0; border-top-right-radius:0; border-top:none;">
      ${last ? `<div style="color:var(--color-text-muted); font-size:12px; margin-bottom:${chartData.length ? "12px" : "0"};">עודכן לאחרונה: ${fmtDate(last.date)}</div>` : ""}
      ${chartData.length ? renderChart(chartData) : ""}
      <div class="steppers" style="margin-top:14px; margin-bottom:0;">
        ${renderStepper("bwWeight", "משקל (ק״ג)", bwWeight, 0.5, 0, "bw-step")}
      </div>
      <button data-action="save-bw" class="save-btn" style="max-width:none; margin-top:14px;"${bwWeight > 0 ? "" : " disabled"}>רישום משקל גוף להיום</button>
    </div>
    <div style="height:8px;"></div>` : "";
  el.innerHTML = header + detail;
}

function renderMeasureArea() {
  const el = document.getElementById("measureArea");
  if (!el) return;
  const types = measureTypesSorted();

  // Adding a new measurement TYPE is rare (roughly once per type, ever);
  // logging today's value into a type you already track is what happens
  // every visit. The add control used to render first with CTA styling,
  // outranking the actual measurements below it - now it's a plain row
  // after the real data, same weight as everything else on screen.
  const addRow = measureAddOpen
    ? `<div style="border:1px solid var(--color-accent); border-radius:12px; padding:10px 12px; margin-top:${types.length ? "8px" : "0"};">
         <input id="measureTypeInput" class="text-input" dir="auto" maxlength="80" autocomplete="off" placeholder="לדוגמה: היקף מותן" aria-label="שם מדד חדש" style="margin-bottom:8px;" />
         <div class="flex gap-8">
           <button data-action="confirm-add-measure-type" class="save-btn" style="max-width:none; flex:1;">הוספה</button>
           <button data-action="cancel-add-measure-type" style="color:var(--color-text-muted); font-size:13px; padding:0 10px;">ביטול</button>
         </div>
       </div>`
    : `<button class="link-btn link-btn--tap" data-action="open-add-measure-type" style="margin-top:${types.length ? "8px" : "0"};">+ הוספת מדד חדש</button>`;

  const rows = types.map((t) => {
    const expanded = measureExpandedId === t.id;
    const last = latestMeasurement(t.id);
    const header = `
      <button class="exercise-row ${expanded ? "active" : ""}" data-action="toggle-measure-type" data-id="${esc(t.id)}" style="${expanded ? "margin-bottom:0; border-bottom-left-radius:0; border-bottom-right-radius:0;" : ""}">
        <div class="flex items-center gap-8">
          <span style="display:inline-flex; transition:transform .2s; transform:rotate(${expanded ? "90deg" : "180deg"});">${ICONS.chevron}</span>
          <span style="font-weight:700; font-size:14px;">${bidiText(t.name)}</span>
        </div>
        ${last ? `<span class="mono" style="color:var(--color-accent); font-weight:700; font-size:14px;">${bidiUnit(`${last.value} ס״מ`)}</span>` : `<span style="color:var(--color-text-muted); font-size:12px;">אין עדיין מדידות</span>`}
      </button>`;
    if (!expanded) return header;

    if (typeof measureValues[t.id] !== "number") measureValues[t.id] = last ? last.value : 0;
    const sorted = measureEntriesFor(t.id).slice().sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts);
    const chartData = sorted.map((e) => ({ dateLabel: fmtDate(e.date), est1RM: e.value, isPR: false }));
    const recent = measureEntriesFor(t.id).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 8);
    const detail = `
      <div class="chart-card" style="margin-top:-4px; border-top-left-radius:0; border-top-right-radius:0; border-top:none;">
        <div class="flex items-center justify-between" style="margin-bottom:${chartData.length ? "12px" : "0"};">
          ${last ? `<span style="color:var(--color-text-muted); font-size:12px;">עודכן לאחרונה: ${fmtDate(last.date)}</span>` : `<span style="color:var(--color-text-muted); font-size:12px;">אין עדיין מדידות</span>`}
          <button data-action="delete-measure-type" data-id="${esc(t.id)}" aria-label="מחיקת מדד" class="icon-btn-sm">${ICONS.trash}</button>
        </div>
        ${chartData.length ? renderChart(chartData) : ""}
        <div class="steppers" style="margin-top:14px; margin-bottom:0;">
          ${renderStepper(t.id, 'ס״מ', measureValues[t.id], 0.5, 0, "measure-step")}
        </div>
        <button data-action="save-measurement" data-id="${esc(t.id)}" class="save-btn" style="max-width:none; margin-top:14px;"${measureValues[t.id] > 0 ? "" : " disabled"}>רישום מדידה להיום</button>
        ${recent.length ? `
        <div class="log-list" style="margin-top:14px;">
          ${recent.map((e) => `
            <div class="log-row">
              <span style="color:var(--color-text-muted); font-size:12px;">${fmtDate(e.date)}</span>
              <div class="flex items-center gap-10">
                <span class="mono" style="font-size:13px;">${bidiUnit(`${e.value} ס״מ`)}</span>
                <button data-action="delete-measurement-entry" data-id="${esc(e.id)}" aria-label="מחיקת מדידה" class="icon-btn-sm">${ICONS.trash}</button>
              </div>
            </div>`).join("")}
        </div>` : ""}
      </div>
      <div style="height:8px;"></div>`;
    return header + detail;
  }).join("");

  // BL-107: with nothing tracked yet the heading stays away; only the add link shows.
  el.innerHTML = `
    ${types.length || measureAddOpen ? `<h2 class="section-label" style="margin-top:4px;">מדדי גוף</h2>` : ""}
    ${rows}
    ${addRow}
  `;
  if (measureAddOpen) {
    const input = document.getElementById("measureTypeInput");
    if (input) {
      setTimeout(() => input.focus(), 50);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); addMeasureType(e.target.value); }
      });
    }
  }
}

// ---------- Benchmark tracking (club_features.benchmarks) ----------
//
// WHAT THIS IS. A fixed list of the classic named workouts, each one showing
// every attempt over time, the best result, and the same progress chart the
// rest of this screen draws. Plus a reminder when a benchmark has not been
// retested for BENCHMARK_RETEST_DAYS.
//
// NO LIFTS. This section used to append a row per lift the member had a 1RM
// estimate for. The all-time records list directly above it already has one
// card per lift, with its sets, its estimated 1RM and the same per-day chart,
// so once benchmarks moved below the exercises every lift appeared twice on
// one screen. Lifts live in that list and only there;
// test/progress-no-duplicate-lifts.test.mjs fails if a second copy returns.
//
// WHAT IT DELIBERATELY IS NOT: a second store. A Fran attempt IS a wod_entry
// - the rows this app has always written, already queued through queueSyncRecord() into private_records,
// already covered by buildBackupPayload(), already re-applied by
// applyRemotePrivateRecord(). So attempts sync exactly like every other
// record because they ARE every other record, and nothing here writes
// anything. A `benchmark_attempt` record type would also have needed a
// migration to get past private_records' record_type check constraint
// (202608260001), and supabase/migrations/ is the one directory two open
// branches cannot both touch (CLAUDE.md, "Parallel work").
//
// This whole section reads and renders. Every number below is derived from
// entries/wodEntries on each render, held nowhere, and invalidated by nothing.
const BENCHMARK_WOD_IDS = ["fran", "grace", "helen", "diane", "cindy", "murph", "isabel", "karen"];
// A quarter. Long enough that a member is not nagged about a workout they did
// six weeks ago, short enough that a stale number stops being presented as
// current. Retests are the point of a benchmark - a best from 2024 is a
// souvenir, not a measurement.
const BENCHMARK_RETEST_DAYS = 90;
// Which row is open. Same one-at-a-time shape as historyId and
// measureExpandedId, and for the same reason: a chart per row, all expanded,
// is a screen nobody scrolls.
let benchmarkExpandedId = null;

// THE BEST RESULT, for a list of attempts that have already been reduced to
// comparable numbers. The direction comes from scoreLowerIsBetter(), which is
// the same rule bestWodScore() applies - one function, so a time can never
// start being "best = highest" on one screen and "best = lowest" on another.
//
// Returns the winning ATTEMPT, not the bare number: the chart needs its date
// and the list needs to mark the row. null for nothing to compare - an empty
// list, or an EMOM, which has no single comparable score at all (see
// scoreValue/bestWodScore; "10 of A, 8 of B" does not reduce to one number,
// and inventing one here would put a fake PR on the screen).
//
// Ties go to the EARLIER attempt: a result you have merely matched is not a
// new best, which is the same call saveSet/saveWod make when they decide
// whether to celebrate.
function benchmarkBest(attempts, scoreType) {
  if (scoreType === "emom") return null;
  const usable = (attempts || []).filter((a) => a && isFinite(a.value));
  if (!usable.length) return null;
  const lower = scoreLowerIsBetter(scoreType);
  return usable.reduce((best, a) => (lower ? a.value < best.value : a.value > best.value) ? a : best);
}

// One attempt at a NAMED WORKOUT: the entry's own comparable score, through
// scoreValue() - the same reduction the WOD tab's PR check uses.
function benchmarkWodAttempt(e) {
  return {
    id: e.id, date: e.date, ts: e.ts || 0, value: scoreValue(e),
    effort: e.rx, text: formatWodEntry(e),
  };
}
// THE FIXED EIGHT. Always all eight, in this order, whether or not the member
// has ever done one: the list is the club's, not the member's, and a benchmark
// never attempted is the most useful row on the screen for somebody new.
//
// Rx, Rx+ and Scaled are not comparable results (bestWodScore() has been
// effort-scoped since the 2026-09-11 hunt found a scaled attempt overwriting
// an Rx best), so the BEST and the CHART are scoped to one bucket -
// bestWodEffort()'s, the same one formatWodBest() headlines. Every attempt
// still appears in the list underneath, tagged, because "every attempt over
// time" is what was asked for and hiding a member's own scaled attempts from
// their own history would be a strange thing to do.
function benchmarkWodItems() {
  return BENCHMARK_WOD_IDS.map((wodId) => {
    const w = wodById(wodId);
    if (!w) return null; // a library id that no longer exists is not a crash
    const effort = bestWodEffort(wodId);
    const all = wodEntriesFor(wodId).map(benchmarkWodAttempt).sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts);
    const tracked = effort === null ? [] : all.filter((a) => a.effort === effort);
    return benchmarkItem({
      id: `wod:${wodId}`, kind: "wod", refId: wodId, name: w.name, subtitle: w.desc,
      scoreType: w.scoreType, effort, all, tracked,
    });
  }).filter(Boolean);
}
// The derived half, so "best", "how long ago" and "is it due"
// are computed once rather than per caller.
function benchmarkItem(base) {
  const best = benchmarkBest(base.tracked, base.scoreType);
  // ANY attempt, not the tracked bucket's: the question the reminder asks is
  // "when did you last test this", and a scaled retest is still a retest.
  const last = base.all.length ? base.all[base.all.length - 1] : null;
  const daysSince = last ? daysSinceISODate(last.date) : null;
  return Object.assign({}, base, {
    best, lastDate: last ? last.date : null, daysSince,
    // Never attempted is NOT due for a retest - there is nothing to re-test,
    // and a reminder that fires on day one for eight workouts at once is how a
    // member learns to ignore this section.
    retestDue: daysSince !== null && daysSince > BENCHMARK_RETEST_DAYS,
  });
}
function benchmarkItems() { return benchmarkWodItems(); }
// The module's one event: a member opened a benchmark's history. Opening, not
// collapsing. Reached through window.* because src/analytics.js is an
// OPTIONAL precache asset and this screen must work without it - offline, or
// with no community session, this is a silent no-op (an unconfigured
// analyticsTrack() drops the row by contract). kind, whether a retest is due
// and whether there is a best at all: never the score, never the benchmark's
// name. kind is always "wod" now that lifts are not benchmarks; the prop stays
// so the event's shape (src/analytics.js) does not change under old rows.
function trackBenchmarkOpened(id) {
  if (typeof window.analyticsTrack !== "function" || !window.ANALYTICS_EVENTS) return;
  const item = benchmarkItems().find((i) => i.id === id);
  if (!item) return;
  try {
    window.analyticsTrack(window.ANALYTICS_EVENTS.BENCHMARK_OPENED, {
      kind: "wod", retest_due: !!item.retestDue, has_best: !!item.best,
    });
  } catch (e) { /* a measurement never breaks the screen it measures */ }
}
function formatBenchmarkValue(item, value) { return formatWodScore(item.scoreType, value); }

function renderBenchmarkAttemptRow(item, attempt) {
  const isBest = item.best && item.best.id === attempt.id;
  // esc(), not bidiText(), for both spans. The score is a .mono run (a clock, a
  // rounds+reps pair, a kilo figure) and the run-level isolation rule keeps
  // those bare - see the bidi binding's own comment. The date and effort tag
  // are this file's own strings with no member input in them at all.
  return `<div data-benchmark-attempt="${esc(attempt.id)}" class="flex items-center justify-between" style="padding:7px 0; border-bottom:1px solid var(--color-border);">
    <span style="color:var(--color-text-muted); font-size:12px;">${esc(fmtDate(attempt.date))}${esc(wodEffortTag(attempt.effort))}</span>
    <span class="flex items-center gap-6">
      ${isBest ? `<span style="color:var(--color-accent); font-size:11px; font-weight:700;">שיא</span>` : ""}
      <span class="mono" style="font-weight:700; font-size:13px; color:${isBest ? "var(--color-accent)" : "var(--color-text)"};">${bidiUnit(attempt.text)}</span>
    </span>
  </div>`;
}

function renderBenchmarkCard(item) {
  // isPR marks the running best as the line climbs, exactly as
  // renderDetailCard() does - so a PR dot means the same thing on both charts.
  const lower = scoreLowerIsBetter(item.scoreType);
  let running = null;
  const chartData = item.tracked.map((a) => {
    const isPR = running === null || (lower ? a.value <= running : a.value >= running);
    if (running === null || (lower ? a.value < running : a.value > running)) running = a.value;
    // est1RM is renderChart()'s parameter name for "the number on the y axis",
    // not a claim about what the number is - it already plots bodyweight and
    // body measurements through the same field.
    return { dateLabel: fmtDate(a.date), est1RM: a.value, isPR };
  });
  const attempts = item.all.slice().reverse(); // newest first, like every other list here
  return `
    <div class="chart-card" style="margin-top:-4px; border-top-left-radius:0; border-top-right-radius:0; border-top:none;">
      ${item.subtitle ? `<div class="wod-desc" style="margin-bottom:10px;">${bidiText(item.subtitle)}</div>` : ""}
      ${item.retestDue ? `<div class="footer-note" style="margin:0 0 10px; text-align:center;">עברו ${item.daysSince} יום מאז הניסיון האחרון. זה הזמן לבדוק שוב.</div>` : ""}
      ${item.tracked.length ? renderChart(chartData) : `<div style="color:var(--color-text-muted); font-size:13px; text-align:center; padding:18px 0;">אין עדיין תוצאה לבנצ'מרק הזה</div>`}
      ${item.effort !== null && item.tracked.length < item.all.length
        ? `<div class="footer-note" style="margin-top:10px; text-align:center;">הגרף והשיא מציגים את הניסיונות ב${esc(wodEffortLabel(item.effort))} בלבד. תוצאות בדרגות מאמץ שונות אינן ברות השוואה. כל הניסיונות מופיעים ברשימה למטה.</div>` : ""}
      ${(() => {
        // Rx and scaled are two lists: a scaled result is never a row on the Rx line, and never a failure.
        const split = BoxLogProgress.splitBenchmarkAttempts(attempts);
        const list = (title, cls, rows) => rows.length ? `<h3 class="section-label" style="margin-top:14px;"><span class="bench-lvl ${cls}">${title}</span></h3>${rows.map((a) => renderBenchmarkAttemptRow(item, a)).join("")}` : "";
        return list("Rx", "rx", split.rx) + list("מותאם (Scaled)", "scaled", split.scaled);
      })()}
      <button class="link-btn" data-action="log-benchmark" data-id="${esc(item.refId)}" style="display:block; margin:12px auto 0;">רישום ניסיון ב-${esc(item.name)}</button>
    </div>
    <div style="height:8px;"></div>`;
}

function renderBenchmarkRow(item) {
  const open = benchmarkExpandedId === item.id;
  const best = item.best ? formatBenchmarkValue(item, item.best.value) : null;
  return `
    <button class="exercise-row ${open ? "active" : ""}" data-action="toggle-benchmark" data-id="${esc(item.id)}" aria-expanded="${open}" style="${open ? "margin-bottom:0; border-bottom-left-radius:0; border-bottom-right-radius:0;" : ""}">
      <div class="flex items-center gap-8">
        <span style="display:inline-flex; transition:transform .2s; transform:rotate(${open ? "90deg" : "180deg"});">${ICONS.chevron}</span>
        <span style="font-weight:700; font-size:14px;">${bidiText(item.name)}</span>
        ${item.retestDue ? `<span data-benchmark-retest="${esc(item.id)}" style="color:var(--color-accent); border:1px solid var(--color-accent); border-radius:999px; padding:1px 7px; font-size:10px; font-weight:700;">לבדיקה מחדש</span>` : ""}
      </div>
      <span style="text-align:left;">
        ${best
          ? `<span class="mono" style="display:block; color:var(--color-accent); font-weight:700; font-size:14px;">${bidiUnit(best)}</span>`
          : `<span style="display:block; color:var(--color-text-muted); font-size:12px;">טרם נוסה</span>`}
      </span>
    </button>`;
}

// THE REMINDER, AND WHERE IT IS ALLOWED TO APPEAR. On this screen and nowhere
// else: no notification row, no bell badge, and above all no push. Push
// delivery is the community layer's (notif_push_pending, gated on
// club_features.push_notifications), it costs a member an interruption on
// their phone, and "you have not done Fran since April" is not worth one.
// Nothing in this file touches that path, and this comment is here so a later
// change that wants to has to argue with it first.
function renderBenchmarkArea() {
  const el = document.getElementById("benchmarkArea");
  if (!el) return;
  // The gate, and the whole section in ONE innerHTML sink rather than a write
  // and an `= ""` beside it - test/app-innerhtml-sinks.test.mjs pins the count
  // in app.js on purpose, and one surface is worth one line of that budget.
  //
  // Off - which is every club until an admin switches it on, and every member
  // who has never signed into the community layer at all - and this section
  // does not exist rather than rendering an empty heading.
  el.innerHTML = benchmarkSectionHtml();
  if (el.firstElementChild) { el.setAttribute("role", "region"); el.setAttribute("aria-label", "בנצ'מרקים"); }
  else { el.removeAttribute("role"); el.removeAttribute("aria-label"); }
}
function benchmarkSectionHtml() {
  // BL-115: only the benchmarks the member has tried; a new member gets no list of eight "טרם נוסה"
  // (the WOD library under יומן › WOD is where an untried one is found and logged).
  const items = benchmarkItems().filter((i) => i.all && i.all.length);
  if (!items.length) return "";
  const due = items.filter((i) => i.retestDue);
  return `
    <h2 class="section-label">בנצ'מרקים</h2>
    ${due.length ? `<div class="footer-note" style="margin:0 0 10px;">${due.length === 1 ? `בנצ'מרק אחד לא נבדק` : `${due.length} בנצ'מרקים לא נבדקו`} מעל ${BENCHMARK_RETEST_DAYS} יום: ${esc(due.map((i) => i.name).join(", "))}</div>` : ""}
    <div class="rows bench-rows">${items.map((item) => renderBenchmarkRow(item) + (benchmarkExpandedId === item.id ? renderBenchmarkCard(item) : "")).join("")}</div>`;
}

// ---------- Progress: weeks met, PRs, estimated 1RM ----------
// The numbers come from src/progress.js; this draws them. Every chart here runs
// right to left (oldest at the right edge), a PR is a ringed dot with a star and
// the word "שיא", and a quiet stretch is an empty outline, never a warning.
function prItems() {
  const items = [];
  for (const id of recentLiftIds(200)) {
    const prs = BoxLogProgress.repMaxPrs(entriesFor(id), { minPrior: MIN_ENTRIES_BEFORE_PR });
    if (!prs.length) continue;
    const m = movementById(id);
    items.push({ id, name: m ? m.name : id, pr: prs[prs.length - 1], count: prs.length });
  }
  return items.sort((a, b) => b.pr.date.localeCompare(a.pr.date) || b.pr.ts - a.pr.ts);
}

// "השבוע שלכם": the screen the weekly push opens. All of it is computed here from the log on this device
// (body weight and the training log never leave it); the push itself carries no numbers.

// What Home shows about the member's own training, all of it from this device:
// the last session, the latest PRs, the weeks the target was met. Home needs no
// account and no circle (docs/circles/decisions.md, "Home and recovery").
window.homeSummary = function () {
  const last = entries[0];
  const m = last && movementById(last.exerciseId);
  const items = prItems();
  const pr = items[0] || null;
  const target = weeklyTargetForRing();
  const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];

  const prText = (it) => setText({ weight: it.pr.weight, reps: it.pr.reps, sets: 1 });
  return {
    hasData: entries.length > 0 || wodEntries.length > 0,
    last: last && m ? { id: last.exerciseId, name: m.name, text: setText(last), date: last.date } : null,
    pr: pr ? { name: pr.name, text: prText(pr), pct: pr.pr.pct } : null,
    prs: items.slice(0, 3).map((it) => ({ id: it.id, name: it.name, text: prText(it), pct: it.pr.pct, date: it.pr.date })),
    weeksMet: BoxLogProgress.weeksMetEver(days, target, todayISO()),
    target,
    prsThisMonth: prCountInMonth(todayISO().slice(0, 7)),
    ...homeWeekAndBoard(),
  };
};
// Iron Ledger Home (BL-93): this week's iron by day (Sunday to Saturday, tonnes moved =
// weight x reps x sets of every lifted set), and the whiteboard: today's lifts with one cross
// per logged set, or, before the first set today, the last session's lifts as today's plan.
// From the log on this device only; nothing here leaves it.
function homeWeekAndBoard() {
  const today = todayISO();
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const kg = (e) => (e.type === "reps" || !e.type) && e.weight > 0 ? e.weight * (e.reps || 0) * (e.sets || 1) : 0;
  const week = [];
  for (let i = 0; i < 7; i++) {
    const d = localISODate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const list = entries.filter((e) => e.date === d);
    week.push({ date: d, kg: list.reduce((n, e) => n + kg(e), 0), trained: list.length > 0 || wodEntries.some((w) => w.date === d), today: d === today, future: d > today });
  }
  const group = (list) => {
    const out = [];
    for (const e of list.slice().reverse()) { // oldest first, so the board reads in the order the lifts were done
      const m = movementById(e.exerciseId);
      if (!m) continue;
      let row = out.find((r) => r.id === e.exerciseId);
      if (!row) { row = { id: e.exerciseId, name: m.name, sets: 0, text: "" }; out.push(row); }
      row.sets += Math.max(1, e.sets || 1);
      row.text = setText(e);
    }
    return out.slice(0, 4);
  };
  const doneToday = group(entries.filter((e) => e.date === today));
  const lastDay = (entries.find((e) => e.date < today) || {}).date || "";
  const plan = doneToday.length ? [] : group(entries.filter((e) => e.date === lastDay));
  return { week, weekKg: week.reduce((n, d) => n + d.kg, 0), board: { today: doneToday, plan, planFrom: lastDay } };
}
// Home's links into the Calendar (BL-93): a day of the week strip opens that day.
function openCalendarDay(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return;
  calSelectedDate = iso;
  calYear = Number(iso.slice(0, 4));
  calMonth = Number(iso.slice(5, 7)) - 1;
  tab = "calendar";
  closeNavMenu();
  render();
  pageScrollTo(0);
}
// Home's "log the same lift": the Log tab on that lift, prefilled from its last session.
// It does not save anything; the member checks the numbers and taps save.
function startLogSameLift(id) {
  if (!movementById(id)) return;
  if (!ladderMode && !editingEntryId) {
    selectedId = id;
    movementExplicitlyChosen = true;
    logEntryType = inferEntryTypeFor(id);
    applyLastSessionValues(selectedId);
  }
  tab = "add";
  closeNavMenu();
  render();
  pageScrollTo(0);
}
// ---- S4 Home: the logging card (BL-102, brand/s4/proto.html "composer") -------------------
// Open on Home and prefilled from last time: כוח preselected with the last set as a one-tap
// repeat, the recent exercises as chips, then steppers in place with the estimated 1RM and
// "מעל השיא" before saving. It sets the log's own state (selectedId, weight, reps, sets) and
// saves through saveSet(), so every rule of the log (sanity check, PR gates, outbox, the
// moment after a set) holds here too. WODs, timed holds, ladders and supersets keep the full
// log screens, one tap away.
const HOME_ICONS = {
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
  repeat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15M4 20v-5h5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
const HOME_DAY_LABELS = ["היום", "אתמול", "שלשום"];
let homeComposer = { step: "pick", mode: "strength", ex: null, dateOff: 0 };
const kgText = (n) => (Math.round(Number(n) * 100) / 100).toString();
function homeLastLift() { return entries.find((e) => e.type !== "duration" && movementById(e.exerciseId)) || null; }
function homeRecentLiftIds(limit) {
  const out = [];
  for (const e of entries) {
    if (e.type === "duration" || !movementById(e.exerciseId) || out.includes(e.exerciseId)) continue;
    out.push(e.exerciseId);
    if (out.length >= limit) break;
  }
  return out;
}
// Puts the log on a lift with its last values, for the card's number step.
function homeStartLift(id) {
  const m = movementById(id);
  if (!m) return;
  if (inferEntryTypeFor(id) === "duration") { startLogSameLift(id); return; }
  endEntryEditIfActive();
  endLadder();
  selectedId = id;
  movementExplicitlyChosen = true;
  logEntryType = "reps";
  const last = lastSetFor(id, false);
  if (last) { weight = last.weight; reps = last.reps; sets = last.sets || 1; }
  homeComposer = { step: "num", mode: "strength", ex: id, dateOff: 0 };
  logDate = todayISO();
  logDateExplicitlyChosen = false;
}
function homeSetDateOffset(off) {
  homeComposer.dateOff = off;
  logDate = localISODateDaysAgo(off);
  logDateExplicitlyChosen = off > 0;
}
let homeSaveInFlight = false;
// BL-122: per-set logging. A save keeps the card on the lift ("sets": the sets saved so far, "עוד סט",
// the rest timer, the day's note). Every set is its own entry with its own weight and reps, the same
// row the log always stored, so PR detection and the estimated 1RM run per set, old entries read as
// before, and the sync carries nothing new. The first set ends on the done screen (BL-103); the next
// ones are quiet unless they make a record or meet the week.
async function homeSave() {
  const before = entries.length;
  const lift = homeComposer.ex;
  const prior = homeSetEntries(homeComposer);
  homeSetDateOffset(homeComposer.dateOff);
  homeSaveInFlight = prior.length === 0;
  try { await saveSet(); } finally { homeSaveInFlight = false; }
  if (entries.length > before && entries[0] && entries[0].exerciseId === lift) {
    homeComposer = { step: "sets", mode: "strength", ex: lift, dateOff: homeComposer.dateOff, setIds: prior.map((e) => e.id).concat(entries[0].id) };
  }
  render();
}
/** The sets saved in this card for its lift, oldest first; one deleted elsewhere (or undone) drops out. */
function homeSetEntries(c) {
  const ids = (c && Array.isArray(c.setIds)) ? c.setIds : [];
  return ids.map((id) => entries.find((e) => e.id === id)).filter((e) => e && e.exerciseId === c.ex);
}
// "עוד סט": the next set, prefilled from the one before it (its weight and reps, one set).
function homeAddSet() {
  const c = homeComposer;
  const list = homeSetEntries(c);
  const prev = list[list.length - 1];
  if (!prev || !movementById(c.ex)) { homeComposer = { step: "pick", mode: "strength", ex: null, dateOff: 0 }; render(); return; }
  endEntryEditIfActive();
  endLadder();
  selectedId = c.ex;
  movementExplicitlyChosen = true;
  logEntryType = "reps";
  weight = prev.weight; reps = prev.reps; sets = 1;
  homeComposer = { ...c, step: "num" };
  render();
}
// "שוב כמו בפעם הקודמת" and the repeat icon on today's rows: one tap, the same set again.
async function homeRepeat(entryId) {
  const src = entryId ? entries.find((e) => e.id === entryId) : homeLastLift();
  if (!src || !movementById(src.exerciseId)) return;
  // On the same lift mid-session, "עוד אחד כזה" joins the sets already in the card.
  const keep = homeComposer.ex === src.exerciseId && homeComposer.setIds ? homeComposer.setIds : null;
  homeStartLift(src.exerciseId);
  if (keep) homeComposer.setIds = keep;
  weight = src.weight; reps = src.reps; sets = src.sets || 1;
  await homeSave();
}
// ---- BL-122: the rest timer -----------------------------------------------------------------
// Optional and off until the member picks a length (the pill cycles בלי, 1:00, 1:30, 2:00, 3:00).
// It starts when a new set is saved, on this device only. Quiet: a number counting down and one
// status line at the end, no sound, no vibration, no animation (so reduced motion has nothing to
// turn off). A notification at the end only after the member opts in on the pill beside it; the
// permission prompt comes from that tap, never on its own.
const REST_KEY = "haimunia-demo:restSeconds";
const REST_NOTIFY_KEY = "haimunia-demo:restNotify";
const REST_CHOICES = [0, 60, 90, 120, 180];
let restEndsAt = 0;
let restDoneAt = 0;
let restTick = null;
function restSeconds() {
  try { const n = Number(localStorage.getItem(REST_KEY)); return REST_CHOICES.includes(n) ? n : 0; } catch (e) { return 0; }
}
function restClock(sec) { const v = Math.max(0, Math.ceil(sec)); return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`; }
function restLeft() { return Math.max(0, (restEndsAt - Date.now()) / 1000); }
function restNotifyOn() {
  try { return localStorage.getItem(REST_NOTIFY_KEY) === "1" && typeof Notification !== "undefined" && Notification.permission === "granted"; } catch (e) { return false; }
}
function cycleRestSeconds() {
  const cur = restSeconds();
  const next = REST_CHOICES[(REST_CHOICES.indexOf(cur) + 1) % REST_CHOICES.length];
  try { if (next) localStorage.setItem(REST_KEY, String(next)); else localStorage.removeItem(REST_KEY); } catch (e) { /* lasts this visit */ }
  if (!next) { restEndsAt = 0; restDoneAt = 0; clearInterval(restTick); restTick = null; }
  render();
}
function startRestTimer() {
  const sec = restSeconds();
  if (!sec) return;
  restEndsAt = Date.now() + sec * 1000;
  restDoneAt = 0;
  clearInterval(restTick);
  restTick = setInterval(restUpdate, 1000);
}
function stopRestTimer() {
  restEndsAt = 0; restDoneAt = 0;
  clearInterval(restTick); restTick = null;
  render();
}
// Each second only the numbers change; the screen is not drawn again, so typing is never interrupted.
function restUpdate() {
  const left = restLeft();
  document.querySelectorAll("[data-rest-left]").forEach((el) => { el.textContent = restClock(left); });
  if (left > 0) return;
  clearInterval(restTick); restTick = null;
  restEndsAt = 0; restDoneAt = Date.now();
  document.querySelectorAll("[data-rest-timer]").forEach((el) => { el.dataset.restTimer = "done"; });
  document.querySelectorAll("[data-rest-status]").forEach((el) => { el.textContent = "המנוחה נגמרה"; });
  if (restNotifyOn() && document.visibilityState === "hidden") {
    try {
      const opts = { body: "אפשר לסט הבא", tag: "box-log-rest", silent: true, icon: "icon-192.png" };
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then((reg) => { if (reg) reg.showNotification("המנוחה נגמרה", opts); else new Notification("המנוחה נגמרה", opts); }).catch(() => {});
      } else new Notification("המנוחה נגמרה", opts);
    } catch (e) { /* optional */ }
  }
}
async function toggleRestNotify() {
  if (restNotifyOn()) { try { localStorage.removeItem(REST_NOTIFY_KEY); } catch (e) {} render(); return; }
  if (typeof Notification === "undefined") return;
  let perm = Notification.permission;
  if (perm === "default") { try { perm = await Notification.requestPermission(); } catch (e) { perm = "denied"; } }
  if (perm === "granted") { try { localStorage.setItem(REST_NOTIFY_KEY, "1"); } catch (e) {} }
  render();
}
function restPillHtml() {
  const sec = restSeconds();
  return `<button type="button" class="pill" data-action="rest-cycle" data-rest-choice="${sec}">${HOME_ICONS.clock}מנוחה: ${sec ? `<span class="num">${restClock(sec)}</span>` : "בלי"}</button>`;
}
// The timer line under the sets: the pill, the countdown while it runs, the end line, and the opt-in.
function restTimerHtml() {
  const sec = restSeconds();
  const running = restEndsAt > Date.now();
  const done = !running && restDoneAt > 0 && Date.now() - restDoneAt < 10 * 60000;
  const canNotify = sec > 0 && typeof Notification !== "undefined" && Notification.permission !== "denied";
  const on = restNotifyOn();
  const mode = running ? "running" : done ? "done" : "idle";
  const line = running
    ? `<span class="rest__now">מנוחה <span class="num" role="timer" data-rest-left="1">${restClock(restLeft())}</span></span><button type="button" class="link-btn" data-action="rest-stop">דילוג</button>`
    : done ? `<span class="rest__now">המנוחה נגמרה</span>` : "";
  return `<div class="rest" data-rest-timer="${mode}">${running ? "" : restPillHtml()}${line ? `<span class="rest__line">${line}</span>` : ""}${canNotify ? `<button type="button" class="pill" data-action="rest-notify" aria-pressed="${on}">התראה בסוף המנוחה</button>` : ""}<span class="sr-only" role="status" data-rest-status="1"></span></div>`;
}

// ---- BL-122: the day's note, one line ---------------------------------------------------------
// The same note as the calendar's "הערה ליום" (sessionNote:<date> on this device, in the backup file).
// A note written with line breaks in the calendar stays there: the one-line field would flatten it.
function sessionNoteLineHtml(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return "";
  // Read after the render (see render()'s after-render hook), never from here.
  const note = calNoteDate === date ? calNoteText : "";
  if (/\n/.test(note)) return `<button type="button" class="link-btn note-line__cal" data-action="open-day" data-date="${esc(date)}">הערה ליום: בלוח השנה</button>`;
  return `<label class="note-line"><span class="note-line__l">הערה ליום</span><input class="text-input" type="text" dir="auto" maxlength="${LIMITS.notesLen}" data-session-note="${esc(date)}" value="${esc(note)}" placeholder="הרגשה, אנרגיה, מה עבד" autocomplete="off" /></label>`;
}
// Saved when the field is left, without drawing the screen again (a tap on "עוד סט" right after
// typing must still land on its button).
async function saveSessionNoteLine(date, text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return;
  const cleaned = cleanStr(text, LIMITS.notesLen);
  calNoteText = cleaned;
  calNoteDate = date;
  try { await dbSetSetting(`sessionNote:${date}`, cleaned); showToast("ההערה נשמרה"); } catch (e) { noteStorageError(e); }
}
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t && t.dataset && t.dataset.sessionNote) saveSessionNoteLine(t.dataset.sessionNote, t.value);
});

// ---- BL-122: the full log's "עוד סט" -------------------------------------------------------------
// The full log already saves set after set on the chosen lift; "עוד סט" puts the last saved set of
// that lift on that day back in the steppers as one set, after the member changed the numbers.
function logSetEntries() {
  return entries.filter((e) => e.date === logDate && e.exerciseId === selectedId && e.type !== "duration");
}
function logAddSet() {
  const prev = logSetEntries()[0];
  if (!prev) return;
  weight = prev.weight; reps = prev.reps; sets = 1;
  render();
}
function renderLogSetTools() {
  const list = logSetEntries();
  return `<div class="set-tools" data-log-set-tools="1">${list.length ? `<button type="button" class="chip-btn" data-action="log-add-set">${HOME_ICONS.plus}עוד סט <span class="set-tools__from num">${bidiUnit(setText({ ...list[0], sets: 1 }))}</span></button>` : ""}${restTimerHtml()}${list.length ? sessionNoteLineHtml(logDate) : ""}</div>`;
}

// ---- BL-123: the personal weekly target on Home's week strip ----------------------------------
let personalTargetOpen = false;
window.renderPersonalTargetHtml = function () {
  const circleT = typeof window.communityWeeklyTarget === "function" ? window.communityWeeklyTarget() : 0;
  if (circleT > 0) return "";
  const n = personalWeeklyTarget();
  if (personalTargetOpen) {
    return `<div class="ptarget is-open" data-personal-target="edit"><span class="ptarget__l" id="ptargetLabel">יעד שבועי</span>
      <span class="s4-step" role="group" aria-labelledby="ptargetLabel"><button type="button" data-action="ptarget-step" data-d="-1" aria-label="פחות אימונים בשבוע"${n <= 1 ? " disabled" : ""}>${HOME_ICONS.minus}</button><span class="num" data-ptarget-value="1" aria-live="polite">${n}</span><button type="button" data-action="ptarget-step" data-d="1" aria-label="יותר אימונים בשבוע"${n >= PERSONAL_TARGET_MAX ? " disabled" : ""}>${HOME_ICONS.plus}</button></span>
      <button type="button" class="link-btn" data-action="ptarget-clear">בלי יעד</button><button type="button" class="chip-btn primary" data-action="ptarget-close">סיום</button>
      <p class="ptarget__note">נשמר במכשיר הזה בלבד. יעד שנקבע במעגל קודם לו.</p></div>`;
  }
  return n
    ? `<div class="ptarget" data-personal-target="set"><span>יעד שבועי: <span class="num">${n}</span> ${n === 1 ? "אימון" : "אימונים"}</span><button type="button" class="link-btn" data-action="ptarget-open">שינוי היעד</button></div>`
    : `<div class="ptarget" data-personal-target="unset"><button type="button" class="link-btn" data-action="ptarget-open">קביעת יעד שבועי</button></div>`;
};
// The best estimated 1RM on file for a lift; a row saved without its estimate is estimated here.
function homeBestEst(id) {
  return entriesFor(id).filter((e) => e.type !== "duration").reduce((m, e) => Math.max(m, Number(e.est1RM) || estimate1RM(e.weight, e.reps) || 0), 0);
}
function homeStepper(k, label, value, up) {
  return `<div class="stepper${up ? " is-up" : ""}" role="group" aria-label="${esc(label)}">
    <button type="button" data-action="home-inc" data-k="${k}" data-d="1" aria-label="${esc("הוספה ל" + label)}">${HOME_ICONS.plus}</button>
    <div class="stepper__val"><span class="num">${esc(String(value))}</span><small>${esc(label)}</small></div>
    <button type="button" data-action="home-inc" data-k="${k}" data-d="-1" aria-label="${esc("הורדה מ" + label)}">${HOME_ICONS.minus}</button></div>`;
}
// BL-120: the lifts an empty log offers first, the ones most boxes start with.
const HOME_FIRST_LIFTS = ["back-squat", "deadlift", "bench-press", "strict-press"];
// The sets saved so far, numbered, each with its own numbers, its estimate (10 reps or fewer, decisions.md)
// and the record tag.
function homeSetListHtml(list) {
  if (!list.length) return "";
  const ids = celebratablePrEntryIds();
  return `<ol class="setlist" aria-label="הסטים שנשמרו">${list.map((e, i) => {
    const est = e.reps <= 10 ? (Number(e.est1RM) || estimate1RM(e.weight, e.reps)) : 0;
    return `<li class="setlist__row" data-home-set-row="1"><span class="setlist__n">סט <span class="num">${i + 1}</span></span><span class="setlist__set num">${bidiUnit(setText(e))}</span>${est ? `<span class="setlist__est">${EST_SHORT} <span class="num">${esc(estKgText(est))}</span> ק״ג</span>` : ""}${isFlameworthyEntry(e, ids) ? '<span class="tag">שיא</span>' : ""}</li>`;
  }).join("")}</ol>`;
}
function renderHomeComposer() {
  const c = homeComposer;
  if (c.step === "sets" && movementById(c.ex)) {
    const list = homeSetEntries(c);
    if (list.length) {
      const m = movementById(c.ex);
      return `<section class="composer" data-home-composer="sets" aria-labelledby="composerTitle">
      <div class="composer__head"><button type="button" class="icon-round" data-action="home-done" aria-label="סיום התרגיל">${HOME_ICONS.back}</button><h2 id="composerTitle"><bdi>${esc(m.name)}</bdi></h2></div>
      ${homeSetListHtml(list)}${restTimerHtml()}
      <button type="button" class="primary-btn" data-action="home-add-set">${HOME_ICONS.plus}עוד סט</button>
      ${sessionNoteLineHtml(list[0].date)}
      <button type="button" class="secondary-btn composer__done" data-action="home-done">סיום התרגיל</button></section>`;
    }
    c.step = "pick";
  }
  if (c.step === "num" && movementById(c.ex)) {
    const m = movementById(c.ex);
    const done = homeSetEntries(c);
    const last = lastSetFor(c.ex, false);
    const best = homeBestEst(c.ex);
    const est = estimate1RM(weight, reps);
    const hit = best > 0 && est > best + 0.01;
    const estText = `${EST_SHORT} <span class="num">${esc(estKgText(est))}</span> ק״ג`;
    return `<section class="composer" data-home-composer="num" aria-labelledby="composerTitle">
      <div class="composer__head"><button type="button" class="icon-round" data-action="home-back" aria-label="${done.length ? "חזרה לסטים" : "חזרה לבחירה"}">${HOME_ICONS.back}</button><h2 id="composerTitle"><bdi>${esc(m.name)}</bdi></h2></div>
      ${done.length ? homeSetListHtml(done) : `<p class="composer__last">${last ? `בפעם הקודמת: <span class="num">${bidiUnit(setText(last))}</span> · ${esc(fmtDate(last.date))}` : "תרגיל חדש ביומן"}</p>`}
      <div class="steppers">${homeStepper("w", "משקל · ק״ג", kgText(weight), !!last && weight > last.weight)}
        <div class="steppers__pair">${homeStepper("r", "חזרות", reps)}${homeStepper("s", "סטים", sets)}</div></div>
      <p class="composer__e1rm${hit ? " is-hit" : ""}" aria-live="polite" data-home-e1rm="${hit ? "above" : "below"}">${estText}${hit ? " · מעל השיא" : ""}</p>
      <div class="composer__meta">${done.length ? "" : `<button type="button" class="pill" data-action="home-date">${HOME_ICONS.cal}${HOME_DAY_LABELS[c.dateOff] || "היום"}</button>`}${restPillHtml()}</div>
      <button type="button" class="primary-btn" data-action="home-save">${done.length ? `שמירת סט <span class="num">${done.length + 1}</span>` : "שמירה"}</button></section>`;
  }
  const seg = `<div class="seg" role="group" aria-label="סוג אימון">${[["strength", "כוח"], ["wod", "WOD"]].map(([k, l]) => `<button type="button" data-action="home-mode" data-v="${k}" aria-pressed="${c.mode === k}">${l}</button>`).join("")}</div>`;
  let body;
  if (c.mode === "wod") {
    const recent = [];
    for (const e of wodEntries) { if (!recent.includes(e.wodId) && wodById(e.wodId)) recent.push(e.wodId); if (recent.length >= 3) break; }
    body = `<div class="chips">${recent.map((id) => `<button type="button" class="chip" data-action="home-wod" data-id="${esc(id)}"><b><bdi>${esc(wodById(id).name)}</bdi></b><span>מהפעם הקודמת</span></button>`).join("")}
      <button type="button" class="chip chip--ghost" data-action="switch-tab" data-tab="wod"><b>מהספרייה</b><span>או WOD חדש</span></button></div>`;
  } else {
    const last = homeLastLift();
    const lastM = last && movementById(last.exerciseId);
    const repeat = last && lastM ? `<button type="button" class="repeat" data-action="home-repeat">${HOME_ICONS.repeat}<span class="repeat__text">שוב כמו בפעם הקודמת<b><bdi>${esc(lastM.name)}</bdi></b><span class="num">${bidiUnit(setText(last))}</span></span><span class="repeat__go">רישום</span></button>` : "";
    // BL-120: a chip equal to the repeat card above it is the same tap twice, so it steps aside.
    const repeatId = repeat ? last.exerciseId : "";
    const recentIds = homeRecentLiftIds(4).filter((id) => id !== repeatId).slice(0, 3);
    // An empty log: the common lifts, by their Hebrew name, so the first set is one tap away.
    const firstRun = !last && !recentIds.length;
    const ids = firstRun ? HOME_FIRST_LIFTS.filter((id) => movementById(id)) : recentIds;
    const chips = ids.map((id) => {
      const m = movementById(id);
      if (firstRun) return `<button type="button" class="chip" data-action="home-ex" data-id="${esc(id)}" data-home-first-lift="1"><b><bdi>${esc(movementHeName(m))}</bdi></b><span lang="en" dir="ltr">${esc(m.name)}</span></button>`;
      const l = lastSetFor(id, false);
      return `<button type="button" class="chip" data-action="home-ex" data-id="${esc(id)}"><b><bdi>${esc(m.name)}</bdi></b><span>${l ? `<span class="num">${bidiUnit(setText(l))}</span><span class="chip__when">${esc(fmtDate(l.date))}</span>` : "תרגיל"}</span></button>`;
    }).join("");
    body = `${repeat}<div class="chips">${chips}<button type="button" class="chip chip--ghost" data-action="home-other"><b>תרגיל אחר</b><span>חיפוש ברשימה</span></button></div>`;
    if (firstRun) return `<section class="composer" data-home-composer="pick" data-home-composer-first="1" aria-labelledby="composerTitle"><h2 id="composerTitle">רשמו את הסט הראשון</h2>${seg}${body}</section>`;
  }
  return `<section class="composer" data-home-composer="pick" aria-labelledby="composerTitle"><h2 id="composerTitle">מה עשיתם היום?</h2>${seg}${body}</section>`;
}
// Today's entries on Home: one row per set and WOD logged today, with "another like this".
function renderHomeToday() {
  const today = todayISO();
  const sets = entries.filter((e) => e.date === today && movementById(e.exerciseId));
  const wods = wodEntries.filter((w) => w.date === today && wodById(w.wodId));
  if (!sets.length && !wods.length) return "";
  const inCircle = typeof window.communityCircleIds === "function" && window.communityCircleIds().length > 0;
  const celebratableIds = celebratablePrEntryIds();
  const shareBtn = (name) => inCircle ? `<button type="button" class="icon-round" data-community-action="c-share-open" data-day="${esc(today)}" aria-label="${esc("שיתוף: " + name)}">${HOME_ICONS.share}</button>` : "";
  // BL-122: one row a lift (sets are saved one by one): its name, how many sets, the best set, the
  // record tag when the day's record is among them, and the repeat icon on the last set.
  const groups = [];
  for (const e of sets.slice().sort((a, b) => (a.ts || 0) - (b.ts || 0))) {
    const key = e.exerciseId + (e.type === "duration" ? ":d" : "");
    let g = groups.find((x) => x.key === key);
    if (!g) { g = { key, list: [] }; groups.push(g); }
    g.list.push(e);
  }
  groups.reverse();
  const rows = groups.map((g) => {
    const e = g.list[g.list.length - 1];
    const m = movementById(e.exerciseId);
    const n = g.list.reduce((k, x) => k + Math.max(1, Number(x.sets) || 1), 0);
    const best = e.type === "duration" ? e : g.list.reduce((b, x) => (x.weight !== b.weight ? (x.weight > b.weight ? x : b) : (x.reps > b.reps ? x : b)));
    const tag = g.list.some((x) => isFlameworthyEntry(x, celebratableIds)) ? ' <span class="tag">שיא</span>' : "";
    const count = g.list.length > 1 ? ` · ${n} סטים` : "";
    return `<div class="row" data-home-today-row="set" data-home-today-sets="${g.list.length}"><div class="row__main"><b><bdi>${esc(m.name)}</bdi>${tag}</b><span><span class="num">${bidiUnit(setText(g.list.length > 1 ? { ...best, sets: 1 } : best))}</span>${count}</span></div>
      ${e.type === "duration" ? "" : `<button type="button" class="icon-round" data-action="home-again" data-id="${esc(e.id)}" aria-label="${esc("עוד אחד כזה: " + m.name)}">${HOME_ICONS.repeat}</button>`}${shareBtn(m.name)}</div>`;
  }).concat(wods.map((w) => `<div class="row" data-home-today-row="wod"><div class="row__main"><b><bdi>${esc(wodById(w.wodId).name)}</bdi></b><span>WOD</span></div>${shareBtn(wodById(w.wodId).name)}</div>`));
  // BL-115 (S4 Today): a share icon on each entry and "שיתוף היום" under them, both opening the
  // day's circle sheet (which circles see today). Only for a member who is in a circle.
  return `<div class="rows">${rows.join("")}</div>${inCircle ? `<button type="button" class="secondary-btn home-share-day" data-community-action="c-share-open" data-day="${esc(today)}">${HOME_ICONS.share}שיתוף היום</button>` : ""}`;
}
// Home's "next" card when nothing in the circle needs me: the recent lift that has waited longest
// (three days or more), with its last set. From this device's log only.
window.homeNextLift = function () {
  const today = todayISO();
  let pick = null;
  for (const id of homeRecentLiftIds(5)) {
    const l = lastSetFor(id, false);
    if (!l || l.date >= today) continue;
    const days = Math.round((Date.parse(today) - Date.parse(l.date)) / 86400000);
    if (days < 3) continue;
    if (!pick || l.date < pick.last.date) pick = { id, last: l, days };
  }
  if (!pick) return null;
  const when = pick.days === 7 ? "לפני שבוע" : pick.days < 7 ? `לפני ${pick.days} ימים` : `ב-${fmtDate(pick.last.date)}`;
  return { id: pick.id, name: movementById(pick.id).name, text: setText(pick.last), when };
};
window.renderHomeComposer = renderHomeComposer;
window.renderHomeToday = renderHomeToday;
// Real rep-max PRs dated in one month ("YYYY-MM"). One implementation for Home's PR number (BL-82).
function prCountInMonth(monthPrefix) {
  return monthPrEvents(monthPrefix).length;
}
// The real rep-max PRs dated in one month, one per lift per day (repMaxPrs keeps the day's best gain).
// The one list behind Home's PR number and the monthly recap (BL-75), so the two never disagree.
function monthPrEvents(monthPrefix) {
  const out = [];
  for (const it of prItems()) {
    for (const p of BoxLogProgress.repMaxPrs(entriesFor(it.id), { minPrior: MIN_ENTRIES_BEFORE_PR })) {
      if (p.date.startsWith(monthPrefix)) out.push({ id: it.id, date: p.date });
    }
  }
  return out;
}

// ---------- Monthly recap (BL-75) ----------
// From the 1st of a month until the member dismisses it, Home shows one calm card about the month
// before; it opens the recap page (a view of יומן > ימים), which also walks back through past months
// and shares the month as an image. Everything is counted here from this device's log (and, for the
// days trained together, the circle feeds already loaded); nothing new is sent anywhere. No
// comparison with anyone, no ranking, no streak.
const RECAP_DISMISS_KEY = "haimunia-demo:recapDismissed";
let recapMonth = null;   // "YYYY-MM" while the recap page is open on the calendar route
let recapShare = null;   // { month, status: "preparing"|"ready"|"failed", file, note }
function recapDismissedMonth() {
  try { const v = localStorage.getItem(RECAP_DISMISS_KEY) || ""; return /^\d{4}-\d{2}$/.test(v) ? v : ""; } catch (e) { return ""; }
}
function dismissRecap(month) {
  try { localStorage.setItem(RECAP_DISMISS_KEY, month); } catch (e) { /* private mode: hidden until reload */ }
  recapDismissedInMemory = month;
}
let recapDismissedInMemory = "";
function recapMonthLabel(month) {
  const [y, m] = String(month).split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}
function monthRecapFor(month) {
  const sets = entries.filter((e) => e.date && e.date.startsWith(month) && movementById(e.exerciseId))
    .map((e) => ({ date: e.date, id: e.exerciseId, name: movementById(e.exerciseId).name, sets: e.sets }));
  const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
  const together = typeof window.communityTogetherDays === "function" ? window.communityTogetherDays(month) : null;
  return BoxLogProgress.monthRecap({ month, sets, days, prs: monthPrEvents(month), target: weeklyTargetForRing(), together });
}
const countWord = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
// Home's card: the month before, in one line, with the way in and a quiet way out.
function renderRecapCardHtml() {
  const month = BoxLogProgress.previousMonth(todayISO());
  const dismissed = recapDismissedInMemory === month ? month : recapDismissedMonth();
  const workouts = dismissed === month ? 0 : new Set(loggedDates().filter((d) => d.startsWith(month))).size;
  if (!BoxLogProgress.recapCardMonth(todayISO(), dismissed, workouts)) return "";
  const r = monthRecapFor(month);
  const name = MONTH_NAMES[Number(month.slice(5, 7)) - 1];
  const line = [countWord(r.workouts, "אימון אחד", "אימונים"), r.prs ? countWord(r.prs, "שיא חדש אחד", "שיאים חדשים") : ""].filter(Boolean).join(" · ");
  return `<section class="card next-card recap-card" data-recap-card="${esc(month)}" aria-labelledby="recapCardTitle"><span class="next-card__glyph">${HOME_ICONS.cal}</span>
    <div class="next-card__body"><h2 class="next-card__eyebrow" id="recapCardTitle">החודש שלכם: ${esc(name)}</h2><p class="next-card__text">${bidiText(line)}</p>
    <div class="next-card__actions"><button type="button" class="link-btn" data-action="open-recap" data-month="${esc(month)}">לסיכום החודש</button></div></div>
    <button type="button" class="icon-round recap-card__close" data-action="recap-dismiss" data-month="${esc(month)}" aria-label="${esc("הסתרת הסיכום של " + name)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></section>`;
}
window.renderRecapCardHtml = renderRecapCardHtml;
function openRecap(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month))) return;
  recapMonth = month;
  recapShare = null; // drawn again from the log as it is now
  tab = "calendar";
  closeNavMenu();
  render();
  pageScrollTo(0);
}
// The months before this one that have a workout, newest first: the way back through past recaps.
function recapPastMonths() {
  const now = todayISO().slice(0, 7);
  return [...new Set(loggedDates().map((d) => d.slice(0, 7)))].filter((m) => m < now).sort().reverse();
}
function renderRecapPage() {
  const month = recapMonth;
  const r = monthRecapFor(month);
  const label = recapMonthLabel(month);
  const now = todayISO().slice(0, 7);
  const next = BoxLogProgress.shiftMonth(month, 1);
  const stat = (big, text, key) => `<div class="recap-stat" data-recap-stat="${key}"><b class="num">${big}</b><span>${esc(text)}</span></div>`;
  const stats = r.workouts ? `<div class="recap-stats">
      ${stat(kindStat(r.workouts), r.workouts === 1 ? "אימון" : "אימונים", "workouts")}
      ${stat(kindStat(r.prs), r.prs === 1 ? "שיא חדש" : "שיאים חדשים", "prs")}
      ${r.together !== null ? stat(kindStat(r.together), r.together === 1 ? "יום יחד במעגל" : "ימים יחד במעגל", "together") : ""}
      ${r.target > 0 ? stat(kindStat(r.weeksMet), r.weeksMet === 1 ? "שבוע ביעד" : "שבועות ביעד", "weeks-met") : ""}
    </div>
    ${r.topLift ? `<p class="recap-top" data-recap-stat="top-lift"><span>התרגיל של החודש</span><b><bdi>${esc(r.topLift.name)}</bdi></b><span>${esc(countWord(r.topLift.days, "יום אחד", "ימים"))}</span></p>` : ""}`
    : `<p class="empty" data-recap-empty="1">בחודש הזה היומן נח. כל אימון שתרשמו ייכנס לחודש שלו.</p>`;
  const sh = recapShare && recapShare.month === month ? recapShare : null;
  const share = !r.workouts ? "" : sh && sh.status === "failed" ? "" : sh && sh.status === "ready"
    ? `<button type="button" class="secondary-btn recap-share" data-action="recap-share" data-recap-share="ready">${HOME_ICONS.share}שיתוף כתמונה</button>`
    : `<button type="button" class="secondary-btn recap-share" disabled aria-busy="true" data-recap-share="preparing">${HOME_ICONS.share}מכינים תמונה…</button>`;
  const note = sh && sh.note ? `<p class="recap-note" role="status">${esc(sh.note)}</p>` : `<p class="recap-note" role="status"></p>`;
  const past = recapPastMonths().filter((m) => m !== month).slice(0, 12);
  const list = past.length ? `<section class="recap-past" aria-labelledby="recapPastTitle"><h2 class="section-label" id="recapPastTitle">חודשים קודמים</h2>
      <div class="rows">${past.map((m) => `<button type="button" class="row" data-action="open-recap" data-month="${esc(m)}"><span class="row__main"><b>${esc(recapMonthLabel(m))}</b></span><span class="chev" aria-hidden="true">${ICONS.chevronsLeft}</span></button>`).join("")}</div></section>` : "";
  const nav = (dir, m, text, on) => `<button type="button" class="cal-nav-btn" data-action="open-recap" data-month="${esc(m)}" aria-label="${esc(text)}"${on ? "" : " disabled"}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="${dir === "prev" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"}"/></svg></button>`;
  const head = `<div class="recap-head"><button type="button" class="link-btn recap-back" data-action="switch-tab" data-tab="calendar">${HOME_ICONS.back}חזרה לימים</button></div>
    <div class="card recap-panel" data-recap-page="${esc(month)}">
      <div class="cal-header">${nav("prev", BoxLogProgress.shiftMonth(month, -1), "החודש הקודם", true)}<h2 class="cal-month recap-title" id="recapTitle">${esc(label)}</h2>${nav("next", next, "החודש הבא", next < now)}</div>
      ${stats}${share}${note}</div>`;
  return `
    <section class="scene-page ${PAGE_SCENES.calendar.className}" aria-labelledby="pageTitle-calendar">
      ${renderJournalHeader("pageTitle-calendar")}
      <div class="scene-sheet">${dkSplit(head, list, "recap")}</div>
    </section>`;
}
// The image is drawn before the tap (iOS drops the tap's permission across an await), once a month is shown.
async function prepareRecapShare(month) {
  const cards = window.boxlogShareCards;
  if (!cards || (recapShare && recapShare.month === month)) return;
  const slot = { month, status: "preparing", file: null, note: "" };
  recapShare = slot;
  try {
    const r = monthRecapFor(month);
    await cards.ensureFonts();
    const name = shownMemberName();
    const emoji = typeof window.communityProfileEmoji === "function" ? window.communityProfileEmoji() : "";
    slot.file = await cards.canvasToFile(cards.renderMonthCard({
      monthLabel: recapMonthLabel(month), memberName: name, memberEmoji: emoji, workouts: r.workouts, prs: r.prs,
      topLift: r.topLift ? r.topLift.name : "", topLiftDays: r.topLift ? r.topLift.days : 0,
      together: r.together, weeksMet: r.target > 0 ? r.weeksMet : null,
    }));
    slot.status = "ready";
  } catch (e) { slot.status = "failed"; }
  if (recapShare === slot && tab === "calendar" && recapMonth === month) render();
}
async function sendRecapShare() {
  const sh = recapShare;
  if (!sh || sh.status !== "ready" || !sh.file || !window.boxlogShareCards) return;
  const result = await window.boxlogShareCards.shareCard(sh.file);
  sh.note = result === "shared" ? "התמונה נשלחה לאפליקציה שבחרתם."
    : result === "downloaded" ? "התמונה נשמרה במכשיר, אפשר לצרף אותה ידנית."
    : result === "failed" ? "לא הצלחנו לשתף את התמונה במכשיר הזה." : "";
  const el = document.querySelector(".recap-note");
  if (el) el.textContent = sh.note;
}

// Kind numbers (BL-73): a count of nothing is a quiet dash, never "0 X" as a headline.
// Screen readers hear "עוד אין" in its place.
function kindStat(n) {
  const k = Number(n) || 0;
  return k > 0 ? `<bdi>${k}</bdi>` : `<span aria-hidden="true">—</span><span class="sr-only"><bdi dir="rtl">עוד אין</bdi></span>`;
}
function renderHistoryTab() {

  return `
    <section class="scene-page ${PAGE_SCENES.history.className}" aria-labelledby="pageTitle-history">
      ${renderJournalHeader("pageTitle-history")}
      <div class="scene-sheet">

    ${storageBannerHtml()}

    ${activeExercises().length > 0 ? `<h2 class="section-label sr-only">שיאים כלל-זמנים</h2>` : ""}
    ${activeExercises().length > 6 ? `
    <div class="search-box" style="margin:0 0 12px;">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
      <input id="historySearch" dir="auto" placeholder="חיפוש בתרגילים שלכם" aria-label="חיפוש בתרגילים שלכם" value="${esc(historySearch)}" />
    </div>` : ""}

    <div class="dk-split dk-split--records"><div class="dk-col dk-col--a">
    <div id="historyListArea" role="region" aria-label="שיאים כלל-זמנים"></div>
    </div><div class="dk-col dk-col--b">
    <!-- BL-127: on a wide screen the open lift's page stands beside the list (renderHistoryList). -->
    ${historyId ? `<div id="liftPageArea"></div>` : ""}

    <!-- BL-106: שיאים is the records list (S4). The week and weeks met live on היום and מעגלים,
         the trend of a lift on its own page; benchmarks, body weight and measures follow here. -->


    <!-- Below the exercises, not above them: the same order haimunia-app
         shows. A member opens התקדמות for their own lifts first; the named
         workouts are the second thing on the page, not the headline. -->
    ${historyId ? "" : `<!-- BL-107: on a single lift's page only that lift; these belong to the list. -->
    <div id="benchmarkArea"></div>

    <div id="bodyweightArea" role="region" aria-label="משקל גוף"></div>

    <div id="measureArea" role="region" aria-label="מדדי גוף"></div>`}
    </div></div>
      </div>
    </section>
  `;
}

// Was renderFooter() - same elements, same data-actions, same ids, same
// live-state computation on every call (confirmClear/importMessage/backup
// staleness), just regrouped into labeled sections for the new settings
// screen instead of one long stack of links glued under every tab's
// content. Called unconditionally from render() into #settingsBody, same
// "always regenerated into a normally-hidden container" treatment as
// renderNavMenuList().
function renderSettingsBody() {
  const p = meAppParts();
  return `<div class="settings-pane me-app" id="meAppGroups">${p.display}${p.cloud}${p.data}${p.help}${p.start}${p.about}${p.clear}</div>`;
}
function meAppParts() {
  // BL-107b: Settings is folded into Me. These are Me's app groups (display, the data on this
  // device, help, about), drawn once, in S4 rows, signed in or not. openSettings() opens Me here.
  const hasData = entries.length || wodEntries.length || bodyweightEntries.length || measureTypes.length;
  const days = daysSinceLastExport();
  // iOS evicts unvisited IndexedDB after ~7 days; a local export is the only safety net for someone
  // not already covered by automatic cloud backup, so their threshold sits under that window.
  const cloudCovered = typeof window.cloudSyncActive === "function" && window.cloudSyncActive();
  const staleThreshold = cloudCovered ? 30 : 5;
  const staleBackupNote = hasData && (days === null || days >= staleThreshold)
    ? `<div class="settings-warn" role="status">⚠️<span>${esc(days === null ? "עוד לא הורדתם קובץ גיבוי. ייצוא גיבוי כאן למטה." : `קובץ הגיבוי האחרון שהורדתם הוא מלפני ${days} ימים. ייצוא גיבוי כאן למטה.`)}</span></div>`
    : "";
  const backupSettingsPanel = typeof window.renderBackupSettingsPanel === "function" ? window.renderBackupSettingsPanel() : "";
  const storageLine = storageOK ? esc(typeof cloudStorageStatusText === "function" ? cloudStorageStatusText() : "נשמר במכשיר הזה בלבד, ללא שרת") : esc(storageErrMsg || "שמירה נכשלה. בדקו את מקום האחסון");
  const unseen = unseenReleaseNotes().length;
  const display = s4Group("תצוגה", `<div class="s4-card s4-card--pad">${renderAppearanceSection()}${renderTextScaleRow()}</div>`, ' id="meDisplay"');
  // BL-120: signed out there is no account to talk about, so the group says what it does, not where.
  // BL-118: the panel is one switch row with its status, and the row's own label is the title.
  const cloud = backupSettingsPanel ? s4Group("", `<div class="s4-backup">${backupSettingsPanel}</div>`, ' id="meCloud"') : "";
  // BL-118: the backup file is the page's main action, so it comes first. Where the cloud switch
  // shows, it carries the status, so the storage line here speaks only on a save error.
  const data = `<section class="s4-group settings-block" id="meData"><h2 class="s4-group__h settings-block-title">קובץ גיבוי</h2>
    ${staleBackupNote}
    <div class="s4-rows">
      ${s4Row({ icon: "file", title: "ייצוא גיבוי", sub: "כל האימונים בקובץ אחד", attrs: 'data-action="export-data"' })}
      ${s4Row({ icon: "upload", title: "ייבוא גיבוי", sub: "טעינת קובץ גיבוי קיים", attrs: 'data-action="import-data"' })}
    </div>
    ${storageOK && backupSettingsPanel ? "" : `<p class="s4-note"${storageOK ? "" : ' style="color:var(--color-danger);" role="alert"'}>${storageLine}</p>`}
    <p class="s4-note">קובץ הגיבוי הוא קובץ טקסט פשוט וכולל את יומן האימונים המלא, התרגילים והאימונים שהוספתם, משקל גוף ומדידות, בלי השם שלכם ובלי הגדרות. הוא יורד לתיקיית ההורדות של המכשיר ונשאר שם: במכשיר משותף כל מי שמשתמש בו יכול לפתוח אותו. שמרו אותו במקום בטוח, ומחקו אותו מההורדות אם אינכם צריכים אותו שם.</p></section>`;
  const help = s4Group("עזרה והתאמה", `<div class="s4-rows">
      ${s4Row({ icon: "spark", title: "מה חדש באפליקציה", attrs: 'data-action="open-release-notes"', end: (unseen ? `<span class="tab-badge" aria-label="${unseen} חדשים">${unseen}</span>` : "") + S4_CHEV })}
      ${s4Row({ icon: "map", title: "סיור באפליקציה", attrs: 'data-action="open-onboarding"' })}
      ${isStandalone() ? "" : s4Row({ icon: "home", title: "התקנה במסך הבית", attrs: 'data-action="show-install-hint"' })}
      ${s4Row({ icon: "help", title: "פנייה", sub: "תקלה, שאלה, גישה למידע או מחיקתו", attrs: 'data-action="open-support"' })}
    </div>`, ' id="meHelp"');
  const about = s4Group("אודות", `<div class="s4-rows">
      ${s4Row({ icon: "lock", title: "פרטיות", sub: "מה נשמר ואיפה. משקל גוף לא יוצא מהמכשיר.", tag: "a", attrs: 'href="./privacy.html" target="_blank" rel="noopener"' })}
      ${typeof window.renderSelfExportRow === "function" ? window.renderSelfExportRow() : ""}
      ${s4Row({ icon: "info", title: "תנאי שימוש", tag: "a", attrs: 'href="./terms.html" target="_blank" rel="noopener"' })}
    </div>`, ' id="meAbout"');
  // Deleting the log on this device: headed by what it does, the red on the control only, the confirm
  // in place naming its subject, ביטול first (BL-106).
  const clear = `<section class="s4-group settings-block" id="meClear"><h2 class="s4-group__h settings-block-title">מחיקת נתונים</h2>
    ${!confirmClear
      ? `<button class="s4-danger danger" data-action="ask-clear">${S4_ROW_ICONS.trash}מחיקת כל הנתונים מהמכשיר</button>`
      : `<div class="s4-card s4-card--pad" role="group" aria-label="מחיקת כל הנתונים"><p class="s4-note" style="margin:0 0 10px;">למחוק את הכל מהמכשיר הזה? לפני המחיקה יורד קובץ גיבוי.</p>
          <span class="s4-btns"><button class="s4-btn" data-action="cancel-clear">ביטול</button><button class="s4-danger danger" data-action="do-clear">כן, מחיקה</button></span></div>`}
    <p class="s4-note">מוחק מהמכשיר הזה את יומן האימונים, התרגילים והאימונים שהוספתם, משקל הגוף והמדידות. לפני המחיקה יורד אוטומטית קובץ גיבוי, כדי שתמיד תהיה דרך חזרה.</p>
    ${typeof window.renderBackupDeleteHtml === "function" ? window.renderBackupDeleteHtml() : ""}</section>`;
  // BL-117: the start date is about me, so it sits on פרופיל (in אודות only while there is no profile page).
  const start = s4Group("ותק", `<div class="s4-rows">
      ${s4Row({ icon: "cal", title: "מתי התחלתי להתאמן", sub: boxStartDate ? esc(fmtDate(boxStartDate)) : "לא הוגדר", attrs: 'data-action="edit-box-start-date"' })}
    </div>`, ' id="meStart"');
  return { display, cloud, data, help, about, clear, start };
}

// ---- Me as an index (BL-116) ----------------------------------------------------------------
// Me is a short list of rows, each opening its own page with one primary action: פרופיל, כניסה
// ושמירה, התראות, תצוגה, גיבוי, אודות. Every page is in the DOM (hidden), so a deep link or a test
// reaches any control; one is shown at a time. The circles layer (circles-ui.js) gives the pages it
// owns (profile, security, notifications, terms) through renderMePages(); the app adds its own.
let meOpenPage = "";
const ME_PAGE_ICONS = {
  profile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
};
function renderMePages(own) {
  const o = own || {};
  const p = meAppParts();
  const pages = [
    o.profile ? { id: "profile", title: "פרופיל", sub: o.profileSub || "", icon: ME_PAGE_ICONS.profile, html: o.profile + p.start } : null,
    o.security ? { id: "security", title: "כניסה ושמירה", sub: "קוד שחזור, Face ID, התנתקות", icon: "lock", html: o.security } : null,
    o.notif ? { id: "notif", title: "התראות", sub: o.notifSub || "", icon: ME_PAGE_ICONS.bell, html: o.notif, end: o.notifEnd } : null,
    { id: "display", title: "תצוגה", sub: "ערכת צבע, גודל טקסט", icon: "sun", html: p.display + (o.terms || "") },
    { id: "backup", title: "גיבוי", sub: o.profile ? "קובץ גיבוי, גיבוי לענן, מחיקה" : "קובץ גיבוי, גיבוי אוטומטי, מחיקה", icon: "file", html: p.data + p.cloud + (o.backupExtra || "") + p.clear },
    { id: "about", title: "אודות", sub: "מה חדש, פנייה, פרטיות והמידע שלכם", icon: "info", html: p.help + (o.profile ? "" : p.start) + p.about },
  ].filter(Boolean);
  if (!pages.some((pg) => pg.id === meOpenPage)) meOpenPage = "";
  // BL-127: on a wide screen the index stays beside the open page, so a page is always open there.
  if (!meOpenPage && isDesktopLayout()) meOpenPage = pages[0].id;
  const index = `<div class="s4-rows me-index" data-me-index="1"${meOpenPage && !isDesktopLayout() ? " hidden" : ""}>${pages.map((pg) => s4Row({ icon: pg.icon, title: esc(pg.title), sub: pg.sub ? esc(pg.sub) : "", attrs: `data-action="me-open-page" data-page="${pg.id}" aria-controls="mePage-${pg.id}"${meOpenPage === pg.id ? ' aria-current="true"' : ""}`, end: (pg.end || "") + S4_CHEV })).join("")}</div>`;
  const body = pages.map((pg) => `<section class="me-page" id="mePage-${pg.id}" data-me-page="${pg.id}" aria-labelledby="mePageTitle-${pg.id}"${meOpenPage === pg.id ? "" : " hidden"}>
    <div class="me-page__head"><button type="button" class="me-back" data-action="me-close-page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>אני</button><h2 class="me-page__title" id="mePageTitle-${pg.id}" tabindex="-1">${esc(pg.title)}</h2></div>
    ${meDedupeHeading(pg.html, pg.title)}</section>`).join("");
  return `<div class="settings-pane me-app me-pages" id="meAppGroups">${index}${body}</div>`;
}
window.renderMePages = renderMePages;
/** A page's first group heading that repeats the page's own title is kept for its labels but not
 *  shown: "התראות" under "התראות" reads twice. */
function meDedupeHeading(html, title) {
  const h = `<h2 class="s4-group__h">${esc(title)}</h2>`;
  const at = html.indexOf(h);
  return at < 0 ? html : html.slice(0, at) + `<h2 class="s4-group__h" hidden>${esc(title)}</h2>` + html.slice(at + h.length);
}
/** Opens one of Me's pages ("" for the index), in place, without a render. */
function openMePage(id) {
  meOpenPage = id || "";
  const root = document.getElementById("meAppGroups");
  if (!root) return;
  const index = root.querySelector("[data-me-index]");
  // BL-127: on a wide screen the index stays beside the page, and "back" shows the first page.
  const wide = isDesktopLayout();
  if (wide && !meOpenPage) { const first = root.querySelector("[data-me-page]"); if (first) meOpenPage = first.dataset.mePage; }
  if (index) index.hidden = !!meOpenPage && !wide;
  root.querySelectorAll("[data-me-page]").forEach((el) => { el.hidden = el.dataset.mePage !== meOpenPage; });
  root.querySelectorAll("[data-me-index] [data-page]").forEach((el) => { if (el.dataset.page === meOpenPage) el.setAttribute("aria-current", "true"); else el.removeAttribute("aria-current"); });
  const target = meOpenPage ? document.getElementById("mePageTitle-" + meOpenPage) : root.querySelector(`[data-page]`);
  try { window.scrollTo(0, 0); } catch (e) { /* jsdom */ }
  if (target && target.focus) target.focus({ preventScroll: true });
}
window.openMePage = openMePage;
/** Opens the Me page that holds what `x` (a selector or an element) names, unless one is already shown.
 *  For deep links to a Me control (and the end-to-end harness, which taps controls by selector). */
window.openMePageFor = function (x) {
  let els = [];
  try { els = typeof x === "string" ? Array.from(document.querySelectorAll(x)) : x ? [x] : []; } catch (e) { return false; }
  if (!els.length) return false;
  const shown = (el) => !el.closest("[data-me-page][hidden], [data-me-index][hidden]");
  if (els.some(shown)) return false;
  const pg = els[0].closest("[data-me-page]");
  if (!pg) return false;
  openMePage(pg.dataset.mePage);
  return true;
};

function updateLogQuickUI(field) {
  const valMap = { weight, reps, sets, durationSeconds };
  const inp = document.querySelector(`.stepper-val[data-action="step"][data-field="${cssSel(field)}"]`);
  if (inp) inp.value = valMap[field];
  if (field === "weight" && logEntryType === "reps") {
    const bv = document.getElementById("barbellVisual");
    if (bv) bv.innerHTML = renderBarbell(weight);
    // The weight stepper's floor tracks barWeight (total can't be less
    // than the empty bar) - but only for movements actually loaded on a
    // barbell (isBarbellMovement) - keep every element carrying data-min
    // in sync with it. A non-barbell movement (weighted pull-up, dumbbell
    // press, machine leg press, ...) keeps a plain 0 floor instead.
    if (isBarbellMovement(selectedId)) {
      document.querySelectorAll('[data-action="step"][data-field="weight"]').forEach((elm) => { elm.dataset.min = barWeight; });
    }
  }
  if (logEntryType === "reps") {
    const estEl = document.getElementById("estLineValue");
    if (estEl) estEl.textContent = estimate1RM(weight, reps) + ' ק״ג';
  } else if (field === "durationSeconds") {
    const durEl = document.getElementById("durationLineValue");
    if (durEl) durEl.textContent = formatDuration(durationSeconds);
  }
}

// Bound every numeric field at both ends. Previously only a floor was applied,
// so "1e12" typed into a weight box propagated straight through the app state.
// Every numeric stepper field (main log, WOD log, bodyweight, the WOD
// builder's per-movement/EMOM/time-cap fields, body measurements) used
// to require a matching branch added to four separate functions -
// fieldMax/getFieldValue/setFieldState/applyFieldValue - for every new
// field type. One config table now drives all four instead, so adding a
// field type is one entry, not four edits kept in sync by hand.
const FIELD_ACTIONS = {
  "step": {
    max: (field) => FIELD_MAX[field] ?? LIMITS.weight,
    get: (field) => ({ weight, reps, sets, durationSeconds })[field],
    set: (field, value) => {
      if (field === "weight") weight = value;
      else if (field === "reps") reps = value;
      else if (field === "sets") sets = value;
      else if (field === "durationSeconds") durationSeconds = value;
    },
    sync: (field) => updateLogQuickUI(field),
  },
  "wod-step": {
    max: (field) => FIELD_MAX[field] ?? LIMITS.weight,
    get: (field) => ({ wodMinutes, wodSeconds, wodRounds, wodReps, wodWeight, wodScaledWeight })[field],
    set: (field, value) => {
      if (field === "wodMinutes") wodMinutes = value;
      else if (field === "wodSeconds") wodSeconds = value;
      else if (field === "wodRounds") wodRounds = value;
      else if (field === "wodReps") wodReps = value;
      else if (field === "wodWeight") wodWeight = value;
      else if (field === "wodScaledWeight") wodScaledWeight = value;
    },
    sync: (field) => {
      const valMap = { wodMinutes, wodSeconds, wodRounds, wodReps, wodWeight, wodScaledWeight };
      const inp = document.querySelector(`.stepper-val[data-action="wod-step"][data-field="${cssSel(field)}"]`);
      if (inp) inp.value = valMap[field];
    },
  },
  "bw-step": {
    max: () => LIMITS.bodyweight,
    get: () => bwWeight,
    set: (field, value) => { bwWeight = value; },
    sync: () => {
      const inp = document.querySelector(`.stepper-val[data-action="bw-step"][data-field="bwWeight"]`);
      if (inp) inp.value = bwWeight;
      const bwBtn = document.querySelector(`[data-action="save-bw"]`);
      if (bwBtn) bwBtn.disabled = !(bwWeight > 0);
      // The save button's disabled state has to be patched here for the same
      // reason the measurement sibling below spells out at length: this path
      // patches the DOM in place and never calls render(), so an attribute
      // decided at render time goes stale the moment the stepper moves. Added
      // 2026-09-15 with the zero-bodyweight guard - without it the button
      // would render enabled at 70, stay enabled all the way down to 0, and
      // then stay disabled after the member stepped back up.
    },
  },
  "builder-movement-reps": {
    max: () => LIMITS.reps,
    get: (field) => builderMovements[field] ? builderMovements[field].reps : 0,
    set: (field, value) => { if (builderMovements[field]) builderMovements[field].reps = value; },
    sync: () => renderWodBuilderMovements(),
  },
  "builder-movement-weight": {
    max: () => LIMITS.weight,
    get: (field) => builderMovements[field] ? builderMovements[field].weight : 0,
    set: (field, value) => { if (builderMovements[field]) builderMovements[field].weight = value; },
    sync: () => renderWodBuilderMovements(),
  },
  "builder-movement-duration": {
    max: () => LIMITS.duration,
    get: (field) => builderMovements[field] ? builderMovements[field].durationSeconds : 0,
    set: (field, value) => { if (builderMovements[field]) builderMovements[field].durationSeconds = value; },
    sync: () => renderWodBuilderMovements(),
  },
  "builder-emom-minutes": {
    max: () => LIMITS.minutes,
    get: () => builderEmomMinutes,
    set: (field, value) => { builderEmomMinutes = value; },
    sync: () => {
      const inp = document.querySelector(`.stepper-val[data-action="builder-emom-minutes"]`);
      if (inp) inp.value = builderEmomMinutes;
    },
  },
  "builder-time-cap": {
    max: () => LIMITS.minutes,
    get: () => builderTimeCapMinutes,
    set: (field, value) => { builderTimeCapMinutes = value; },
    sync: () => {
      const inp = document.querySelector(`.stepper-val[data-action="builder-time-cap"]`);
      if (inp) inp.value = builderTimeCapMinutes;
    },
  },
  "wod-emom-step": {
    max: () => LIMITS.reps,
    get: (field) => typeof wodEmomReps[+field] === "number" ? wodEmomReps[+field] : 0,
    set: (field, value) => { wodEmomReps[+field] = value; },
    sync: (field, value) => {
      const inp = document.querySelector(`.stepper-val[data-action="wod-emom-step"][data-field="${cssSel(field)}"]`);
      if (inp) inp.value = value;
    },
  },
  "measure-step": {
    max: () => LIMITS.measurement,
    get: (field) => typeof measureValues[field] === "number" ? measureValues[field] : 0,
    set: (field, value) => { measureValues[field] = value; },
    sync: (field, value) => {
      const inp = document.querySelector(`.stepper-val[data-action="measure-step"][data-field="${cssSel(field)}"]`);
      if (inp) inp.value = value;
      // Live bug hunt (2026-09-11): "רישום מדידה — היום" silently did
      // nothing at value 0 (a fresh measure type's own default), with zero
      // feedback - a member could tap it repeatedly thinking it was broken.
      // The save button is disabled at 0 instead (see renderMeasureArea());
      // this stepper action is the ::-related, in-place-DOM-patch path
      // (see applyFieldValue() above - it calls only this sync(), never a
      // full render()), so the button's disabled state has to be kept in
      // sync here too, or it would stay stuck disabled after the member
      // raises the value above 0.
      const btn = document.querySelector(`[data-action="save-measurement"][data-id="${cssSel(field)}"]`);
      if (btn) btn.disabled = !(value > 0);
    },
  },
};

function clampField(action, field, value, min) {
  const lo = isFinite(min) ? min : 0;
  const hi = fieldMax(action, field);
  if (typeof value !== "number" || !isFinite(value)) return lo;
  return Math.min(hi, Math.max(lo, +value.toFixed(2)));
}

function getFieldValue(action, field) {
  const cfg = FIELD_ACTIONS[action];
  return cfg ? cfg.get(field) : 0;
}

// Pure state write, no DOM side effects — safe to call on every keystroke.
function setFieldState(action, field, value) {
  const cfg = FIELD_ACTIONS[action];
  if (cfg) cfg.set(field, value);
}

// Full commit: validates, writes state, and resyncs every dependent display
// (including the field's own text) — used by +/- buttons and on blur.
function applyFieldValue(action, field, value) {
  if (typeof value !== "number" || !isFinite(value)) {
    value = getFieldValue(action, field);
    if (typeof value !== "number" || !isFinite(value)) value = 0;
  }
  setFieldState(action, field, value);
  const cfg = FIELD_ACTIONS[action];
  if (cfg) cfg.sync(field, value);
}

// WHO HAD THE KEYBOARD, carried across a render (2026-09-16).
//
// REPORTED FROM A REAL PHONE: "when I press the type boxes it jumps off them,
// and I need to press again." Tapping a field in the community sign-in put the
// caret there, and a moment later the field lost it.
//
// Nothing was wrong with the field. render() replaces #content wholesale, and
// any render that lands while a member is typing destroys the very node that
// holds their focus - the browser then has nowhere to put it and drops it to
// <body>, closing the keyboard. It is invisible on a fast connection, because
// every pending request has already resolved before a human can tap. Over 4G,
// a profile or club-features response arriving 300ms after the tap lands
// squarely in the middle of it. That is why the SECOND tap always works: by
// then there is nothing left in flight to trigger another render.
//
// Identity, not the node: the node is gone by the time we look for it again.
// An id when the field has one, otherwise the owning form plus the field name,
// which is what every form in this app gives its inputs.
function focusFieldIdentity(el) {
  if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && el.tagName !== "SELECT")) return null;
  const content = document.getElementById("content");
  // Only fields inside the region render() actually replaces. A dialog or the
  // settings sheet lives elsewhere and keeps its own focus untouched.
  if (!content || !content.contains(el)) return null;
  if (el.id) return "#" + el.id;
  if (el.name && el.form && el.form.id) return el.form.id + "::" + el.name;
  return null;
}
function findFieldByIdentity(key) {
  if (!key) return null;
  try {
    if (key.charAt(0) === "#") return document.getElementById(key.slice(1));
    const at = key.indexOf("::");
    const form = document.getElementById(key.slice(0, at));
    return form && form.elements ? form.elements[key.slice(at + 2)] : null;
  } catch (e) { return null; }
}
let lastTabBarHtml = null;
let lastSideRailHtml = null;
let lastNavMenuHtml = null;
let lastSettingsHtml = null;
function render() {
  let content;
  // WHICH TOP-LEVEL TAB IS ON SCREEN, published for cloud.js (2026-09-15).
  //
  // cloud.js has its own state.ui.tab, but that is the COMMUNITY SUB-TAB
  // (feed / boards / directory / ...) - it never holds "manage", and reading
  // it as though it did is a mistake that renders a management panel and then
  // fills every section of it with "no permission".
  //
  // It needs this because permission questions there have two subjects now:
  // the signed-in member everywhere, and the separate management account
  // inside a management panel (see cloud.js's inMgmtContext()). "Which tab is
  // this?" is the only fact that distinguishes them, and app.js is the only
  // one that knows it.
  //
  // Set before the dispatch below, so it is already correct for the render
  // pass it describes as well as for the after-render and click handlers that
  // follow it.
  // Published for cloud.js, which reads it to decide whose screen a render is.
  window.haimuniaActiveTab = tab;
  try {
    if (tab === "add") {
      startLogFromLastLift();
      const selected = movementById(selectedId);
      content = renderLogTab();
      // COMM-360: only name the save action once a movement is actually
      // chosen - selected is always truthy (selectedId keeps a placeholder
      // id internally), so movementExplicitlyChosen is the real gate here,
      // matching the bottom-bar visibility check below.
      if (selected && movementExplicitlyChosen) {
        const prefix = editingEntryId ? "עדכון סט: " : ladderMode ? `הוספת סט ${currentLadderRounds().length + 1} ל${ladderPartnerId ? "סופרסט" : "סולם"}: ` : "רישום סט: ";
        document.getElementById("bottomBarBtn").dataset.action = "save-set";
        document.getElementById("saveBtnLabel").textContent = editingEntryId || ladderMode ? prefix + selected.name : "שמירת אימון";
      } else {
        // The bar is hidden in this state (see the display rule below), but
        // #bottomBarBtn/#saveBtnLabel are long-lived DOM nodes that survive
        // every tab switch, so whatever the last visible screen wrote stays
        // pinned there. A UX audit caught the mirror image of this on the
        // workouts tab, where the CTA still read "רישום סט" - keep the label
        // truthful for the screen that's actually up, hidden or not.
        document.getElementById("bottomBarBtn").dataset.action = "open-picker";
        document.getElementById("saveBtnLabel").textContent = "בחירת תרגיל";
      }
    } else if (tab === "history") {
      content = renderHistoryTab();
    } else if (tab === "calendar") {
      content = recapMonth ? renderRecapPage() : renderCalendarTab();
    } else if (tab === "medals") {
      content = renderAchievementsContent();
    } else if (tab === "wod") {
      content = renderWodTab();
      syncWodSaveCta(wodSubTab === "log" ? wodById(selectedWodId) : null);
    } else if (tab === "home" || tab === "me") {
      content = tab === "home"
        ? (typeof renderHomeApp === "function" ? renderHomeApp() : `<div class="empty">טוען…</div>`)
        : (typeof renderMeApp === "function" ? renderMeApp() : `<div class="empty">טוען…</div>`);
    } else {
      content = typeof renderCommunityApp === "function" ? renderCommunityApp() : `<div class="empty">המעגלים בטעינה</div>`;
      // Signed-out, loading and recovery branches share the same scene as
      // the signed-in feed, without changing their forms or auth flow.
      if (!content.includes('class="scene-page ')) {
        content = `<section class="scene-page ${PAGE_SCENES.community.className}" aria-labelledby="pageTitle-community">
          <div class="scene-page__intro"><h1 id="pageTitle-community" class="scene-page__title">מעגל</h1></div>
          <div class="scene-sheet">${content}</div></section>`;
      }
    }
  } catch (err) {
    console.error("render error:", err);
    // Security hunt (2026-09-11): the raw JS exception message used to be
    // shown here verbatim. It's already HTML-escaped via bidiText() (no
    // injection risk - the prior security pass's CHANGES.md entry already
    // closed that half), but the message itself can still name an internal
    // property/variable a developer never meant a member to see. Console
    // still gets the full detail for debugging; the screen gets a plain,
    // non-revealing line instead.
    content = `<div class="empty empty--error" role="alert">
      <p class="empty__title">המסך הזה לא נטען</p>
      <p>אפשר לרענן את האפליקציה או לעבור למסך אחר.</p>
    </div>`;
  }
  // BL-101: the יומן screens open on their segments; Me ends with what the menu used to hold.
  if (TAB_GROUP[tab] === "journal") {
    lastJournalTab = tab;
    // Under the screen's title, at the top of its sheet (the avatar sits beside the title).
    const seg = renderJournalSegments();
    content = content.includes('<div class="scene-sheet">') ? content.replace('<div class="scene-sheet">', () => '<div class="scene-sheet">' + seg) : seg + content;
  } else if (tab === "me") {
    // Me's app groups (Settings, folded in) are drawn by Me itself, before the account actions; when
    // the circles layer is missing they are added here, so the display and the backup never vanish.
    try { if (!content.includes('id="meAppGroups"')) content += renderMePages(null); } catch (err) { console.error("me groups render error:", err); }
    try { content += renderMeFooter(); } catch (err) { console.error("me footer render error:", err); }
  }
  try { renderHeaderAvatar(); } catch (err) { console.error("header avatar render error:", err); }
  const navMenuListEl = document.getElementById("navMenuList");
  if (navMenuListEl) {
    // Own try/catch, same reasoning as the tab-content one above: a
    // problem building the nav menu (e.g. cloud.js's community-preview
    // export mid-transition) must never take down the rest of render() -
    // in particular the content write and the post-render Community
    // hook below it, which is exactly the failure this guarded against
    // during development.
    // Written only when it changed (BL-106, community-render-cost): rewriting this closed list
    // and the closed Settings body below on every render was a fifth of a מעגלים render.
    try { const html = renderNavMenuList(); if (lastNavMenuHtml !== html || !navMenuListEl.firstChild) { navMenuListEl.innerHTML = html; lastNavMenuHtml = html; } }
    catch (err) { console.error("nav menu render error:", err); }
  }
  // BL-107b: Settings lives in Me now (renderSettingsBody draws Me's app groups); the old sheet stays empty.
  const settingsBodyEl = document.getElementById("settingsBody");
  if (settingsBodyEl && settingsBodyEl.firstChild) settingsBodyEl.innerHTML = "";
  const bottomTabBarEl = document.getElementById("bottomTabBar");
  if (bottomTabBarEl) {
    // Written only when it changed. The Circle and Home tabs load their data
    // asynchronously and re-render several times; rebuilding the bar each time
    // replaced the very button a finger had just touched, so the tap ended on a
    // detached node, its click was lost, and the app stayed where it was
    // ("tapping another tab stays on Circle").
    try {
      const barHtml = renderBottomTabBar();
      if (lastTabBarHtml !== barHtml || !bottomTabBarEl.firstChild) { bottomTabBarEl.innerHTML = barHtml; lastTabBarHtml = barHtml; }
    }
    catch (err) { console.error("bottom tab bar render error:", err); }
  }
  // BL-127: the side rail (desktop), written only when it changed, for the same reason as the bar.
  const sideRailEl = document.getElementById("sideRail");
  if (sideRailEl) {
    try { const railHtml = renderSideRail(); if (lastSideRailHtml !== railHtml || !sideRailEl.firstChild) { sideRailEl.innerHTML = railHtml; lastSideRailHtml = railHtml; } }
    catch (err) { console.error("side rail render error:", err); }
  }
  // COMM-360: the save action only appears once something is actually
  // chosen on either tab - same rule, applied symmetrically.
  document.getElementById("bottomBar").style.display = ((tab === "add" && movementExplicitlyChosen) || (tab === "wod" && wodSubTab === "log" && wodById(selectedWodId))) ? "flex" : "none";
  // §1.2 S6: the install prompt is a deferred question, so its gate has to
  // be re-checked as the member's situation changes rather than once at the
  // moment the browser offered it. No-op unless all four conditions hold.
  maybeShowInstallBanner();
  // Cloud.js's rerender() is literally window.render (see its own
  // definition) - so a community notification arriving, or being read,
  // already reaches here on the very next render with no separate event
  // wiring needed. Keeps the header badge honest on every tab, not only
  // while Community is open.
  updateNotificationsBadge();
  // Rendered after every tab's own content, not just Community's, so a
  // share triggered from Calendar/Progress can still show its confirm
  // dialog regardless of which tab is currently active.
  const cloudOverlay = typeof window.renderCloudConfirmDialog === "function" ? window.renderCloudConfirmDialog() : "";
  // The offline confirm sheet is concatenated LAST, after the community
  // overlays, for the same reason cloud.js concatenates its own last (see
  // COMM-234 there): every overlay here shares .modal-overlay and the same
  // fixed z-index:50, so two open at once stack by DOM order alone. The undo
  // bar is not in this concatenation at all any more and is not an overlay
  // either: it is written to #appToastDock below, inside #bottomNavWrap,
  // where it inherits that wrapper's z-index:30 and so still loses to every
  // one of these.
  // Immersive club redesign: one attribute drives every scene page's chrome
  // (header overlay, hidden brand-stripe, dark bottom bar) via CSS alone -
  // see body[data-scene] rules in index.html. Stamped on <body>, not #app:
  // #bottomNavWrap (the fixed save-bar + tab bar) is a SIBLING of #app in
  // the DOM, not a descendant (confirmed by reading the actual markup, not
  // assumed from IMPLEMENTATION_SPEC.md's illustrative sample), so an
  // #app-scoped attribute could never reach the bottom bar's own styling.
  // Removed entirely on a non-scene tab (Settings/Manage/dialogs keep the
  // ordinary light chrome).
  const scene = PAGE_SCENES[tab];
  if (scene) document.body.dataset.scene = scene.className; else delete document.body.dataset.scene;
  // Captured BEFORE the swap, restored after - see focusFieldIdentity.
  const focusKey = focusFieldIdentity(document.activeElement);
  let caret = null, typed = null;
  if (focusKey) {
    // selectionStart throws on input types that have no text selection
    // (number, email, date), so a failure here just means "no caret to keep".
    try { caret = { start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }; } catch (e) { caret = null; }
    // The value too, and ONLY for the focused field. A login name or an invite
    // code lives in the DOM and not in state, so the swap erased what the
    // member had typed as well as where they were - focus restored onto an
    // empty box would still read as "it ate what I wrote".
    //
    // Deliberately just this one field. setFieldErrors' own note is the reason:
    // a form that refills itself wholesale would be worse than the bug, because
    // it would resurrect fields the app cleared on purpose. Nothing clears a
    // field out from under the member's own cursor.
    try { typed = document.activeElement.value; } catch (e) { typed = null; }
  }
  // BL-27: a failed device read shows on every screen; Log, History and WODs draw it in place already.
  const loadBanner = storageLoadFailed && !["add", "history", "wod"].includes(tab) ? `<div class="load-failed-dock">${storageBannerHtml()}</div>` : "";
  document.getElementById("content").innerHTML = loadBanner + content + cloudOverlay + renderEditSheet() + renderAppConfirmSheet();
  // The toast is NOT part of #content any more - it is painted into its own
  // dock inside #bottomNavWrap so that it can be positioned against the
  // bottom nav instead of against the viewport (finding 1; see
  // renderToastBar()). Written on every render, including the one the
  // expiry timer fires, so clearing pendingToast still clears the bar.
  // Guarded because several unit tests build a #content in isolation.
  const toastDock = document.getElementById("appToastDock");
  if (toastDock) toastDock.innerHTML = renderToastBar();
  const contentPanel = document.getElementById("content");
  const activeNavItem = getNavItems().find((i) => i.tab === tab);
  if (activeNavItem && document.getElementById(activeNavItem.rowId)) contentPanel.setAttribute("aria-labelledby", activeNavItem.rowId);
  else contentPanel.removeAttribute("aria-labelledby");
  if (focusKey) {
    const again = findFieldByIdentity(focusKey);
    // Only when the swap is what took focus away. If the member has moved to
    // another control in the meantime, or a dialog has taken over, leave it
    // alone - restoring here would be the same theft in the other direction.
    const active = document.activeElement;
    if (again && (!active || active === document.body)) {
      try {
        // Value before focus: setting .value moves the caret to the end, so
        // the range below has to be applied after it.
        if (typed != null && again.value === "" && typed !== "") again.value = typed;
        again.focus();
        // Without this the caret returns to position 0 and the next keystroke
        // lands at the front of what they already typed.
        if (caret && caret.start != null) again.setSelectionRange(caret.start, caret.end);
      } catch (e) {}
    }
  }
  // BL-122: the day's note under the sets is read once the field is on screen.
  const noteLine = document.querySelector("[data-session-note]");
  if (noteLine && calNoteDate !== noteLine.dataset.sessionNote) loadSessionNoteFor(noteLine.dataset.sessionNote);
  try {
    if (tab === "add") {
      const dateInput = document.getElementById("logDateInput");
      if (dateInput) dateInput.addEventListener("change", (e) => {
        logDate = clampLogDate(e.target.value);
        logDateExplicitlyChosen = true;
        endLadder(); // a ladder is scoped to one day
        render();
      });
    }
    if (tab === "history") {
      renderHistoryListArea();
      renderBenchmarkArea();
      renderBodyweightArea();
      renderMeasureArea();
      const search = document.getElementById("historySearch");
      if (search) search.addEventListener("input", (e) => { historySearch = cleanStr(e.target.value, LIMITS.nameLen); renderHistoryListArea(); });
    }
    if (tab === "calendar") { if (recapMonth) prepareRecapShare(recapMonth); else renderCalendarGrid(); }
    if (tab === "wod") renderWodContent();
    if (tab === "medals" && typeof window.communityEnsureDataLoaded === "function") window.communityEnsureDataLoaded();
    if ((tab === "community" || tab === "home" || tab === "me") && typeof afterRenderCommunity === "function") afterRenderCommunity();
    // COMM-190. The PR/achievement prompts render in the global
    // cloud overlay and can show on any tab, so their focus management runs
    // after every render, not only Community's.
    if (tab !== "community" && tab !== "home" && tab !== "me" && typeof window.syncCloudDialogFocus === "function") window.syncCloudDialogFocus();
    // browser-check audit (dialog-back-button.mjs) found a real gap in the
    // history/back-button fix above APP_DIALOGS: the boot-time loop that
    // attaches a MutationObserver to each registered overlay
    // (`for (const key in APP_DIALOGS) { const el = document.getElementById(...)... }`)
    // only ever finds an overlay that is a PERMANENT node already in
    // index.html at that point (navMenu, settings, picker, achievements,
    // etc). appConfirmOverlay is not one of those - renderAppConfirmSheet()
    // is generated fresh and concatenated into #content's innerHTML on
    // every render, only while a confirm is open (see this function, a few
    // lines above: `... + renderAppConfirmSheet()`) - so at boot time
    // document.getElementById("appConfirmOverlay") is null, `if (el)`
    // is false, and NO observer is ever attached for it. The practical
    // effect measured in a real browser: opening the destructive-delete
    // confirm sheet pushed NO history entry, so a back-press while it was
    // open did not consume a reserved entry - it fell through to whatever
    // real entry preceded this app's own page, which on a fresh tab is the
    // browser's own initial about:blank, navigating the PWA away entirely.
    // That is a worse outcome than the original bug (silently doing
    // nothing): the single most safety-critical dialog in the app (it
    // gates deleting a logged set - the one thing in this app that cannot
    // be recreated) had no back-button protection at all, and a back-press
    // on it could look like the app crashing to a blank screen.
    // syncAppDialogHistoryState() itself is shape-agnostic (it reads
    // currentAppDialog(), not any one overlay's node) - calling it here,
    // after every render, the same call-based hook cloud.js's
    // syncCloudDialogFocus() above already relies on for its OWN
    // dynamically-rendered dialogs, closes the gap for appConfirm without
    // requiring every future dynamically-rendered dialog to remember to
    // reserve a permanent DOM node just to be observable.
    if (typeof syncAppDialogHistoryState === "function") syncAppDialogHistoryState();
  } catch (err) {
    console.error("post-render error:", err);
  }
}


// The אימונים save CTA, in one place. Two call sites set it - the full
// render() and renderWodContent()'s partial sub-tab update - and they had
// drifted into two copies of the same three lines. Design spec §3.6 adds a
// third state to it (unanswered -> disabled), and a rule with three states
// is one copy too many to keep in two places.
//
// Disabled rather than hidden: the member should see that filing this WOD is
// the next thing, and why it is not available yet. The reason is stated on
// screen by the helper line under the toggle, not left to be inferred from a
// greyed-out button - a disabled control with no explanation is the thing
// this spec section is complaining about elsewhere.
function syncWodSaveCta(w) {
  const btn = document.getElementById("bottomBarBtn");
  const label = document.getElementById("saveBtnLabel");
  if (!btn || !label) return;
  if (w) {
    btn.dataset.action = "save-wod";
    label.textContent = `${editingWodEntryId ? "עדכון" : "רישום"} אימון: ${w.name}`;
    const unanswered = !wodEffortAnswered(wodRx);
    btn.disabled = unanswered;
    btn.setAttribute("aria-disabled", String(unanswered));
    btn.style.opacity = unanswered ? ".45" : "";
  } else if (wodSubTab === "log") {
    // The label is a long-lived node and must not keep advertising another
    // screen's action just because the bar happens to be hidden right now -
    // the audit caught אימונים › רישום showing a CTA reading "רישום סט".
    btn.dataset.action = "open-wod-picker";
    label.textContent = "בחירת אימון";
    btn.disabled = false;
    btn.setAttribute("aria-disabled", "false");
    btn.style.opacity = "";
  }
}

// Design spec §3.6's last bullet: "סוג ניקוד: For Time" -> "איך מודדים: זמן"
// with a .term-sub gloss. Same treatment, and for the same reason, as the
// Rx/Scaled toggle three rows below it - a stat card that answers "how is
// this workout scored?" in an English term the member has never been given a
// definition for is not an answer. Hebrew leads, the English stays in
// parentheses so it remains learnable off the whiteboard at the box.
//
// The gloss strings are deliberately the SAME sentences the WOD builder's
// format chips already carry, so a member meets one explanation of AMRAP,
// not two slightly different ones. Those chips live in index.html's markup,
// so this is currently a second copy of that copy - noted for whoever owns
// that file; unifying it needs one of the two to move.
const SCORE_TYPE_LABELS = {
  time: "זמן (For Time)",
  amrap: "סבבים (AMRAP)",
  emom: "כל דקה (EMOM)",
  load: "משקל (Load)",
};
const SCORE_TYPE_GLOSS = {
  time: "כמה מהר סיימתם",
  amrap: "כמה סיבובים הספקתם",
  emom: "תרגיל חדש כל דקה",
  load: "המשקל הכי כבד שהרמתם",
};

function renderWodLogSection() {
  const w = wodById(selectedWodId);
  // UX audit: the default sub-tab of the אימונים tab used to be one grey
  // sentence with no interactive element anywhere on it except the three
  // sub-tab pills — two reviewers only escaped by guessing that "Benchmarks"
  // must be where workouts live.
  //
  // A design review diagnosed this as "one misplaced early return", the
  // open-wod-picker button below being unreachable behind it. Half right:
  // the early return is indeed the cause, but that button cannot simply move
  // above it — it dereferences the SELECTED wod (catColor(w.category),
  // w.name, w.desc, w.timeCapSeconds) and is the "change your mind"
  // affordance for a workout already chosen, so hoisting it would throw on
  // the very screen it was meant to fix. The empty state needs a door of its
  // own, which is what this is: the four-slot pattern (icon / what will be
  // here / what fills it / a real action), with the builder offered as the
  // secondary path since wodBuilder is otherwise reachable only from inside
  // the picker.
  // BL-115 (S4): with no WOD picked this is the library itself: search (my own WODs too), then the
  // named WODs by group. Tapping one opens it for logging; "+ WOD חדש" sits above (renderWodTab).
  if (!w) return `
    <button class="exercise-select wod-search" data-action="open-wod-picker">
      <span style="font-weight:700;">חיפוש בכל ה-WOD, גם שלי</span>
      <span class="flex items-center gap-6" style="color:var(--color-text-muted);">${ICONS.chevronsLeft}</span>
    </button>
    <h2 class="sr-only">בחרו WOD ונרשום אותו</h2>
    ${renderWodBenchmarksSection()}`;
  const best = formatWodBest(selectedWodId);
  const isToday = wodLogDate === todayISO();
  const dayWods = wodEntries.filter((e) => e.date === wodLogDate);
  const dayLabel = isToday ? "היום" : fmtDate(wodLogDate);
  const lastScaled = lastScaledAttempt(selectedWodId);
  const history = wodEntriesFor(selectedWodId).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));

  let inputsHtml = "";
  if (w.scoreType === "time") {
    inputsHtml = `<div class="steppers">
      ${renderStepper("wodMinutes", "דקות", wodMinutes, 1, 0, "wod-step")}
      ${renderStepper("wodSeconds", "שניות", wodSeconds, 5, 0, "wod-step")}
    </div>`;
  } else if (w.scoreType === "amrap") {
    inputsHtml = `<div class="steppers">
      ${renderStepper("wodRounds", "סבבים", wodRounds, 1, 0, "wod-step")}
      ${renderStepper("wodReps", "+ חזרות", wodReps, 1, 0, "wod-step")}
    </div>`;
  } else if (w.scoreType === "emom") {
    // Resync to this WOD's own rotation whenever it doesn't already match —
    // covers first-ever render, switching from a differently-shaped EMOM,
    // and switching in from a non-EMOM WOD. Prefills from the WOD's own
    // target reps, same "starting point, not a blank form" idea as
    // prefill-from-last elsewhere in the app.
    if (emomStateWodId !== w.id || wodEmomReps.length !== w.emomMovements.length) {
      wodEmomReps = emomPrefill(w);
      emomStateWodId = w.id;
    }
    // A rest station gets a label and no stepper; a timed station steps in
    // seconds. Its target weight, when it has one, goes in the label.
    inputsHtml = `
    <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin-bottom:6px;">EMOM ${w.emomMinutes}: לפי תרגיל, לכל סבב</div>
    <div class="steppers">
      ${w.emomMovements.map((name, i) => {
        const type = w.emomMovementTypes?.[i] || "reps";
        const weight = w.emomTargetWeights?.[i];
        const weightSuffix = weight ? ` (${weight} ק״ג)` : "";
        if (type === "rest") return `<div class="stepper" style="opacity:.7;"><span class="stepper-label">${i + 1}. מנוחה</span></div>`;
        if (type === "duration") return renderStepper(String(i), `${i + 1}. ${name}${weightSuffix}: שניות`, wodEmomReps[i], 5, 0, "wod-emom-step");
        return renderStepper(String(i), `${i + 1}. ${name}${weightSuffix}: חזרות`, wodEmomReps[i], 1, 0, "wod-emom-step");
      }).join("")}
    </div>`;
  } else {
    inputsHtml = `<div class="steppers">
      ${renderStepper("wodWeight", "משקל (ק״ג)", wodWeight, 2.5, 0, "wod-step")}
    </div>`;
  }

  return `
    <h2 class="sr-only">רישום תוצאת אימון</h2>
    ${editingWodEntryId ? `
    <div style="background:var(--color-accent-soft); border:1px solid var(--color-accent); border-radius:12px; padding:10px 14px; margin-bottom:12px; display:flex; align-items:center; justify-content:space-between;">
      <span style="color:var(--color-accent); font-weight:700; font-size:13px;">עריכת אימון קיים</span>
      <button data-action="cancel-edit-wod-entry" style="color:var(--color-text-muted); font-size:12px; text-decoration:underline;">ביטול</button>
    </div>` : ""}

    <button class="exercise-select" data-action="open-wod-picker">
      <div class="flex items-center gap-8">
        <div class="dot" style="background:${esc(catColor(w.category))}"></div>
        <div>
          <span style="font-weight:800; font-size:16px;">${bidiText(w.name)}</span>
          ${wodDescHtml(w)}
          ${w.timeCapSeconds ? `<div class="wod-desc" style="color:var(--color-accent);">מגבלת זמן: ${formatClock(w.timeCapSeconds)}</div>` : ""}
        </div>
      </div>
      <span class="flex items-center gap-6" style="color:var(--color-text-muted); font-size:12px; font-weight:600;">שינוי${ICONS.chevronsLeft}</span>
    </button>

    <div class="flex items-center gap-8" style="margin-bottom:12px;">
      ${dateFieldHtml({ id: "wodLogDateInput", value: wodLogDate, label: "תאריך רישום האימון", dots: true })}
      ${wodLogDate !== todayISO() ? `<button data-action="reset-wod-log-date" class="reset-date-btn">היום</button>` : ""}
    </div>

    ${history.length > 0 ? `
    <div style="background:var(--color-accent-soft); border:1px solid var(--color-accent); border-radius:14px; padding:12px 14px; margin-bottom:16px;">
      <div style="color:var(--color-accent); font-weight:800; font-size:13px; margin-bottom:8px;">↺ עשית את זה ${history.length === 1 ? "פעם אחת" : `${history.length} פעמים`} בעבר. השוואה למטה</div>
      <div class="flex items-center justify-between">
        <div>
          <div class="stat-label">שיא</div>
          <div class="mono" style="color:var(--color-accent); font-weight:800; font-size:16px;">${bidiUnit(best)}</div>
        </div>
        <div style="text-align:left;">
          <div class="stat-label">אחרון (${fmtDate(history[0].date)})</div>
          <div class="mono" style="font-weight:700; font-size:16px;">${bidiUnit(formatWodEntry(history[0]) + wodEffortTag(history[0].rx))}</div>
        </div>
      </div>
    </div>` : `
    <div class="stat-row">
      <div class="stat-card"><div class="stat-label">שיא</div><div class="stat-value mono" style="color:var(--color-accent);">${best}</div></div>
      <div class="stat-card"><div class="stat-label">איך מודדים</div><div class="stat-value" style="font-size:14px;">${esc(SCORE_TYPE_LABELS[w.scoreType] || "")}<span class="term-sub">${esc(SCORE_TYPE_GLOSS[w.scoreType] || "")}</span></div></div>
    </div>`}

    ${(() => {
      const recent = recentWodEntriesFor(selectedWodId);
      if (recent.length === 0) return "";
      return `
      <div style="margin-bottom:16px;">
        <div style="color:var(--color-text-muted); font-size:11px; font-weight:700; letter-spacing:.5px; margin-bottom:6px;">ב-14 הימים האחרונים</div>
        <div class="flex wrap gap-8">
          ${recent.map((e) => `<span class="mono" style="background:var(--color-surface-sunken); border-radius:10px; padding:6px 10px; font-size:12.5px; font-weight:700; color:var(--color-text-muted);">${bidiUnitHtml(`${esc(fmtDate(e.date))}: <span style="color:var(--color-text);">${esc(formatWodEntry(e))}</span>${esc(wodEffortTag(e.rx))}`)}</span>`).join("")}
        </div>
      </div>`;
    })()}

    <div id="wodFlashBox" class="flex items-center justify-center" style="display:none; gap:6px; color:var(--color-on-pr); font-weight:800; font-size:14px; background:var(--color-pr-fill); border:2px solid var(--color-pr); border-radius:14px; padding:10px 0; margin-bottom:16px;">${ICONS.flame}<span data-wod-flash-label>שיא חדש!</span></div>

    <!-- Design spec §3.6. Hebrew-first with the English kept in parentheses,
         so Rx and Scaled stay LEARNABLE rather than disappearing - the member
         will meet both words on the whiteboard at the box, and an app that
         hides them leaves her unable to read it. The .term-sub gloss under
         each is tier-1 permanent disclosure: it is the answer to "which one
         was I?", which is the actual question, and it never has to be tapped
         for. The heading asks the question in words instead of leaving two
         bare nouns to be interpreted.
         .rx-toggle.unset draws the dashed "nothing chosen yet" frame - an
         unmade choice must not look like a made one, which is precisely how
         the old pre-selected Rx read. All of this CSS already shipped in
         index.html and was inert until these labels existed. -->
    <div style="color:var(--color-text); font-weight:700; font-size:13px; margin-bottom:6px;">איך ביצעתם את האימון?</div>
    <div class="rx-toggle ${wodRx === null ? "unset" : ""}" role="radiogroup" aria-label="איך ביצעתם את האימון">
      <button class="rx-btn ${wodRx === true ? "active-rx" : ""}" data-action="set-rx" data-rx="1" role="radio" aria-checked="${wodRx === true}">מלא (Rx)<span class="term-sub">בדיוק כפי שנכתב</span></button>
      <button class="rx-btn ${wodRx === false ? "active-scaled" : ""}" data-action="set-rx" data-rx="0" role="radio" aria-checked="${wodRx === false}">מותאם (Scaled)<span class="term-sub">במשקלים שמתאימים לי</span></button>
      <button class="rx-btn ${wodRx === WOD_EFFORT_PLUS ? "active-plus" : ""}" data-action="set-rx" data-rx="plus" role="radio" aria-checked="${wodRx === WOD_EFFORT_PLUS}">מוגבר (Rx+)<span class="term-sub">כבד מהמוגדר</span></button>
    </div>
    ${wodRx === null ? `<div class="footer-note" role="status" style="color:var(--color-accent); margin-top:-10px; margin-bottom:16px;">בחרו איך ביצעתם את האימון</div>` : ""}

    <input id="wodPartnerTagInput" class="text-input" dir="auto" maxlength="${LIMITS.partnerTag}" style="margin-bottom:16px;" placeholder="עם פרטנר? (אופציונלי, לדוגמה עם דנה)" aria-label="שם הפרטנר (אופציונלי)" value="${esc(wodPartnerTag)}" />

    ${wodRx === false ? `
    <div class="steppers" style="margin-bottom:16px;">
      ${renderStepper("wodScaledWeight", "משקל מותאם (ק״ג)", wodScaledWeight, 2.5, 0, "wod-step")}
    </div>
    <input id="wodNotesInput" class="text-input" dir="auto" style="margin-bottom:8px;" placeholder="שינוי בתרגיל? (אופציונלי, לדוגמה מתח עם רצועה)" aria-label="שינוי בתרגיל (אופציונלי)" value="${esc(wodNotes)}" />
    <div class="flex items-center justify-between" style="margin-bottom:16px;">
      ${lastScaled ? `<button data-action="copy-last-scaled" style="color:var(--color-text-muted); font-size:12px; text-align:right;">↺ בפעם הקודמת: ${lastScaled.notes ? bidiText(lastScaled.notes) + ", " : ""}${formatWodEntry(lastScaled)}</button>` : `<span style="color:var(--color-text-muted); font-size:12px;">פעם ראשונה שמתאימים את זה</span>`}
    </div>` : ""}

    ${inputsHtml}

    ${dayWods.length === 0 ? `
    <div class="empty">${isToday ? "עדיין לא נרשמו אימונים היום." : `עדיין לא נרשמו אימונים ב-${esc(dayLabel)}.`}</div>` : `
    <button class="exercise-row" data-action="view-log-wod-date-calendar" style="margin-bottom:0;">
      <div class="flex items-center gap-8">
        ${dayWods[0].isPR ? ICONS.flame : ""}
        <div style="text-align:right;">
          <div style="font-weight:700; font-size:13px;">אחרון: ${bidiText(wodById(dayWods[0].wodId) ? wodById(dayWods[0].wodId).name : "?")}: ${formatWodEntry(dayWods[0])} (${wodEffortLabel(dayWods[0].rx)})</div>
          <div style="color:var(--color-text-muted); font-size:11px;">${dayWods.length} אימון${dayWods.length === 1 ? "" : "ים"} נרשמו ${isToday ? "היום" : `ב-${esc(dayLabel)}`}</div>
        </div>
      </div>
      <span class="flex items-center gap-6" style="color:var(--color-text-muted); font-size:12px; font-weight:600;">צפייה ביום${ICONS.chevronsLeft}</span>
    </button>`}
  `;
}

function renderWodDetailCard(w) {
  const list = wodEntriesFor(w.id);
  if (list.length === 0) return "";
  // EMOM has no single comparable score (see bestWodScore/scoreValue) — a
  // PR-trend chart would either be misleadingly flat or falsely mark every
  // attempt as a "PR". Skip the chart for it; the per-attempt list below
  // (with formatWodEntry's per-movement reps) is the useful part.
  const isEmom = w.scoreType === "emom";
  let chartHtml = "";
  if (!isEmom) {
    const sorted = list.slice().sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts);
    // Live bug hunt (2026-09-11): two fixes so this chart's PR dots can never
    // disagree with the real per-entry isPR flag in the attempt list right
    // below it again:
    //  1. STRICT comparison, not inclusive - an exact tie is not a second PR
    //     (matches saveWod()'s own < / > check on the stored flag).
    //  2. Rx and Scaled tracked as separate running bests, matching
    //     bestWodScore()'s own rx-aware fix - a Scaled attempt no longer
    //     "beats" an earlier Rx one just because they share a scoreType.
    //
    // RX+ (2026-09-19) is the twin of that second fix, and the reason this is
    // a Map keyed on the effort rather than the two named variables it used to
    // be: bestWodScore() buckets by strict equality on e.rx, so with a third
    // value the old `e.rx ? rxBucket : scaledBucket` would have filed Rx+ with
    // Rx here while the stored isPR flag put it on its own - the chart dots
    // disagreeing with the attempt list underneath them, which is exactly what
    // fix 1 and 2 were for. One bucket per distinct answer, from the data.
    const lower = scoreLowerIsBetter(w.scoreType);
    const worstPossible = lower ? Infinity : -Infinity;
    const bestSoFar = new Map();
    const chartData = sorted.map((e) => {
      const val = scoreValue(e);
      const bucket = String(e.rx);
      const prevBest = bestSoFar.has(bucket) ? bestSoFar.get(bucket) : worstPossible;
      const isPR = lower ? val < prevBest : val > prevBest;
      bestSoFar.set(bucket, lower ? Math.min(prevBest, val) : Math.max(prevBest, val));
      return { dateLabel: fmtDate(e.date), est1RM: val, isPR };
    });
    chartHtml = renderChart(chartData);
  }
  const recent = list.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 8);
  return `
    <div class="chart-card" style="margin-top:-4px; border-top-left-radius:0; border-top-right-radius:0; border-top:none;">
      <div class="flex items-center justify-between" style="margin-bottom:12px;">
        <span style="font-weight:800; font-size:15px;">${bidiText(w.name)}</span>
        ${isEmom ? "" : `<span class="mono" style="color:var(--color-accent); font-weight:700; font-size:13px;">${bidiUnit(`שיא: ${formatWodBest(w.id)}`)}</span>`}
      </div>
      ${chartHtml}
      <div class="log-list" style="margin-top:12px;">
        ${recent.map((e) => `
          <div class="log-row" style="${e.notes ? "flex-direction:column; align-items:stretch; gap:4px;" : ""}">
            <div class="flex items-center justify-between" style="width:100%;">
              <div class="flex items-center gap-8">
                ${e.isPR ? ICONS.flame : ""}
                <span style="color:var(--color-text-muted); font-size:12px;">${fmtDate(e.date)}</span>
                <span style="color:var(--color-text-muted); font-size:11px;">${wodEffortLabel(e.rx)}${e.partnerTag ? ` · ${bidiText(e.partnerTag)}` : ""}</span>
              </div>
              <span class="flex items-center gap-6">
                <span class="mono" style="font-size:13px;">${bidiUnit(formatWodEntry(e))}</span>
                ${typeof window.renderShareControl === "function" ? window.renderShareControl("wod_entry", e.id) : ""}
              </span>
            </div>
            ${e.notes ? `<div style="color:var(--color-text-muted); font-size:12px;">${bidiText(e.notes)}</div>` : ""}
          </div>`).join("")}
      </div>
    </div>`;
}

function renderWodHistoryListArea() {
  const area = document.getElementById("wodHistoryListArea");
  if (!area) return;
  const q = wodHistorySearch.trim().toLowerCase();
  const active = activeWods().filter((w) => w.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  if (activeWods().length === 0) {
    // This is the WOD tab's היסטוריה sub-tab with nothing in it, and the line
    // it used to carry - "רשמו אימון כדי להתחיל לראות התקדמות" - was written
    // for the PROGRESS screen and pasted here. It described a different
    // screen's job: history is not a trend, it is the record of what you did
    // and the best you have done at each one. Says what WILL be here instead,
    // which is also the honest answer to "why is this empty".
    //
    // Its twin on the progress tab (renderHistoryListArea, "רשמו סט כדי
    // להתחיל לראות התקדמות") is deliberately NOT changed: that screen really
    // is about progress, and there the sentence is correct.
    // BL-82: the empty state is a drawing, not only a line of text.
    const emptyArt = ICONS.dumbbell;
    // Composed above the sink: the icon is this app's own static markup (ICONS), never member text.
    const emptyHtml = `<div class="flex col items-center" style="padding:40px 0; gap:8px;">${emptyArt}<span style="color:var(--color-text-muted); font-size:13px;">עוד לא נרשם כאן אימון. כל אימון שתרשמו יופיע כאן עם השיא שלכם בו</span></div>`;
    area.innerHTML = emptyHtml;
    return;
  }
  if (active.length === 0) {
    const noneHtml = `<div style="color:var(--color-text-muted); text-align:center; padding:20px 0; font-size:13px;">לא נמצא אימון התואם ל-"${bidiText(wodHistorySearch)}"</div>`;
    area.innerHTML = noneHtml;
    return;
  }
  area.innerHTML = active.map((w) => {
    const row = `
      <button class="exercise-row ${wodHistoryId === w.id ? "active" : ""}" data-action="select-wod-history" data-id="${esc(w.id)}" style="${wodHistoryId === w.id ? "margin-bottom:0; border-bottom-left-radius:0; border-bottom-right-radius:0;" : ""}">
        <div class="flex items-center gap-8">
          <span style="display:inline-flex; transition:transform .2s; transform:rotate(${wodHistoryId === w.id ? "90deg" : "180deg"});">${ICONS.chevron}</span>
          <div class="dot" style="background:${esc(catColor(w.category))}"></div>
          <span style="font-weight:700; font-size:14px;">${bidiText(w.name)}</span>
        </div>
        <span class="mono" style="color:var(--color-accent); font-weight:700; font-size:14px;">${bidiUnit(formatWodBest(w.id))}</span>
      </button>`;
    const detail = wodHistoryId === w.id ? renderWodDetailCard(w) + `<div style="height:8px;"></div>` : "";
    return row + detail;
  }).join("");
}

function renderWodHistorySection() {
  return `
    ${activeWods().length > 0 ? `
    <h2 class="section-label">שיאים כלל-זמנים</h2>
    <div class="search-box" style="margin:0 0 12px;">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
      <input id="wodHistorySearch" dir="auto" placeholder="חיפוש באימונים שלכם" aria-label="חיפוש באימונים שלכם" value="${esc(wodHistorySearch)}" />
    </div>` : `<h2 class="sr-only">שיאים כלל-זמנים</h2>`}
    <div id="wodHistoryListArea" role="region" aria-label="שיאים כלל-זמנים"></div>
  `;
}

// The drill-in marker below is U+203A ">", not U+2039 "<": both are
// Bidi_Mirrored, so inside this RTL page the engine draws each one flipped.
// Authoring ">" is what actually paints the left-pointing chevron every
// other drill-in row in the app shows (ICONS.chevronsLeft, and the settings
// navrow's scaleX(-1) chevron) - "forward" is leftward here, same rule the
// calendar's cal-next arrow follows.
// Grouped by Girls/Heroes (the only two categories WOD_LIBRARY actually
// uses) with the same .cat-group/.cat-head pattern the exercise/strength
// pickers already use, instead of one flat undifferentiated list. Hebrew
// labels are local to the WOD library, not catLabel()'s CATEGORY_LABELS
// table - that table is scoped to strength MOVEMENT categories
// (Squat/Deadlift/…) and mixing WOD-library categories into it would blur two
// different classification systems that happen to share the word "category".
//
// ONE TABLE, BOTH SCREENS, which is the part that was missing. Reported from
// a real phone: "the same benchmark category is called בנות in the library
// and GIRLS in the workout picker". Both are right about their own screen and
// the app was wrong overall - the catalogue read this table and the picker
// read catLabel(), where Girls/Heroes are identity entries, so one group had
// two names three taps apart.
//
// The fix is to give the picker this table too (wodCatLabel below), NOT to
// put Hebrew into CATEGORY_LABELS. test/community-term-disclosure.test.mjs
// pins that map as an identity map on an explicit product decision - "Back
// Squat" and "Fran" are what the coach says on the floor, and translating
// the movement vocabulary would put the picker, the progress panel, the
// calendar and the achievement headers into a different language from the
// whiteboard. A benchmark GROUP heading is not movement vocabulary; the six
// movement categories are, and they are untouched.
const WOD_LIBRARY_CATEGORY_LABELS = { Girls: "בנות", Heroes: "גיבורים" };
// The WOD picker also lists Custom, which is not a benchmark group
// and has no Hebrew name of its own - they fall through to catLabel(), so
// this is the library's table where it has an answer and the shared one
// everywhere else.
// BL-120: a library WOD's Hebrew line first, the English under it; a custom WOD shows its own text.
function wodDescHtml(w) {
  if (!w || !w.desc) return "";
  const he = Object.prototype.hasOwnProperty.call(WOD_DESC_HE, w.id) ? WOD_DESC_HE[w.id] : "";
  return he ? `<div class="wod-desc">${bidiText(he)}</div><div class="wod-desc wod-desc--en" lang="en">${bidiText(w.desc)}</div>` : `<div class="wod-desc">${bidiText(w.desc)}</div>`;
}
function wodCatLabel(cat) {
  return Object.prototype.hasOwnProperty.call(WOD_LIBRARY_CATEGORY_LABELS, cat)
    ? WOD_LIBRARY_CATEGORY_LABELS[cat]
    : catLabel(cat);
}
// Fresh-eyes audit: a trainee-persona review named this exact screen -
// "Isabel — 30 Snatches", "Diane — 21-15-9 Deadlifts & HSPU" - as pure
// CrossFit jargon with nothing on it to explain a Thruster, an HSPU or a
// Snatch to someone who has never heard the words. Community already
// ships a real, maintained glossary covering exactly these terms
// (cloud.js's TERM_GLOSSARY), just three taps deep in Community Settings
// and useless to a trainee who has not joined Community at all - this
// offline screen needs no Community account, so its own link to the same
// glossary has to work with no Community account either.
// window.openTermGlossary is undefined until cloud.js's own module-level
// code runs (script order: cloud.js loads before app.js in index.html),
// so it is always present by the time a render can happen - the
// typeof guard only protects a test harness that loads app.js alone.
function renderWodGlossaryLink() {
  if (typeof window.openTermGlossary !== "function") return "";
  return `<button class="link-btn" data-action="open-wod-glossary" style="display:block; margin:0 0 10px;">מילון מונחים: WOD, AMRAP, Thruster ועוד</button>`;
}
function renderWodBenchmarksSection() {
  const groups = Object.entries(
    WOD_LIBRARY.reduce((acc, w) => { (acc[w.category] = acc[w.category] || []).push(w); return acc; }, {})
  );
  return renderWodGlossaryLink() + groups.map(([cat, list]) => `
    <div class="cat-group">
      <div class="cat-head"><h2 class="cat-name">${esc(wodCatLabel(cat))}</h2></div>
      ${list.map((w) => `<button class="movement-btn" data-action="select-benchmark" data-id="${esc(w.id)}">
        <div><span style="font-weight:700;">${bidiText(w.name)}</span>${wodDescHtml(w)}</div>
        <span class="wod-chev" aria-hidden="true">${ICONS.chevronsLeft}</span>
      </button>`).join("")}
    </div>`).join("");
}

// BL-107: the builder's movement groups in Hebrew (the stored category keys stay English).
const WOD_MOVE_CAT_HE = { Gymnastics: "משקל גוף", Weightlifting: "הרמות משקל", Dumbbell: "משקולות יד", Kettlebell: "קטלבל", "Odd Object": "חפצים", Monostructural: "סיבולת" };
function wodMoveCatLabel(cat) { return Object.prototype.hasOwnProperty.call(WOD_MOVE_CAT_HE, cat) ? WOD_MOVE_CAT_HE[cat] : catLabel(cat); }
function renderWodTab() {
  return `
    <section class="scene-page ${PAGE_SCENES.wod.className}" aria-labelledby="pageTitle-wod">
      ${renderJournalHeader("pageTitle-wod")}
      <div class="scene-sheet">

    ${storageBannerHtml()}
    <!-- BL-115 (S4 יומן › WOD): no second row of tabs. The library first, "+ WOD חדש" above it and
         "התוצאות שלי" beside it; a picked WOD (or my results) has one way back to the library. -->
    <div class="wod-top">${wodSubTab === "log" && !wodById(selectedWodId)
      ? `<button type="button" class="primary-btn wod-new-top" data-action="open-wod-builder" data-name="">${HOME_ICONS.plus}WOD חדש</button><button type="button" class="link-btn wod-view-link" data-action="switch-wod-subtab" data-subtab="history">התוצאות שלי</button>`
      : `<button type="button" class="link-btn wod-back" data-action="wod-library">${ICONS.chevronsLeft.replace("m15 6-6 6 6 6", "m9 6 6 6-6 6")}לספריית ה-WOD</button>`}</div>
    <div id="wodContent" role="region" aria-label="${wodSubTab === "history" ? "התוצאות שלי" : wodSubTab === "log" && !wodById(selectedWodId) ? "ספריית ה-WOD" : "רישום WOD"}"></div>
      </div>
    </section>
  `;
}

function renderWodContent() {
  const el = document.getElementById("wodContent");
  if (!el) return;
  el.innerHTML = wodSubTab === "log" ? renderWodLogSection() : wodSubTab === "benchmarks" ? renderWodBenchmarksSection() : renderWodHistorySection();
  if (wodSubTab === "log") {
    const notesInput = document.getElementById("wodNotesInput");
    if (notesInput) notesInput.addEventListener("input", (e) => { wodNotes = cleanStr(e.target.value, LIMITS.notesLen); });
    const partnerInput = document.getElementById("wodPartnerTagInput");
    if (partnerInput) partnerInput.addEventListener("input", (e) => { wodPartnerTag = cleanStr(e.target.value, LIMITS.partnerTag); });
    const dateInput = document.getElementById("wodLogDateInput");
    if (dateInput) dateInput.addEventListener("change", (e) => {
      wodLogDate = clampLogDate(e.target.value);
      wodLogDateExplicitlyChosen = true;
      renderWodContent();
    });
  }
  if (wodSubTab === "history") {
    renderWodHistoryListArea();
    const search = document.getElementById("wodHistorySearch");
    if (search) search.addEventListener("input", (e) => { wodHistorySearch = cleanStr(e.target.value, LIMITS.nameLen); renderWodHistoryListArea(); });
  }
}

// ---------- Picker ----------
let pickerOpen = false;
// "primary" (the normal case — picking selectedId) or "partner" (picking
// the second exercise of an active superset — see setLadderPartner).
let pickerTarget = "primary";
function syncPickerViewport() {
  const overlay = document.getElementById("pickerOverlay");
  if (!overlay) return;
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  overlay.style.height = vh + "px";
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", () => { if (pickerOpen) syncPickerViewport(); });
}
let pickerOpenerEl = null;
function openPicker(target) {
  pickerOpen = true;
  pickerOpenerEl = document.activeElement;
  pickerTarget = target === "partner" ? "partner" : "primary";
  document.body.style.overflow = "hidden";
  syncPickerViewport();
  document.getElementById("pickerOverlay").classList.add("open");
  const search = document.getElementById("pickerSearch");
  search.value = "";
  renderPickerList("");
  setTimeout(() => search.focus(), 50);
}
// Routes a picked movement id to the right place depending on pickerTarget:
// the normal exercise selection, or the active ladder's superset partner.
function choosePickedMovement(id) {
  if (pickerTarget === "partner") { setLadderPartner(id); return; }
  if (id !== selectedId) endEntryEditIfActive();
  selectedId = id;
  movementExplicitlyChosen = true; // COMM-360
  syncLogEntryTypeToSelection();
  applyLastSessionValues(id);
  endLadder();
  // BL-102: "תרגיל אחר" on Home's card comes back to the card, on the picked lift's numbers.
  if (tab === "home") homeStartLift(id);
}

// The log form's starting values for an EMOM: each station's own target -
// seconds for a timed station, reps otherwise, 0 for rest. Shared by the
// picker and the render-time resync so the two cannot disagree.
function emomPrefill(w) {
  return w.emomMovements.map((_, i) => (w.emomMovementTypes?.[i] === "duration" ? w.emomTargetDurations?.[i] : w.emomTargetReps?.[i]) || 0);
}
function choosePickedWod(id) {
  const next = wodById(id);
  if (!next) return;
  if (id !== selectedWodId) {
    endWodEditIfActive();
    wodNotes = "";
    wodEmomReps = next.scoreType === "emom" ? emomPrefill(next) : [];
    emomStateWodId = next.scoreType === "emom" ? next.id : null;
  }
  selectedWodId = id;
}
function closePicker() {
  pickerOpen = false;
  document.body.style.overflow = "";
  document.getElementById("pickerOverlay").classList.remove("open");
  restoreFocus(pickerOpenerEl);
  pickerOpenerEl = null;
}

// ---- Shared Escape + Tab-trap for app.js's own full-page overlays ----
// COMM-328. Originally only the nav menu and Settings were wired into this
// (see history) - the other 8 dialogs (picker, WOD picker/builder,
// celebration, achievements, notifications, onboarding, welcome) had only a
// hand-copied backdrop-click guard each, no Escape-to-close or focus
// trapping. All 8 are registered below, alongside navMenu/settings.
// escapable defaults true; onboarding/welcome opt out (def.escapable =
// false) since they're a first-run flow meant to be stepped through
// deliberately, not dismissed by an accidental Escape - they still get the
// Tab trap and focus restore, just not the close-on-Escape behavior.
const APP_DIALOGS = {};
function registerAppDialog(key, def) { APP_DIALOGS[key] = Object.assign({ escapable: true }, def); }
function currentAppDialog() {
  for (const key in APP_DIALOGS) { if (APP_DIALOGS[key].isOpen()) return APP_DIALOGS[key]; }
  return null;
}
// RELEASE THE BACKGROUND SCROLL LOCK ONLY WHEN THE LAST DIALOG CLOSES.
//
// Live bug hunt, fresh round 5 (2026-09-15). Every dialog's open routine sets
// body.style.overflow = "hidden" and every close routine cleared it
// unconditionally - which is correct for one dialog and wrong the moment one
// is opened from inside another. Support opens from a row INSIDE the still
// open Settings sheet; closing Support unlocked the page while Settings was
// still on screen, and the background then scrolled behind it. The same holds
// for any confirm raised from inside another dialog.
//
// This is the same shape as round 4's focus bug - a nested close that only
// handled the "everything is closed now" case - found in a different shared
// resource. That fix was scoped to focus in the community layer; this is the
// app layer's scroll lock, and it was never revisited.
//
// Called AFTER the closing dialog's own isOpen() has already gone false, so
// it asks a simple question: is anything still open?
function releaseScrollLockIfLastDialog() {
  if (currentAppDialog()) return;
  document.body.style.overflow = "";
}
function appDialogFocusables(overlayId) {
  const el = document.getElementById(overlayId);
  if (!el) return [];
  // a[href], not a bare [href]: a decorative <use href="#..."> matches a
  // bare [href] selector too and would land in the Tab trap.
  return Array.from(el.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter((n) => !n.disabled && n.getClientRects().length > 0);
}
function focusFirstAppDialogEl(overlayId) {
  const f = appDialogFocusables(overlayId);
  if (f.length) f[0].focus();
}
document.addEventListener("keydown", (e) => {
  const dlg = currentAppDialog();
  if (!dlg) return;
  // Live bug hunt (2026-09-11): flushDeferredCelebration() was only wired
  // into closeOnboarding() and the tail of the generic click handler below -
  // closing a dialog via Escape left a celebration deferred behind it stuck
  // until some unrelated later click happened to flush it, popping up
  // completely disconnected from the moment it was actually earned.
  if (e.key === "Escape") { if (dlg.escapable) { e.preventDefault(); dlg.close(); flushDeferredCelebration(); } return; }
  if (e.key !== "Tab") return;
  const focusables = appDialogFocusables(dlg.overlayId);
  if (!focusables.length) return;
  const first = focusables[0], last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
// Registered FIRST, ahead of every other dialog below: currentAppDialog()
// returns the first open entry in insertion order, and askAppConfirm() is
// always a modal-on-modal - it can fire while the WOD picker or Settings is
// still up. Escape has to close the confirm, not the thing underneath it.
registerAppDialog("appConfirm", { overlayId: "appConfirmOverlay", isOpen: () => !!appConfirmDialog, close: closeAppConfirm });
// After appConfirm on purpose: a delete asked from inside the edit sheet stacks on top, and Escape closes it first.
registerAppDialog("editSheet", { overlayId: "editSheetOverlay", isOpen: () => !!editSheet, close: closeEditSheet });
// Second, and for the same reason: support is opened FROM the Settings sheet
// and sits on top of it, so while it is up BOTH are open. currentAppDialog()
// returns the first open entry in insertion order, so registering support
// after "settings" below would make Escape and the phone's back button close
// the sheet underneath and leave the visible one - which is the exact defect
// openAchievements()'s own comment above describes, reached a second way.
registerAppDialog("moment", { overlayId: "momentOverlay", isOpen: () => { const el = document.getElementById("momentOverlay"); return !!el && el.classList.contains("open"); }, close: closeMoment });
registerAppDialog("support", { overlayId: "supportOverlay", isOpen: () => document.getElementById("supportOverlay").classList.contains("open"), close: closeSupport });

// COMM-358. Every role="tablist" group in this app (the fixed bottom tab
// bar, WOD's Rx/Scaled-style subtabbar, Community's feed-scope filter)
// already pairs role="tab" with aria-selected - that markup sets an
// assistive-tech user's expectation of Arrow/Home/End navigation with only
// the selected tab as a Tab stop, which nothing implemented before this.
// One shared, generic handler rather than one per widget: it only cares
// that the focused element is role="tab" inside a role="tablist", never
// which feature rendered it, so a future tablist gets this for free by
// following the same two roles + tabindex convention documented below.
// Automatic activation (moving focus also switches the tab) matches how
// every tab here already switches on click, not on a separate confirm step.
function tablistTabs(tablist) {
  // Unlike a dialog's focus trap, a tablist here never mixes visible and
  // hidden tabs in the same DOM query - every rendered [role="tab"] in a
  // given tablist is on-screen whenever the tablist itself is, so this
  // only needs to skip a parked/disabled one (the feed scope filter's
  // "coming soon" chip carries no role="tab" at all, but stay defensive).
  return Array.from(tablist.querySelectorAll('[role="tab"]')).filter((t) => !t.disabled);
}
document.addEventListener("keydown", (e) => {
  const tab = e.target.closest && e.target.closest('[role="tab"]');
  if (!tab) return;
  const tablist = tab.closest('[role="tablist"]');
  if (!tablist) return;
  const tabs = tablistTabs(tablist);
  const i = tabs.indexOf(tab);
  if (i === -1) return;
  // Right/Left follow the visual direction (swapped under RTL, this app's
  // only direction - checked via the dir attribute directly, since jsdom's
  // getComputedStyle doesn't resolve an inherited `direction` the way a
  // real browser does); Up/Down and Home/End are direction-agnostic.
  const rtl = (tablist.closest("[dir]") || document.documentElement).dir === "rtl";
  let next;
  if (e.key === "ArrowRight") next = tabs[i + (rtl ? -1 : 1)];
  else if (e.key === "ArrowLeft") next = tabs[i + (rtl ? 1 : -1)];
  else if (e.key === "ArrowDown") next = tabs[i + 1];
  else if (e.key === "ArrowUp") next = tabs[i - 1];
  else if (e.key === "Home") next = tabs[0];
  else if (e.key === "End") next = tabs[tabs.length - 1];
  else return;
  e.preventDefault();
  if (!next || next === tab) return;
  next.click();
  // The click above may fully re-render the tablist's own container
  // (bottomTabBar/communityFeedFilters do; the WOD subtabbar mutates its
  // existing buttons in place) - re-find "the now-selected tab" inside the
  // same container by id rather than trusting `next` is still the live
  // node, then focus it. render()/rerender() here are synchronous, so the
  // new markup already exists by the time this runs.
  const container = tablist.id ? document.getElementById(tablist.id) : tablist;
  const selected = container && container.querySelector('[role="tab"][aria-selected="true"]');
  if (selected) selected.focus();
});

let navMenuOpen = false;
let navMenuOpenerEl = null;
function openNavMenu() {
  navMenuOpen = true;
  navMenuOpenerEl = document.activeElement;
  document.body.style.overflow = "hidden";
  document.getElementById("navMenuOverlay").classList.add("open");
  setTimeout(() => focusFirstAppDialogEl("navMenuOverlay"), 50);
}
function closeNavMenu() {
  if (!navMenuOpen) return;
  navMenuOpen = false;
  document.body.style.overflow = "";
  const overlay = document.getElementById("navMenuOverlay");
  if (overlay) overlay.classList.remove("open");
  restoreFocus(navMenuOpenerEl);
  navMenuOpenerEl = null;
}
registerAppDialog("navMenu", { overlayId: "navMenuOverlay", isOpen: () => navMenuOpen, close: closeNavMenu });

let settingsOpen = false;
let settingsOpenerEl = null;
// #settingsBody is repopulated on EVERY render() regardless of whether this
// overlay is open (see renderSettingsBody and closeSettings for why that is
// deliberate). The cost of that is a real defect: from the moment any
// anonymous backup session exists, cloud.js's backupCredentials form sits in
// the document permanently, and its `input[name="username"]
// autocomplete="username"` collides with the identical field on the
// Community login screen. Two same-named credential fields in one document
// is how a password manager fills the wrong one.
//
// `inert` is the fix, rather than skipping the render: it takes the whole
// closed overlay out of the accessibility tree, out of the tab order and out
// of hit-testing in one attribute, without changing when the body is built -
// several checks legitimately read #settingsBody while the sheet is closed
// (the storage-quota error surfaces there, for one), and they should keep
// being able to.
function setSettingsInert(inert) {
  const overlay = document.getElementById("settingsOverlay");
  if (!overlay) return;
  if (inert) overlay.setAttribute("inert", "");
  else overlay.removeAttribute("inert");
}
// Same fix, same root cause as openAchievements() just above: Settings is
// also reached from a row inside the nav menu, and nothing closed the menu
// underneath it either.
function openSettings() {
  // BL-107b: Settings is folded into Me; "הגדרות" opens Me on its display group.
  closeNavMenu();
  if (typeof window.switchAppTab === "function") {
    meOpenPage = "display";
    window.switchAppTab("me");
    setTimeout(() => { openMePage("display"); }, 0);
    return;
  }
  settingsOpen = true;
  settingsOpenerEl = document.activeElement;
  document.body.style.overflow = "hidden";
  // Before .open and before the focus call below: focus cannot land inside
  // an inert subtree, so lifting it has to happen first.
  setSettingsInert(false);
  document.getElementById("settingsOverlay").classList.add("open");
  setTimeout(() => focusFirstAppDialogEl("settingsOverlay"), 50);
}
// Gives focus back to the control that opened a dialog. BL-101: openers now live inside #content
// (the יומן segments, the foot of Me), and closing a dialog can re-render it, which replaces the
// node; then the same control is found again by its id, or by its action and target.
function restoreFocus(el) {
  if (!el || typeof el.focus !== "function") return;
  if (el.isConnected) { el.focus(); return; }
  let twin = el.id ? document.getElementById(el.id) : null;
  if (!twin && el.dataset && el.dataset.action) {
    const q = (v) => String(v).replace(/["\\]/g, "\\$&");
    const sel = `[data-action="${q(el.dataset.action)}"]` + (el.dataset.tab ? `[data-tab="${q(el.dataset.tab)}"]` : "");
    twin = document.querySelector(`#content ${sel}`) || document.querySelector(sel);
  }
  if (twin && typeof twin.focus === "function") twin.focus();
}
function closeSettings() {
  // BL-107b: Settings is Me now; closing it still disarms the delete-everything confirm.
  if (!settingsOpen) { if (confirmClear) { confirmClear = false; render(); } return; }
  settingsOpen = false;
  // COMM-339: reset the armed "delete everything" confirm on close, not just
  // on an explicit cancel/confirm inside clearAllData() - otherwise a user
  // who backs out by closing the sheet sees it still armed on reopen, one
  // tap from a wipe with no fresh warning. render() so #settingsBody (kept
  // current on every render() regardless of open state, see renderSettingsBody())
  // actually reflects the reset before the next open, the same reason
  // ask-clear/cancel-clear call render() themselves.
  confirmClear = false;
  render();
  document.body.style.overflow = "";
  const overlay = document.getElementById("settingsOverlay");
  if (overlay) overlay.classList.remove("open");
  restoreFocus(settingsOpenerEl);
  settingsOpenerEl = null;
  // AFTER focus has been returned to the opener: setting inert while focus is
  // still inside the subtree would blur it to <body> and lose the member's
  // place on the screen behind.
  setSettingsInert(true);
}
registerAppDialog("settings", { overlayId: "settingsOverlay", isOpen: () => settingsOpen, close: closeSettings });
// COMM-328. The remaining 8 dialogs (picker/wodPicker/wodBuilder use their
// own boolean state var, already tracked for other reasons; the other 5
// have no boolean of their own, so isOpen reads the overlay's own "open"
// class - the same source of truth their existing open()/close() pair
// already used). onboarding and welcome opt out of Escape-to-close: both
// are a first-run flow meant to be stepped through deliberately, not
// dismissed by an accidental Escape - they still get the Tab trap and
// focus restore, just not the close-on-Escape behavior.
registerAppDialog("picker", { overlayId: "pickerOverlay", isOpen: () => pickerOpen, close: closePicker });
registerAppDialog("wodPicker", { overlayId: "wodPickerOverlay", isOpen: () => wodPickerOpen, close: closeWodPicker });
registerAppDialog("wodBuilder", { overlayId: "wodBuilderOverlay", isOpen: () => wodBuilderOpen, close: closeWodBuilder });
registerAppDialog("celebration", { overlayId: "celebrationOverlay", isOpen: () => document.getElementById("celebrationOverlay").classList.contains("open"), close: closeCelebration });
registerAppDialog("notifications", { overlayId: "notificationsOverlay", isOpen: () => document.getElementById("notificationsOverlay").classList.contains("open"), close: closeNotifications });
registerAppDialog("onboarding", { overlayId: "onboardingOverlay", isOpen: () => document.getElementById("onboardingOverlay").classList.contains("open"), close: closeOnboarding, escapable: false });
registerAppDialog("welcome", { overlayId: "welcomeOverlay", isOpen: () => document.getElementById("welcomeOverlay").classList.contains("open"), close: closeWelcomeModal, escapable: false });

// Real-user report: on a phone, with an app dialog open (achievements was
// the one caught, but the gap is every dialog registered above), the
// Android back gesture/button did nothing - there is no Escape key on a
// phone, and this app never pushed a history entry for a dialog opening,
// so "back" had no state of its own to consume. Depending on the browser
// that either does nothing or backgrounds/exits an installed PWA, which is
// exactly "had to close the app to get back out." Escape-to-close (COMM-328
// above) already does the right thing for a keyboard; this is the same
// idea for hardware/gesture back.
//
// This reservation sits ON TOP OF the un-consumable boot-time anchor near
// the top of this file (the urlNotif block) - that anchor is what keeps an
// ORDINARY screen's edge-swipe from falling through to the OS at all; this
// dialog layer is what makes back/Escape/swipe close a dialog specifically
// once it IS caught. Two different bugs, two entries, same history.
//
// A MutationObserver on each registered overlay's own `class` attribute
// (not a hook added to all dozen individual open()/close() functions)
// catches every dialog transition centrally, including the several that
// close by directly manipulating classList rather than going through render().
// history.pushState() on open reserves exactly one back-press to close the
// dialog; closing it any OTHER way (X, Escape, backdrop) consumes that same
// reserved entry via history.back() so a later real back-press is never
// left pointing at a dead state that requires two presses to get past.
let appDialogHistoryPushed = false;
let appDialogClosingViaHistory = false;
// "haimunia-dialog-opened" / "haimunia-dialog-closed" on window: the one signal
// that something which has to wait for a clear screen (the Add to Home Screen
// steps, src/community/sharing.js) listens for instead of polling. cloud.js
// announces the same two for its own dialogs.
let appDialogWasOpen = false;
function syncAppDialogHistoryState() {
  const open = !!currentAppDialog();
  if (open !== appDialogWasOpen) {
    appDialogWasOpen = open;
    try { window.dispatchEvent(new CustomEvent(open ? "haimunia-dialog-opened" : "haimunia-dialog-closed")); } catch (e) { /* never break a dialog for a notification */ }
  }
  if (open && !appDialogHistoryPushed) {
    try { history.pushState({ appDialog: true }, ""); appDialogHistoryPushed = true; } catch (e) { /* history API unavailable in this embedding */ }
  } else if (!open && appDialogHistoryPushed && !appDialogClosingViaHistory) {
    appDialogHistoryPushed = false;
    // Tell cloud.js this pop is the app's own, not a back-press meant for a cloud dialog.
    // Events made the race visible: a cloud dialog that opens in the same tick as an app
    // dialog closing (the Add to Home Screen steps after the welcome sheet) would
    // otherwise be closed by the pop the welcome sheet's own close causes.
    window.haimuniaOwnHistoryBack = true;
    try { history.back(); } catch (e) { window.haimuniaOwnHistoryBack = false; }
    setTimeout(() => { window.haimuniaOwnHistoryBack = false; }, 600); // never outlive a pop that did not come
  }
}
window.addEventListener("popstate", () => {
  if (!appDialogHistoryPushed) return;
  appDialogHistoryPushed = false;
  const dlg = currentAppDialog();
  if (!dlg) return;
  // browser-check audit (dialog-back-button.mjs): the Escape handler right
  // above this block already refuses to close a dialog whose def.escapable
  // is false (onboarding/welcome opted out because a first-run flow is
  // "meant to be stepped through deliberately, not dismissed by an
  // accidental Escape" - see their own registerAppDialog() comments) but
  // this handler, added afterward for the back-button gap, called dlg.close()
  // unconditionally. On a real phone that meant a hardware back-press on the
  // welcome sheet silently ran closeWelcomeModal() WITHOUT ever calling
  // saveUserName() - the member's name was simply never recorded and the
  // gate vanished, functionally worse than the bug this fix was written to
  // close. Re-arm the same reserved history entry instead, so a
  // non-escapable dialog treats back exactly like it already treats
  // Escape - the press is swallowed, not treated as "leave" or "exit the
  // app" on the NEXT press either.
  if (!dlg.escapable) {
    try { history.pushState({ appDialog: true }, ""); appDialogHistoryPushed = true; } catch (e) {}
    return;
  }
  appDialogClosingViaHistory = true; dlg.close(); appDialogClosingViaHistory = false;
  // Live bug hunt (2026-09-11): same gap as the Escape handler above, for
  // the hardware/gesture back-button path - see that comment.
  flushDeferredCelebration();
});
for (const key in APP_DIALOGS) {
  const el = document.getElementById(APP_DIALOGS[key].overlayId);
  if (el) new MutationObserver(syncAppDialogHistoryState).observe(el, { attributes: true, attributeFilter: ["class"] });
}

// BL-120: a lift's Hebrew name (MOVEMENT_HE), or its own name when it has none (a custom lift).
function movementHeName(m) {
  const he = m && Object.prototype.hasOwnProperty.call(MOVEMENT_HE, m.id) ? MOVEMENT_HE[m.id] : null;
  return he && he[0] ? he[0] : (m ? m.name : "");
}
// Search folds case, geresh and quote marks, hyphens and spaces, so "סנאץ" finds "סנאץ'" and
// "pullup" finds "Pull-Up".
function pickerFold(v) { return String(v || "").toLowerCase().replace(/['"\u05f3\u05f4\u2019\-\s]/g, ""); }
function movementSearchNames(m) {
  const he = Object.prototype.hasOwnProperty.call(MOVEMENT_HE, m.id) ? MOVEMENT_HE[m.id] : [];
  return [m.name].concat(he);
}
// The lift a typed name already is, in English or by any Hebrew name, so a new one is never a duplicate.
function movementByAnyName(name) {
  const q = pickerFold(name);
  if (!q) return null;
  return allMovements().find((m) => movementSearchNames(m).some((n) => pickerFold(n) === q)) || null;
}
function pickerCatLabel(cat) {
  return Object.prototype.hasOwnProperty.call(MOVEMENT_CATEGORY_HE, cat) ? MOVEMENT_CATEGORY_HE[cat] : catLabel(cat);
}
function renderPickerList(query) {
  const q = pickerFold(query);
  const filtered = allMovements().filter((m) => !q || movementSearchNames(m).some((n) => pickerFold(n).includes(q)));
  const exactMatch = !!movementByAnyName(query);
  const byCategory = bag();
  filtered.forEach((m) => { (byCategory[m.category] = byCategory[m.category] || []).push(m); });
  const list = document.getElementById("pickerList");
  const addRow = query.trim() && !exactMatch
    ? `<div style="border:1px solid var(--color-accent); border-radius:12px; padding:10px 12px; margin-top:4px; margin-bottom:8px;">
         <div style="font-weight:700; font-size:13px; color:var(--color-accent); margin-bottom:8px;">הוספת "${bidiText(query.trim())}": לאיזו קטגוריה?</div>
         <div class="flex wrap gap-8">
           ${MOVEMENT_CATEGORIES.map((cat) => `<button class="format-chip" style="flex:0 0 auto; padding:8px 14px;" data-action="add-movement" data-name="${esc(query.trim())}" data-category="${cat}">${esc(pickerCatLabel(cat))}</button>`).join("")}
         </div>
       </div>`
    : `<button class="movement-btn" data-action="focus-picker-search" style="border-color:var(--color-accent); margin-top:4px; margin-bottom:8px;">
         <span style="font-weight:700; font-size:14px; color:var(--color-accent);">+ הוספת תרגיל חדש</span>
       </button>`;
  if (Object.keys(byCategory).length === 0) {
    list.innerHTML = addRow + `<div style="color:var(--color-text-muted); text-align:center; padding:16px 0; font-size:13px;">לא נמצא תרגיל</div>`;
    return;
  }
  list.innerHTML = addRow + Object.entries(byCategory).map(([cat, items]) => `
    <div class="cat-group">
      <div class="cat-head"><div class="dot" style="background:${esc(catColor(cat))}"></div><h3 class="cat-name">${esc(pickerCatLabel(cat))}</h3></div>
      ${items.map((m) => {
        const heName = movementHeName(m);
        return `
        <button class="movement-btn ${selectedId === m.id ? "active" : ""}" data-action="pick-movement" data-id="${esc(m.id)}">
          <span class="movement-btn__names"><span style="font-weight:600; font-size:14px;">${bidiText(heName)}</span>${heName !== m.name ? `<span class="movement-btn__en" lang="en" dir="ltr">${esc(m.name)}</span>` : ""}</span>
          ${selectedId === m.id ? `<div class="dot" style="background:var(--color-accent);"></div>` : ""}
        </button>`;
      }).join("")}
    </div>`).join("");
}

let wodPickerOpen = false;
function syncWodPickerViewport() {
  const overlay = document.getElementById("wodPickerOverlay");
  if (!overlay) return;
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  overlay.style.height = vh + "px";
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", () => { if (wodPickerOpen) syncWodPickerViewport(); });
  window.visualViewport.addEventListener("resize", () => {
    if (wodBuilderOpen) {
      const overlay = document.getElementById("wodBuilderOverlay");
      if (overlay) overlay.style.height = window.visualViewport.height + "px";
    }
  });
}
let wodPickerOpenerEl = null;
function openWodPicker() {
  wodPickerOpen = true;
  wodPickerOpenerEl = document.activeElement;
  document.body.style.overflow = "hidden";
  syncWodPickerViewport();
  document.getElementById("wodPickerOverlay").classList.add("open");
  const search = document.getElementById("wodPickerSearch");
  search.value = "";
  renderWodPickerList("");
  setTimeout(() => search.focus(), 50);
}
function closeWodPicker() {
  wodPickerOpen = false;
  document.body.style.overflow = "";
  document.getElementById("wodPickerOverlay").classList.remove("open");
  restoreFocus(wodPickerOpenerEl);
  wodPickerOpenerEl = null;
}
function renderWodPickerList(query) {
  const q = query.toLowerCase();
  const filtered = allWods().filter((w) => w.name.toLowerCase().includes(q));
  const exactMatch = allWods().some((w) => w.name.toLowerCase() === q);
  const byCategory = bag();
  filtered.forEach((w) => { (byCategory[w.category] = byCategory[w.category] || []).push(w); });
  const list = document.getElementById("wodPickerList");
  const addRow = query.trim() && !exactMatch
    ? `<button class="movement-btn" data-action="open-wod-builder" data-name="${esc(query.trim())}" style="border-color:var(--color-accent-fill); margin-top:4px;">
         <span style="font-weight:700; font-size:14px; color:var(--color-accent);">+ בניית "${bidiText(query.trim())}" כאימון חדש</span>
       </button>`
    : `<button class="movement-btn" data-action="open-wod-builder" data-name="" style="border-color:var(--color-accent-fill); margin-top:4px;">
         <span style="font-weight:700; font-size:14px; color:var(--color-accent);">+ יצירת אימון</span>
       </button>`;
  if (Object.keys(byCategory).length === 0) {
    list.innerHTML = addRow + `<div style="color:var(--color-text-muted); text-align:center; padding:16px 0; font-size:13px;">לא נמצא אימון</div>`;
    return;
  }
  const order = ["Girls", "Heroes", "Custom"];
  const cats = Object.keys(byCategory).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  list.innerHTML = addRow + `<div style="height:12px;"></div>` + cats.map((cat) => `
    <div class="cat-group">
      <div class="cat-head"><div class="dot" style="background:${esc(catColor(cat))}"></div><h3 class="cat-name">${esc(wodCatLabel(cat))}</h3></div>
      ${byCategory[cat].map((w) => `
        <div class="movement-btn ${selectedWodId === w.id ? "active" : ""}" style="padding:0; overflow:hidden;">
        <button style="flex:1; padding:12px 14px; text-align:right;" data-action="pick-wod" data-id="${esc(w.id)}">
          <div>
            <span style="font-weight:600; font-size:14px;">${bidiText(w.name)}</span>
            ${wodDescHtml(w)}
          </div>
          ${selectedWodId === w.id ? `<div class="dot" style="background:var(--color-accent);"></div>` : ""}
        </button>
        ${w.category === "Custom" && wodEntriesFor(w.id).length === 0 ? `<button data-action="delete-custom-wod" data-id="${esc(w.id)}" aria-label="מחיקת ${esc(w.name)}" style="padding:12px; color:var(--color-danger);">✕</button>` : ""}
        </div>`).join("")}
    </div>`).join("");
}

// ---------- Service worker update handshake ----------
let pendingWorker = null;
// Set right before we ask a waiting worker to take over, so the
// controllerchange listener below can tell "we asked for this swap" apart
// from self.clients.claim() firing that same event on the very first
// install too (a page with no prior controller still gets one controllerchange
// the moment the first SW claims it — that's not an update, and reloading
// for it was wiping out whatever someone had just started typing, every
// single first visit).
let swapRequested = false;
// True once this tab's controller has changed for ANY reason - including a
// sibling tab applying the update and clients.claim() swapping us too. See the
// controllerchange listener: without this, a banner in the non-acting tab
// becomes a button that can never do anything.
let controllerAlreadySwapped = false;
// Live bug hunt (2026-09-11): showUpdateBanner() never cleared/marked
// pendingWorker, so the SAME visibilitychange listener that legitimately
// auto-applies an update arriving while hidden ALSO fired on the very NEXT
// visibility change after the banner was already showing - a member who
// locked and unlocked their screen once (explicitly named below as the
// common case) got the reload anyway, silently, without ever tapping the
// banner, dropping whatever they had typed but not yet saved. This flag is
// what actually makes "requires a manual tap" true: once the banner is up,
// only reload-app's own call to applyUpdate() may apply it - no future
// visibilitychange may, until a fresh offerUpdate() arrives.
let updateBannerShowing = false;
function applyUpdate() {
  const worker = pendingWorker;
  pendingWorker = null; // guard against a second trigger firing before the reload lands
  updateBannerShowing = false;
  // If the controller already changed under us - another tab tapped its own
  // banner and clients.claim() swapped this one too - there is nothing left to
  // ask for and no second controllerchange coming. Reload straight away, which
  // is the whole of what the handshake would have achieved.
  if (controllerAlreadySwapped) { location.reload(); return; }
  if (worker) {
    swapRequested = true;
    try { worker.postMessage({ type: "SKIP_WAITING" }); return; } catch (e) { swapRequested = false; }
  }
  location.reload();
}
// A new version becomes available mid-session fairly often here — the phone
// screen locks between sets, which already fires visibilitychange, so most
// updates apply the moment someone picks the phone back up, with no banner
// and no manual reopen needed. The one case that still needs the banner:
// the update lands while the page has been continuously visible (an
// uninterrupted stretch of active use) — reloading out from under someone
// mid-set would drop whatever they just typed but haven't tapped Save on
// yet, since nothing here persists until that tap.
function offerUpdate(worker) {
  pendingWorker = worker;
  if (document.visibilityState === "visible") { updateBannerShowing = true; showUpdateBanner(); }
  else applyUpdate();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && pendingWorker && !updateBannerShowing) applyUpdate();
});

// ---------- Install prompt ----------
// Chrome/Android fire beforeinstallprompt once, early, and let a page defer
// and replay it later — that's what lets us show our own banner instead of
// relying on the browser's own (often buried) install affordance. iOS Safari
// never fires this event at all, so there the banner simply never appears.
let deferredInstallPrompt = null;
const INSTALL_DISMISS_KEY = "haimunia-demo:installDismissed";

function isStandalone() {
  return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
}

// ---- Installed: the document scrolls, as in a browser tab (BL-129, the model of the Home app) ----
// BL-01 made a fixed #appShell the scroller and locked the document; on iOS 26 that locked document ended 59 pt
// above the screen's bottom (index.html, "Installed phone"). #appShell is an ordinary block now, so pageScroller()
// below finds the document. Kept for a stylesheet that makes the shell scroll again.
function pageScroller() {
  const shell = document.getElementById("appShell");
  if (shell) {
    try { const o = getComputedStyle(shell).overflowY; if (o === "auto" || o === "scroll") return shell; } catch (e) { /* the document */ }
  }
  return document.scrollingElement || document.documentElement;
}
function pageScrollTop() {
  const s = pageScroller();
  return s === document.scrollingElement || s === document.documentElement ? (window.scrollY || 0) : s.scrollTop;
}
function pageScrollTo(y) {
  const s = pageScroller();
  if (s === document.scrollingElement || s === document.documentElement) window.scrollTo(0, y); else s.scrollTop = y;
}
function keyboardLikelyOpen() {
  const a = document.activeElement;
  return !!a && !!a.matches && a.matches("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]), textarea, select, [contenteditable=true]");
}
// After the keyboard closes, a sheet closes or the app resumes, iOS can leave the layout viewport offset against the
// screen (visualViewport.offsetTop stays at about the keyboard's height), which draws every fixed bar that far up.
// A one-pixel scroll and back makes iOS line it up again (Home: src/lib/hooks.ts). The member's place is kept.
function resetLayoutViewport() {
  if (!isStandalone()) return;
  requestAnimationFrame(() => {
    if (keyboardLikelyOpen()) return; // focus moved to another field: the keyboard is still up
    const x = window.scrollX || 0, y = window.scrollY || 0;
    window.scrollTo(x, y + 1);
    window.scrollTo(x, y);
    queueVisibleViewport();
  });
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resetLayoutViewport(); });
window.addEventListener("pageshow", resetLayoutViewport);
document.addEventListener("focusout", (e) => {
  const t = e.target;
  if (t && t.matches && t.matches("input, textarea, select, [contenteditable=true]")) resetLayoutViewport();
});
// ---- BL-129 (replaces BL-126): the keyboard-stuck offset, Home's viewportPin ----
// The stack is fixed to bottom:0 and needs no measure while iOS keeps the layout viewport on the screen. Only when
// the visual viewport (what the screen shows) and the layout viewport disagree, and the one-pixel nudge did not
// line them up, does :root[data-vv] move the chrome: --vv-top for the top (the status-bar strip), --vv-bottom for
// the bottom (the stack, the docks, the sheets), both 0 when nothing is off. Never under pinch zoom (the member
// moved the view on purpose), never while a field has the keyboard (the stack stays behind it), never in a tab.
const VV_SLACK = 2;
function visibleViewportEdges(innerHeight, vv) {
  if (!vv || (vv.scale || 1) > 1.01 || !(innerHeight > 0) || !(vv.height > 0)) return null;
  const top = Math.round(vv.offsetTop || 0);
  const bottom = Math.round((vv.offsetTop || 0) + vv.height - innerHeight);
  if (Math.abs(top) < VV_SLACK && Math.abs(bottom) < VV_SLACK) return null;
  return { top, bottom };
}
function pinVisibleViewport(root, edges) {
  if (!edges) {
    if (!root.hasAttribute("data-vv")) return;
    root.removeAttribute("data-vv");
    for (const p of ["--vv-top", "--vv-bottom"]) root.style.removeProperty(p);
    return;
  }
  root.style.setProperty("--vv-top", edges.top + "px");
  root.style.setProperty("--vv-bottom", edges.bottom + "px");
  if (!root.hasAttribute("data-vv")) root.setAttribute("data-vv", "");
}
let vvQueued = false, vvNudged = "";
function pageOverscrolled() {
  const y = window.scrollY || 0;
  const el = document.scrollingElement || document.documentElement;
  return y < 0 || (!!el && y + window.innerHeight > el.scrollHeight + 1);
}
function syncVisibleViewport() {
  vvQueued = false;
  const root = document.documentElement;
  if (!isStandalone() || keyboardLikelyOpen()) { pinVisibleViewport(root, null); return; }
  // BL-130: during iOS's rubber-band bounce at the top or bottom of the page the visual viewport's offset moves
  // with the bounce. That is no stuck keyboard offset: measuring it pinned the stack back and forth (the bar
  // shook at the edges). While the document is past an edge nothing is measured, pinned or nudged.
  if (pageOverscrolled()) return;
  const edges = visibleViewportEdges(window.innerHeight, window.visualViewport);
  if (!edges) { vvNudged = ""; pinVisibleViewport(root, null); return; }
  // First try for each new offset: the nudge, then measure again. The pin holds the chrome if it stays off.
  const key = edges.top + ":" + edges.bottom;
  if (vvNudged !== key) { vvNudged = key; resetLayoutViewport(); }
  pinVisibleViewport(root, edges);
}
// One frame after the event, and once more when the viewport has settled: WebKit can report the old visual
// viewport in that first frame (or run no frame at all, as in the lab's WebKit after a resize), which left the pin at
// the size before the change: -100 px after a resize, -300 px after the keyboard. The second measure is one timer per
// burst of events, restarted by each, not a poll.
let vvSettleTimer = 0;
function queueVisibleViewport() {
  clearTimeout(vvSettleTimer);
  vvSettleTimer = setTimeout(syncVisibleViewport, 250);
  if (vvQueued) return;
  vvQueued = true;
  requestAnimationFrame(syncVisibleViewport);
}
if (isStandalone()) {
  syncVisibleViewport();
  const vvEl = window.visualViewport;
  // BL-130: no scroll listener (a scroll, the bounce included, never measures, pins or nudges): only the events
  // that end a keyboard, a resize, a turn or a resume.
  if (vvEl) vvEl.addEventListener("resize", queueVisibleViewport);
  window.addEventListener("resize", queueVisibleViewport);
  window.addEventListener("orientationchange", queueVisibleViewport);
  window.addEventListener("pageshow", queueVisibleViewport);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") queueVisibleViewport(); });
  document.addEventListener("focusout", queueVisibleViewport);
}
// The last open sheet closing (installed only) is watched by the one layer observer
// at the end of this file, beside BL-02's inert marks: see onLayersChanged().

function installDismissed() {
  // localStorage, not sessionStorage. The old key was session-scoped, so a
  // banner the member had explicitly dismissed came back on the very next
  // cold open, forever - persona finding B10. "No" now means no.
  try { return !!localStorage.getItem(INSTALL_DISMISS_KEY); } catch (e) { return false; }
}

// Design spec §1.2 S6. WHERE this banner lives was fixed in 53d6230 (out of
// position:fixed, so it can no longer cover the bottom nav or the save CTA).
// WHEN it appears is what is fixed here.
//
// It used to appear the instant Chrome fired beforeinstallprompt, which is
// during the first load - so on a brand-new profile with an empty log, on an
// otherwise near-empty screen, the largest and most colourful block in the
// app was an advertisement for itself, shown before the app had done
// anything for the member at all. Measured on a fresh profile: it was on
// screen at the logging step of the very first run, above the fold.
//
// All four conditions must hold, and each answers a real question:
//   1. the browser has actually offered an install (or iOS, handled by its
//      own separate banner) - otherwise the button would do nothing;
//   2. there is at least one saved entry - "keep this app" is not a question
//      a member can answer before the app holds anything of theirs;
//   3. today is a different calendar date from the first open - one session
//      is not enough evidence to ask someone to commit, and a member who
//      never comes back is never asked at all;
//   4. they have never dismissed it.
function installGateOpen() {
  if (isStandalone()) return false;
  if (installDismissed()) return false;
  if (totalLoggedEntries() < 1) return false;
  // An unknown first-open date means a device that predates this key, i.e.
  // an existing member - they are long past day one, so the day-two rule is
  // satisfied rather than blocked by the missing value.
  if (firstOpenDate && todayISO() === firstOpenDate) return false;
  return true;
}

// The gated entry point. Safe to call on every render: it is four cheap
// comparisons and a style write, and calling it from render() is what lets
// the banner appear on the day-two visit that qualifies rather than only at
// the moment beforeinstallprompt happens to fire (which is once, on load,
// before any of the other three conditions can possibly be true).
function maybeShowInstallBanner() {
  if (!deferredInstallPrompt) return;
  if (!installGateOpen()) return;
  showInstallBanner();
}

// Unconditional - the deliberate path, used by Settings › התקנה במסך הבית,
// where the member asked for it and the gate above is not the question.
function showInstallBanner() {
  if (isStandalone()) return;
  const updateEl = document.getElementById("updateBanner");
  if (updateEl && updateEl.style.display === "block") return;
  const el = document.getElementById("installBanner");
  if (el) el.style.display = "block";
}

function dismissInstallBanner() {
  const el = document.getElementById("installBanner");
  if (el) el.style.display = "none";
  try { localStorage.setItem(INSTALL_DISMISS_KEY, "1"); } catch (e) {}
}

async function installApp() {
  dismissInstallBanner();
  if (!deferredInstallPrompt) return;
  const evt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  try {
    evt.prompt();
    await evt.userChoice;
  } catch (e) {}
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  // Held, not shown. Chrome fires this once, early, during the first load -
  // which is the single worst moment to ask (see installGateOpen). Keeping
  // the event is the whole point of preventDefault() here; the banner goes
  // up on the first render that qualifies, which may be days later.
  maybeShowInstallBanner();
});
// What src/community/sharing.js asks after a member's first circle: is the
// browser holding an install prompt, and run it (from the member's tap).
window.appHasInstallPrompt = () => !!deferredInstallPrompt;
window.appInstall = () => installApp();
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  dismissInstallBanner();
});

// iOS Safari never fires beforeinstallprompt, so showInstallBanner() above
// never appears there — the exact device where NOT being on the home
// screen matters most, since Safari evicts a site's IndexedDB after ~7
// days without a visit (home-screen installs get their own separate,
// much longer-lived clock instead). This is a second, independent banner
// with its own dismissal, not a variant of the Chrome/Android one, since
// there's no deferred prompt to trigger here — only instructions.
const IOS_INSTALL_DISMISS_KEY = "haimunia-demo:iosInstallDismissed";
function isIOSDevice() {
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function maybeShowIOSInstallBanner() {
  if (!isIOSDevice() || isStandalone()) return;
  try { if (localStorage.getItem(IOS_INSTALL_DISMISS_KEY)) return; } catch (e) {}
  // §1.2 S6 applies here too, and more sharply. This banner's argument is
  // "install it or iOS will evict your data" — an argument that is empty on
  // day one, when there is no data to evict, and which lands on a member who
  // has not yet seen the app do anything. Same two conditions as the
  // Chrome/Android gate: something saved, and not on the first day. (The
  // held-prompt condition has no analogue here; iOS never offers one, which
  // is why this banner exists at all.)
  if (totalLoggedEntries() < 1) return;
  if (firstOpenDate && todayISO() === firstOpenDate) return;
  const el = document.getElementById("iosInstallBanner");
  if (el) el.style.display = "block";
}
function dismissIOSInstallBanner() {
  const el = document.getElementById("iosInstallBanner");
  if (el) el.style.display = "none";
  try { localStorage.setItem(IOS_INSTALL_DISMISS_KEY, "1"); } catch (e) {}
}

// ---------- Event delegation ----------
document.addEventListener("click", (e) => {
  // Community actions dispatch UNCONDITIONALLY, not only when no
  // [data-action] ancestor exists. The old `if (!el)` guard meant any
  // [data-community-action] rendered inside a [data-action] container was
  // silently dropped: closest() found the container first, so the community
  // branch was skipped, and the container's own branch then returned early
  // on `e.target !== el`. Both paths dropped the click. That made the cloud
  // backup opt-out (rendered into #settingsBody, inside #settingsOverlay's
  // data-action="close-settings") completely inert since 8ab7ca6.
  //
  // Dispatching first and then falling through is strictly additive: no
  // element carries both attributes, cloud.js emits no data-action at all,
  // and every container-level data-action is a modal overlay whose branch
  // returns early unless the click was on the backdrop itself (where there
  // is no community ancestor to match). So nothing double-fires, and every
  // data-action behaves exactly as it did before.
  const communityEl = e.target.closest("[data-community-action]");
  if (communityEl && typeof handleCommunityClick === "function") handleCommunityClick(communityEl);
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (action === "reload-app") { applyUpdate(); }
  else if (action === "install-app") { installApp(); }
  else if (action === "dismiss-install-hint") { dismissInstallBanner(); }
  else if (action === "dismiss-ios-install-hint") { dismissIOSInstallBanner(); }
  else if (action === "switch-tab") { tab = el.dataset.tab; recapMonth = null; if (tab === "me") meOpenPage = ""; closeNavMenu(); render(); pageScrollTo(0); }
  else if (action === "me-open-page") { openMePage(el.dataset.page); }
  else if (action === "me-close-page") { openMePage(""); }
  else if (action === "open-day") { openCalendarDay(el.dataset.date); }
  else if (action === "open-nav-menu") { openNavMenu(); }
  else if (action === "close-nav-menu") {
    if (el.id === "navMenuOverlay" && e.target !== el) return;
    closeNavMenu();
  }
  else if (action === "open-settings") { closeNavMenu(); openSettings(); }
  else if (action === "close-settings") {
    if (el.id === "settingsOverlay" && e.target !== el) return;
    closeSettings();
  }
  else if (action === "view-today-calendar") {
    tab = "calendar";
    const t = new Date();
    calYear = t.getFullYear();
    calMonth = t.getMonth();
    calSelectedDate = todayISO();
    render();
  }
  else if (action === "view-log-date-calendar") {
    tab = "calendar";
    const d = new Date(logDate + "T00:00:00");
    calYear = d.getFullYear();
    calMonth = d.getMonth();
    calSelectedDate = logDate;
    render();
  }
  else if (action === "retry-device-load") { retryDeviceLoad(); }
  else if (action === "reset-log-date") { logDate = todayISO(); logDateExplicitlyChosen = false; endLadder(); render(); }
  else if (action === "toggle-ladder-mode") { toggleLadderMode(); }
  else if (action === "set-log-entry-type") { setLogEntryType(el.dataset.type); }
  else if (action === "ladder-switch-exercise") { switchLadderExercise(el.dataset.id); }
  else if (action === "set-ladder-block-label") { setLadderBlockLabel(el.dataset.label); }
  else if (action === "prefill-last") { prefillFromLast(); }
  else if (action === "log-same-lift") { startLogSameLift(el.dataset.id); }
  // BL-102: Home's logging card.
  else if (action === "home-mode") { homeComposer = { step: "pick", mode: el.dataset.v === "wod" ? "wod" : "strength", ex: null, dateOff: 0 }; render(); }
  else if (action === "home-ex") { homeStartLift(el.dataset.id); if (tab !== "home") { tab = "home"; pageScrollTo(0); } render(); }
  else if (action === "home-back") { homeComposer = homeSetEntries(homeComposer).length ? { ...homeComposer, step: "sets" } : { step: "pick", mode: "strength", ex: null, dateOff: 0 }; render(); }
  // BL-122: per-set logging, the rest timer and the personal weekly target.
  else if (action === "home-add-set") { homeAddSet(); }
  else if (action === "home-done") { homeComposer = { step: "pick", mode: "strength", ex: null, dateOff: 0 }; render(); }
  else if (action === "log-add-set") { logAddSet(); }
  else if (action === "rest-cycle") { cycleRestSeconds(); }
  else if (action === "rest-stop") { stopRestTimer(); }
  else if (action === "rest-notify") { toggleRestNotify(); }
  else if (action === "ptarget-open") { if (!personalWeeklyTarget()) setPersonalWeeklyTarget(DEFAULT_WEEKLY_TARGET); personalTargetOpen = true; render(); }
  else if (action === "ptarget-step") { setPersonalWeeklyTarget(Math.max(1, Math.min(PERSONAL_TARGET_MAX, (personalWeeklyTarget() || DEFAULT_WEEKLY_TARGET) + (Number(el.dataset.d) || 0)))); render(); }
  else if (action === "ptarget-clear") { setPersonalWeeklyTarget(0); personalTargetOpen = false; render(); }
  else if (action === "ptarget-close") { personalTargetOpen = false; render(); }
  else if (action === "home-other") { openPicker("primary"); }
  else if (action === "home-wod") { choosePickedWod(el.dataset.id); wodSubTab = "log"; tab = "wod"; render(); pageScrollTo(0); }
  else if (action === "home-inc") {
    const d = Number(el.dataset.d) || 0;
    if (el.dataset.k === "w") weight = Math.max(0, Math.round((weight + d * 2.5) * 100) / 100);
    else if (el.dataset.k === "r") reps = Math.max(1, Math.min(100, reps + d));
    else if (el.dataset.k === "s") sets = Math.max(1, Math.min(20, sets + d));
    render();
  }
  else if (action === "home-date") { homeSetDateOffset((homeComposer.dateOff + 1) % HOME_DAY_LABELS.length); render(); }
  else if (action === "home-save") { homeSave(); }
  else if (action === "home-repeat") { homeRepeat(null); }
  else if (action === "home-again") { homeRepeat(el.dataset.id); }
  else if (action === "cancel-edit-entry") { cancelEditEntry(); }
  // BL-107: from יומן (and Today's list) a set opens the S4 edit sheet; the old log page keeps its own editor.
  else if (action === "edit-entry") { if (tab === "add") startEditEntry(el.dataset.id); else openEditSheet(el.dataset.id); }
  else if (action === "close-edit-sheet") { if (el === e.target) closeEditSheet(); }
  else if (action === "save-edit-sheet") { saveEditSheet(); }
  else if (action === "edit-inc") {
    if (editSheet) {
      const d = Number(el.dataset.d) || 0;
      if (el.dataset.k === "w") editSheet.weight = Math.max(0, Math.round((editSheet.weight + d * 2.5) * 100) / 100);
      else if (el.dataset.k === "r") editSheet.reps = Math.max(1, Math.min(100, editSheet.reps + d));
      else if (el.dataset.k === "s") editSheet.sets = Math.max(1, Math.min(20, editSheet.sets + d));
      render();
    }
  }
  else if (action === "view-log-wod-date-calendar") {
    tab = "calendar";
    const d = new Date(wodLogDate + "T00:00:00");
    calYear = d.getFullYear();
    calMonth = d.getMonth();
    calSelectedDate = wodLogDate;
    render();
  }
  else if (action === "reset-wod-log-date") { wodLogDate = todayISO(); wodLogDateExplicitlyChosen = false; renderWodContent(); }
  else if (action === "cancel-edit-wod-entry") { cancelEditWodEntry(); }
  else if (action === "edit-wod-entry") { startEditWodEntry(el.dataset.id); }
  else if (action === "open-picker") { openPicker(el.dataset.target); }
  else if (action === "close-picker") {
    if (el.id === "pickerOverlay" && e.target !== el) return;
    closePicker();
  }
  else if (action === "pick-movement") { choosePickedMovement(el.dataset.id); closePicker(); render(); }
  else if (action === "pick-recent-lift") { if (movementById(el.dataset.id)) { choosePickedMovement(el.dataset.id); render(); } }
  else if (action === "add-movement") { addMovement(el.dataset.name, el.dataset.category); }
  else if (action === "focus-picker-search") { document.getElementById("pickerSearch").focus(); }
  else if ((action === "step" || action === "wod-step" || action === "bw-step" || action === "builder-movement-reps" || action === "builder-movement-weight" || action === "builder-movement-duration" || action === "builder-emom-minutes" || action === "builder-time-cap" || action === "wod-emom-step" || action === "measure-step") && el.classList.contains("stepper-btn")) {
    const field = el.dataset.field, dir = +el.dataset.dir, step = +el.dataset.step, min = +el.dataset.min;
    const current = getFieldValue(action, field);
    const base = (typeof current === "number" && isFinite(current)) ? current : 0;
    const next = clampField(action, field, +(base + dir * step).toFixed(2), min);
    applyFieldValue(action, field, next);
  }
  else if (action === "save-set") { saveSet(); }
  else if (action === "set-bar-weight") { setBarWeight(+el.dataset.kg); }
  else if (action === "set-theme") { setThemePref(el.dataset.pref); }
  else if (action === "close-moment") {
    // "סיום" confirms the chips: a record held for this save goes to the ticked circles (BL-103).
    // Any other way out (back, Escape) shares nothing, as the old prompt's dismiss did.
    const held = momentState && momentState.prRecord;
    const day = held && momentState.model.entry ? momentState.model.entry.date : null;
    closeMoment();
    if (held && typeof window.communitySharePrFromDone === "function") window.communitySharePrFromDone(held, day);
  }
  else if (action === "done-share") { if (momentState) { momentState.step = "share"; paintMoment(); setTimeout(() => { const i = document.getElementById("doneShareLine"); if (i) i.focus(); }, 50); } }
  else if (action === "done-share-back") { if (momentState) { const i = document.getElementById("doneShareLine"); if (i) momentState.line = String(i.value || "").trim().slice(0, 80); momentState.step = "done"; momentState.share = "none"; paintMoment(); } }
  else if (action === "done-share-send") { sendDoneShare(); }
  else if (action === "done-undo") { const e = momentState && momentState.model.entry; closeMoment(); if (e) deleteEntry(e.id); }
  else if (action === "done-circle") {
    if (typeof window.communityDoneToggle === "function") {
      // communityDoneToggle takes what the chip showed BEFORE the tap. Passing the new state turned
      // every tap around: unticking a circle kept it (and the record went there), ticking one dropped it.
      const wasOn = el.getAttribute("aria-pressed") === "true";
      el.setAttribute("aria-pressed", wasOn ? "false" : "true");
      Promise.resolve(window.communityDoneToggle(el.dataset.day, el.dataset.id, wasOn)).then(() => { if (momentState) paintMoment(); });
    }
  }
  else if (action === "open-moment") { openWorkoutMoment(buildMomentModel(logDate === todayISO() ? todayISO() : logDate), { manual: true }); }
  else if (action === "set-transparency") { setTransparencyPref(el.dataset.pref); }
  else if (action === "set-text-scale") { setTextScalePref(el.dataset.pref); }
  else if (action === "delete-entry") { askDeleteEntry(el.dataset.id); }
  else if (action === "app-confirm-yes") { runAppConfirm(); }
  else if (action === "app-confirm-no") { closeAppConfirm(); }
  else if (action === "close-app-confirm") {
    if (el.id === "appConfirmOverlay" && e.target !== el) return;
    closeAppConfirm();
  }
  else if (action === "toast-action") { runToastAction(); }
  else if (action === "open-recap") { openRecap(el.dataset.month); }
  else if (action === "recap-dismiss") { dismissRecap(el.dataset.month); render(); const h = document.getElementById("pageTitle-home"); if (h && h.querySelector("button")) h.querySelector("button").focus(); }
  else if (action === "recap-share") { sendRecapShare(); }
  else if (action === "cal-prev") { calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } renderCalendarGrid(); }
  else if (action === "cal-next") { calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } renderCalendarGrid(); }
  else if (action === "cal-select-day") { calSelectedDate = el.dataset.date; renderCalendarGrid(); }
  else if (action === "save-session-note") {
    const text = document.getElementById("sessionNoteInput");
    saveSessionNote(el.dataset.date, text ? text.value : "");
  }
  // BL-10R: a full render, so the lift's page carries only that lift (the benchmark, body-weight and
  // measure areas belong to the records list and are left out of the page's markup).
  else if (action === "select-history") { historyId = historyId === el.dataset.id ? null : el.dataset.id; render(); pageScrollTo(0); }
  else if (action === "export-data") { exportData(); }
  else if (action === "import-data") { triggerImport(); }
  else if (action === "ask-clear") { confirmClear = true; render(); }
  else if (action === "do-clear") { clearAllData(); }
  else if (action === "cancel-clear") { confirmClear = false; render(); }
  else if (action === "wod-library") { selectedWodId = null; wodSubTab = "log"; render(); pageScrollTo(0); }
  else if (action === "switch-wod-subtab") {
    // BL-115: the WOD views are the library and one step away from it; the whole tab re-renders so
    // the top row (new / my results / back) follows, and render() sets the save bar.
    wodSubTab = el.dataset.subtab;
    render();
    pageScrollTo(0);
  }
  else if (action === "open-wod-picker") { openWodPicker(); }
  else if (action === "close-wod-picker") {
    if (el.id === "wodPickerOverlay" && e.target !== el) return;
    closeWodPicker();
  }
  else if (action === "pick-wod") {
    choosePickedWod(el.dataset.id);
    closeWodPicker();
    renderWodContent();
  }
  else if (action === "delete-custom-wod") { askDeleteCustomWod(el.dataset.id); }
  else if (action === "open-wod-glossary") { if (typeof window.openTermGlossary === "function") window.openTermGlossary(); }
  else if (action === "select-benchmark") {
    choosePickedWod(el.dataset.id);
    wodSubTab = "log";
    render();
  }
  else if (action === "open-wod-builder") { openWodBuilder(el.dataset.name || ""); }
  else if (action === "close-wod-builder") {
    if (el.id === "wodBuilderOverlay" && e.target !== el) return;
    closeWodBuilder();
  }
  else if (action === "builder-set-format") { setBuilderFormat(el.dataset.format); }
  else if (action === "toggle-builder-movement-rest") { toggleBuilderMovementRest(el.dataset.name); }
  else if (action === "toggle-builder-movement") { toggleBuilderMovement(el.dataset.name); }
  else if (action === "toggle-builder-movement-type") { setBuilderMovementType(el.dataset.name, el.dataset.type); }
  else if (action === "add-builder-movement-tag") {
    const name = cleanStr(el.dataset.name, LIMITS.nameLen), category = el.dataset.category;
    if (!name) return;
    if (allWodMovementTags().length >= 500) return;
    if (!allWodMovementTags().some((m) => m.name.toLowerCase() === name.toLowerCase())) {
      const tag = { name, category: WOD_MOVE_CATEGORIES.includes(category) ? category : "Gymnastics" };
      customWodMovementTags.push(tag);
      dbAddWodMovementTag(tag).catch(noteStorageError);
    }
    builderMovements[name] = { reps: 10, weight: 0, checked: true };
    builderMoveSearch = "";
    const moveSearch = document.getElementById("wodBuilderMoveSearch");
    if (moveSearch) moveSearch.value = "";
    renderWodBuilderMovements("");
  }
  else if (action === "focus-wod-builder-search") { document.getElementById("wodBuilderMoveSearch").focus(); }
  else if (action === "create-wod") { createWodFromBuilder(); }
  else if (action === "save-bw") { saveBodyweight(); }
  else if (action === "toggle-bodyweight") { bodyweightExpanded = !bodyweightExpanded; renderBodyweightArea(); }
  else if (action === "set-weight-from-pct") {
    // Exactly what prefill-from-recent does, for the same reason and with the
    // same named toast: a chip that silently changes a number somewhere above
    // the fold has not told anyone anything.
    const loadKg = Number(el.dataset.kg);
    if (isFinite(loadKg) && loadKg > 0) {
      applyFieldValue("step", "weight", loadKg);
      showToast(`מולא: ${el.dataset.pct}%, ${formatPlateKg(loadKg)} ק״ג`);
    }
  }
  else if (action === "set-pct-increment") {
    // render(), not a patch in place: every chip's kg changes, not one.
    setPctIncrement(Number(el.dataset.inc));
    render();
  }
  else if (action === "open-add-measure-type") { measureAddOpen = true; renderMeasureArea(); }
  else if (action === "cancel-add-measure-type") { measureAddOpen = false; renderMeasureArea(); }
  else if (action === "confirm-add-measure-type") {
    const input = document.getElementById("measureTypeInput");
    addMeasureType(input ? input.value : "");
  }
  else if (action === "toggle-measure-type") {
    measureExpandedId = measureExpandedId === el.dataset.id ? null : el.dataset.id;
    renderMeasureArea();
  }
  else if (action === "toggle-benchmark") {
    benchmarkExpandedId = benchmarkExpandedId === el.dataset.id ? null : el.dataset.id;
    renderBenchmarkArea();
    if (benchmarkExpandedId) trackBenchmarkOpened(benchmarkExpandedId);
  }
  else if (action === "log-benchmark") {
    // The same three lines select-benchmark runs in the WOD tab's catalogue,
    // plus the top-level tab switch this one starts from a different screen.
    // A benchmark you have just been told to retest with no way to get to the
    // form from there is a reminder that makes the member do the navigating.
    choosePickedWod(el.dataset.id);
    wodSubTab = "log";
    tab = "wod";
    render();
  }
  else if (action === "delete-measure-type") { askDeleteMeasureType(el.dataset.id); }
  else if (action === "save-measurement") { saveMeasurement(el.dataset.id); }
  else if (action === "delete-measurement-entry") { askDeleteMeasurementEntry(el.dataset.id); }
  else if (action === "welcome-emoji") { pickWelcomeEmoji(el.dataset.emoji); }
  else if (action === "save-user-name") { saveWelcomeForm(document.getElementById("welcomeNameInput").value); }
  else if (action === "skip-user-name") { saveWelcomeForm(""); }
  else if (action === "cancel-welcome-name") { closeWelcomeModal(); }
  else if (action === "edit-user-name") { openWelcomeModal(true); }
  else if (action === "open-profile-from-achievements") { openWelcomeModal(true); }
  // §1.4: the box-start date's new homes. Both land on the same profile
  // sheet in edit mode, where the date field IS shown - the difference is
  // only which control focuses, so a member who came specifically to answer
  // "when did I start at the box" is not left hunting for the field.
  else if (action === "edit-box-start-date") {
    closeSettings();
    openWelcomeModal(true);
    setTimeout(() => {
      const d = document.getElementById("welcomeBoxStartInput");
      if (d) d.focus();
    }, 60);
  }
  // §1.2 S3 / §1.5: the explainer is now only ever pulled - from the tour
  // card on רישום, or from Settings, forever.
  else if (action === "open-onboarding") { closeSettings(); openOnboarding(); }
  // §1.2 S5. Both answers are recorded locally either way, so the card is
  // asked exactly once, and both are forwarded to cloud.js, which owns what
  // backup actually does. Settings mirrors the result immediately because
  // renderBackupSettingsPanel() reads the same state cloud.js just changed.
  else if (action === "backup-consent-yes") {
    setBackupConsent("yes");
    dispatchCommunityAction("backup-enable");
    showToast("הגיבוי האוטומטי פעיל. אפשר לכבות בכל שלב ב״אני״, בגיבוי.");
    render();
  }
  else if (action === "backup-consent-no") {
    setBackupConsent("later");
    dispatchCommunityAction("backup-optout");
    showToast("בסדר. האימונים נשמרים במכשיר הזה בלבד. אפשר להפעיל בהגדרות.");
    render();
  }
  // §1.5: permanently available afterwards, which is what makes deferring
  // the prompt to day two safe - a member who wants it on day one can still
  // have it, they just are not asked.
  else if (action === "show-install-hint") {
    closeSettings();
    try { localStorage.removeItem(INSTALL_DISMISS_KEY); } catch (e) {}
    if (isIOSDevice()) {
      try { localStorage.removeItem(IOS_INSTALL_DISMISS_KEY); } catch (e) {}
      maybeShowIOSInstallBanner();
    } else if (deferredInstallPrompt) {
      showInstallBanner();
    } else {
      // No held prompt means the browser will not offer one (already
      // installed, or an engine that never fires the event). Saying so is
      // better than a control that visibly does nothing.
      showToast("הדפדפן הזה לא מציע התקנה כרגע. אפשר להוסיף למסך הבית מתפריט הדפדפן.");
    }
  }
  else if (action === "close-celebration") {
    if (el.id === "celebrationOverlay" && e.target !== el) return;
    closeCelebration();
  }
  else if (action === "share-achievement") {
    if (typeof window.shareAchievementToCommunity === "function") window.shareAchievementToCommunity(el.dataset.id, el.dataset.title, el.dataset.rule);
  }
  else if (action === "open-achievements") { openAchievements(); }

  else if (action === "open-notifications") { openHeaderNotifications(); }
  // Settings' own "מה חדש" row (fresh-eyes audit) always means release
  // notes specifically, never the smart header routing above - a member
  // tapping it to read the changelog must not land in Community's
  // notification center just because they happen to have unread there.
  else if (action === "open-release-notes") { closeNavMenu(); openNotifications(); }
  else if (action === "prefill-from-recent") {
    const w = Number(el.dataset.weight), r = Number(el.dataset.reps), st = Number(el.dataset.sets);
    if (isFinite(w)) applyFieldValue("step", "weight", w);
    if (isFinite(r)) applyFieldValue("step", "reps", r);
    if (isFinite(st) && st > 0) applyFieldValue("step", "sets", st);
    // Named, because "filled" alone invites "filled with what?" from someone
    // who has just finished training and is not reading carefully.
    showToast(`מולא: ${setText({ weight: w, reps: r, sets: st })}`);
  }
  else if (action === "open-support") { openSupport(); }
  else if (action === "open-me") {
    if (document.getElementById("supportOverlay").classList.contains("open")) closeSupport();
    if (settingsOpen) closeSettings();
    window.switchAppTab("me");
  }
  else if (action === "close-support") {
    // THE BACKDROP GUARD, missing when this shipped and reported from a real
    // phone the same day: "trying to put text it closes page". #supportOverlay
    // carries data-action="close-support" so a tap on the dim area behind the
    // sheet dismisses it - but the handler above resolves an action with
    // e.target.closest("[data-action]"), which walks UP from whatever was
    // tapped. Nothing inside the sheet carries its own data-action, so a tap
    // on the textarea found the overlay and closed the dialog the instant the
    // member tried to type. Every other overlay-level close in this file
    // already had this exact line (close-settings, close-notifications,
    // close-nav-menu); this one was written without it.
    if (el.id === "supportOverlay" && e.target !== el) return;
    closeSupport();
  }
  else if (action === "support-send-club") { supportSendToClub(); }
  else if (action === "close-notifications") {
    if (el.id === "notificationsOverlay" && e.target !== el) return;
    closeNotifications();
  }
  else if (action === "close-onboarding") {
    if (el.id === "onboardingOverlay" && e.target !== el) return;
    closeOnboarding();
  }
  else if (action === "set-rx") {
    // setWodRx, not a bare assignment: the choice is also remembered as this
    // member's own default for the next WOD (design spec §3.6), which is what
    // replaces the global Rx default rather than merely removing it.
    // Three answers now, so the dataset value is mapped rather than compared
    // to "1": `=== "1"` turned every non-Rx chip, Rx+ included, into Scaled.
    setWodRx(el.dataset.rx === "plus" ? WOD_EFFORT_PLUS : el.dataset.rx === "1");
    render();
  }
  else if (action === "copy-last-scaled") {
    const last = lastScaledAttempt(selectedWodId);
    wodNotes = last && last.notes ? last.notes : "";
    if (last && last.scaledWeight) wodScaledWeight = last.scaledWeight;
    renderWodContent();
  }
  else if (action === "save-wod") { saveWod(); }
  else if (action === "delete-wod-entry") { askDeleteWodEntry(el.dataset.id); }
  else if (action === "select-wod-history") { wodHistoryId = wodHistoryId === el.dataset.id ? null : el.dataset.id; renderWodHistoryListArea(); }
  // Every dialog in this app is closed by a click somewhere in this handler,
  // so one call here drains the celebration queue after ANY of them closes,
  // rather than repeating a flush in ten separate close* functions. The
  // early `return`s above are all backdrop guards that leave their dialog
  // open, so skipping the flush on those paths is the correct behaviour.
  flushDeferredCelebration();
});
document.getElementById("pickerSearch").addEventListener("input", (e) => renderPickerList(cleanStr(e.target.value, LIMITS.nameLen)));
document.getElementById("pickerSearch").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const q = e.target.value.trim();
  if (!q) return;
  const exact = allMovements().find((m) => m.name.toLowerCase() === q.toLowerCase());
  if (exact) { choosePickedMovement(exact.id); closePicker(); render(); }
  else e.target.blur();
});
document.getElementById("wodPickerSearch").addEventListener("input", (e) => renderWodPickerList(cleanStr(e.target.value, LIMITS.nameLen)));
document.getElementById("wodBuilderMoveSearch").addEventListener("input", (e) => renderWodBuilderMovements(cleanStr(e.target.value, LIMITS.nameLen)));
document.getElementById("wodBuilderMoveSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter") e.target.blur();
});
document.getElementById("welcomeNameInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); saveWelcomeForm(e.target.value); }
});

document.addEventListener("focusin", (e) => {
  // Select (don't clear) the existing value: typing immediately replaces
  // it, same as before, but the value is never destructively wiped just
  // from tapping in — a screen reader still announces it, and clicking to
  // reposition the cursor for a small edit still works normally.
  if (e.target.classList && e.target.classList.contains("stepper-val")) e.target.select();
});
document.addEventListener("keydown", (e) => {
  if (e.target.classList && e.target.classList.contains("stepper-val") && e.key === "Enter") {
    e.preventDefault();
    e.target.blur();
  }
});
document.addEventListener("input", (e) => {
  const el = e.target;
  if (!el.classList || !el.classList.contains("stepper-val")) return;
  const raw = String(el.value).trim();
  if (raw === "" || raw === "-" || raw === "." || raw === ",") { setStepperError(el, ""); return; }
  // Audit M8: one parser (src/format.js) for "1,250.5", "62,5" and Arabic-Indic
  // digits. Anything else, or a negative, is flagged and NOT written to state,
  // so focusout puts the last good value back instead of the field minimum.
  const val = parseLocaleNumber(raw);
  if (!isFinite(val) || val < 0) { setStepperError(el, "מספר לא תקין. אפשר להקליד ספרות ונקודה עשרונית."); return; }
  setStepperError(el, "");
  const action = el.dataset.action, field = el.dataset.field;
  // "5 דקות 75 שניות" MEANS 6:15, and used to save as 5:59.
  //
  // Live bug hunt, fresh round 3 (2026-09-15) - silent data corruption.
  // clampField() pinned seconds to LIMITS.seconds (59) in STATE on every
  // keystroke, but nothing wrote that back into the input until blur - so the
  // field went on showing "75" right up to save, and the entry stored 5:59.
  // No warning, no rejection, a benchmark time permanently wrong by up to
  // sixteen seconds. Writing "75 seconds" is a normal way to think for anyone
  // who counts intervals, so this is an ordinary input, not an abuse case.
  //
  // Carried rather than clamped, and rather than written back mid-keystroke:
  // clamping visibly as someone types turns "7" then "5" into "59" under the
  // caret, which is its own defect. Carrying keeps exactly what they meant
  // and loses nothing.
  if (field === "wodSeconds" && val >= 60) {
    const carry = Math.floor(val / 60);
    const secs = val % 60;
    setFieldState(action, "wodMinutes", clampField(action, "wodMinutes", (Number(wodMinutes) || 0) + carry, 0));
    setFieldState(action, "wodSeconds", clampField(action, "wodSeconds", secs, 0));
    const cfg = FIELD_ACTIONS[action];
    if (cfg) { cfg.sync("wodMinutes", wodMinutes); cfg.sync("wodSeconds", wodSeconds); }
    return;
  }
  setFieldState(action, field, clampField(action, field, val, +el.dataset.min));
  if (action === "step" && field === "weight" && logEntryType === "reps") {
    const bv = document.getElementById("barbellVisual");
    if (bv) bv.innerHTML = renderBarbell(weight);
  }
  if (action === "step") {
    if (logEntryType === "reps") {
      const estEl = document.getElementById("estLineValue");
      if (estEl) estEl.textContent = estimate1RM(weight, reps) + ' ק״ג';
    } else if (field === "durationSeconds") {
      const durEl = document.getElementById("durationLineValue");
      if (durEl) durEl.textContent = formatDuration(durationSeconds);
    }
  }
});
document.addEventListener("focusout", (e) => {
  const el = e.target;
  if (!el.classList || !el.classList.contains("stepper-val")) return;
  const action = el.dataset.action, field = el.dataset.field, min = +el.dataset.min;
  const current = getFieldValue(action, field);
  const safe = (typeof current === "number" && isFinite(current)) ? current : 0;
  const applied = clampField(action, field, +safe.toFixed(2), min);
  // Say what happened instead of changing the number silently (audit M8).
  const typed = parseLocaleNumber(el.value);
  const raw = String(el.value).trim();
  if (raw !== "" && (!isFinite(typed) || typed < 0)) setStepperError(el, `הערך לא נשמר. הוחזר הערך הקודם, ${applied}.`);
  else if (isFinite(typed) && typed < applied) setStepperError(el, `הערך המינימלי כאן הוא ${applied}.`);
  else if (isFinite(typed) && typed > applied) setStepperError(el, `הערך המרבי כאן הוא ${applied}.`);
  else setStepperError(el, "");
  applyFieldValue(action, field, applied);
});
// A +/- tap sets a valid number, so any message under that stepper is stale.
document.addEventListener("click", (e) => {
  const btn = e.target && e.target.closest && e.target.closest(".stepper-btn");
  const inp = btn && btn.closest(".stepper") && btn.closest(".stepper").querySelector(".stepper-val");
  if (inp) setStepperError(inp, "");
});
// The one line under a stepper that says why its number is not what was typed.
function setStepperError(input, message) {
  const box = input.closest && input.closest(".stepper");
  const out = box && box.querySelector(".stepper-error");
  if (message) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
  if (!out) return;
  out.textContent = message;
  out.hidden = !message;
}
document.getElementById("wodPickerSearch").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const q = e.target.value.trim();
  if (!q) return;
  const exact = allWods().find((w) => w.name.toLowerCase() === q.toLowerCase());
  if (exact) { choosePickedWod(exact.id); closeWodPicker(); renderWodContent(); }
  else openWodBuilder(q);
});

// ---------- The scene moves a little ----------

// ---------- Init ----------
// BL-124: the settings init() reads before the first render, fetched in one IndexedDB
// transaction (dbGetSettings) instead of one each. bootSetting() answers from that snapshot
// during boot and reads IndexedDB as before once it is cleared, or if the batch read failed.
const BOOT_SETTING_KEYS = [SEEN_ACHIEVEMENTS_KEY, COMMUNITY_CLAIMED_KEY, LAST_SEEN_VERSION_KEY, HAS_ONBOARDED_KEY, FIRST_OPEN_DATE_KEY, BACKUP_CONSENT_KEY, FIRST_LOG_CELEBRATED_KEY, USER_NAME_KEY, BOX_START_KEY, WOD_RX_DEFAULT_KEY, BAR_WEIGHT_KEY, PCT_INCREMENT_KEY, LAST_EXPORT_KEY];
let bootSettings = null;
function bootSetting(key) {
  if (bootSettings && bootSettings.has(key)) return Promise.resolve(bootSettings.get(key));
  return dbGetSetting(key);
}
async function init() {
  loadThemePref();
  applyThemePref();
  loadTextScalePref();
  applyTextScalePref();
  if (window.matchMedia) {
    // The system flipped light/dark while the app is open: the chrome color
    // follows, and a switch the OS now forbids (reduced transparency) is redrawn.
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (themePref === "auto") syncThemeColorMeta();
    });
    try {
      window.matchMedia("(prefers-reduced-transparency: reduce)").addEventListener("change", () => refreshAppearanceFields());
    } catch (e) { /* older engines have no such query */ }
    // BL-127: crossing the desktop width redraws once (Me's index and a lift's page change place).
    syncLayoutAttr();
    try { window.matchMedia(DESKTOP_MQ).addEventListener("change", () => { syncLayoutAttr(); render(); }); } catch (e) { /* older engines */ }
  }
  await reloadFromDb();
  // BL-63: tombstones older than 90 days go. Not awaited: nothing at boot reads them.
  dbPruneDeletions().catch(() => {});
  // Before the first render, and before cloud.js has a session to read the
  // live catalogue with — see loadCachedClubWods() for why the offline case
  // is the one that matters.
  try { bootSettings = await dbGetSettings(BOOT_SETTING_KEYS); } catch (e) { bootSettings = null; }
  await loadUserName();
  await loadLastExport();
  await loadBarWeight();
  await loadPctIncrement();
  // Before the first render, for the same reason loadCachedClubWods() above
  // is: the log screen is drawn from the cached answer or from none at all.
  await loadWodRxDefault();
  await loadBoxStartDate();
  await loadSeenAchievements();
  await loadCommunityClaimed();
  await loadLastSeenVersion();
  await loadOnboardedFlag();
  await loadFirstOpenDate();
  await loadBackupConsent();
  await loadFirstLogCelebrated();
  bootSettings = null;
  // Bootstrap flags that predate this device ever tracking them. A device
  // with real data/a name already existed before update-notifications and
  // onboarding shipped — it must never see either retroactively. A device
  // with nothing at all is a genuinely fresh install: it gets the welcome
  // sheet (below) and then the tour CARD on the logging screen, and there's
  // no changelog worth showing someone who's never used the app.
  //
  // MOVED ABOVE THE FIRST render(). It used to run after it, which was
  // harmless while every flag here only gated a modal opened further down.
  // It is not harmless now: hasOnboarded gates the tour card, which render()
  // draws — so an existing member whose flag had not been bootstrapped yet
  // would have been shown a first-run tour card on their own logging screen,
  // for one frame or until something re-rendered. Establish the facts, then
  // paint once from them.
  const isFreshInstall = userName === null && entries.length === 0 && wodEntries.length === 0
    && customMovements.length === 0 && bodyweightEntries.length === 0 && measureTypes.length === 0;
  if (lastSeenVersion === null) {
    lastSeenVersion = isFreshInstall ? APP_VERSION : "0.0.0";
    dbSetSetting(LAST_SEEN_VERSION_KEY, lastSeenVersion).catch(() => {});
  }
  if (!hasOnboarded && !isFreshInstall) {
    hasOnboarded = true;
    dbSetSetting(HAS_ONBOARDED_KEY, true).catch(() => {});
  }
  // Same rule, for the three flags the first-run sequence adds (§1.2):
  //  - firstOpenDate: stamped now if this device has never recorded one. On
  //    an existing device that is a lie about history, so it is stamped only
  //    for a fresh install; an unknown date is read by installGateOpen() as
  //    "long past day one", which is true of exactly those devices.
  //  - backupConsent: an existing member has been running under the opt-out
  //    default for as long as they have used the app. Asking them to consent
  //    to something already in flight is not consent, it is a quiz — they
  //    are grandfathered, and Settings remains where they change it.
  //  - firstLogCelebrated: a member with a log behind them has long since
  //    had their first entry; the arrival card is for arrivals.
  if (firstOpenDate === null && isFreshInstall) {
    firstOpenDate = todayISO();
    dbSetSetting(FIRST_OPEN_DATE_KEY, firstOpenDate).catch(() => {});
  }
  if (backupConsent === null && !isFreshInstall) setBackupConsent("grandfathered");
  if (!firstLogCelebrated && !isFreshInstall) {
    firstLogCelebrated = true;
    dbSetSetting(FIRST_LOG_CELEBRATED_KEY, true).catch(() => {});
  }

  document.getElementById("loading").style.display = "none";
  document.getElementById("app").style.display = "block";
  // The settings sheet starts closed, so it starts inert - established before
  // the first render() populates #settingsBody, so there is no window in
  // which a duplicate credential field is live in the document.
  setSettingsInert(true);
  renderUserGreeting();
  // The live desktop switch (src/desktop-layout.js). Registered BEFORE the
  // first render so <html> already carries its attributes when the first
  // screen is painted - otherwise a staff laptop paints the phone layout and
  // snaps a frame later. render() is the callback, because which columns
  // exist is a render-level question, not only a stylesheet one.
  render();
  maybeShowIOSInstallBanner();

  // No hard guarantee, but real-world reports say it measurably reduces
  // iOS's odds of evicting IndexedDB under storage pressure. Best-effort:
  // some browsers/contexts don't expose this at all.
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  // render() above already calls updateNotificationsBadge() on every pass
  // (fresh-eyes audit) - no separate call needed here any more.
  //
  // Live bug hunt, round 9 (2026-09-11): this checked only userName ===
  // null, not isFreshInstall - unlike every other first-run flag bootstrapped
  // above, which all correctly grandfather a device with real history. A
  // returning member with years of real entries but no stored name (a
  // device that predates the naming step) got the exact same "welcome, new
  // user" sheet a brand-new install gets, and - because of the
  // if/else-if - the release-notes catch-up was silently skipped for that
  // boot too. isFreshInstall already excludes anyone with real data; a
  // grandfathered member can still set a name any time via Settings' edit
  // icon (openWelcomeModal(true)).
  // NOT WHILE AN INVITATION IS ON SCREEN. Live bug hunt, fresh round 9
  // (2026-09-16): cloud.js is deferred ahead of this file, so by now it may
  // already have captured an invite deep link and routed the app to the
  // invite-code screen. Opening this focus-trapping full-screen sheet on top
  // of that screen intercepted the taps meant for the invite form's own
  // submit button - the very first thing a member arriving from a shared link
  // or QR code would have hit, and a gate about something entirely unrelated
  // to the invitation they just accepted.
  //
  // Not merely deferred: community signup asks for a display name of its own,
  // and cloud.js now hands it to adoptCommunityDisplayName() below when the
  // profile is saved. So this question is not postponed, it is answered - and
  // a member who joins by invite is never asked their name twice.
  const invitePending = typeof window.communityInviteFlowPending === "function" && window.communityInviteFlowPending();
  if (userName === null && isFreshInstall && !invitePending) openWelcomeModal();
  else openNotifications({ onlyIfUnseen: true });

  if ("serviceWorker" in navigator) {
    // The SW no longer calls skipWaiting() on install, so a new version parks
    // in "waiting" until offerUpdate() applies it (see the update handshake
    // above) — either right away if the page isn't currently visible, or via
    // the banner/next visibility-regain otherwise. That keeps the running
    // page and its cached assets on the same version until it's safe to swap.
    navigator.serviceWorker.register("./sw.js").then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) offerUpdate(nw);
        });
      });
      // Nothing above ever asks the browser to re-check sw.js for a new
      // version - updatefound only fires off the browser's OWN automatic
      // check, which most browsers throttle to about once per 24h. A member
      // who reopens the installed app daily could go a long time without
      // ever being offered a real release. Forcing a check on every
      // foreground regain closes that gap without changing the "never swap
      // out from under an active session" handshake above at all.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
    }).catch((e) => console.warn("sw registration failed:", e));

    let reloading = false;
    // Whether this tab was ALREADY under a service worker when it booted.
    // Read once, before any controllerchange can fire.
    const hadControllerAtBoot = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // ANOTHER TAB APPLIED THE UPDATE. Live bug hunt, fresh round 5
      // (2026-09-15). sw.js's activate handler calls self.clients.claim(),
      // which reassigns the controller of EVERY open tab - not just the one
      // that tapped the banner. So this fires here with swapRequested still
      // false, and returning was right (we must not reload out from under an
      // active session) but INCOMPLETE: the swap had already happened, and
      // nothing recorded that.
      //
      // The consequence was a permanently dead control. This tab's own banner
      // stayed up, and tapping it posted SKIP_WAITING to a worker that had
      // already activated - a no-op - and then waited for a controllerchange
      // that could never fire again, because the controller had already
      // changed once, here, silently. The banner could not be applied or
      // dismissed for the life of the tab, while the tab ran old app.js code
      // against the new worker's cache: precisely the inconsistent state the
      // "never swap out from under an active session" rule exists to avoid.
      // ONLY a genuine swap, never the first-ever claim. A page with no prior
      // controller gets one controllerchange the moment the first worker
      // claims it; treating that as "already swapped" made applyUpdate()
      // reload WITHOUT posting SKIP_WAITING, so the waiting worker never
      // activated and the reload served the old version again - caught
      // immediately by update-flow.mjs's "banner does NOT show while hidden".
      // hadControllerAtBoot is what tells the two apart.
      if (hadControllerAtBoot) controllerAlreadySwapped = true;
      if (!swapRequested) return; // e.g. the first-ever clients.claim() — nothing to reload for
      if (reloading) return;
      reloading = true;
      location.reload();
    });

    // COMM-229. sw.js's notificationclick handler posts this back when it
    // focused an already-open window instead of opening a new one — the
    // actual navigation happens here, in the page, not in the service
    // worker (the same "the page decides" split SKIP_WAITING above uses).
    // Inert if the community layer never loaded (window.communityHandlePushDeepLink
    // absent) or the tapped notification predates any session.
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data && e.data.type === "PUSH_NOTIFICATION_CLICK" && typeof window.communityHandlePushDeepLink === "function") {
        window.communityHandlePushDeepLink(e.data.deepLink);
      }
      // The push self-test's receipt, on exactly the same split and for the
      // same reason: the worker observed the notification, the page owns the
      // session and is the only side that can write the analytics row.
      if (e.data && e.data.type === "PUSH_SELF_TEST_RECEIVED" && typeof window.communityHandlePushSelfTestReceipt === "function") {
        window.communityHandlePushSelfTestReceipt(e.data.id);
      }
    });
  }
}
// The height of everything docked to the bottom of the screen (tab bar, save bar,
// install dock), for CSS that must float above it: the circles' share bar and status
// toast ([data-dock] in index.html). Written whenever that stack grows or shrinks.
(function trackBottomBars() {
  const wrap = document.getElementById("bottomNavWrap");
  if (!wrap) return;
  const write = () => document.documentElement.style.setProperty("--bottom-wrap-h", wrap.offsetHeight + "px");
  write();
  if (typeof ResizeObserver === "function") new ResizeObserver(write).observe(wrap);
  window.addEventListener("resize", write);
})();
// ---- BL-02 (port of club Q-54 + its hotfix, club #59): the page behind an open sheet is inert ----
// While any layer is open (a .modal-overlay.open: the body-level sheets, the app confirm, and the circles'
// sheets and confirms that render inside #content), every sibling of that layer, and of each of its ancestors up
// to <body>, gets `inert`: no tap, no focus, nothing read by VoiceOver or TalkBack. The screen is not locked and
// nothing is hidden. What is never made inert: an open layer, anything that contains one (so a confirm on top of
// a sheet, or a sheet rendered inside #content, stays tappable: the club's hotfix #59), and the closed overlays
// (display:none already, and an overlay that opens must be focusable at once). Only attributes this function set
// are ever removed (marked data-layer-inert), so #settingsOverlay's own closed-state inert (setSettingsInert)
// is left alone. Closing the last layer removes every mark.
// Every opener returns focus synchronously right after it closes its sheet, before the observer below runs, and
// focus() on an inert element does nothing. So focus() on an element this function marked first brings the marks
// up to date (still inert if a layer is still open, free otherwise) and then focuses.
// App chrome stays live over any layer (BL-02 review): the update banner, the toast dock and body-level live
// regions are not page. An element holding one is not marked itself; its other children are.
const LAYER_CHROME = "#updateBanner, #appToastDock, body > [role=status], body > [role=alert], body > [aria-live]";
function layerMark(el, want) {
  if (/^(SCRIPT|STYLE|TEMPLATE|LINK|META|NOSCRIPT)$/.test(el.tagName) || el.matches(LAYER_CHROME)) return;
  if (el.hasAttribute("inert") && !el.hasAttribute("data-layer-inert")) return; // someone else's
  if (!el.querySelector(LAYER_CHROME)) { want.add(el); return; }
  for (const c of el.children) layerMark(c, want);
}
function syncLayerInert() {
  const layers = [...document.querySelectorAll(".modal-overlay.open")];
  const keep = new Set();
  for (const l of layers) for (let n = l; n && n !== document.body; n = n.parentElement) keep.add(n);
  const want = new Set();
  for (const l of layers) {
    for (let n = l; n && n !== document.body && n.parentElement; n = n.parentElement) {
      for (const sib of n.parentElement.children) {
        if (sib === n || keep.has(sib) || want.has(sib)) continue;
        if (sib.classList.contains("modal-overlay")) continue;
        layerMark(sib, want);
      }
    }
  }
  for (const el of document.querySelectorAll("[data-layer-inert]")) {
    if (!want.has(el)) { el.removeAttribute("inert"); el.removeAttribute("data-layer-inert"); }
  }
  for (const el of want) {
    if (!el.hasAttribute("data-layer-inert")) { el.setAttribute("inert", ""); el.setAttribute("data-layer-inert", ""); }
  }
}
window.syncLayerInert = syncLayerInert;
(function focusThroughStaleInert() {
  const native = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (opts) {
    try { if (this.closest && this.closest("[data-layer-inert]")) syncLayerInert(); } catch (e) { /* focus anyway */ }
    return native.call(this, opts);
  };
})();
// BL-09: ONE observer for "a layer opened or closed" (it was two, BL-01's and BL-02's, each watching every class
// change under <body>). On every change it brings the inert marks up to date, at once, so a tap never reaches the
// page behind a sheet that has just opened. Installed, it also returns the document to offset 0 once the last
// sheet has closed (BL-01): that check runs once a frame at most, and its own wider idea of "a sheet" includes the
// circles' [data-cloud-dialog] sheets.
const WATCH_LAST_SHEET = isStandalone();
let sheetsWereOpen = false, sheetsLookQueued = false;
function lookSheetsClosed() {
  sheetsLookQueued = false;
  const now = !!document.querySelector(".modal-overlay.open, [data-cloud-dialog]");
  if (sheetsWereOpen && !now) resetLayoutViewport();
  sheetsWereOpen = now;
}
function onLayersChanged() {
  syncLayerInert();
  if (WATCH_LAST_SHEET && !sheetsLookQueued) { sheetsLookQueued = true; requestAnimationFrame(lookSheetsClosed); }
}
try {
  new MutationObserver(onLayersChanged).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
} catch (e) { /* no observer: the Tab trap still keeps focus in the sheet */ }
init();
