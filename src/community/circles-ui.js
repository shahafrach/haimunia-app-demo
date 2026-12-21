// @ts-check
"use strict";
// ---- Circles: the screens (Home, Circle, Me and their gate); sheets: circles-sheets.js. Classic <script>.

  const EMOJI_CHOICES = ["🔥", "💪", "🏋️", "🤸", "🏃", "🚴", "🧗", "🥇", "🌟", "🐺", "🦁", "🌿"];

  function uiDraft(key, fallback) {
    const d = state.circles.drafts;
    return Object.prototype.hasOwnProperty.call(d, key) ? d[key] : fallback;
  }
  function uiMessageHtml() {
    return state.ui.message ? `<div class="u-mt-10 u-c-accent footer-note" role="status">${esc(state.ui.message)}</div>` : "";
  }
  // A floating status line, the same one the old Community tab drew, for the
  // screens that are full pages rather than a card.
  function uiToastHtml() {
    return state.ui.message
      ? `<div role="status" aria-live="polite" data-dock="1" class="toast-rail toast-rail--float"><div class="toast-card"><span class="toast-card__text">${esc(state.ui.message)}</span></div></div>`
      : "";
  }
  // One page frame for Home, Circle and Me. `intro`: the page's own header in place of the title,
  // carrying the h1 pageTitle-<tabKey> itself (Home's greeting, BL-70).
  /** BL-132: an equipment drawing's slot (app.js illSlot); empty when app.js is not loaded. */
  function illHtml(name, kind) { return typeof window.illSlot === "function" ? window.illSlot(name, kind) : ""; }
  function circleScene(tabKey, title, inner, intro) {
    return `<section class="scene-page ${(window.PAGE_SCENES[tabKey] || window.PAGE_SCENES.community).className}" aria-labelledby="pageTitle-${tabKey}">
      ${intro || `<div class="scene-page__intro">
        <h1 id="pageTitle-${tabKey}" class="scene-page__title">${esc(title)}</h1>${illHtml(tabKey === "me" ? "dumbbell" : tabKey === "community" ? "rings" : "rope", "head")}
      </div>`}
      <div class="scene-sheet">
${uiToastHtml()}${renderOutboxBanner()}${inner}</div></section>`;
  }

  // The list of circles with a checkbox each, used wherever the member picks
  // where something goes (a PR, a medal, a medal-as-text, a workout).
  function circlePickListHtml(picked, dataAttr, noteFn) {
    const on = new Set(picked || []);
    const rows = state.circles.list.map((c) => `<label class="u-jc-space-between u-gap-12 u-cursor-pointer log-row">
        <span class="u-minw-0"><span aria-hidden="true">${esc(c.emoji)}</span> ${bidiText(c.name)}${noteFn ? `<span class="u-d-block u-c-text-muted u-fs-11_5">${esc(noteFn(c))}</span>` : ""}</span>
        <input type="checkbox" ${dataAttr}="${esc(c.id)}"${on.has(c.id) ? " checked" : ""} aria-label="${esc(c.name)}"/>
      </label>`).join("");
    return `<div class="u-m-12-0-4 field-label">למעגלים</div><div class="log-list">${rows}</div>`;
  }

  // ---- The gate: no server config says so in member words (offline, or no project) ----------
  function gateNotConfigured() {
    const offline = netOff();
    const title = offline ? "אין חיבור כרגע" : "המעגלים לא זמינים כרגע";
    const body = offline
      ? "היומן הפרטי עובד במלואו. המעגלים יופיעו כאן כשהחיבור יחזור."
      : "היומן הפרטי עובד במלואו. המעגלים יחזרו לכאן בקרוב.";
    return `<div class="chart-card" data-circles-unavailable="${offline ? "offline" : "config"}"><div class="u-fw-800 u-fs-18 u-mb-8">${title}</div><div class="u-c-text-muted u-fs-13 u-lh-1_7">${bidiText(body)}</div></div>`;
  }
  // BL-143: offline, a load that failed waits for the connection (cloud.js reloads on "online").
  function netOff() { return typeof navigator !== "undefined" && navigator.onLine === false; }
  function c4Off(attr, what) { return `<div class="card c4-error" data-load-failed="${attr}" data-offline="1"><p>אין חיבור. ${what} יופיע כשהחיבור יחזור.</p></div>`; }
  function gateCard(inner) { return `<div class="chart-card">${inner}</div>`; }
  // BL-150 (solo first): is this sign-up or screen about circles? Only for a member in a circle, or one
  // who came by an invite link, tapped "יש לי קוד" or "יצירת מעגל", or holds a first-owner code.
  // Otherwise an account is backup and sync of the member's own log, and no circle is named.
  function circlesContext() {
    const c = state.circles;
    return !!((typeof window.communityHasCircles === "function" && window.communityHasCircles())
      || c.join.token || c.joinIntent || c.createIntent || c.founderLanding || state.redemption);
  }
  const SOLO_NAME_LABEL = "השם שלכם";
  // Me, signed out: an account is backup and sync between the member's own devices (BL-150).
  function soloSignupPitchHtml() {
    return `<section class="card c4-invite" data-gate-pitch="1" data-gate-solo="1" aria-labelledby="soloSignupTitle">
      <h2 id="soloSignupTitle">גיבוי וסנכרון בין המכשירים שלכם</h2><p class="c4-invite__text">${bidiText("היומן נשמר בחשבון פרטי ומופיע בכל מכשיר שלכם. בלי אימייל ובלי טלפון.")}</p>
      <div class="c4-btns"><button class="save-btn" data-community-action="start-signup">יצירת חשבון</button></div>
      <button class="gate-alt" data-community-action="show-login">כבר יש לי חשבון</button>${signupExplainerHtml()}${uiMessageHtml()}</section>`;
  }
  // What signing up involves, said before it starts (shown on both pre-signup screens).
  function signupExplainerHtml() {
    // I-20: folded, one line until asked; the list stays for who wants it before starting.
    return `<details data-signup-explainer="1" class="u-mt-16 u-fs-13_5 u-lh-1_7 c4-more">
      <summary>איך ההרשמה עובדת</summary>
      <ul class="u-m-0 u-ps-18">
        <li>${bidiText("בוחרים שם כניסה וסיסמה. בלי אימייל ובלי מספר טלפון.")}</li>
        <li>${bidiText("מקבלים קוד שחזור אחד, ושומרים אותו. איתו מאפסים סיסמה שנשכחה.")}</li>
        ${passkeyReady() && passkeyRegSplit() ? `<li>${bidiText("מיד אחרי ההרשמה אפשר להפעיל כניסה עם " + passkeyName() + ", בלי סיסמה.")}</li>` : ""}
        <li>${bidiText("נשארים מחוברים במכשיר עד שמתנתקים.")}</li>
      </ul></details>`;
  }

  // What stands between the member and their circles, or "" (one function for Home, Circle and Me).
  function renderCircleGate(opts) {
    if (!configured) return gateNotConfigured();
    // Two-step login: a password-only session owes the code, and nothing else shows until it is given.
    if (mfaChallengeShowing()) return mfaChallengeHtml();
    // A recovery code on screen (after sign-up, after a recovery, after "קוד שחזור חדש")
    if (recoveryShowing()) return recoveryShowHtml();
    // An invite opened inside WhatsApp, Instagram or Facebook: steps to open it in the real browser.
    const inApp = sharingInAppGateHtml();
    if (inApp && !state.circles.list.length) return inApp;
    const j = state.circles.join;
    const inAny = state.circles.list.length > 0;
    // BL-07 (club Q-79): until the stored session is read, no sign-up pitch flashes on Circle or Me.
    if (client && !state.sessionChecked) {
      return c4SkelScreen(' data-gate-pending="1"', opts);
    }
    if (!state.user || (state.user.is_anonymous && !state.signupStarted && !state.redemption && !inAny)) {
      // An invite link opened by someone with no session: say what they were
      // invited to and give both doors (join, or "I already have an account").
      if (j.token && !state.signupStarted && state.ui.gateView !== "login") {
        return gateCard(`<div class="u-fw-800 u-fs-20 u-mb-8">הוזמנת להצטרף למעגל</div>
          <div class="u-c-text-muted u-fs-14 u-lh-1_6 u-mb-18">${bidiText("מעגל הוא זוג או כמה חברים, סגור לכל השאר. רואים זה את האימונים והשיאים של זה. היומן הפרטי שלכם נשאר במכשיר.")}</div>
          ${signupExplainerHtml()}
          <button class="save-btn" data-community-action="start-signup">הצטרפות למעגל</button>
          <div class="u-d-flex u-ai-center u-jc-center u-gap-10 u-fwr-wrap u-mt-18">
            <span class="u-c-text-muted u-fs-14">${bidiText("כבר יש לכם חשבון?")}</span>
            <button class="gate-alt" data-community-action="show-login">התחברות</button>
          </div>${uiMessageHtml()}`);
      }
      if (!state.signupStarted && state.ui.recovery.view === "form") return recoveryFormHtml();
      if (!state.signupStarted && state.ui.gateView !== "login" && opts && opts.allowNoCircle) return soloSignupPitchHtml();
      if (!state.signupStarted && state.ui.gateView !== "login") {
        // I-20: one line, one primary ("יש לי קוד"), create as the second, sign-in as a text link.
        return c4EmptyCard("המעגלים שלכם", "זוג או כמה חברים, סגור לכל השאר. היומן הפרטי שלכם נשאר במכשיר.",
          `<button class="save-btn" data-community-action="start-signup" data-intent="join">יש לי קוד</button><button class="c4-secondary" data-community-action="c-create-open">יצירת מעגל</button>`,
          `<button class="gate-alt" data-community-action="show-login">כבר יש לי חשבון</button>${signupExplainerHtml()}${uiMessageHtml()}`, ' data-gate-pitch="1"');
      }
      if (!state.signupStarted) {
        return gateCard(`<button class="gate-back" data-community-action="gate-back" aria-label="חזרה"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
          <div class="u-fw-800 u-fs-20 u-m-6-0-8">התחברות</div>
          <div class="u-c-text-muted u-fs-14 u-lh-1_6 u-mb-14">${bidiText("התחברות מחזירה את היומן והפרופיל שלכם, גם במכשיר חדש.")}</div>
          ${passkeySignInHtml("login")}<form id="communityLogin">${field("communityLogin", "username", LOGIN_IDENTIFIER_LABEL, `<input class="text-input" name="username" dir="ltr" autocapitalize="off" autocomplete="username webauthn" placeholder="${esc(LOGIN_IDENTIFIER_LABEL)}" required/>`)}${field("communityLogin", "password", "סיסמה", `<input class="text-input" name="password" type="password" dir="ltr" autocomplete="current-password" placeholder="סיסמה" required/>`)}<button class="u-mt-12 save-btn" type="submit">התחברות</button></form>
          ${uiMessageHtml()}${LOGIN_RECOVERY_NOTE}`);
      }
      ensureAnonymousSession({ fromRender: true });
      if (anonSignInFailedNow()) return gateCard(`<div class="u-fw-800 u-fs-18 u-mb-6">לא הצלחנו להתחבר</div><div class="c4-btns"><button class="save-btn" data-community-action="start-signup">נסו שוב</button><button class="c4-secondary" data-community-action="gate-back">חזרה</button></div>`);
      return gateCard(`<div class="u-fw-800 u-fs-18 u-mb-6">מתחברים…</div><div class="u-c-text-muted u-fs-13">שנייה אחת.</div>${uiMessageHtml()}`);
    }
    if ((state.profileLoadError && !state.profile) || (state.redemptionLoadError && !state.redemption) || (state.circles.loadError && !state.circles.loaded)) {
      if (netOff()) return gateNotConfigured();
      return gateCard(`<div class="u-fw-800 u-fs-18 u-mb-6">בעיה בטעינת החשבון</div><div class="u-c-text-muted u-fs-13 u-mb-14">לא הצלחנו לטעון את פרטי החשבון והמעגלים. ייתכן שזו בעיית רשת זמנית.</div><button class="save-btn" data-community-action="retry-join-load">נסו שוב</button>`);
    }
    if (!state.circles.loaded && (state.circles.loading || !state.redemption)) {
      return c4SkelScreen("", opts);
    }
    // No circle and no code: an invite is the way in; Me needs no circle.
    const meWithoutCircle = !!(opts && opts.allowNoCircle && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim());
    // An account in no circle with no first-owner code (left the last one): my week and a join card
    // (BL-105). The sign-up path keeps the step.
    if (!inAny && !state.redemption && !j.token && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim() && state.profile.recovery_verified_at && !(opts && opts.allowNoCircle)) return renderNoCircleJoin();
    // BL-121: after "יצירת מעגל" the invite step is skipped; any member may create.
    // BL-150: on Me the invite step only for who came by a link or asked to join; a plain sign-up there
    // goes on to the account (backup and sync). The מעגלים screen keeps the step.
    if (!inAny && !state.redemption && !meWithoutCircle && !state.circles.createIntent && (!(opts && opts.allowNoCircle) || j.token || state.circles.joinIntent)) return renderJoinStep();
    const solo = !circlesContext();
    if (state.user.is_anonymous) {
      // BL-120: the circle the invite opened, by name, once the link checked out; a suggested login
      // name; one password field with a show/hide switch.
      const joined = inAny ? state.circles.list[0] : null;
      const joinedLine = joined && joined.name ? `<div data-joined-circle="1" class="u-fw-700 u-fs-15 u-mb-10">${bidiText("הצטרפתם למעגל " + String(joined.name))}</div>` : "";
      return gateCard(`${solo ? "" : renderJoinProgress(1)}${joinedLine}<div class="u-fw-800 u-fs-18 u-mb-6">יצירת חשבון</div><div class="u-c-text-muted u-fs-13 u-lh-1_7 u-mb-14">${solo ? SOLO_CREDENTIALS_TEXT : CREDENTIALS_INTRO_TEXT}</div><form id="communityCredentials">${field("communityCredentials", "username", LOGIN_NAME_LABEL, `<input class="text-input" name="username" dir="ltr" autocapitalize="off" autocomplete="username" placeholder="${esc(USERNAME_RULE_TEXT)}" value="${esc(suggestedUsername())}" data-live-validate="username" data-live-validate-form="communityCredentials" required/>`)}${field("communityCredentials", "password", "סיסמה", passwordInputHtml("password", "new-password", PASSWORD_RULE_TEXT, ' data-live-validate="password" data-live-validate-form="communityCredentials"'))}${signupBackupRowHtml()}<button class="u-mt-12 save-btn" type="submit">יצירת חשבון</button></form>${uiMessageHtml()}`);
    }
    if (!state.profile || !String(state.profile.display_name || "").trim()) {
      if (solo) return gateCard(`<div class="u-fw-800 u-fs-18 u-mb-6">איך לקרוא לכם?</div><div class="u-c-text-muted u-fs-13 u-lh-1_7 u-mb-14">${SOLO_NAME_HINT_TEXT}</div>${profileFormHtml("communityProfile", {}, false)}${uiMessageHtml()}`);
      return gateCard(`${renderJoinProgress(2)}<div class="u-fw-800 u-fs-18 u-mb-6">איך יקראו לכם במעגל?</div><div class="u-c-text-muted u-fs-13 u-lh-1_7 u-mb-14">${CLUB_NAME_HINT_TEXT}</div>${profileFormHtml("communityProfile", {}, false)}${uiMessageHtml()}`);
    }
    if (!state.profile.recovery_verified_at) {
      verifyRecovery();
      return gateCard(`<div class="u-fw-800 u-fs-18 u-mb-6">אבטחת החשבון</div>
        <div class="u-c-text-muted u-fs-13 u-lh-1_7 u-mb-14">${solo ? SOLO_RECOVERY_TEXT : `כדי להשתתף במעגלים נדרש חשבון שאפשר לשחזר. עד האימות המעגלים סגורים בפניו, גם לקריאה וגם לשיתוף. שם המשתמש והסיסמה שהגדרתם הם דרך השחזור: הם מאפשרים להתחבר לאותו פרופיל מכל מכשיר, גם אחרי החלפת טלפון. רישום האימונים והגיבוי הפרטי לא מושפעים וממשיכים לעבוד כרגיל.`}</div>
        <button class="u-mt-2 save-btn" data-community-action="verify-recovery">אימות והמשך</button>${uiMessageHtml()}`);
    }
    if (!inAny && !meWithoutCircle) return renderFirstCircle();
    return "";
  }

  // BL-141: the backup question is part of sign-up, one switch, on by default. Its answer is the
  const SOLO_CREDENTIALS_TEXT = "שם וסיסמה לכניסה, כדי שהיומן יגובה ויופיע בכל מכשיר שלכם. שם הכניסה הוא רק בשבילכם.";
  const SOLO_NAME_HINT_TEXT = "השם שיופיע באפליקציה. אפשר שם מלא עם רווחים, בעברית או באנגלית. זה לא שם הכניסה לחשבון.";
  const SOLO_RECOVERY_TEXT = "שם המשתמש והסיסמה שהגדרתם הם דרך השחזור: הם מאפשרים להתחבר לאותו יומן מכל מכשיר, גם אחרי החלפת טלפון.";
  function signupBackupRowHtml() {
    return `<div class="s4-rows u-mt-12" data-signup-backup="1"><label class="s4-row s4-row--switch"><span class="s4-row__main"><b>לגבות את היומן לחשבון ולראות אותו בכל מכשיר?</b><span>פרטי, רק אתם רואים אותו. משקל הגוף נשאר במכשיר.</span></span><input type="checkbox" role="switch" class="s4-switch" name="backup" checked aria-label="לגבות את היומן לחשבון ולראות אותו בכל מכשיר?"/></label></div>`;
  }
  // The invite step: paste a link (or arrive with one). Errors are the Hebrew
  // for the server's status, never the raw string.
  function renderJoinStep() {
    const j = state.circles.join;
    const waiting = j.token && !j.error;
    // BL-120: one primary button. With a retry on screen, the form's own button steps back.
    const retry = !!(j.error && j.token && !j.busy);
    return gateCard(`<button class="gate-back" data-community-action="gate-back" aria-label="חזרה"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>${renderJoinProgress(0)}
      <div class="u-fw-800 u-fs-18 u-m-0-0-6">${waiting ? "מצטרפים למעגל…" : "קישור הזמנה"}</div>
      <div class="u-c-text-muted u-fs-14 u-lh-1_6 u-mb-14">${bidiText("הדביקו את קישור ההזמנה שקיבלתם מחבר/ה במעגל. הקישור לא נוגע ליומן האימונים הפרטי שלכם.")}</div>
      ${j.error ? `<div class="u-mb-10 field-error" role="alert" data-join-error="1">${esc(j.error)}</div>` : ""}
      ${retry ? `<button class="u-mb-12 save-btn" data-community-action="c-join-retry">נסו שוב</button>` : ""}
      <form id="circleJoin">${field("circleJoin", "link", "קוד או קישור הזמנה", `<input class="text-input" name="link" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345" value="${esc(j.draft || "")}" data-circle-join-draft required/>`)}<button class="u-mt-12 ${retry ? "c4-secondary" : "save-btn"}" type="submit"${j.busy ? " disabled" : ""}${retry ? "" : ''}>${j.busy ? "מצטרפים…" : "הצטרפות"}</button></form>
      <div class="u-d-flex u-jc-center u-gap-8 u-fwr-wrap u-mt-16">
        <button class="gate-alt" data-community-action="c-create-open">אין לכם הזמנה? יצירת מעגל</button>
        <button class="gate-alt" data-community-action="back-to-login">כבר יש לכם חשבון? התחברות</button>
        ${meLinkHtml()}
      </div>
      <details class="u-mt-18 c4-more"><summary>יש לי קוד ליצירת מעגל</summary><form id="communityInviteCode">${field("communityInviteCode", "code", "קוד ליצירת מעגל", `<input class="text-input" name="code" dir="ltr" inputmode="text" autocomplete="off" autocapitalize="off" maxlength="128" placeholder="הקוד שקיבלתם" value="${esc(state.ui.inviteCodeDraft)}" data-invite-code required/>`)}<button class="c4-secondary" type="submit"${state.ui.redeemingCode ? " disabled" : ""}>${state.ui.redeemingCode ? "בודקים…" : "אישור קוד"}</button></form></details>
      ${uiMessageHtml()}`);
  }

  // A signed-up member in no circle: my week, and the card with the one join field (a code or a link)
  function renderNoCircleJoin() {
    landOnCreateOnce();
    const j = state.circles.join;
    const form = `${j.error ? `<div class="u-m-12-0-0 field-error" role="alert" data-join-error="1">${esc(j.error)}</div>` : ""}
      <form id="circleJoin" class="c4-joinform">${field("circleJoin", "link", "קוד או קישור הזמנה", `<input class="text-input" name="link" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345" value="${esc(j.draft || "")}" data-circle-join-draft required/>`)}<button class="primary-btn" type="submit"${j.busy ? " disabled" : ""}>${j.busy ? "מצטרפים…" : "הצטרפות"}</button></form>
      <div class="c4-btns"><button class="c4-secondary" data-community-action="c-create-open">${C4_ICONS.plus}יצירת מעגל</button></div>${uiMessageHtml()}`;
    return c4NoCircleHtml(form, "");
  }

  // The way to Me from a screen that has no avatar: for a member with an
  // account and a profile, whose circles are gone.
  function meLinkHtml() {
    return state.user && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim()
      ? `<button class="gate-alt" data-community-action="c-open-me">הפרופיל וההגדרות שלי</button>` : "";
  }

  // A founder (or first-circle) link, or "יצירת מעגל" tapped before sign-up (BL-121), lands on the
  // create-circle sheet once; closing it leaves the button.
  function landOnCreateOnce() {
    if (!state.circles.founderLanding && !state.circles.createIntent) return;
    state.circles.founderLanding = false;
    state.circles.createIntent = false;
    if (!state.circles.sheet && typeof openCircleSheetFor === "function") openCircleSheetFor("create");
  }

  // Signed in, a profile, but in no circle (a member who opened a first-owner
  // code, or one who left their last circle).
  function renderFirstCircle() {
    landOnCreateOnce();
    const err = state.circles.join.error ? `<div class="u-mt-10 field-error" role="alert">${esc(state.circles.join.error)}</div>` : "";
    return c4NoCircleHtml(err + uiMessageHtml());
  }

  // The profile: display name and emoji, nothing else (decisions.md).
  function profileFormHtml(formId, p, showExtras) {
    const name = uiDraft(formId + ".displayName", p.display_name || "");
    const emoji = uiDraft(formId + ".emoji", p.emoji || "🙂");
    // On Me (showExtras) the form sits in the profile card's "עריכה" (BL-106).
    // BL-150: the label names circles only where there are circles.
    const nameLabel = circlesContext() ? CLUB_NAME_LABEL : SOLO_NAME_LABEL;
    return `<form id="${formId}"${showExtras ? ' class="me-edit-form"' : ""}>
      ${field(formId, "displayName", nameLabel, `<input class="text-input" name="displayName" dir="auto" value="${esc(name)}" data-draft="${formId}.displayName" placeholder="למשל דנה כהן" maxlength="40" required/>`)}
      ${field(formId, "emoji", "האימוג'י שלכם", `<input class="text-input" name="emoji" dir="auto" value="${esc(emoji)}" data-draft="${formId}.emoji" maxlength="16" required/>`)}
      <div class="chip-row" role="group" aria-label="בחירת אימוג'י">${EMOJI_CHOICES.map((e) => `<button type="button" class="chip-btn" data-community-action="c-emoji-pick" data-emoji="${esc(e)}" data-form="${formId}" aria-label="${esc(e)}">${e}</button>`).join("")}</div>
      <button class="u-mt-12 ${showExtras ? "chip-btn primary" : "save-btn"}" type="submit">${showExtras ? "שמירה" : "המשך"}</button>
    </form>`;
  }

  // ---- Pending "trained together" tags ---------------------------------------------
  function pendingTagsHtml() {
    const tags = state.circles.pendingTags || [];
    if (!tags.length) return "";
    return `<div class="u-mb-12 u-border-color-accent chart-card" data-pending-tags="1">
      <div class="u-fw-800 u-fs-15 u-mb-6">התאמנו יחד?</div>
      ${tags.map((t) => {
        const day = t.day ? shortHebDate(t.day) : "";
        return `<div class="u-fwr-wrap u-gap-8 log-row"><span class="u-minw-0"><span aria-hidden="true">${esc(t.emoji)}</span> ${bidiText(t.by)} <span class="u-c-text-muted">${esc("תייג/ה אתכם באימון" + (day ? " מ-" : ""))}${day ? `<bdi>${esc(day)}</bdi>` : ""}</span></span>
          <span class="u-m-0 chip-row"><button class="chip-btn primary" data-community-action="c-tag-confirm" data-id="${esc(t.post_id)}"${state.circles.busy["tag:" + t.post_id] ? " disabled" : ""}>התאמנו יחד</button><button class="chip-btn" data-community-action="c-tag-decline" data-id="${esc(t.post_id)}">לא</button></span></div>`;
      }).join("")}
      <div class="u-mt-8 footer-note">${esc("רק אחרי האישור האימון נספר גם לשבוע שלכם.")}</div>
    </div>`;
  }

  // ---- Home ---------------------------------------------------------------------------
  function homeSignedIn() {
    return !!(state.user && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim());
  }
  // ---- "הבא בתור" (BL-80): one card, the single next thing ----------------------------------
  const NEXT_UP_KEY = "haimunia-demo:nextUp";
  const REST_DAYS_KEY = "haimunia-demo:restDays";
  function nextUpToday() { return typeof todayISO === "function" ? todayISO() : CirclesCore.jerusalemDay(new Date()); }
  function readJson(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function writeJson(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode: the card simply comes back */ } }
  function nextUpSeen() {
    const v = readJson(NEXT_UP_KEY, null);
    return v && v.day === nextUpToday() && Array.isArray(v.seen) ? v.seen : [];
  }
  function markNextUpSeen(key) {
    const seen = nextUpSeen();
    if (key && !seen.includes(key)) seen.push(key);
    writeJson(NEXT_UP_KEY, { day: nextUpToday(), seen: seen.slice(-20) });
  }
  function restDays() { const v = readJson(REST_DAYS_KEY, []); return Array.isArray(v) ? v.filter((d) => typeof d === "string") : []; }
  function isRestDay(day) { return restDays().includes(day); }
  function setRestDay(day, on) {
    const list = restDays().filter((d) => d !== day);
    if (on) list.push(day);
    writeJson(REST_DAYS_KEY, list.sort().slice(-60));
  }
  window.boxlogIsRestDay = isRestDay;
  // PRs from others in my circles, from the last two days, that I have not reacted to.
  function circlePrsForNextUp() {
    if (!homeSignedIn() || !state.user) return [];
    const since = Date.now() - 2 * 86400000;
    const out = [];
    for (const c of state.circles.list) {
      const f = state.circles.feed[c.id];
      for (const r of (f && f.rows) || []) {
        if (r.post_type !== "POST_PR" || r.author_id === state.user.id) continue;
        if (Array.isArray(r.my_reactions) && r.my_reactions.length) continue;
        if (!(Date.parse(r.published_at) >= since)) continue;
        const m = r.metadata || {};
        let lift = String(m.movement || m.movement_name || r.title || "");
        if (!lift && m.movement_id && typeof movementById === "function") { const mv = movementById(m.movement_id); if (mv && mv.name) lift = mv.name; }
        out.push({ id: String(r.post_id), name: String(r.author_name || "חבר/ה"), lift, circle: c.id });
      }
    }
    return out;
  }
  // The four buttons. Either button of a card retires it for the day.
  function handleNextUpAction(action, el) {
    const key = el.dataset.key;
    switch (action) {
      case "c-next-log": markNextUpSeen(key); goToTab("add"); return true;
      case "c-next-rest": markNextUpSeen(key); setRestDay(nextUpToday(), true); rerender(); return true;
      case "c-next-rest-undo": setRestDay(nextUpToday(), false); rerender(); return true;
      case "c-next-home-rest": setRestDay(nextUpToday(), !isRestDay(nextUpToday())); rerender(); return true;
      case "c-next-react": markNextUpSeen(key); reactToPost(el.dataset.id, "fire"); rerender(); return true;
      case "c-next-feed": markNextUpSeen(key); setCurrentCircle(el.dataset.id); state.circles.section = "feed"; goToTab("community"); ensureSectionLoaded(el.dataset.id); return true;
      default: return false;
    }
  }

  // ---- S4 Home (BL-102): one main thing, log today ----------------------------------------
  const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const WEEK_LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
  const HOME_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  const HOME_TARGET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="0.5" fill="currentColor"/></svg>';

  // BL-112: the first-run line says what is true for this member: without an account the log stays on
  function homeFirstRunLine() {
    const lead = "בוחרים תרגיל, רושמים סט אחד, ושומרים. השבוע, השיאים והשבועות ביעד יופיעו כאן.";
    // "בלי חשבון" only when there is no account at all: a signed-in member whose profile is still
    // loading has one (homeSignedIn() also waits for the display name).
    if (!(state.user && !state.user.is_anonymous)) return `${lead} הכול נשאר במכשיר שלכם, בלי חשבון.`;
    return state.circles.list.length ? `${lead} המעגל רואה רק מה שתבחרו לשתף.` : `${lead} היומן נשמר גם בחשבון שלכם.`;
  }
  // First run: nothing logged yet; the line says what is true for this member (BL-112).
  function homeConsentHtml() { return typeof renderBackupConsentCard === "function" ? renderBackupConsentCard() : ""; }
  function homeTourHtml() { return typeof renderTourCard === "function" ? renderTourCard() : ""; }
  function homeFirstRunHtml() {
    return `<section class="home-first" data-home-first-run="1" aria-labelledby="homeFirstTitle">
      <h2 id="homeFirstTitle" class="home-first__title">מתחילים כאן</h2>
      <p class="home-first__text">${bidiText(homeFirstRunLine())}</p></section>`;
  }

  // BL-07: what Home knows about the circles: "list", "none", "signed-out" or "unknown" (still loading).
  function homeCirclesState() {
    if (!state.sessionChecked) return "unknown";
    if (!state.user || state.user.is_anonymous) return "signed-out";
    if (!state.circles.loaded) return "unknown";
    if (!homeSignedIn()) return "signed-out";
    return state.circles.list.length ? "list" : "none";
  }
  // Members of the shown circle who trained on each day of this week, from the circle's feed:
  function homeWeekMarks(c, week) {
    const out = week.map(() => []);
    if (!c || !state.user) return out;
    const f = state.circles.feed[c.id];
    for (const r of (f && f.rows) || []) {
      if (r.author_id === state.user.id) continue;
      const i = week.findIndex((d) => d.date === String(r.occurred_on || "").slice(0, 10));
      if (i < 0 || out[i].some((m) => m.id === r.author_id) || out[i].length >= 3) continue;
      out[i].push({ id: r.author_id, emoji: r.author_emoji || "🙂", name: String(r.author_name || "חבר/ה") });
    }
    return out;
  }
  // The week strip: my days this week, the target said as what is left (BL-73: never "0 of 3"),
  function homeWeekStripHtml(sum) {
    if (!sum || !Array.isArray(sum.week)) return "";
    const known = homeCirclesState();
    const hinted = known === "unknown" ? readHomeCirclesHint() : null;
    // While the list loads, the last list this device saw names the circle (BL-07); only the live
    const live = known === "list";
    const c = live ? currentCircle() : hinted && hinted.length ? hinted[0] : null;
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    // BL-135: no days, no Jerusalem date (Intl, slow at boot).
    const done = days.length ? CirclesCore.daysThisWeek(days, CirclesCore.jerusalemDay(new Date())) : 0;
    const paused = homeSignedIn() && isPausedNow();
    const line = paused ? "השבוע בהפסקה" : window.BoxLogProgress.weekNextLine(done, sum.target, new Date().getDay());
    const marks = homeWeekMarks(live ? c : null, sum.week);
    const said = [];
    const cols = sum.week.map((d, i) => {
      const rest = !d.trained && !d.future && isRestDay(d.date);
      const cls = `d${d.trained ? " is-on" : ""}${rest ? " is-rest" : ""}${d.today ? " is-today" : ""}`;
      if (marks[i].length) said.push(`${WEEKDAYS[i]}: ${marks[i].map((m) => m.name).join(", ")}`);
      return `<span class="daycol"><span class="${cls}" aria-hidden="true">${WEEK_LETTERS[i]}</span><span class="marks" aria-hidden="true">${marks[i].map((m) => `<span class="av av--xs">${esc(m.emoji)}</span>`).join("")}</span></span>`;
    }).join("");
    // BL-106: weeks met, lifetime (the one count: src/progress.js weeksMetEver), once there is one.
    const met = sum.weeksMet > 0 ? ` · ${esc(window.BoxLogProgress.weeksMetLine(sum.weeksMet))}` : "";
    const sub = c ? `<span class="wsub">${esc(c.emoji || "")} <bdi>${esc(c.name)}</bdi>${met}</span>` : `<span class="wsub">השבוע שלי${met}</span>`;
    // BL-150: with no circle the week opens the log's days, not the circles.
    const where = c ? `מעבר למעגל ${c.name}` : "מעבר ליומן";
    // The button's name is its own words (WCAG 2.5.3, label in name), then, for a screen reader only,
    // who trained on which day and where the tap goes.
    const more = [...said, where].join(". ");
    const open = live && c ? `data-community-action="c-open-circle" data-id="${esc(c.id)}"` : c ? `data-action="switch-tab" data-tab="community"` : `data-action="switch-tab" data-tab="calendar"`;
    const circlesAttr = known === "list" ? "list" : known === "unknown" ? (hinted && hinted.length ? "hint" : "pending") : "";
    return `<button class="week" data-home-week="1" data-week-ring="strip"${circlesAttr ? ` data-home-circles="${circlesAttr}"` : ""}${circlesAttr === "pending" ? ' aria-busy="true"' : ""} data-weeks-met="${sum.weeksMet || 0}" ${open}>
      <span class="w-txt"><span data-week-next="1">${bidiText(line)}</span>${sub}<span class="sr-only"> ${esc(more)}</span></span>
      <span class="days">${cols}</span></button>`;
  }
  // Today's entries, or the rest-day button, or the rest day itself (one tap undoes it).
  function homeTodayHtml() {
    const today = nextUpToday();
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    const trained = days.includes(today);
    const list = typeof window.renderHomeToday === "function" ? window.renderHomeToday() : "";
    const body = list || (isRestDay(today) && !trained
      ? `<div class="empty" data-next-up="rest">יום מנוחה. <button class="link-btn" data-community-action="c-next-rest-undo">ביטול</button></div>`
      : "");
    // WP-D (I-13): an empty day is the composer's question already; only the rest day stays, as one quiet link.
    if (!body) return `<section class="home-sec" data-home-today="1" aria-label="היום"><button class="rest-link" data-community-action="c-next-home-rest" aria-pressed="false">${HOME_MOON}היום יום מנוחה</button></section>`;
    return `<section class="home-sec" data-home-today="1" aria-labelledby="homeTodayTitle"><div class="sec-h"><h2 id="homeTodayTitle">היום</h2></div>${body}</section>`;
  }
  // One "next" card. No circle yet: an invitation, with create and join right here. Otherwise
  function homeNextCardHtml(sum) {
    const known = homeCirclesState();
    const card = (eyebrow, body, actions, attrs) => `<section class="card next-card" aria-label="הבא בתור"${attrs || ""}><span class="next-card__glyph">${HOME_TARGET}</span>${attrs ? illHtml("rope", "spot") : ""}
      <div class="next-card__body"><p class="next-card__eyebrow">${eyebrow}</p><p class="next-card__text">${body}</p><div class="next-card__actions">${actions}</div></div></section>`;
    // BL-150 (solo first): no circle, no card. Circles are reached from Me and from an invite link.
    if (known === "none" || known === "signed-out") return "";
    const pr = homeSignedIn() ? circlePrsForNextUp().find((p) => !nextUpSeen().includes("pr:" + p.id)) : null;
    if (pr) {
      return card("הבא בתור · במעגל", bidiText("שיא חדש: " + pr.name + (pr.lift ? " · " + pr.lift : "")),
        `<button class="chip-btn primary" data-community-action="c-next-react" data-id="${esc(pr.id)}" data-key="${esc("pr:" + pr.id)}" aria-label="${esc("אש לשיא של " + pr.name)}"><span aria-hidden="true">🔥</span> כל הכבוד</button>
        <button class="chip-btn" data-community-action="c-next-feed" data-id="${esc(pr.circle)}" data-key="${esc("pr:" + pr.id)}">למעגל</button>`, ' data-next-up="pr"');
    }
    // WP-D (I-13): the next lift is already a chip in the composer, and the first workout is the composer
    // itself, so the card speaks only for the circles.
    return "";
  }

  function homeIntroHtml() {
    const signedIn = homeSignedIn();
    const p = state.profile || {};
    const localName = typeof userName !== "undefined" && userName ? String(userName) : "";
    const name = String((signedIn ? p.display_name : localName) || "").trim();
    const now = new Date();
    // BL-135: toLocaleDateString("he-IL")'s words, without Intl at boot.
    const date = typeof MONTH_NAMES !== "undefined" ? `יום ${WEEKDAYS[now.getDay()]}, ${now.getDate()} ב${MONTH_NAMES[now.getMonth()]}` : now.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" });
    const hello = window.BoxLogProgress.greetingFor(now.getHours());
    // The avatar that opens Me is in the header on every tab (BL-101), not here.
    const toMe = signedIn ? 'data-community-action="c-open-me"' : 'data-action="switch-tab" data-tab="me"';
    return `<header class="home-intro"${signedIn ? ' id="communityHead"' : ' data-home-head="1"'}>
      <div class="home-intro__top"><p class="home-intro__date">${bidiText(date)}</p>
        <div class="home-intro__actions"></div></div>
      <h1 id="pageTitle-home" class="home-intro__greeting"><button class="home-greet" ${toMe}>${esc(hello)}${name ? `, <bdi>${esc(name)}</bdi>` : ""}</button></h1>${illHtml("barbell", "head")}
    </header>`;
  }

  function renderHomeScreen() {
    const sum = typeof window.homeSummary === "function" ? window.homeSummary() : null;
    const signedIn = homeSignedIn();
    const composer = typeof window.renderHomeComposer === "function" ? window.renderHomeComposer() : "";
    const fullLog = `<button class="link-btn home-log-cta" data-action="switch-tab" data-tab="add">הרישום המלא: סולם, סופרסט, החזקה בזמן</button>`;
    const own = !sum ? `<div class="empty">טוען…</div>`
      : dkSplit(homeWeekStripHtml(sum) + (typeof window.renderPersonalTargetHtml === "function" ? window.renderPersonalTargetHtml() : "") + composer + fullLog, sum.hasData ? homeTodayHtml() + homeConsentHtml() + homeNextCardHtml(sum) : homeTourHtml() + homeFirstRunHtml() + homeTodayHtml() + homeConsentHtml() + homeNextCardHtml(sum), "home");
    return circleScene("home", "היום", (signedIn ? pendingTagsHtml() : "") + own, homeIntroHtml());
  }
  function ICONS_CHEVRON() { return typeof ICONS !== "undefined" && ICONS.chevron ? ICONS.chevron : "›"; }

  // ---- מעגלים (BL-105): one circle at a time; the name switches, the gear manages, the week leads ----
  const C4_ICONS = {
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2M20 14v6h-6M17 17v3"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
    door: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4H6v16h8M10 12h11M18 9l3 3-3 3"/></svg>',
    personPlus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  };
  const C4_TINTS = ["sky", "sage", "lilac", "sun"];
  // A member's tint: I am sun; the others by join order (by id before the roster loads).
  function circleTintFor(userId) {
    if (!userId) return "";
    if (state.user && userId === state.user.id) return "sun";
    const c = currentCircle();
    const list = (c && state.circles.members[c.id]) || [];
    const others = list.filter((m) => !state.user || m.user_id !== state.user.id);
    const at = others.findIndex((m) => m.user_id === userId);
    if (at >= 0) return C4_TINTS[at % C4_TINTS.length];
    let h = 0;
    for (const ch of String(userId)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return C4_TINTS[h % C4_TINTS.length];
  }
  window.circleTintFor = circleTintFor;
  function c4Av(emoji, tint, cls) {
    return `<span class="av${tint ? " av--" + tint : ""}${cls ? " " + cls : ""}" aria-hidden="true">${esc(emoji || "🙂")}</span>`;
  }
  // This week, Sunday first, from the log (homeSummary's week); the calendar alone until it is ready.
  function c4Week() {
    const sum = typeof window.homeSummary === "function" ? window.homeSummary() : null;
    if (sum && Array.isArray(sum.week) && sum.week.length === 7) return sum.week;
    const now = new Date();
    const today = typeof todayISO === "function" ? todayISO() : CirclesCore.jerusalemDay(now);
    const out = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      out.push({ date: iso, trained: false, today: iso === today, future: iso > today });
    }
    return out;
  }
  // "6–12 בדצמבר", or "28 בנובמבר – 4 בדצמבר" across a month.
  // One cached formatter (BL-106).
  let heMonthFmt = null;
  function heMonth(x) {
    if (!heMonthFmt) heMonthFmt = new Intl.DateTimeFormat("he-IL", { month: "long" });
    return heMonthFmt.format(x);
  }
  function c4WeekRange(week) {
    const d = (iso) => new Date(iso + "T12:00:00");
    const a = d(week[0].date), b = d(week[6].date);
    const month = heMonth;
    return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ב${month(b)}` : `${a.getDate()} ב${month(a)} – ${b.getDate()} ב${month(b)}`;
  }
  // Who trained on each day of the week in circle c, as groups:
  function c4WeekPeople(c, week) {
    const me = state.user ? state.user.id : "me";
    const myEmoji = (state.profile && state.profile.emoji) || (typeof window.communityProfileEmoji === "function" && window.communityProfileEmoji()) || "💪";
    const myName = "אני";
    const days = week.map(() => ({ groups: [], rest: false }));
    const roster = c ? (state.circles.members[c.id] || []) : [];
    const who = (id, fallback) => {
      if (id === me) return { id, emoji: myEmoji, name: myName };
      const m = roster.find((r) => r.user_id === id);
      return { id, emoji: (m && m.emoji) || (fallback && fallback.emoji) || "🙂", name: (m && m.display_name) || (fallback && fallback.name) || "חבר/ה" };
    };
    const f = c ? state.circles.feed[c.id] : null;
    for (const r of (f && f.rows) || []) {
      if (r.post_type !== "POST_WORKOUT" && r.post_type !== "POST_PR") continue;
      const i = week.findIndex((d) => d.date === String(r.occurred_on || r.published_at || "").slice(0, 10));
      if (i < 0) continue;
      const partners = r.post_type === "POST_WORKOUT" ? (state.posts.partners[r.post_id] || []) : [];
      const ids = [r.author_id].concat(partners.map((p) => p.user_id)).filter((x, k, all) => x && all.indexOf(x) === k);
      const day = days[i];
      const fresh = ids.filter((id) => !day.groups.some((g) => g.people.some((p) => p.id === id)));
      if (!fresh.length) {
        // Everyone here is already on the day; a together post still joins them.
        if (ids.length > 1) {
          const host = day.groups.find((g) => g.people.some((p) => p.id === ids[0]));
          if (host) ids.forEach((id) => { if (!host.people.some((p) => p.id === id)) host.people.push(who(id)); });
        }
        continue;
      }
      if (ids.length > 1) {
        // Fold anyone already listed alone on this day into the together group.
        day.groups = day.groups.filter((g) => !(g.people.length === 1 && ids.includes(g.people[0].id)));
        const fallback = (id) => {
          if (id === r.author_id) return { emoji: r.author_emoji, name: r.author_name };
          const p = partners.find((x) => x.user_id === id);
          return p ? { name: p.display_name || (p.handle ? "@" + p.handle : "") } : null;
        };
        day.groups.push({ people: ids.map((id) => who(id, fallback(id))), together: true });
      } else {
        day.groups.push({ people: [who(r.author_id, { emoji: r.author_emoji, name: r.author_name })], together: false });
      }
    }
    // My own days come from the log, which knows them even when nothing was shared.
    week.forEach((d, i) => {
      const listed = days[i].groups.some((g) => g.people.some((p) => p.id === me));
      if (d.trained && !listed) days[i].groups.unshift({ people: [who(me)], together: false });
      else if (!d.trained && !d.future && !listed && isRestDay(d.date)) days[i].rest = true;
    });
    // Together groups first, and inside a group me first: the order is stable, never a ranking.
    days.forEach((d) => {
      d.groups.sort((a, b) => (b.together ? 1 : 0) - (a.together ? 1 : 0));
      d.groups.forEach((g) => g.people.sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : 0)));
    });
    return days;
  }
  // The seven columns. A column shows up to four avatars and "+N" past that.
  const C4_COL_MAX = 4;
  // BL-123: a tap on a day says who trained that day under the strip; a second tap closes it.
  let c4OpenDay = -1;
  function c4ToggleDay(i) { c4OpenDay = c4OpenDay === i || !(i >= 0 && i < 7) ? -1 : i; rerender(); }
  window.c4ToggleDay = c4ToggleDay;
  function c4StripHtml(week, people) {
    let detail = "";
    const lines = [];
    const cols = week.map((d, i) => {
      const day = people[i];
      let shown = 0, more = 0;
      const parts = [];
      for (const g of day.groups) {
        const room = C4_COL_MAX - shown;
        if (room <= 0) { more += g.people.length; continue; }
        const take = g.people.slice(0, room);
        more += g.people.length - take.length;
        shown += take.length;
        const avs = take.map((p) => c4Av(p.emoji, p.id === "me" ? "sun" : circleTintFor(p.id))).join("");
        parts.push(g.together && take.length > 1 ? `<span class="joined">${avs}</span>` : avs);
      }
      if (more) parts.push(`<span class="av av--more" aria-hidden="true">+${more}</span>`);
      if (day.rest) parts.push(`<span class="moon" aria-hidden="true">${HOME_MOON}</span>`);
      const names = day.groups.flatMap((g) => g.people.map((p) => p.name));
      const together = day.groups.filter((g) => g.together).map((g) => "יחד: " + g.people.map((p) => p.name).join(" ו"));
      const said = `${WEEKDAYS[i]}${d.today ? ", היום" : ""}: ${names.length ? names.join(", ") : day.rest ? "" : "אין רישום"}${day.rest ? (names.length ? ", " : "") + "אני (מנוחה)" : ""}${together.length ? ". " + together.join(". ") : ""}`;
      const open = c4OpenDay === i;
      if (open) detail = `<p class="c4-daysay" role="status" data-week-day-detail="${i}">${bidiText(said)}</p>`;
      lines.push(`<li>${bidiText(said)}</li>`);
      // A pointer tap on the column opens the day.
      return `<div class="c4-day${d.today ? " is-today" : d.future ? " is-future" : ""}${open ? " is-open" : ""}" role="listitem" data-community-action="c-week-day" data-i="${i}" aria-label="${esc(said)}"><span class="dl" aria-hidden="true">${d.today ? "היום" : WEEK_LETTERS[i]}</span><div class="col">${parts.join("")}</div></div>`;
    }).join("");
    return `<div class="c4-wk" role="list" aria-label="השבוע, יום אחר יום">${cols}</div>${detail}<details class="c4-days"><summary>מי התאמן, יום אחר יום</summary><ul>${lines.join("")}</ul></details>`;
  }
  // The weeks I met my target, ever, against today's target. A missed week resets nothing.
  function c4WeeksMetEver(target) {
    // BL-106: the one definition (src/progress.js weeksMetEver).
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    if (!window.BoxLogProgress) return 0;
    const today = typeof todayISO === "function" ? todayISO() : CirclesCore.jerusalemDay(new Date());
    return window.BoxLogProgress.weeksMetEver(days, target, today);
  }
  /** Whether the member chose a weekly target in this circle (else c4MyTarget is only the default). */
  function c4TargetIsSet(c) {
    const t = c && state.circles.mine.targets[c.id];
    return typeof t === "number" && t > 0;
  }
  function c4MyTarget(c) {
    const t = c && state.circles.mine.targets[c.id];
    return typeof t === "number" && t > 0 ? t : (typeof DEFAULT_WEEKLY_TARGET === "number" ? DEFAULT_WEEKLY_TARGET : 3);
  }
  // This week's workouts done together (a post with a confirmed partner).
  function c4TogetherCount(people) {
    return people.reduce((n, d) => n + d.groups.filter((g) => g.together && g.people.length > 1).length, 0);
  }
  function c4StatsHtml(c, week, people) {
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    // BL-135: no days, no Jerusalem date (Intl, slow at boot).
    const done = days.length ? CirclesCore.daysThisWeek(days, CirclesCore.jerusalemDay(new Date())) : 0;
    // BL-117: no target chosen, nothing measured. Alone (c null), the target is the shown circle's.
    const tc = c || currentCircle();
    // BL-123: else the personal one (app.js effectiveWeeklyTarget).
    const circleT = c4TargetIsSet(tc) ? c4MyTarget(tc) : 0;
    const target = typeof window.effectiveWeeklyTarget === "function" ? window.effectiveWeeklyTarget(circleT) : circleT;
    const paused = homeSignedIn() && isPausedNow();
    const met = target ? c4WeeksMetEver(target) : 0;
    const stat = (big, label, attr) => `<div class="c4-stat"${attr || ""}><b><span class="num">${big}</span></b><span>${esc(label)}</span></div>`;
    // A count of nothing is a quiet dash, never a "0" headline (BL-73; app.js kindStat is the twin).
    const kind = (n) => (n > 0 ? String(n) : `<span aria-hidden="true">—</span><span class="sr-only">עוד אין</span>`);
    return `<div class="c4-stats">${paused ? stat("—", "בהפסקה השבוע", ' data-stat="target"') : target ? stat(`<bdi>${done}/${target}</bdi>`, "היעד השבועי שלי", ' data-stat="target"') : stat(`<span aria-hidden="true">—</span>`, "יעד שבועי: עוד לא נקבע", ' data-stat="target" data-target-unset="1"')}${stat(kind(met), "שבועות ביעד, סך הכול", ' data-stat="weeks-met"')}${c ? stat(kind(c4TogetherCount(people)), "אימונים יחד השבוע", ' data-stat="together"') : ""}</div>`;
  }
  // Per member of circle c: "paused", or "back" (trained this week, not last week). Unknown is not a return.
  function c4MemberMarks(c, week) {
    const out = {};
    if (!c || !week || !week.length) return out;
    const me = state.user ? state.user.id : "";
    const w = state.circles.week[c.id];
    for (const r of (w && w.rows) || []) if (r && r.paused) out[r.user_id] = "paused";
    if (me && homeSignedIn() && isPausedNow()) out[me] = "paused";
    const thisStart = week[0].date;
    const d0 = new Date(thisStart + "T12:00:00");
    const p = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - 7, 12);
    const lastStart = `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, "0")}-${String(p.getDate()).padStart(2, "0")}`;
    const f = state.circles.feed[c.id];
    const rows = ((f && f.rows) || []).filter((r) => r.post_type === "POST_WORKOUT" || r.post_type === "POST_PR");
    const dayOf = (r) => String(r.occurred_on || r.published_at || "").slice(0, 10);
    if (!(f && f.done) && !rows.some((r) => dayOf(r) && dayOf(r) < lastStart)) return out;
    const days = {};
    for (const r of rows) {
      const ids = [r.author_id].concat((state.posts.partners[r.post_id] || []).map((x) => x.user_id));
      for (const id of ids) (days[id] || (days[id] = [])).push(dayOf(r));
    }
    for (const m of state.circles.members[c.id] || []) {
      if (m.user_id === me || out[m.user_id] || String(m.joined_at || "").slice(0, 10) >= lastStart) continue;
      const list = days[m.user_id] || [];
      if (list.some((d) => d >= thisStart) && !list.some((d) => d >= lastStart && d < thisStart)) out[m.user_id] = "back";
    }
    return out;
  }
  function c4OursHtml(c) {
    const week = c4Week();
    const people = c4WeekPeople(c, week);
    const range = c4WeekRange(week);
    if (!c) {
      const n = week.filter((d) => d.trained).length;
      return `<section class="c4-ours" data-circle-week="mine" aria-labelledby="c4WeekTitle"><p class="c4-eyebrow">השבוע שלי · <bdi>${esc(range)}</bdi></p>
        <h2 id="c4WeekTitle"><span class="num">${n}</span> ${n === 1 ? "אימון" : "אימונים"} השבוע</h2>${c4StripHtml(week, people)}${c4StatsHtml(null, week, people)}</section>`;
    }
    const total = people.reduce((n, d) => n + d.groups.reduce((k, g) => k + g.people.length, 0), 0);
    const roster = state.circles.members[c.id] || [];
    // BL-123: "בהפסקה" or "חזרה טובה" beside the name, never a count or an order.
    const marks = c4MemberMarks(c, week);
    const legend = roster.length ? `<div class="c4-legend">${roster.map((m) => `<span data-member-mark="${marks[m.user_id] || ""}">${c4Av(m.emoji, circleTintFor(m.user_id))}${state.user && m.user_id === state.user.id ? "אני" : bidiText(m.display_name || "חבר/ה")}${marks[m.user_id] === "paused" ? '<small class="c4-mark">בהפסקה</small>' : marks[m.user_id] === "back" ? '<small class="c4-mark c4-mark--back">חזרה טובה</small>' : ""}</span>`).join("")}<span>${C4_ICONS.link}מחוברים: התאמנו יחד</span></div>` : "";
    const f = state.circles.feed[c.id];
    const loading = !f || (!f.loaded && f.loading);
    return `<section class="c4-ours" data-circle-week="ours"${loading ? ' aria-busy="true"' : ""} aria-labelledby="c4WeekTitle"><p class="c4-eyebrow">השבוע שלנו · <bdi>${esc(range)}</bdi></p>
      <h2 id="c4WeekTitle">${f && f.error && !f.loaded ? (netOff() ? "השבוע יופיע כשהחיבור יחזור" : "השבוע של המעגל לא נטען") : `<span class="num">${total}</span> ${total === 1 ? "אימון" : "אימונים"} במעגל השבוע`}</h2>${c4StripHtml(week, people)}${legend}${c4StatsHtml(c, week, people)}</section>`;
  }
  // The title row: the circle's name opens the switcher, the gear opens the circle's sheet.
  function c4HeadHtml(c) {
    const many = state.circles.list.length > 1;
    const title = c
      ? `<button class="cswitch" data-community-action="c-switch-open" aria-haspopup="dialog" aria-label="${esc(`מעגל: ${c.name}. ${many ? "החלפת מעגל" : "המעגלים שלי"}`)}"><span class="t"><bdi>${esc(c.name)}</bdi></span>${C4_ICONS.down}</button>`
      : `<span class="t">מעגלים</span>`;
    const gear = c ? `<button class="c4-gear" data-community-action="c-gear-open" data-id="${esc(c.id)}" aria-haspopup="dialog" aria-label="הגדרות המעגל והזמנה">${C4_ICONS.gear}</button>` : "";
    return `<div class="scene-page__intro c4-head"${c ? ' id="communityHead"' : ""}><h1 id="pageTitle-community" class="scene-page__title">${title}</h1>${gear}${illHtml(c ? "pullup" : "rings", "head")}</div>`;
  }
  function c4SubHtml(c) {
    const roster = state.circles.members[c.id];
    const n = Array.isArray(roster) ? roster.length : 0;
    const stack = (roster || []).slice(0, 4).map((m) => c4Av(m.emoji, circleTintFor(m.user_id))).join("");
    const kind = c.type === "couple" ? "מעגל זוגי" : "כל אחד מול היעד שלו";
    // Invite in 2 taps: "הזמנה" sends this session's ready code.
    const invite = !c4IsAlone(c) && canInvite(c) ? `<button class="chip-btn c4-invite-btn" data-community-action="c-invite-quick" data-id="${esc(c.id)}">${C4_ICONS.personPlus}הזמנה</button>` : "";
    return `<p class="c4-sub">${stack ? `<span class="stack">${stack}</span>` : ""}<span>${n === 1 ? (c.type === "couple" ? "רק אני כאן · " + esc(kind) : "רק אני כאן") : (n ? `<span class="num">${n}</span> חברים · ` : "") + esc(kind)}${c.mode === "weekly_competition" ? " · תחרות שבועית באחוזים" : ""}</span>${invite}</p>
      ${c.welcome_line ? `<p class="c4-welcome" data-welcome-line="1">${bidiText(c.welcome_line)}</p>` : ""}`;
  }
  // The month's challenge: the circle's benchmark, a calm card; others' results show only after mine.
  function c4ChallengeHtml(c) {
    if (!c.benchmark_enabled) return "";
    const current = benchmarkIsCurrent(c);
    if (!current && !circleIsOwner(c)) return "";
    const open = state.circles.section === "benchmark";
    const month = heMonth(new Date());
    const b = state.circles.benchmark[c.id];
    const mine = current && b && state.user ? b.rows.find((r) => r.user_id === state.user.id) : null;
    const best = current ? benchmarkPrefill(c.benchmark) : "";
    const desc = current ? benchmarkDesc(c.benchmark) : "";
    const line = current
      ? `${desc ? `<bdi>${esc(desc)}</bdi>. ` : ""}${best ? `בפעם הקודמת: <span class="num"><bdi>${esc(best)}</bdi></span>.` : ""}`
      : "עוד לא נבחר אתגר לחודש הזה.";
    const action = mine
      ? `<p class="c4-done">נרשם: <span class="num"><bdi>${esc(mine.result)}</bdi></span>. כל הכבוד.</p><button class="link-btn c4-link" data-community-action="c-section" data-section="${open ? "feed" : "benchmark"}" aria-expanded="${open}">${open ? "סגירה" : "התוצאות במעגל"}</button>`
      : `<button class="link-btn c4-link" data-community-action="c-section" data-section="${open ? "feed" : "benchmark"}" aria-expanded="${open}">${open ? "סגירה" : current ? "רישום התוצאה" : "בחירת אתגר"}</button>`;
    return `<section class="c4-sec" aria-labelledby="c4ChallengeTitle"><div class="c4-calm" data-circle-challenge="${current ? "current" : "none"}"><span class="next-card__glyph">${HOME_TARGET}</span>
      <div class="c4-calm__body"><p class="c4-eyebrow">אתגר ${esc(month)} · כל אחד מול עצמו</p><h2 id="c4ChallengeTitle">${current ? `<bdi>${esc(benchmarkName(c.benchmark))}</bdi>` : "אתגר החודש"}</h2>
      <p class="c4-calm__text">${line}</p>${action}</div></div>
      ${open ? `<div class="c4-challenge-open">${circleBenchmarkSectionHtml(c)}</div>` : ""}</section>`;
  }
  function c4FeedHtml(c) {
    return `<section class="c4-sec c4-feed" aria-labelledby="c4FeedTitle"><div class="sec-h"><h2 id="c4FeedTitle">מה קורה במעגל</h2></div>${feedSectionHtml(c)}</section>`;
  }
  // One empty state, the same card everywhere there is no circle: art, title, one line, two buttons.
  function c4EmptyCard(title, line, btns, extra, attrs) {
    return `<section class="card c4-invite" data-circles-empty="1"${attrs || ""} aria-labelledby="c4InviteTitle"><div class="c4-art" aria-hidden="true"><span></span><span></span>${illHtml("rings", "art")}</div>
      <h2 id="c4InviteTitle">${esc(title)}</h2><p class="c4-invite__text">${bidiText(line)}</p>${btns ? `<div class="c4-btns">${btns}</div>` : ""}${extra || ""}</section>`;
  }
  const C4_NO_CIRCLE_LINE = "מעגל הוא זוג או כמה חברים. רואים מי התאמן השבוע, מגיבים, וממשיכים יחד. בלי טבלאות ובלי ניקוד.";
  // No circle: my own week, then the one card.
  function c4NoCircleHtml(extra, btns) {
    return c4OursHtml(null) + c4EmptyCard("יחד זה קל יותר", C4_NO_CIRCLE_LINE,
      btns === undefined ? `<button class="primary-btn" data-community-action="c-create-open">יצירת מעגל</button><button class="c4-secondary" data-community-action="c-join-open">הצטרפות בקוד</button>` : btns, extra);
  }
  // Loading: the shapes of what is coming (the week, then two posts), never a jump or a blank.
  function c4SkelLine(w, h, more) { return `<span class="u-d-block ${w} ${h} skeleton-block${more ? " " + more : ""}"></span>`; }
  function c4SkelFeed() { return `<div class="log-list" aria-busy="true"><span class="sr-only">טוען…</span>${renderPostCardSkeleton()}${renderPostCardSkeleton()}</div>`; }
  function c4SkelRows(n) {
    let rows = "";
    for (let i = 0; i < n; i++) rows += `<div class="c4-row" aria-hidden="true"><span class="av av--lg skeleton-block"></span><span class="c4-row__main">${c4SkelLine("u-w-110", "u-h-12")}${c4SkelLine("u-w-64", "u-h-10", "u-mt-6")}</span></div>`;
    return `<div class="c4-rows" aria-busy="true"><span class="sr-only">טוען…</span>${rows}</div>`;
  }
  function c4SkelScreen(attrs, opts) {
    if (opts && opts.allowNoCircle) return `<div${attrs}>${c4SkelRows(2)}</div>`;
    return `<div class="c4" aria-busy="true"${attrs}><span class="sr-only">טוענים את המעגלים…</span><section class="c4-ours" aria-hidden="true">${c4SkelLine("u-w-110", "u-h-12")}${c4SkelLine("u-w-70pct", "u-h-28", "u-mt-7")}<div class="c4-wk">${"<div class=\"c4-day\"><div class=\"col skeleton-block\"></div></div>".repeat(7)}</div></section><div class="c4-sec c4-feed">${c4SkelFeed()}</div></div>`;
  }

  function feedSectionHtml(c) {
    const f = state.circles.feed[c.id] || { rows: [], done: true, loaded: false, loading: false, error: false };
    // The cards: state.posts.held, filled by loadFeed() in the order they are drawn.
    const held = Array.isArray(state.posts.held) ? state.posts.held : [];
    if (held.length) {
      const cards = held.map((p) => renderPostCard(p)).join("");
      return `<div class="log-list" id="communityHeldPosts">${cards}</div>${f.done ? "" : `${f.error ? `<p class="u-ta-center u-mt-10 field-error" role="alert" data-load-failed="feed-more">טעינת הפוסטים הקודמים נכשלה.</p>` : ""}<button class="u-m-10-auto u-d-block chip-btn" data-community-action="c-feed-more"${f.loading ? " disabled" : ""}>${f.loading ? "טוען…" : f.error ? "נסו שוב" : "עוד"}</button>`}`;
    }
    if (!state.circles.feed[c.id] || (!f.loaded && f.loading)) return c4SkelFeed();
    if (f.error && !f.loaded && netOff()) return c4Off("feed", "מה שקורה במעגל");
    if (f.error && !f.loaded) return `<div class="card c4-error" role="alert" data-load-failed="feed"><p>לא הצלחנו לטעון את מה שקורה במעגל.</p><button class="chip-btn" data-community-action="c-feed-retry">נסו שוב</button></div>`;
    return c4EmptyFeedHtml(c);
  }
  // The feed's empty state: alone, a circle of several, more than one circle.
  function c4EmptyFeedHtml(c) {
    const today = typeof todayISO === "function" ? todayISO() : CirclesCore.jerusalemDay(new Date());
    const mine = typeof window.communityDaySummary === "function" ? window.communityDaySummary(today) : null;
    const share = !c4IsAlone(c) && mine && mine.lines && mine.lines.length ? `<button class="chip-btn" data-community-action="c-share-open" data-day="${esc(today)}">שיתוף האימון של היום</button>` : "";
    const other = state.circles.list.length > 1 ? `<button class="chip-btn" data-community-action="c-switch-open" aria-haspopup="dialog">מעגל אחר</button>` : "";
    const line = c4IsAlone(c) ? "עוד אין כלום כאן. אחרי שמישהו יצטרף, האימונים יופיעו פה." : c.type === "couple" ? "עוד אין כלום כאן. אימון שתשמרו יופיע אצל שניכם." : "עוד אין כלום במעגל. אימון או שיא שתשתפו יופיעו כאן.";
    return `<div class="empty" data-empty="feed"><p class="u-m-0">${esc(line)}</p>${share || other ? `<div class="chip-row c4-empty-acts">${share}${other}</div>` : ""}</div>`;
  }

  function circleBenchmarkSectionHtml(c) {
    const ownerPick = circleIsOwner(c)
      ? `<div class="u-mb-12 chart-card"><div class="u-fw-800 u-mb-8">הבנצ'מרק של החודש</div>
          <div class="chip-row" role="group" aria-label="בחירת הבנצ'מרק של החודש">${CirclesCore.BENCHMARK_IDS.map((id) => `<button class="chip-btn${c.benchmark === id && benchmarkIsCurrent(c) ? " primary" : ""}" data-community-action="c-bench-pick" data-id="${id}" aria-pressed="${c.benchmark === id && benchmarkIsCurrent(c) ? "true" : "false"}">${esc(benchmarkName(id))}</button>`).join("")}</div>
          ${benchmarkIsCurrent(c) ? `<button class="u-mt-8 link-btn" data-community-action="c-bench-pick" data-id="">הסרת הבחירה</button>` : ""}</div>`
      : "";
    if (!benchmarkIsCurrent(c)) {
      return ownerPick + `<div class="empty" data-empty="benchmark">${esc(circleIsOwner(c) ? "בחרו בנצ'מרק לחודש הזה." : "בעל/ת המעגל עוד לא בחר/ה בנצ'מרק לחודש הזה.")}</div>`;
    }
    const b = state.circles.benchmark[c.id];
    if (!b || (!b.loaded && b.loading)) return ownerPick + c4SkelRows(2);
    // BL-27: a failed load says so and offers נסו שוב; it never falls through to the empty form.
    if (b.error && !b.loaded && netOff()) return ownerPick + c4Off("benchmark", "הבנצ'מרק");
    if (b.error && !b.loaded) return ownerPick + `<div class="card c4-error" role="alert" data-load-failed="benchmark"><p>לא הצלחנו לטעון את תוצאות הבנצ'מרק.</p><button class="chip-btn" data-community-action="c-bench-retry">נסו שוב</button></div>`;
    const mineRow = b.rows.find((r) => r.user_id === state.user.id);
    const level = uiDraft("circleBenchmark.level", mineRow ? mineRow.rx_or_scaled : "rx");
    const form = `<form id="circleBenchmark" class="u-mb-12 chart-card">
        <div class="u-fw-800 u-mb-2">${bidiText(benchmarkName(c.benchmark))}</div>
        <div class="u-c-text-muted u-fs-12_5 u-lh-1_6 u-mb-10">${esc(benchmarkDesc(c.benchmark))}</div>
        ${field("circleBenchmark", "result", mineRow ? "התוצאה שלי (אפשר לעדכן)" : "התוצאה שלי", `<input class="text-input" name="result" dir="auto" maxlength="40" value="${esc(uiDraft("circleBenchmark.result", mineRow ? mineRow.result : benchmarkPrefill(c.benchmark)))}" data-draft="circleBenchmark.result" placeholder="למשל 4:35 או 12 סבבים" required/>`)}
        <div class="subtabbar" role="radiogroup" aria-label="רמת הביצוע"><label class="u-d-flex u-ai-center u-jc-center u-gap-6 subtabbtn${level === "rx" ? " active" : ""}"><input type="radio" name="level" value="rx" data-draft="circleBenchmark.level"${level === "rx" ? " checked" : ""}/> Rx</label><label class="u-d-flex u-ai-center u-jc-center u-gap-6 subtabbtn${level === "scaled" ? " active" : ""}"><input type="radio" name="level" value="scaled" data-draft="circleBenchmark.level"${level === "scaled" ? " checked" : ""}/> Scaled</label></div>
        <button class="u-mt-10 save-btn" type="submit"${state.circles.busy.bench ? " disabled" : ""}>${mineRow ? "עדכון התוצאה" : "שמירת התוצאה"}</button></form>`;
    if (!mineRow) {
      return ownerPick + form + `<div class="empty" data-empty="benchmark-locked">${esc("התוצאות של האחרים יופיעו אחרי שתשמרו את שלכם.")}</div>`;
    }
    const split = CirclesCore.splitBenchmarkResults(b.rows);
    const list = (title, rows) => `<div class="u-mt-12 ach-section">${sectionHead("var(--color-accent)", esc(title))}${rows.length ? `<div class="log-list">${rows.map((r) => `<div class="log-row"><span><span aria-hidden="true">${esc(r.emoji)}</span> ${bidiText(r.name)}${r.user_id === state.user.id ? " (אני)" : ""}</span><span class="u-c-accent mono"><bdi>${esc(r.result)}</bdi></span></div>`).join("")}</div>` : `<div class="empty">אין עדיין תוצאות</div>`}</div>`;
    return ownerPick + form + list("Rx", split.rx) + list("Scaled", split.scaled);
  }
  function benchmarkName(id) {
    const w = typeof wodById === "function" ? wodById(id) : null;
    return w && w.name ? w.name : (id ? id.charAt(0).toUpperCase() + id.slice(1) : "");
  }
  function benchmarkDesc(id) {
    const w = typeof wodById === "function" ? wodById(id) : null;
    return w && w.desc ? w.desc : "";
  }
  function benchmarkPrefill(id) {
    try { const best = typeof formatWodBest === "function" ? formatWodBest(id) : "—"; return best && best !== "—" ? best : ""; } catch (e) { return ""; }
  }

  // The roster in the gear sheet: owners first, then join order; an owner removes with a confirm.
  function membersSectionHtml(c) {
    const list = state.circles.members[c.id];
    if (!list) return c4SkelRows(2);
    const owner = circleIsOwner(c);
    const sorted = list.slice().sort((a, b) => (a.role === "owner" ? 0 : 1) - (b.role === "owner" ? 0 : 1));
    return `<div class="c4-rows">${sorted.map((m) => `<div class="c4-row" data-member="${esc(m.user_id)}">${c4Av(m.emoji, circleTintFor(m.user_id), "av--lg")}<span class="c4-row__main"><b>${bidiText(m.display_name || "חבר/ה")}${m.user_id === state.user.id ? " (אני)" : ""}</b>${m.role === "owner" ? `<span>${esc(c.type === "couple" ? "בעלות משותפת" : "פתחו את המעגל")}</span>` : ""}</span>
        ${owner && m.role !== "owner" && m.user_id !== state.user.id ? `<button class="c4-quiet" data-community-action="c-remove-ask" data-id="${esc(c.id)}" data-user="${esc(m.user_id)}" data-name="${esc(m.display_name || "")}" aria-label="${esc("הסרה של " + (m.display_name || "חבר") + " מהמעגל")}">הסרה</button>` : ""}</div>`).join("")}</div>`;
  }

  /** Only me in the circle, as far as the roster read says (an unread roster is not "alone"). */
  function c4IsAlone(c) {
    const roster = c && state.circles.members[c.id];
    return Array.isArray(roster) && roster.length === 1;
  }
  // The invite as the screen's first card (BL-116):
  function c4AloneInviteHtml(c) {
    const h = typeof screenInviteFor === "function" ? screenInviteFor(c) : null;
    const head = `<p class="c4-eyebrow">הזמנה למעגל</p><h2 id="c4AloneTitle">${esc(c.type === "couple" ? "מזמינים את בן או בת הזוג" : "מזמינים חברים")}</h2>`;
    if (!h) {
      return `<section class="card c4-invite-card c4-alone" data-circle-alone="1" aria-labelledby="c4AloneTitle">${head}<p class="c4-note">${bidiText("רק מי שפתח את המעגל יכול להזמין אליו. אפשר לבקש ממנו קוד.")}</p></section>`;
    }
    const err = h.error ? `<div class="u-m-0-0-10 field-error" role="alert">${esc(h.error)}</div>` : "";
    if (!h.link) {
      const busy = !!state.circles.busy.invite;
      return `<section class="card c4-invite-card c4-alone" data-circle-alone="1" data-invite-ready="0"${busy ? ' aria-busy="true"' : ""} aria-labelledby="c4AloneTitle">${head}${err}
        ${busy ? `<p class="c4-code c4-code--wait" aria-hidden="true">····-····</p><p class="c4-note">מכינים קוד…</p>` : `<button class="primary-btn" data-community-action="c-screen-invite" data-id="${esc(c.id)}">${C4_ICONS.qr}יצירת קוד הזמנה</button>`}</section>`;
    }
    return `<section class="card c4-invite-card c4-alone" data-circle-alone="1" data-invite-ready="1" aria-labelledby="c4AloneTitle">${head}${err}
      ${h.code ? `<p class="c4-code" dir="ltr" data-invite-code="1">${esc(CirclesCore.formatJoinCode(h.code))}</p>` : ""}${typeof c4QrSvg === "function" ? c4QrSvg(h.link) : ""}
      <button class="primary-btn" data-community-action="c-invite-share" data-scope="screen" data-id="${esc(c.id)}">${C4_ICONS.share}שליחת הזמנה</button>
      <button class="c4-secondary" data-community-action="c-invite-copy" data-scope="screen" data-id="${esc(c.id)}">${h.copied ? "הועתק" : "העתקת הקישור"}</button>
      <p class="c4-note">${bidiText("תקף שבוע. בטלפון אחר מקלידים את הקוד במסך ההצטרפות.")}</p></section>`;
  }
  function renderCircleScreen() {
    const gate = renderCircleGate();
    // Signed out, the pitch to sign up sits under my own week: the log works alone.
    if (gate) return circleScene("community", "מעגלים", gate);
    const c = currentCircle();
    if (!c) return circleScene("community", "מעגלים", renderFirstCircle(), c4HeadHtml(null));
    // The invite code is made once a session per circle, so "הזמנה" shares on the first tap.
    if (canInvite(c) && Array.isArray(state.circles.members[c.id])) setTimeout(() => prepareScreenInvite(c.id), 0);
    ptrInstall();
    // BL-116: alone in the circle, the invite leads (BL-127: side by side on desktop).
    const inner = c4IsAlone(c)
      ? c4SubHtml(c) + pendingTagsHtml() + dkSplit(c4AloneInviteHtml(c) + c4OursHtml(null), c4FeedHtml(c), "circle")
      : c4SubHtml(c) + pendingTagsHtml() + dkSplit(c4OursHtml(c) + sharingWeekButtonHtml(c) + c4ChallengeHtml(c), c4FeedHtml(c), "circle");
    return circleScene("community", c.name, `<div class="c4">${inner}</div>`, c4HeadHtml(c));
  }

  // ---- Me (BL-107b): grouped list cards, a switch or a stepper at the row's end -------------------
  function meSwitchRow(label, sub, attrs, on, ariaLabel) {
    return `<label class="s4-row s4-row--switch"><span class="s4-row__main"><b>${esc(label)}</b>${sub ? `<span>${sub}</span>` : ""}</span><input type="checkbox" role="switch" class="s4-switch" ${attrs}${on ? " checked" : ""} aria-label="${esc(ariaLabel || label)}"/></label>`;
  }
  function meGroup(title, body, attrs) {
    return `<section class="s4-group"${attrs || ""}><h2 class="s4-group__h">${esc(title)}</h2>${body}</section>`;
  }
  const ME_SHARE_LABELS = [
    ["share_workouts", "אימונים", "מה עשיתי"],
    ["share_prs", "שיאים", ""],
    ["share_weekly_count", "מספר האימונים בשבוע", ""],
    ["show_weights", "משקלים מוחלטים", "בלי זה המשקל לא מוצג"],
  ];
  function shareSettingsHtml() {
    if (!state.circles.list.length) return "";
    const many = state.circles.list.length > 1;
    return meGroup("מה משתפים", `<p class="s4-note s4-note--top">מה שמוסתר לא נשלח לשרת. משקל הגוף נשאר במכשיר.</p>
      ${state.circles.list.map((c) => {
        const d = CirclesCore.effectiveDefaults(c);
        return `${many ? `<p class="s4-subh"><bdi>${esc(c.name)}</bdi></p>` : ""}<div class="s4-rows">${ME_SHARE_LABELS.map((l) => meSwitchRow(l[1], l[2] ? esc(l[2]) : "", `data-share-setting="${l[0]}" data-circle="${esc(c.id)}"`, d[l[0]], l[1] + " ב" + c.name)).join("")}</div>`;
      }).join("")}`, ' id="circleShareSettings"');
  }
  function targetAndPauseHtml() {
    if (!state.circles.list.length) return "";
    const mine = state.circles.mine;
    const many = state.circles.list.length > 1;
    const row = (c) => {
      const cur = mine.targets[c.id] || 0;
      const n = cur || c4MyTarget(c);
      // BL-116: unset reads "—" until the first tap, never an unchosen number.
      return `<div class="s4-row s4-row--static" data-target-row="${esc(c.id)}"><span class="s4-row__main"><b>${many ? `<bdi>${esc(c.name)}</bdi>` : "אימונים בשבוע"}</b><span>${cur ? (many ? "אימונים בשבוע" : "כל אימון נספר") : "עוד לא נקבע"}</span></span>
        <span class="s4-step" role="group" aria-label="${esc("יעד שבועי ב" + c.name)}"><button type="button" data-community-action="c-target-step" data-id="${esc(c.id)}" data-delta="-1" aria-label="פחות אימונים בשבוע"${cur && n <= 1 ? " disabled" : ""}>${C4_ICONS.minus}</button><span class="num" data-target-value="${esc(c.id)}" aria-live="polite">${cur ? n : "—"}</span><button type="button" data-community-action="c-target-step" data-id="${esc(c.id)}" data-delta="1" aria-label="יותר אימונים בשבוע"${n >= 21 ? " disabled" : ""}>${C4_ICONS.plus}</button></span></div>`;
    };
    // BL-116: the pause is one choice of four, "בלי הפסקה" first, the current one marked.
    const paused = isPausedNow();
    const left = paused && mine.pausedUntil ? Math.ceil((Date.parse(mine.pausedUntil) - Date.now()) / 86400000) : 0;
    // The length chosen this session marks its option; after a reload, the nearest length to what is left.
    const pc = mine.pauseChoice;
    const chosen = !paused ? 0 : pc && pc.until === mine.pausedUntil ? pc.days : left <= 7 ? 7 : left <= 14 ? 14 : 30;
    const opt = (days, label) => `<button type="button" data-community-action="c-pause" data-days="${days}" aria-pressed="${chosen === days ? "true" : "false"}">${label}</button>`;
    const pause = `<p class="s4-subh" id="mePauseLabel">הפסקה (פציעה, חופשה)</p><div class="seg" role="group" aria-labelledby="mePauseLabel">${opt(0, "בלי הפסקה")}${opt(7, "שבוע")}${opt(14, "שבועיים")}${opt(30, "חודש")}</div>
      ${paused ? `<p class="s4-note" data-pause-until="1">${esc("בהפסקה עד " + shortHebDate(mine.pausedUntil) + ". המעגל רואה \"בהפסקה\".")}</p>` : ""}`;
    return meGroup("יעד שבועי", `<div class="s4-rows">${state.circles.list.map(row).join("")}</div>${pause}`, ' id="circleTargetPanel"');
  }
  // Any member can send a friend a link to start a circle of their own.
  const FOUNDER_EXPLAIN_TEXT = "החברים מקבלים קישור, נרשמים ופותחים מעגל משלהם. הם לא מצטרפים למעגלים שלכם, ואתם לא רואים שום דבר ממה שהם עושים. הקישור תקף 7 ימים, לשימוש אחד.";
  function founderLinkPanelHtml() {
    return meGroup("חבר שרוצה מעגל משלו", `<div class="s4-rows">${s4Row({ icon: C4_ICONS.link, title: "קישור לחבר שרוצה מעגל משלו", sub: "תקף 7 ימים, לשימוש אחד", attrs: 'data-community-action="c-founder-open"' })}</div>`, ' id="founderLinkPanel"');
  }
  function meSignedOutPitch() {
    if (state.user && !state.user.is_anonymous) return false;
    if (state.signupStarted || state.circles.join.token || state.ui.gateView === "login") return false;
    if (state.ui.recovery && state.ui.recovery.view === "form") return false;
    if (recoveryShowing() || mfaChallengeShowing()) return false;
    return true;
  }
  function meLocalProfileRow() {
    const name = typeof window.localUserName === "function" ? String(window.localUserName() || "") : "";
    const emoji = typeof localEmoji === "function" ? localEmoji() : "🙂";
    return `<div class="s4-rows s4-rows--gap" data-me-local-profile="1">${s4Row({ icon: `<span class="me-local-av">${esc(emoji)}</span>`, title: name ? bidiText(name) : "השם שלכם", sub: "שם ואימוג׳י, במכשיר הזה", attrs: 'data-action="edit-user-name"' })}</div>`;
  }
  function renderMeScreen() {
    // BL-116: Me is an index of pages (app.js renderMePages); the circles layer gives the pages it owns.
    const pages = (own) => (typeof renderMePages === "function" ? renderMePages(own) : typeof renderSettingsBody === "function" ? renderSettingsBody() : "");
    const gate = renderCircleGate({ allowNoCircle: true });
    // BL-120: signed out, Me leads with my name and emoji on this device; an opened gate stays on top.
    if (gate && meSignedOutPitch()) return circleScene("me", "אני", `<div class="me-s4">${meLocalProfileRow()}${pages(null)}<div class="me-signup" data-me-signup="1">${gate}</div></div>`);
    if (gate) return circleScene("me", "אני", `<div class="me-s4">${gate}${pages(null)}</div>`);
    const p = state.profile || {};
    // WP-D (I-29): the term marks retire by themselves after three explanations; the glossary stays, in אודות.
    const terms = `<div class="s4-rows s4-rows--gap">${s4Row({ icon: "help", title: "כל המונחים", attrs: 'data-community-action="term-glossary-open"' })}</div>`;
    // Who I am in one card; "עריכה" opens the name and emoji in place (BL-106).
    const n = state.circles.list.length;
    // BL-150: with no circle, the account's sync, never circles.
    const where = n ? (n === 1 ? "במעגל אחד" : `ב-${n} מעגלים`) : (typeof window.cloudSyncActive === "function" && window.cloudSyncActive() ? "מסונכרן" : "");
    const head = `<details class="card me-card" id="communityHead" data-me-edit="1"${state.ui.meEditOpen ? " open" : ""}>
      <summary class="me-card__sum"><span class="me-card__av" aria-hidden="true">${esc(p.emoji || "🙂")}</span><span class="me-card__who"><span class="me-card__name">${bidiText(p.display_name || "")}</span>${where ? `<span class="me-card__sub">${esc(where)}</span>` : ""}</span><span class="me-card__edit">עריכה</span></summary>
      ${profileFormHtml("communityProfile", p, true)}
    </details>`;
    // The bell's list, as a row: notifications are reached from Me (no bell on Today or Me).
    const unread = state.notif && state.notif.unreadLoaded ? (Number(state.notif.unread) || 0) : 0;
    const inbox = `<div class="s4-rows s4-rows--gap">${s4Row({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>', title: "ההתראות שקיבלתי", sub: unread ? (unread === 1 ? "התראה אחת חדשה" : `${unread} חדשות`) : "", attrs: `data-community-action="feed-notifications" aria-haspopup="dialog" aria-label="${esc("ההתראות שקיבלתי" + (unread ? (unread === 1 ? ", התראה אחת חדשה" : `, ${unread} חדשות`) : ""))}"`, end: (unread ? `<span class="tab-badge" aria-hidden="true">${unread}</span>` : "") + S4_CHEV })}</div>`;
    const security = meGroup("כניסה ושמירה", `${recoveryPanelHtml()}${passkeyPanelHtml()}${mfaPanelHtml()}`, ' id="meSecurity"');
    // BL-116: uploading the device's history is a backup, so it sits on the גיבוי page, under the cloud.
    const migrate = `<div class="s4-rows s4-rows--gap">${s4Row({ icon: "upload", title: "סנכרון היסטוריה פרטית", sub: "העלאה חוזרת של מה שבמכשיר", attrs: 'data-community-action="migrate"' })}</div>`;
    // BL-150: the share prompt and the founder link are circle things; a member in none sees neither.
    const profile = head + targetAndPauseHtml() + shareSettingsHtml() + (n ? renderSharePromptPrefPanel() + founderLinkPanelHtml() : "") + renderBlockedMembersPanel();
    const account = `<div class="me-account">
          <button class="s4-btn" data-community-action="sign-out">התנתקות</button>
          <button class="s4-danger" data-community-action="delete-account">מחיקת החשבון</button>
        </div>`;
    const inner = pages({
      profile: profile, profileSub: [p.display_name || "", where].filter(Boolean).join(" · "),
      security: security + account,
      backupExtra: migrate,
      notif: `<div class="me-notif">${renderNotifPrefsPanel()}${inbox}</div>`,
      notifSub: unread ? (unread === 1 ? "התראה אחת חדשה" : `${unread} חדשות`) : "",
      notifEnd: unread ? `<span class="tab-badge" aria-hidden="true">${unread}</span>` : "",
      terms: terms,
    });
    return circleScene("me", "אני", `<div class="me-s4">${inner}</div>`);
  }

  window.renderCommunityApp = function () { resetTermMarkBudget(); return renderCircleScreen(); };
  window.renderHomeApp = function () { resetTermMarkBudget(); return renderHomeScreen(); };
  window.renderMeApp = function () { resetTermMarkBudget(); return renderMeScreen(); };
  /** BL-150 (solo first): Me's one calm way into circles, for a member in none: it opens the מעגלים
   *  screen, which offers create and join (and sign-up first, signed out). "" in a circle or with no server. */
  window.communityMeCirclesRowHtml = function () {
    if (!configured || (typeof window.communityHasCircles === "function" && window.communityHasCircles())) return "";
    const ico = typeof ICONS !== "undefined" && ICONS.circlesIcon ? ICONS.circlesIcon : "";
    return s4Row({ icon: ico, title: "מעגלים", sub: "אימון עם חברים, לא חובה", attrs: 'data-action="switch-tab" data-tab="community" data-me-circles="1"' });
  };
  /** The display name the circles see, for the nav card and Settings; "" without a profile (audit M7). */
  /** The member's emoji for the header avatar (BL-101); "" without a profile. */
  window.communityProfileEmoji = function () {
    return state.user && !state.user.is_anonymous && state.profile && state.profile.emoji ? String(state.profile.emoji) : "";
  };
  window.communityProfileName = function () {
    return state.user && !state.user.is_anonymous && state.profile && state.profile.display_name ? String(state.profile.display_name) : "";
  };
  /** BL-75: the days of one month ("YYYY-MM") I trained together with a circle member, from what this device already holds (the loaded feeds and their confirmed partners; nothing is asked for). */
  window.communityTogetherDays = function (month) {
    if (!state.user || !state.circles || !state.circles.list.length) return null;
    const me = state.user.id;
    const out = new Set();
    for (const c of state.circles.list) {
      const f = state.circles.feed[c.id];
      for (const r of (f && f.rows) || []) {
        if (r.post_type !== "POST_WORKOUT") continue;
        const day = String(r.occurred_on || r.published_at || "").slice(0, 10);
        if (day.slice(0, 7) !== String(month)) continue;
        const partners = (state.posts.partners[r.post_id] || []).map((p) => p.user_id);
        const ids = [r.author_id].concat(partners).filter((x, k, all) => x && all.indexOf(x) === k);
        if (ids.length > 1 && ids.includes(me)) out.add(day);
      }
    }
    // BL-148: a WOD logged on this device with a circle member as partner is a day together too.
    const mine = typeof window.communityWodPartnerDays === "function" ? window.communityWodPartnerDays(month) : {};
    const roster = new Set(state.circles.list.flatMap((c) => (state.circles.members[c.id] || []).map((m) => m.user_id)));
    for (const day in mine) if (mine[day].some((id) => id !== me && roster.has(id))) out.add(day);
    return Array.from(out);
  };
  /** BL-148: the members of the member's circles (not the member), for a WOD's partner field. */
  window.communityPartnerChoices = function () {
    if (!state.user || !state.circles) return [];
    const seen = new Set([state.user.id]), out = [];
    for (const c of state.circles.list) for (const m of state.circles.members[c.id] || []) {
      if (seen.has(m.user_id)) continue;
      seen.add(m.user_id); out.push({ user_id: m.user_id, name: String(m.display_name || "חבר/ה") });
    }
    return out.slice(0, 8);
  };
  /** The member's weekly target in a circle, or 0 when none is set. The ring on Home and after a workout reads it. */
  window.communityWeeklyTarget = function () {
    const c = state && state.circles;
    const cur = c && c.mine && c.mine.targets ? currentCircle() : null;
    const t = cur ? c.mine.targets[cur.id] : 0;
    return typeof t === "number" && t > 0 ? t : 0;
  };

  // ---- Pull to refresh (I-22): the circle feed only; a pull past 64px at the top reads it again ----
  let ptrOn = false;
  function ptrInstall() {
    if (ptrOn || typeof document === "undefined" || !document.body) return;
    ptrOn = true;
    const ring = document.createElement("div");
    ring.className = "c4-ptr";
    ring.setAttribute("aria-hidden", "true");
    ring.appendChild(document.createElement("span")).className = "c4-ptr__ring";
    document.body.appendChild(ring);
    let y0 = -1, p = 0, busy = false;
    const show = (v) => { p = v; ring.style.setProperty("--p", String(Math.min(1, v / 64))); ring.classList.toggle("is-on", v > 0); };
    const top = () => (typeof pageScrollTop === "function" ? pageScrollTop() : window.scrollY) <= 0;
    const here = () => typeof tab !== "undefined" && tab === "community" && !!currentCircle() && !state.circles.sheet && !document.querySelector(".modal-overlay.open, [data-entry-menu]");
    document.addEventListener("touchstart", (e) => { y0 = !busy && e.touches.length === 1 && here() && top() ? e.touches[0].clientY : -1; }, { passive: true });
    document.addEventListener("touchmove", (e) => {
      if (y0 < 0) return;
      const d = e.touches[0].clientY - y0;
      if (d <= 0 || !top()) { if (p) show(0); if (d < 0) y0 = -1; return; }
      show(Math.min(96, d * 0.5));
    }, { passive: true });
    const end = async () => {
      if (y0 < 0) return;
      y0 = -1;
      if (p < 64) return show(0);
      busy = true;
      ring.classList.add("is-busy");
      await Promise.all([circleRefresh(), new Promise((r) => setTimeout(r, 450))]);
      busy = false;
      ring.classList.remove("is-busy");
      show(0);
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  }
  async function circleRefresh() {
    const c = currentCircle();
    if (!c) return;
    await Promise.all([loadFeed(c.id, false), loadWeek(c.id), loadMembers(c.id)]);
  }
  window.circleRefresh = circleRefresh;

  // The long-press menus (src/entry-menu.js) load after the first screen, when the phone is idle.
  function loadEntryMenu() {
    if (window.EntryMenu || document.querySelector('script[src="./src/entry-menu.js"]')) return;
    const s = document.createElement("script");
    s.src = "./src/entry-menu.js";
    s.onerror = () => s.remove();
    document.head.appendChild(s);
  }
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    window.addEventListener("load", () => (window.requestIdleCallback ? window.requestIdleCallback(loadEntryMenu, { timeout: 3000 }) : setTimeout(loadEntryMenu, 1500)));
  }
