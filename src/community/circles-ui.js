// @ts-check
"use strict";
// ---- Circles: the screens --------------------------------------------------
//
// The three places a member lives, per docs/design/decisions.md: Home, Circle
// and Me (Me opens from the avatar on Home), plus the gate every one of them
// sits behind until the member has an account, a profile and a circle. Sheets
// (create, settings, invite, share) are in circles-sheets.js.
//
// Everything here is built from the existing components and tokens
// (.chart-card, .chip-btn, .save-btn, .subtabbar, .log-row, var(--color-accent)...).
// No palette, no new colour: the visual redesign is the Design session's.
//
// Classic <script>, no IIFE, loaded before cloud.js; it reads state, esc,
// bidiText, field, sectionHead and the account helpers from the shared scope,
// from inside function bodies only.

  const EMOJI_CHOICES = ["🔥", "💪", "🏋️", "🤸", "🏃", "🚴", "🧗", "🥇", "🌟", "🐺", "🦁", "🌿"];

  function uiDraft(key, fallback) {
    const d = state.circles.drafts;
    return Object.prototype.hasOwnProperty.call(d, key) ? d[key] : fallback;
  }
  function uiMessageHtml() {
    return state.ui.message ? `<div class="footer-note" role="status" style="margin-top:10px;color:var(--color-accent);">${esc(state.ui.message)}</div>` : "";
  }
  // A floating status line, the same one the old Community tab drew, for the
  // screens that are full pages rather than a card.
  function uiToastHtml() {
    return state.ui.message
      ? `<div role="status" aria-live="polite" data-dock="1" class="toast-rail toast-rail--float"><div class="toast-card"><span class="toast-card__text">${esc(state.ui.message)}</span></div></div>`
      : "";
  }
  // One page frame for Home, Circle and Me.
  // `intro`, when given, is the page's own header markup in place of the plain title, and
  // carries the h1 with id pageTitle-<tabKey> itself (Home's greeting, BL-70).
  function circleScene(tabKey, title, inner, intro) {
    return `<section class="scene-page ${(window.PAGE_SCENES[tabKey] || window.PAGE_SCENES.community).className}" aria-labelledby="pageTitle-${tabKey}">
      ${intro || `<div class="scene-page__intro">
        <h1 id="pageTitle-${tabKey}" class="scene-page__title">${esc(title)}</h1>
      </div>`}
      <div class="scene-sheet">
${uiToastHtml()}${renderOutboxBanner()}${inner}</div></section>`;
  }

  // The list of circles with a checkbox each, used wherever the member picks
  // where something goes (a PR, a medal, a medal-as-text, a workout).
  function circlePickListHtml(picked, dataAttr, noteFn) {
    const on = new Set(picked || []);
    const rows = state.circles.list.map((c) => `<label class="log-row" style="justify-content:space-between;gap:12px;cursor:pointer;">
        <span style="min-width:0;"><span aria-hidden="true">${esc(c.emoji)}</span> ${bidiText(c.name)}${noteFn ? `<span style="display:block;color:var(--color-text-muted);font-size:11.5px;">${esc(noteFn(c))}</span>` : ""}</span>
        <input type="checkbox" ${dataAttr}="${esc(c.id)}"${on.has(c.id) ? " checked" : ""} aria-label="${esc(c.name)}"/>
      </label>`).join("");
    return `<div class="field-label" style="margin:12px 0 4px;">למעגלים</div><div class="log-list">${rows}</div>`;
  }

  // ---- The gate -----------------------------------------------------------------
  // No server config. Offline it is almost always a first boot with no cached
  // cloud-config.js (sw.js keeps the last good one): say so. Online it is a
  // deploy without a project, and a member must never read developer setup
  // steps (audit H1); those live in COMMUNITY_SETUP.md.
  function gateNotConfigured() {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    const title = offline ? "אין חיבור כרגע" : "המעגלים לא זמינים כרגע";
    const body = offline
      ? "היומן הפרטי עובד במלואו. המעגלים יופיעו כאן כשהחיבור יחזור."
      : "היומן הפרטי עובד במלואו. המעגלים יחזרו לכאן בקרוב.";
    return `<div class="chart-card" data-circles-unavailable="${offline ? "offline" : "config"}"><div style="font-weight:800;font-size:18px;margin-bottom:8px;">${title}</div><div style="color:var(--color-text-muted);font-size:13px;line-height:1.7;">${bidiText(body)}</div></div>`;
  }
  function gateCard(inner) { return `<div class="chart-card">${inner}</div>`; }
  // What signing up involves, said before it starts (shown on both pre-signup screens).
  function signupExplainerHtml() {
    return `<div data-signup-explainer="1" style="border:1px solid var(--color-border-strong);border-radius:var(--radius-control);padding:12px 14px;margin-bottom:16px;font-size:13.5px;line-height:1.7;">
      <div style="font-weight:800;margin-bottom:4px;">איך ההרשמה עובדת</div>
      <ul style="margin:0;padding-inline-start:18px;">
        <li>${bidiText("בוחרים שם כניסה וסיסמה. בלי אימייל ובלי מספר טלפון.")}</li>
        <li>${bidiText("מקבלים קוד שחזור אחד, ושומרים אותו. איתו מאפסים סיסמה שנשכחה.")}</li>
        ${passkeyReady() && passkeyRegSplit() ? `<li>${bidiText("מיד אחרי ההרשמה אפשר להפעיל כניסה עם " + passkeyName() + ", בלי סיסמה.")}</li>` : ""}
        <li>${bidiText("נשארים מחוברים במכשיר עד שמתנתקים.")}</li>
      </ul></div>`;
  }

  // Whatever stands between the member and their circles, or "" when nothing
  // does. One function for Home, Circle and Me: they all need an account, a
  // profile and a circle before they have anything to show.
  function renderCircleGate(opts) {
    if (!configured) return gateNotConfigured();
    // Two-step login: a password-only session owes the code, and nothing else shows until it is given.
    if (mfaChallengeShowing()) return mfaChallengeHtml();
    // A recovery code on screen (after sign-up, after a recovery, after "קוד שחזור חדש")
    // comes before everything: it is shown once and must be saved before anything else.
    if (recoveryShowing()) return recoveryShowHtml();
    // An invite opened inside WhatsApp, Instagram or Facebook: steps to open it in the real browser.
    const inApp = sharingInAppGateHtml();
    if (inApp && !state.circles.list.length) return inApp;
    const j = state.circles.join;
    const inAny = state.circles.list.length > 0;
    // BL-07 (club Q-79): until the stored session is read, the device does not know who is here. A member must not
    // see the sign-up pitch ("יש לי קישור הזמנה") flash on Circle or Me while their session loads.
    if (client && !state.sessionChecked) {
      return gateCard(`<div data-gate-pending="1" style="font-weight:800;font-size:18px;margin-bottom:6px;">טוענים את המעגלים…</div><div style="color:var(--color-text-muted);font-size:13px;">שנייה אחת.</div>`);
    }
    if (!state.user || (state.user.is_anonymous && !state.signupStarted && !state.redemption && !inAny)) {
      // An invite link opened by someone with no session: say what they were
      // invited to and give both doors (join, or "I already have an account").
      if (j.token && !state.signupStarted && state.ui.gateView !== "login") {
        return gateCard(`<div style="font-weight:800;font-size:20px;margin-bottom:8px;">הוזמנת להצטרף למעגל</div>
          <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:18px;">${bidiText("מעגל הוא זוג או כמה חברים, סגור לכל השאר. רואים זה את האימונים והשיאים של זה. היומן הפרטי שלכם נשאר במכשיר.")}</div>
          ${signupExplainerHtml()}
          <button class="save-btn" data-community-action="start-signup">הצטרפות למעגל</button>
          <div style="display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:18px;">
            <span style="color:var(--color-text-muted);font-size:14px;">${bidiText("כבר יש לכם חשבון?")}</span>
            <button class="gate-alt" data-community-action="show-login">התחברות</button>
          </div>${uiMessageHtml()}`);
      }
      if (!state.signupStarted && state.ui.recovery.view === "form") return recoveryFormHtml();
      if (!state.signupStarted && state.ui.gateView !== "login") {
        return gateCard(`<div data-gate-pitch="1" style="font-weight:800;font-size:20px;margin-bottom:8px;">המעגלים שלכם</div>
          <div style="color:var(--color-text);font-size:15px;line-height:1.5;margin-bottom:12px;">${bidiText("מעגל הוא זוג או כמה חברים, סגור לכל השאר. רואים זה את האימונים, השיאים והשבוע של זה.")}</div>
          <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:18px;">${bidiText("מצטרפים למעגל בקישור הזמנה שמקבלים מחבר/ה במעגל, או יוצרים מעגל משלכם. הקישור לא נוגע ליומן האימונים הפרטי שלכם.")}</div>
          ${signupExplainerHtml()}
          <button class="save-btn" data-community-action="start-signup">יש לי קישור הזמנה</button>
          <button class="c4-secondary" data-community-action="c-create-open" style="width:100%;margin-top:10px;">יצירת מעגל</button>
          <div style="display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:18px;">
            <span style="color:var(--color-text-muted);font-size:14px;">${bidiText("כבר יש לכם חשבון?")}</span>
            <button class="gate-alt" data-community-action="show-login">התחברות</button>
          </div>${uiMessageHtml()}`);
      }
      if (!state.signupStarted) {
        return gateCard(`<button class="gate-back" data-community-action="gate-back" aria-label="חזרה"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
          <div style="font-weight:800;font-size:20px;margin:6px 0 8px;">התחברות</div>
          <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:14px;">${bidiText("התחברות מחזירה את הפרופיל והמעגלים שלכם, גם במכשיר חדש.")}</div>
          ${passkeySignInHtml("login")}<form id="communityLogin">${field("communityLogin", "username", LOGIN_IDENTIFIER_LABEL, `<input class="text-input" name="username" dir="ltr" autocapitalize="off" autocomplete="username webauthn" placeholder="${esc(LOGIN_IDENTIFIER_LABEL)}" required/>`)}${field("communityLogin", "password", "סיסמה", `<input class="text-input" name="password" type="password" dir="ltr" autocomplete="current-password" placeholder="סיסמה" required/>`)}<button class="save-btn" type="submit" style="margin-top:12px;">התחברות</button></form>
          ${uiMessageHtml()}${LOGIN_RECOVERY_NOTE}`);
      }
      ensureAnonymousSession();
      return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">מתחברים…</div><div style="color:var(--color-text-muted);font-size:13px;">שנייה אחת.</div>${uiMessageHtml()}`);
    }
    if ((state.profileLoadError && !state.profile) || (state.redemptionLoadError && !state.redemption) || (state.circles.loadError && !state.circles.loaded)) {
      return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">בעיה בטעינת החשבון</div><div style="color:var(--color-text-muted);font-size:13px;margin-bottom:14px;">לא הצלחנו לטעון את פרטי החשבון והמעגלים. ייתכן שזו בעיית רשת זמנית.</div><button class="save-btn" data-community-action="retry-join-load">נסו שוב</button>`);
    }
    if (!state.circles.loaded && (state.circles.loading || !state.redemption)) {
      return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">טוענים את המעגלים…</div><div style="color:var(--color-text-muted);font-size:13px;">שנייה אחת.</div>`);
    }
    // No circle and no bootstrap code: the only way in is an invite.
    // Me needs no circle: a member who has left their last one must still be
    // able to reach sign-out, export and account deletion.
    const meWithoutCircle = !!(opts && opts.allowNoCircle && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim());
    // A member with an account who is in no circle and has no first-owner code (one who left their
    // last circle): my week, and one card to join with a code (BL-105). The sign-up path keeps the step.
    if (!inAny && !state.redemption && !j.token && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim() && state.profile.recovery_verified_at && !(opts && opts.allowNoCircle)) return renderNoCircleJoin();
    // BL-121: someone who tapped "יצירת מעגל" skips the invite step; anyone signed up may create a circle.
    if (!inAny && !state.redemption && !meWithoutCircle && !state.circles.createIntent) return renderJoinStep();
    if (state.user.is_anonymous) {
      // BL-120: the circle the invite opened, by name, once the link checked out; a suggested login
      // name; one password field with a show/hide switch.
      const joined = inAny ? state.circles.list[0] : null;
      const joinedLine = joined && joined.name ? `<div data-joined-circle="1" style="font-weight:700;font-size:15px;margin-bottom:10px;">${bidiText("הצטרפתם למעגל " + String(joined.name))}</div>` : "";
      return gateCard(`${renderJoinProgress(1)}${joinedLine}<div style="font-weight:800;font-size:18px;margin-bottom:6px;">יצירת חשבון</div><div style="color:var(--color-text-muted);font-size:13px;line-height:1.7;margin-bottom:14px;">${CREDENTIALS_INTRO_TEXT}</div><form id="communityCredentials">${field("communityCredentials", "username", LOGIN_NAME_LABEL, `<input class="text-input" name="username" dir="ltr" autocapitalize="off" autocomplete="username" placeholder="${esc(USERNAME_RULE_TEXT)}" value="${esc(suggestedUsername())}" data-live-validate="username" data-live-validate-form="communityCredentials" required/>`)}${field("communityCredentials", "password", "סיסמה", passwordInputHtml("password", "new-password", PASSWORD_RULE_TEXT, ' data-live-validate="password" data-live-validate-form="communityCredentials"'))}<button class="save-btn" type="submit" style="margin-top:12px;">יצירת חשבון</button></form>${uiMessageHtml()}`);
    }
    if (!state.profile || !String(state.profile.display_name || "").trim()) {
      return gateCard(`${renderJoinProgress(2)}<div style="font-weight:800;font-size:18px;margin-bottom:6px;">איך יקראו לכם במעגל?</div><div style="color:var(--color-text-muted);font-size:13px;line-height:1.7;margin-bottom:14px;">${CLUB_NAME_HINT_TEXT}</div>${profileFormHtml("communityProfile", {}, false)}${uiMessageHtml()}`);
    }
    if (!state.profile.recovery_verified_at) {
      verifyRecovery();
      return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">אבטחת החשבון</div>
        <div style="color:var(--color-text-muted);font-size:13px;line-height:1.7;margin-bottom:14px;">כדי להשתתף במעגלים נדרש חשבון שאפשר לשחזר. עד האימות המעגלים סגורים בפניו, גם לקריאה וגם לשיתוף. שם המשתמש והסיסמה שהגדרתם הם דרך השחזור: הם מאפשרים להתחבר לאותו פרופיל מכל מכשיר, גם אחרי החלפת טלפון. רישום האימונים והגיבוי הפרטי לא מושפעים וממשיכים לעבוד כרגיל.</div>
        <button class="save-btn" data-community-action="verify-recovery" style="margin-top:2px;">אימות והמשך</button>${uiMessageHtml()}`);
    }
    if (!inAny && !meWithoutCircle) return renderFirstCircle();
    return "";
  }

  // The invite step: paste a link (or arrive with one). Errors are the Hebrew
  // for the server's status, never the raw string.
  function renderJoinStep() {
    const j = state.circles.join;
    const waiting = j.token && !j.error;
    // BL-120: one primary button. With a retry on screen, the form's own button steps back.
    const retry = !!(j.error && j.token && !j.busy);
    return gateCard(`<button class="gate-back" data-community-action="gate-back" aria-label="חזרה"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>${renderJoinProgress(0)}
      <div style="font-weight:800;font-size:18px;margin:0 0 6px;">${waiting ? "מצטרפים למעגל…" : "קישור הזמנה"}</div>
      <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:14px;">${bidiText("הדביקו את קישור ההזמנה שקיבלתם מחבר/ה במעגל. הקישור לא נוגע ליומן האימונים הפרטי שלכם.")}</div>
      ${j.error ? `<div class="field-error" role="alert" data-join-error="1" style="margin-bottom:10px;">${esc(j.error)}</div>` : ""}
      ${retry ? `<button class="save-btn" data-community-action="c-join-retry" style="margin-bottom:12px;">נסו שוב</button>` : ""}
      <form id="circleJoin">${field("circleJoin", "link", "קוד או קישור הזמנה", `<input class="text-input" name="link" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345" value="${esc(j.draft || "")}" data-circle-join-draft required/>`)}<button class="${retry ? "c4-secondary" : "save-btn"}" type="submit"${j.busy ? " disabled" : ""}${retry ? "" : ' style="margin-top:12px;"'}>${j.busy ? "מצטרפים…" : "הצטרפות"}</button></form>
      <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:16px;">
        <button class="gate-alt" data-community-action="c-create-open">אין לכם הזמנה? יצירת מעגל</button>
        <button class="gate-alt" data-community-action="back-to-login">כבר יש לכם חשבון? התחברות</button>
        ${meLinkHtml()}
      </div>
      <details class="c4-more" style="margin-top:18px;"><summary>יש לי קוד ליצירת מעגל</summary><form id="communityInviteCode">${field("communityInviteCode", "code", "קוד ליצירת מעגל", `<input class="text-input" name="code" dir="ltr" inputmode="text" autocomplete="off" autocapitalize="off" maxlength="128" placeholder="הקוד שקיבלתם" value="${esc(state.ui.inviteCodeDraft)}" data-invite-code required/>`)}<button class="c4-secondary" type="submit"${state.ui.redeemingCode ? " disabled" : ""}>${state.ui.redeemingCode ? "בודקים…" : "אישור קוד"}</button></form></details>
      ${uiMessageHtml()}`);
  }

  // A signed-up member in no circle: my week, and the card with the one join field (a code or a link)
  // and "יצירת מעגל" (BL-121: anyone signed up may create one, no founder code).
  function renderNoCircleJoin() {
    landOnCreateOnce();
    const j = state.circles.join;
    const form = `${j.error ? `<div class="field-error" role="alert" data-join-error="1" style="margin:12px 0 0;">${esc(j.error)}</div>` : ""}
      <form id="circleJoin" class="c4-joinform">${field("circleJoin", "link", "קוד או קישור הזמנה", `<input class="text-input" name="link" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345" value="${esc(j.draft || "")}" data-circle-join-draft required/>`)}<button class="primary-btn" type="submit"${j.busy ? " disabled" : ""}>${j.busy ? "מצטרפים…" : "הצטרפות"}</button></form>
      <div class="c4-btns"><button class="c4-secondary" data-community-action="c-create-open">${C4_ICONS.plus}יצירת מעגל</button></div>${uiMessageHtml()}`;
    return c4NoCircleHtml(form);
  }

  // The way to Me from a screen that has no avatar: for a member with an
  // account and a profile, whose circles are gone.
  function meLinkHtml() {
    return state.user && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim()
      ? `<button class="gate-alt" data-community-action="c-open-me">הפרופיל וההגדרות שלי</button>` : "";
  }

  // A friend who arrived with a founder link (or the owner's first-circle link), or someone who tapped
  // "יצירת מעגל" before signing up (BL-121), lands on the create-circle sheet, once. Closing it leaves
  // the button.
  function landOnCreateOnce() {
    if (!state.circles.founderLanding && !state.circles.createIntent) return;
    state.circles.founderLanding = false;
    state.circles.createIntent = false;
    if (!state.circles.sheet && typeof openCircleSheetFor === "function") openCircleSheetFor("create");
  }

  // Signed in, a profile, but in no circle (a member who opened a first-owner
  // code, or one who left their last circle).
  function renderFirstCircle() {
    // A friend who arrived with a founder link (or the owner's first-circle
    // link) lands on the create-circle sheet, once. Closing it leaves the
    // button below.
    landOnCreateOnce();
    const err = state.circles.join.error ? `<div class="field-error" role="alert" style="margin-top:10px;">${esc(state.circles.join.error)}</div>` : "";
    return c4NoCircleHtml(`<div class="c4-btns"><button class="primary-btn" data-community-action="c-create-open">יצירת מעגל</button><button class="c4-secondary" data-community-action="c-join-open">הצטרפות בקוד</button></div>${err}${uiMessageHtml()}`);
  }

  // The profile: display name and emoji, nothing else (decisions.md).
  function profileFormHtml(formId, p, showExtras) {
    const name = uiDraft(formId + ".displayName", p.display_name || "");
    const emoji = uiDraft(formId + ".emoji", p.emoji || "🙂");
    // On Me (showExtras) the form sits inside the profile card's "עריכה" (BL-106): no card or title of its own.
    return `<form id="${formId}"${showExtras ? ' class="me-edit-form"' : ""}>
      ${field(formId, "displayName", CLUB_NAME_LABEL, `<input class="text-input" name="displayName" dir="auto" value="${esc(name)}" data-draft="${formId}.displayName" placeholder="למשל דנה כהן" maxlength="40" required/>`)}
      ${field(formId, "emoji", "האימוג'י שלכם", `<input class="text-input" name="emoji" dir="auto" value="${esc(emoji)}" data-draft="${formId}.emoji" maxlength="16" required/>`)}
      <div class="chip-row" role="group" aria-label="בחירת אימוג'י">${EMOJI_CHOICES.map((e) => `<button type="button" class="chip-btn" data-community-action="c-emoji-pick" data-emoji="${esc(e)}" data-form="${formId}" aria-label="${esc(e)}">${e}</button>`).join("")}</div>
      <button class="${showExtras ? "chip-btn primary" : "save-btn"}" type="submit" style="margin-top:12px;">${showExtras ? "שמירה" : "המשך"}</button>
    </form>`;
  }

  // ---- Pending "trained together" tags ---------------------------------------------
  function pendingTagsHtml() {
    const tags = state.circles.pendingTags || [];
    if (!tags.length) return "";
    return `<div class="chart-card" data-pending-tags="1" style="margin-bottom:12px;border-color:var(--color-accent);">
      <div style="font-weight:800;font-size:15px;margin-bottom:6px;">התאמנו יחד?</div>
      ${tags.map((t) => {
        const day = t.day ? shortHebDate(t.day) : "";
        return `<div class="log-row" style="flex-wrap:wrap;gap:8px;"><span style="min-width:0;"><span aria-hidden="true">${esc(t.emoji)}</span> ${bidiText(t.by)} <span style="color:var(--color-text-muted);">${esc("תייג/ה אתכם באימון" + (day ? " מ-" : ""))}${day ? `<bdi>${esc(day)}</bdi>` : ""}</span></span>
          <span class="chip-row" style="margin:0;"><button class="chip-btn primary" data-community-action="c-tag-confirm" data-id="${esc(t.post_id)}"${state.circles.busy["tag:" + t.post_id] ? " disabled" : ""}>התאמנו יחד</button><button class="chip-btn" data-community-action="c-tag-decline" data-id="${esc(t.post_id)}">לא</button></span></div>`;
      }).join("")}
      <div class="footer-note" style="margin-top:8px;">${esc("רק אחרי האישור האימון נספר גם לשבוע שלכם.")}</div>
    </div>`;
  }

  // ---- Home ---------------------------------------------------------------------------
  //
  // Home is about me, Circle is about us (docs/circles/decisions.md, "Home and
  // recovery"). Everything on Home except the last card comes from the private log on
  // this device, so it draws the same for someone signed out, signed in with no circle,
  // and signed in with circles. The circle gate, feed, week and invites are the Circle
  // tab's: Home never calls renderCircleGate.
  function homeSignedIn() {
    return !!(state.user && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim());
  }
  // ---- "הבא בתור" (BL-80) --------------------------------------------------------------
  // One card, the single most useful next step, with two buttons. What was acted on today
  // and the rest days live in localStorage on this device only, never on the server.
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

  // ---- S4 Home (BL-102, brand/s4/proto.html "viewToday") ---------------------------------------
  // One main thing: the logging card, open. Above it the greeting and the personal week strip
  // (the target as "how many left", small marks of the circle's members under each day); under
  // it today's entries, the rest-day button and one "next" card. No feed on Home: the circle
  // lives on מעגלים, and the strip opens it.
  const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const WEEK_LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
  const HOME_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  const HOME_TARGET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="0.5" fill="currentColor"/></svg>';

  // BL-112: the first-run line says what is true for this member: without an account the log stays on
  // the phone; signed in, it is backed up and the circles see only what the member shares.
  function homeFirstRunLine() {
    const lead = "בוחרים תרגיל, רושמים סט אחד, ושומרים. השבוע, השיאים והשבועות ביעד יופיעו כאן.";
    // "בלי חשבון" only when there is no account at all: a signed-in member whose profile is still
    // loading has one (homeSignedIn() also waits for the display name).
    if (!(state.user && !state.user.is_anonymous)) return `${lead} הכול נשאר במכשיר שלכם, בלי חשבון.`;
    return state.circles.list.length ? `${lead} המעגל רואה רק מה שתבחרו לשתף.` : `${lead} היומן נשמר גם בחשבון שלכם.`;
  }
  // First run: nothing logged yet.
  // BL-120: the short tour of the three tabs, offered on Home too, where a first run now lands.
  // The backup question after the first save is asked where that save happened, Home included (BL-120).
  function homeConsentHtml() { return typeof renderBackupConsentCard === "function" ? renderBackupConsentCard() : ""; }
  function homeTourHtml() { return typeof renderTourCard === "function" ? renderTourCard() : ""; }
  function homeFirstRunHtml() {
    return `<section class="home-first" data-home-first-run="1" aria-labelledby="homeFirstTitle">
      <h2 id="homeFirstTitle" class="home-first__title">מתחילים כאן</h2>
      <p class="home-first__text">${bidiText(homeFirstRunLine())}</p></section>`;
  }

  // BL-07 (club Q-79): what Home knows about the member's circles. "list" and "none" come from this session's own
  // load (the profile loads before it); "signed-out" once the session check says no member is here, or the member has
  // not finished signing up; otherwise "unknown" (the session, the profile or the list is still loading, a two-step
  // code is owed, or the load failed). Create and join show only for "none" and "signed-out".
  const HOME_NO_CIRCLE_LINE = "יחד זה קל יותר. מעגל הוא זוג או כמה חברים, בלי טבלאות.";
  function homeCirclesState() {
    if (!state.sessionChecked) return "unknown";
    if (!state.user || state.user.is_anonymous) return "signed-out";
    if (!state.circles.loaded) return "unknown";
    if (!homeSignedIn()) return "signed-out";
    return state.circles.list.length ? "list" : "none";
  }
  // Members of the shown circle who trained on each day of this week, from the circle's feed:
  // their emoji only, at most three a day. Never me, never a count, never an order.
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
  // the shown circle's name and its members' marks. A tap opens the circle (or מעגלים).
  function homeWeekStripHtml(sum) {
    if (!sum || !Array.isArray(sum.week)) return "";
    const known = homeCirclesState();
    const hinted = known === "unknown" ? readHomeCirclesHint() : null;
    // While the list loads, the last list this device saw names the circle (BL-07); only the live
    // list opens it, a hinted one opens מעגלים, which waits for the real list.
    const live = known === "list";
    const c = live ? currentCircle() : hinted && hinted.length ? hinted[0] : null;
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    const done = CirclesCore.daysThisWeek(days, CirclesCore.jerusalemDay(new Date()));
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
    const where = c ? `מעבר למעגל ${c.name}` : "מעבר למעגלים";
    // The button's name is its own words (WCAG 2.5.3, label in name), then, for a screen reader only,
    // who trained on which day and where the tap goes.
    const more = [...said, where].join(". ");
    const open = live && c ? `data-community-action="c-open-circle" data-id="${esc(c.id)}"` : `data-action="switch-tab" data-tab="community"`;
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
      ? `<div class="empty" data-next-up="rest">היום יום מנוחה. הגוף בונה עכשיו. <button class="link-btn" data-community-action="c-next-rest-undo">ביטול</button></div>`
      : `<div class="empty">עוד לא נרשם כלום היום.</div><button class="rest-link" data-community-action="c-next-home-rest" aria-pressed="false">${HOME_MOON}היום יום מנוחה</button>`);
    return `<section class="home-sec" data-home-today="1" aria-labelledby="homeTodayTitle"><div class="sec-h"><h2 id="homeTodayTitle">היום</h2></div>${body}</section>`;
  }
  // One "next" card. No circle yet: an invitation, with create and join right here. Otherwise
  // a circle member's new PR, else the lift that has waited longest among the recent ones.
  function homeNextCardHtml(sum) {
    const known = homeCirclesState();
    const card = (eyebrow, body, actions, attrs) => `<section class="card next-card" aria-label="הבא בתור"${attrs || ""}><span class="next-card__glyph">${HOME_TARGET}</span>
      <div class="next-card__body"><p class="next-card__eyebrow">${eyebrow}</p><p class="next-card__text">${body}</p><div class="next-card__actions">${actions}</div></div></section>`;
    if (configured && (known === "none" || known === "signed-out")) {
      const here = known === "none";
      // BL-121: signed out, "יצירת מעגל" still creates: c-create-open starts sign-up and ends on the create sheet.
      const create = `data-community-action="c-create-open"`;
      const join = here ? `data-community-action="c-join-open"` : `data-action="switch-tab" data-tab="community"`;
      return card("הבא בתור", bidiText(HOME_NO_CIRCLE_LINE), `<button class="chip-btn" ${create}>יצירת מעגל</button><button class="chip-btn" ${join}>הצטרפות בקוד</button>`, ' data-home-circles="none"');
    }
    const pr = homeSignedIn() ? circlePrsForNextUp().find((p) => !nextUpSeen().includes("pr:" + p.id)) : null;
    if (pr) {
      return card("הבא בתור · במעגל", bidiText("שיא חדש: " + pr.name + (pr.lift ? " · " + pr.lift : "")),
        `<button class="chip-btn primary" data-community-action="c-next-react" data-id="${esc(pr.id)}" data-key="${esc("pr:" + pr.id)}" aria-label="${esc("אש לשיא של " + pr.name)}"><span aria-hidden="true">🔥</span> כל הכבוד</button>
        <button class="chip-btn" data-community-action="c-next-feed" data-id="${esc(pr.circle)}" data-key="${esc("pr:" + pr.id)}">למעגל</button>`, ' data-next-up="pr"');
    }
    const lift = typeof window.homeNextLift === "function" ? window.homeNextLift() : null;
    if (lift) {
      return card("הבא בתור", `<bdi>${esc(lift.name)}</bdi>: בפעם הקודמת <span class="num">${bidiUnit(lift.text)}</span>, ${esc(lift.when)}.`,
        `<button class="link-btn" data-action="home-ex" data-id="${esc(lift.id)}">לפתוח ברישום</button>`, ' data-next-up="lift"');
    }
    // BL-115: a new member always has a next step: the first workout, in the card above.
    if (!sum || !sum.hasData) return card("הבא בתור", bidiText("האימון הראשון: בוחרים תרגיל בכרטיס למעלה ושומרים."), "", ' data-next-up="first"');
    return "";
  }

  function homeIntroHtml() {
    const signedIn = homeSignedIn();
    const p = state.profile || {};
    const localName = typeof userName !== "undefined" && userName ? String(userName) : "";
    const name = String((signedIn ? p.display_name : localName) || "").trim();
    const now = new Date();
    const date = now.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" });
    const hello = window.BoxLogProgress.greetingFor(now.getHours());
    // The avatar that opens Me is in the header on every tab (BL-101), not here.
    const toMe = signedIn ? 'data-community-action="c-open-me"' : 'data-action="switch-tab" data-tab="me"';
    return `<header class="home-intro"${signedIn ? ' id="communityHead"' : ' data-home-head="1"'}>
      <div class="home-intro__top"><p class="home-intro__date">${bidiText(date)}</p>
        <div class="home-intro__actions"></div></div>
      <h1 id="pageTitle-home" class="home-intro__greeting"><button class="home-greet" ${toMe}>${esc(hello)}${name ? `, <bdi>${esc(name)}</bdi>` : ""}</button></h1>
    </header>`;
  }

  function renderHomeScreen() {
    const sum = typeof window.homeSummary === "function" ? window.homeSummary() : null;
    const signedIn = homeSignedIn();
    const composer = typeof window.renderHomeComposer === "function" ? window.renderHomeComposer() : "";
    const fullLog = `<button class="link-btn home-log-cta" data-action="switch-tab" data-tab="add">הרישום המלא: סולם, סופרסט, החזקה בזמן</button>`;
    const own = !sum ? `<div class="empty">טוען…</div>`
      : dkSplit(homeWeekStripHtml(sum) + (typeof window.renderPersonalTargetHtml === "function" ? window.renderPersonalTargetHtml() : "") + composer + fullLog, sum.hasData ? (typeof window.renderRecapCardHtml === "function" ? window.renderRecapCardHtml() : "") + homeTodayHtml() + homeConsentHtml() + homeNextCardHtml(sum) : homeTourHtml() + homeFirstRunHtml() + homeTodayHtml() + homeConsentHtml() + homeNextCardHtml(sum), "home");
    return circleScene("home", "היום", (signedIn ? pendingTagsHtml() : "") + own, homeIntroHtml());
  }
  function ICONS_CHEVRON() { return typeof ICONS !== "undefined" && ICONS.chevron ? ICONS.chevron : "›"; }

  // ---- מעגלים (BL-105, brand/s4/proto.html "viewCircles") --------------------------------------
  // One circle at a time. Its name is the switcher; the gear opens invite, target, members and
  // leave. The hero is "השבוע שלנו": seven days, the avatars of who trained on each day, joined
  // when they trained together, a moon on my rest day. It says who trained and never who trained
  // more: no counts per person, no order but the members' own. Under it my three numbers, the
  // month's challenge as a calm card, and the feed with the three reactions.
  // Every number here comes from data the app already has: the feed's posts (who trained, which
  // day), the confirmed training partners of those posts, the private log on this device (my days,
  // my rest days, the weeks I met my target) and my target for this circle.
  const C4_ICONS = {
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2M20 14v6h-6M17 17v3"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
    door: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4H6v16h8M10 12h11M18 9l3 3-3 3"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  };
  const C4_TINTS = ["sky", "sage", "lilac", "sun"];
  // A member's tint: I am sun; the others take sky, sage, lilac, sun in the order they joined the
  // circle on screen. Before the roster loads, a stable pick from the id, so a tint never flickers
  // between two renders of the same list.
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
  // The days of this week, Sunday first, from the private log (homeSummary's week: date, trained,
  // today, future). Falls back to the calendar alone when the log is not ready yet.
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
  // Month names from one cached formatter (BL-106: a new one on every render showed in the profile).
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
  // Who trained on each day of the week in circle c, as groups: one group per workout post with its
  // confirmed partners (two or more people = trained together), one per member otherwise. Me from
  // the log on this device, and my rest day as a moon. Each person once a day.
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
      // A pointer tap on the column opens the day. At 320px a column is narrower than 44px, so the
      // keyboard and screen-reader way in is the list below the strip, rows of 44px (WCAG 2.5.5,
      // the equivalent-control exception); the column itself stays a list item with its sentence.
      return `<div class="c4-day${d.today ? " is-today" : d.future ? " is-future" : ""}${open ? " is-open" : ""}" role="listitem" data-community-action="c-week-day" data-i="${i}" aria-label="${esc(said)}"><span class="dl" aria-hidden="true">${d.today ? "היום" : WEEK_LETTERS[i]}</span><div class="col">${parts.join("")}</div></div>`;
    }).join("");
    return `<div class="c4-wk" role="list" aria-label="השבוע, יום אחר יום">${cols}</div>${detail}<details class="c4-days"><summary>מי התאמן, יום אחר יום</summary><ul>${lines.join("")}</ul></details>`;
  }
  // The weeks I met my target, ever: every week from my first logged day to this one, against
  // today's target. A missed week resets nothing (decisions.md, "Targets and metrics").
  function c4WeeksMetEver(target) {
    // BL-106: the one definition (src/progress.js weeksMetEver), the same count Home and the done screen show.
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
  // Workouts this week in the circle that two or more members did together (a workout post with a
  // confirmed partner).
  function c4TogetherCount(people) {
    return people.reduce((n, d) => n + d.groups.filter((g) => g.together && g.people.length > 1).length, 0);
  }
  function c4StatsHtml(c, week, people) {
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    const done = CirclesCore.daysThisWeek(days, CirclesCore.jerusalemDay(new Date()));
    // BL-117: with no target chosen, nothing is measured against the default (no x/3, no weeks met).
    // Alone in a circle the week card is "mine" (c null), and the target is still the shown circle's.
    const tc = c || currentCircle();
    // BL-123: with no circle target, the personal one from Home (app.js effectiveWeeklyTarget, the one helper).
    const circleT = c4TargetIsSet(tc) ? c4MyTarget(tc) : 0;
    const target = typeof window.effectiveWeeklyTarget === "function" ? window.effectiveWeeklyTarget(circleT) : circleT;
    const paused = homeSignedIn() && isPausedNow();
    const met = target ? c4WeeksMetEver(target) : 0;
    const stat = (big, label, attr) => `<div class="c4-stat"${attr || ""}><b><span class="num">${big}</span></b><span>${esc(label)}</span></div>`;
    // A count of nothing is a quiet dash, never a "0" headline (BL-73; app.js kindStat is the twin).
    const kind = (n) => (n > 0 ? String(n) : `<span aria-hidden="true">—</span><span class="sr-only">עוד אין</span>`);
    return `<div class="c4-stats">${paused ? stat("—", "בהפסקה השבוע", ' data-stat="target"') : target ? stat(`<bdi>${done}/${target}</bdi>`, "היעד השבועי שלי", ' data-stat="target"') : stat(`<span aria-hidden="true">—</span>`, "יעד שבועי: עוד לא נקבע", ' data-stat="target" data-target-unset="1"')}${stat(kind(met), "שבועות ביעד, סך הכול", ' data-stat="weeks-met"')}${c ? stat(kind(c4TogetherCount(people)), "אימונים יחד השבוע", ' data-stat="together"') : ""}</div>`;
  }
  // Per member of circle c: "paused" (circle_week says so, or my own pause), or "back" when they trained
  // this week, not last week, and were in the circle before last week. From the feed this phone read;
  // when it does not reach back to last week, nobody is "back" (unknown is not a return).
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
    // BL-123: a paused member is "בהפסקה"; one who trains again after a week without, a quiet "חזרה טובה".
    // A word beside the name, never a count or an order.
    const marks = c4MemberMarks(c, week);
    const legend = roster.length ? `<div class="c4-legend">${roster.map((m) => `<span data-member-mark="${marks[m.user_id] || ""}">${c4Av(m.emoji, circleTintFor(m.user_id))}${state.user && m.user_id === state.user.id ? "אני" : bidiText(m.display_name || "חבר/ה")}${marks[m.user_id] === "paused" ? '<small class="c4-mark">בהפסקה</small>' : marks[m.user_id] === "back" ? '<small class="c4-mark c4-mark--back">חזרה טובה</small>' : ""}</span>`).join("")}<span>${C4_ICONS.link}מחוברים: התאמנו יחד</span></div>` : "";
    const f = state.circles.feed[c.id];
    const loading = !f || (!f.loaded && f.loading);
    return `<section class="c4-ours" data-circle-week="ours"${loading ? ' aria-busy="true"' : ""} aria-labelledby="c4WeekTitle"><p class="c4-eyebrow">השבוע שלנו · <bdi>${esc(range)}</bdi></p>
      <h2 id="c4WeekTitle">${f && f.error && !f.loaded ? "השבוע של המעגל לא נטען" : `<span class="num">${total}</span> ${total === 1 ? "אימון" : "אימונים"} במעגל השבוע`}</h2>${c4StripHtml(week, people)}${legend}${c4StatsHtml(c, week, people)}</section>`;
  }
  // The title row: the circle's name opens the switcher, the gear opens the circle's sheet.
  function c4HeadHtml(c) {
    const many = state.circles.list.length > 1;
    const title = c
      ? `<button class="cswitch" data-community-action="c-switch-open" aria-haspopup="dialog" aria-label="${esc(`מעגל: ${c.name}. ${many ? "החלפת מעגל" : "המעגלים שלי"}`)}"><span class="t"><bdi>${esc(c.name)}</bdi></span>${C4_ICONS.down}</button>`
      : `<span class="t">מעגלים</span>`;
    const gear = c ? `<button class="c4-gear" data-community-action="c-gear-open" data-id="${esc(c.id)}" aria-haspopup="dialog" aria-label="הגדרות המעגל והזמנה">${C4_ICONS.gear}</button>` : "";
    return `<div class="scene-page__intro c4-head"${c ? ' id="communityHead"' : ""}><h1 id="pageTitle-community" class="scene-page__title">${title}</h1>${gear}</div>`;
  }
  function c4SubHtml(c) {
    const roster = state.circles.members[c.id];
    const n = Array.isArray(roster) ? roster.length : 0;
    const stack = (roster || []).slice(0, 4).map((m) => c4Av(m.emoji, circleTintFor(m.user_id))).join("");
    const kind = c.type === "couple" ? "מעגל זוגי" : "כל אחד מול היעד שלו";
    return `<p class="c4-sub">${stack ? `<span class="stack">${stack}</span>` : ""}<span>${n === 1 ? (c.type === "couple" ? "רק אני כאן · " + esc(kind) : "רק אני כאן") : (n ? `<span class="num">${n}</span> חברים · ` : "") + esc(kind)}${c.mode === "weekly_competition" ? " · תחרות שבועית באחוזים" : ""}</span></p>
      ${c.welcome_line ? `<p class="c4-welcome" data-welcome-line="1">${bidiText(c.welcome_line)}</p>` : ""}`;
  }
  // The month's challenge: the circle's benchmark of the month, a calm card. "רישום התוצאה" opens
  // the form in place (section "benchmark"); others' results show only after mine (the database
  // decides, decisions.md).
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
  // No circle: my own week in the same card, then one card to start or join a circle.
  function c4NoCircleHtml(extra) {
    return c4OursHtml(null) + `<section class="card c4-invite" data-circles-empty="1" aria-labelledby="c4InviteTitle"><div class="c4-art" aria-hidden="true"><span></span><span></span></div>
      <h2 id="c4InviteTitle">יחד זה קל יותר</h2><p class="c4-invite__text">${bidiText("מעגל הוא זוג או כמה חברים. רואים מי התאמן השבוע, מגיבים, וממשיכים יחד. בלי טבלאות ובלי ניקוד.")}</p>
      ${extra || `<div class="c4-btns"><button class="primary-btn" data-community-action="c-create-open">יצירת מעגל</button><button class="c4-secondary" data-community-action="c-join-open">הצטרפות בקוד</button></div>`}</section>
      <p class="c4-foot">${bidiText("הרישום עובד גם לבד. הכול נשמר אצלכם.")}</p>`;
  }

  function feedSectionHtml(c) {
    const f = state.circles.feed[c.id] || { rows: [], done: true, loaded: false, loading: false, error: false };
    // The cards are the posts the client holds (state.posts.held): loadFeed()
    // fills it from circle_feed, in the order they are drawn, and window.holdPosts
    // is the one other way in.
    const held = Array.isArray(state.posts.held) ? state.posts.held : [];
    if (held.length) {
      const cards = held.map((p) => renderPostCard(p)).join("");
      return `<div class="log-list" id="communityHeldPosts">${cards}</div>${f.done ? "" : `${f.error ? `<p class="field-error" role="alert" data-load-failed="feed-more" style="text-align:center;margin-top:10px;">טעינת הפוסטים הקודמים נכשלה.</p>` : ""}<button class="chip-btn" data-community-action="c-feed-more" style="margin:10px auto;display:block;"${f.loading ? " disabled" : ""}>${f.loading ? "טוען…" : f.error ? "נסו שוב" : "עוד"}</button>`}`;
    }
    if (!state.circles.feed[c.id] || (!f.loaded && f.loading)) return `<div class="empty" aria-busy="true">טוען…</div>`;
    if (f.error && !f.loaded) return `<div class="card c4-error" role="alert" data-load-failed="feed"><p>לא הצלחנו לטעון את מה שקורה במעגל.</p><button class="chip-btn" data-community-action="c-feed-retry">נסו שוב</button></div>`;
    return `<div class="empty" data-empty="feed">${esc(c.type === "couple" ? "עוד אין כלום כאן. אימון שתשמרו יופיע אצל שניכם." : "עוד אין כלום במעגל. שיא שתשתפו, או אימון בהגדרת שיתוף מלאה, יופיעו כאן.")}</div>`;
  }

  function circleBenchmarkSectionHtml(c) {
    const ownerPick = circleIsOwner(c)
      ? `<div class="chart-card" style="margin-bottom:12px;"><div style="font-weight:800;margin-bottom:8px;">הבנצ'מרק של החודש</div>
          <div class="chip-row" role="group" aria-label="בחירת הבנצ'מרק של החודש">${CirclesCore.BENCHMARK_IDS.map((id) => `<button class="chip-btn${c.benchmark === id && benchmarkIsCurrent(c) ? " primary" : ""}" data-community-action="c-bench-pick" data-id="${id}" aria-pressed="${c.benchmark === id && benchmarkIsCurrent(c) ? "true" : "false"}">${esc(benchmarkName(id))}</button>`).join("")}</div>
          ${benchmarkIsCurrent(c) ? `<button class="link-btn" data-community-action="c-bench-pick" data-id="" style="margin-top:8px;">הסרת הבחירה</button>` : ""}</div>`
      : "";
    if (!benchmarkIsCurrent(c)) {
      return ownerPick + `<div class="empty" data-empty="benchmark">${esc(circleIsOwner(c) ? "בחרו בנצ'מרק לחודש הזה." : "בעל/ת המעגל עוד לא בחר/ה בנצ'מרק לחודש הזה.")}</div>`;
    }
    const b = state.circles.benchmark[c.id];
    if (!b || (!b.loaded && b.loading)) return ownerPick + `<div class="empty" aria-busy="true">טוען…</div>`;
    // BL-27: a failed load says so and offers נסו שוב; it never falls through to the empty form.
    if (b.error && !b.loaded) return ownerPick + `<div class="card c4-error" role="alert" data-load-failed="benchmark"><p>לא הצלחנו לטעון את תוצאות הבנצ'מרק.</p><button class="chip-btn" data-community-action="c-bench-retry">נסו שוב</button></div>`;
    const mineRow = b.rows.find((r) => r.user_id === state.user.id);
    const level = uiDraft("circleBenchmark.level", mineRow ? mineRow.rx_or_scaled : "rx");
    const form = `<form id="circleBenchmark" class="chart-card" style="margin-bottom:12px;">
        <div style="font-weight:800;margin-bottom:2px;">${bidiText(benchmarkName(c.benchmark))}</div>
        <div style="color:var(--color-text-muted);font-size:12.5px;line-height:1.6;margin-bottom:10px;">${esc(benchmarkDesc(c.benchmark))}</div>
        ${field("circleBenchmark", "result", mineRow ? "התוצאה שלי (אפשר לעדכן)" : "התוצאה שלי", `<input class="text-input" name="result" dir="auto" maxlength="40" value="${esc(uiDraft("circleBenchmark.result", mineRow ? mineRow.result : benchmarkPrefill(c.benchmark)))}" data-draft="circleBenchmark.result" placeholder="למשל 4:35 או 12 סבבים" required/>`)}
        <div class="subtabbar" role="radiogroup" aria-label="רמת הביצוע"><label class="subtabbtn${level === "rx" ? " active" : ""}" style="display:flex;align-items:center;justify-content:center;gap:6px;"><input type="radio" name="level" value="rx" data-draft="circleBenchmark.level"${level === "rx" ? " checked" : ""}/> Rx</label><label class="subtabbtn${level === "scaled" ? " active" : ""}" style="display:flex;align-items:center;justify-content:center;gap:6px;"><input type="radio" name="level" value="scaled" data-draft="circleBenchmark.level"${level === "scaled" ? " checked" : ""}/> Scaled</label></div>
        <button class="save-btn" type="submit"${state.circles.busy.bench ? " disabled" : ""} style="margin-top:10px;">${mineRow ? "עדכון התוצאה" : "שמירת התוצאה"}</button></form>`;
    if (!mineRow) {
      return ownerPick + form + `<div class="empty" data-empty="benchmark-locked">${esc("התוצאות של האחרים יופיעו אחרי שתשמרו את שלכם.")}</div>`;
    }
    const split = CirclesCore.splitBenchmarkResults(b.rows);
    const list = (title, rows) => `<div class="ach-section" style="margin-top:12px;">${sectionHead("var(--color-accent)", esc(title))}${rows.length ? `<div class="log-list">${rows.map((r) => `<div class="log-row"><span><span aria-hidden="true">${esc(r.emoji)}</span> ${bidiText(r.name)}${r.user_id === state.user.id ? " (אני)" : ""}</span><span class="mono" style="color:var(--color-accent);"><bdi>${esc(r.result)}</bdi></span></div>`).join("")}</div>` : `<div class="empty">אין עדיין תוצאות</div>`}</div>`;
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

  // The roster in the gear sheet: avatar on its tint, name, the owner's mark; an owner can remove
  // anyone but an owner.
  // The roster in the gear sheet: owners first, then the join order; avatar on its tint, name, the
  // owner's line. An owner removes with a quiet row action ("הסרה"), and a confirm names the cost.
  function membersSectionHtml(c) {
    const list = state.circles.members[c.id];
    if (!list) return `<div class="empty" aria-busy="true">טוען…</div>`;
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
  // The invite as the screen's first card (BL-116): the code, its QR, "שליחת הזמנה" (the phone's own
  // share sheet, the copy when there is none) and the copy as the quiet second. A member who cannot
  // invite is told who can.
  function c4AloneInviteHtml(c) {
    const h = typeof screenInviteFor === "function" ? screenInviteFor(c) : null;
    const head = `<p class="c4-eyebrow">הזמנה למעגל</p><h2 id="c4AloneTitle">${esc(c.type === "couple" ? "מזמינים את בן או בת הזוג" : "מזמינים חברים")}</h2>`;
    if (!h) {
      return `<section class="card c4-invite-card c4-alone" data-circle-alone="1" aria-labelledby="c4AloneTitle">${head}<p class="c4-note">${bidiText("רק מי שפתח את המעגל יכול להזמין אליו. אפשר לבקש ממנו קוד.")}</p></section>`;
    }
    const err = h.error ? `<div class="field-error" role="alert" style="margin:0 0 10px;">${esc(h.error)}</div>` : "";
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
    if (gate) return circleScene("community", "מעגלים", (/data-gate-pitch="1"/.test(gate) ? c4OursHtml(null) : "") + gate);
    const c = currentCircle();
    if (!c) return circleScene("community", "מעגלים", renderFirstCircle(), c4HeadHtml(null));
    // BL-116: alone in the circle, the screen is the invite. Nothing "together" is counted, there is
    // no week to share with anyone and no challenge to compare: my own week, then the feed.
    // BL-127: on a wide screen the week and its numbers stand beside the feed (dkSplit, app.js).
    const inner = c4IsAlone(c)
      ? c4SubHtml(c) + pendingTagsHtml() + dkSplit(c4AloneInviteHtml(c) + c4OursHtml(null), c4FeedHtml(c), "circle")
      : c4SubHtml(c) + pendingTagsHtml() + dkSplit(c4OursHtml(c) + sharingWeekButtonHtml(c) + c4ChallengeHtml(c), c4FeedHtml(c), "circle");
    return circleScene("community", c.name, `<div class="c4">${inner}</div>`, c4HeadHtml(c));
  }

  // ---- Me ---------------------------------------------------------------------------------
  // ---- Me (BL-107b, S4 "pageMe") ------------------------------------------------------------
  // Grouped list cards: a quiet heading, one card of rows, a switch or a stepper at the row's end.
  // The switches are real checkboxes with role="switch" (one control, the same change events), drawn
  // as S4 switches. Settings is folded in (renderSettingsBody, app.js): nothing here repeats it.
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
    return meGroup("מה משתפים", `<p class="s4-note s4-note--top">ההגדרה שלכם תמיד קובעת. מה שמוסתר לא נשלח לשרת בכלל. משקל הגוף נשאר במכשיר.</p>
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
      // BL-116: unset reads "—" (the stepper's first tap sets the default), never a number that was not chosen.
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
    return meGroup("יעד שבועי", `<div class="s4-rows">${state.circles.list.map(row).join("")}</div>
      <p class="s4-note">כל אימון נספר. שבוע שלא עמדתם בו לא מאפס כלום. ההפסקה אחת לכל המעגלים.</p>${pause}`, ' id="circleTargetPanel"');
  }
  // Any member can send a friend a link to start a circle of their own.
  const FOUNDER_EXPLAIN_TEXT = "החברים מקבלים קישור, נרשמים ופותחים מעגל משלהם. הם לא מצטרפים למעגלים שלכם, ואתם לא רואים שום דבר ממה שהם עושים. הקישור תקף 7 ימים, לשימוש אחד.";
  function founderLinkPanelHtml() {
    return meGroup("חבר שרוצה מעגל משלו", `<div class="s4-rows">${s4Row({ icon: C4_ICONS.link, title: "קישור לחבר שרוצה מעגל משלו", sub: "תקף 7 ימים, לשימוש אחד", attrs: 'data-community-action="c-founder-open"' })}</div>
      <p class="s4-note">${bidiText(FOUNDER_EXPLAIN_TEXT)}</p>`, ' id="founderLinkPanel"');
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
    // BL-120: signed out, Me leads with who I am on this device (name and emoji), then its own pages,
    // and the sign-up card comes after them instead of pushing תצוגה, גיבוי and אודות down. A gate the
    // member opened (login, recovery, a code to save, an invite) stays on top.
    if (gate && meSignedOutPitch()) return circleScene("me", "אני", `<div class="me-s4">${meLocalProfileRow()}${pages(null)}<div class="me-signup" data-me-signup="1">${gate}</div></div>`);
    if (gate) return circleScene("me", "אני", `<div class="me-s4">${gate}${pages(null)}</div>`);
    const p = state.profile || {};
    const marksOn = termMarksSwitchOn();
    const marksRetired = marksOn && !termMarksVisible();
    const terms = meGroup("מונחים והסברים", `<div class="s4-rows">${meSwitchRow("סימוני הסבר על מונחים", bidiText(marksRetired ? "העיגול עם ? ליד מונחים כמו AMRAP. הוא מפסיק להופיע אחרי שלושה הסברים, וזה כבר קרה. אפשר להחזיר אותו." : "העיגול עם ? ליד מונחים כמו AMRAP. נעלם אחרי שפותחים שלושה הסברים."), 'data-term-marks="1"', marksOn)}
      ${s4Row({ icon: "help", title: "כל המונחים", attrs: 'data-community-action="term-glossary-open"' })}</div>`);
    // Who I am in one card; "עריכה" opens the name and emoji in place (BL-106).
    const n = state.circles.list.length;
    const where = n ? (n === 1 ? "במעגל אחד" : `ב-${n} מעגלים`) : "עוד בלי מעגל";
    const head = `<details class="card me-card" id="communityHead" data-me-edit="1"${state.ui.meEditOpen ? " open" : ""}>
      <summary class="me-card__sum"><span class="me-card__av" aria-hidden="true">${esc(p.emoji || "🙂")}</span><span class="me-card__who"><span class="me-card__name">${bidiText(p.display_name || "")}</span><span class="me-card__sub">${esc(where)}</span></span><span class="me-card__edit">עריכה</span></summary>
      ${profileFormHtml("communityProfile", p, true)}
    </details>`;
    // The bell's list, as a row: notifications are reached from Me (no bell on Today or Me).
    const unread = state.notif && state.notif.unreadLoaded ? (Number(state.notif.unread) || 0) : 0;
    const inbox = `<div class="s4-rows s4-rows--gap">${s4Row({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>', title: "ההתראות שקיבלתי", sub: unread ? (unread === 1 ? "התראה אחת חדשה" : `${unread} חדשות`) : "", attrs: `data-community-action="feed-notifications" aria-haspopup="dialog" aria-label="${esc("ההתראות שקיבלתי" + (unread ? (unread === 1 ? ", התראה אחת חדשה" : `, ${unread} חדשות`) : ""))}"`, end: (unread ? `<span class="tab-badge" aria-hidden="true">${unread}</span>` : "") + S4_CHEV })}</div>`;
    const security = meGroup("כניסה ושמירה", `${recoveryPanelHtml()}${passkeyPanelHtml()}${mfaPanelHtml()}`, ' id="meSecurity"');
    // BL-116: uploading the device's history is a backup, so it sits on the גיבוי page, under the cloud.
    const migrate = `<div class="s4-rows s4-rows--gap">${s4Row({ icon: "upload", title: "סנכרון היסטוריה פרטית", sub: "מעלה לענן אימונים מהיומן במכשיר הזה", attrs: 'data-community-action="migrate"' })}</div>`;
    const profile = head + targetAndPauseHtml() + shareSettingsHtml() + renderSharePromptPrefPanel()
      + founderLinkPanelHtml() + renderBlockedMembersPanel();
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
  /** The display name the circles see, for the nav card and Settings; "" without a profile (audit M7). */
  /** The member's emoji for the header avatar (BL-101); "" without a profile. */
  window.communityProfileEmoji = function () {
    return state.user && !state.user.is_anonymous && state.profile && state.profile.emoji ? String(state.profile.emoji) : "";
  };
  window.communityProfileName = function () {
    return state.user && !state.user.is_anonymous && state.profile && state.profile.display_name ? String(state.profile.display_name) : "";
  };
  /**
   * BL-75: the days of one month ("YYYY-MM") I trained together with a circle member, from what this
   * device already holds (the loaded feeds and their confirmed partners; nothing is asked for). The
   * same "together" as c4WeekPeople: a workout post whose author and partners are two or more people,
   * me among them. null outside a circle, so the recap says nothing about it there.
   */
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
    return Array.from(out);
  };
  /** The member's weekly target in a circle, or 0 when none is set. The ring on Home and after a workout reads it. */
  window.communityWeeklyTarget = function () {
    const c = state && state.circles;
    const cur = c && c.mine && c.mine.targets ? currentCircle() : null;
    const t = cur ? c.mine.targets[cur.id] : 0;
    return typeof t === "number" && t > 0 ? t : 0;
  };
