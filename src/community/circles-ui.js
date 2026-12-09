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
      ? `<div role="status" aria-live="polite" data-dock="1" style="position:fixed;left:0;right:0;bottom:calc(var(--bottom-nav-reserve) - 108px);display:flex;justify-content:center;padding:0 16px;z-index:60;pointer-events:none;"><div style="max-width:448px;background:var(--color-surface);border:1px solid var(--color-accent);color:var(--color-accent);border-radius:14px;padding:11px 16px;font-size:13px;font-weight:700;line-height:1.45;box-shadow:var(--card-shadow);text-align:center;">${esc(state.ui.message)}</div></div>`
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
        <li>${bidiText("מקבלים קוד שחזור אחד, ושומרים אותו. איתו מאפסים סיסמה שנשכחה מיד; בלי קוד, רק אחרי שעה.")}</li>
        <li>${bidiText("אפשר להוסיף אימות דו-שלבי באפליקציית אימות, ב״אני״. זה אופציונלי.")}</li>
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
          <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:18px;">${bidiText("מעגל הוא קבוצה קטנה וסגורה של חברים שרואים זה את האימונים והשיאים של זה. היומן הפרטי שלך נשאר במכשיר.")}</div>
          ${signupExplainerHtml()}
          <button class="save-btn" data-community-action="start-signup">הצטרפות למעגל</button>
          <div style="display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:18px;">
            <span style="color:var(--color-text-muted);font-size:14px;">${bidiText("כבר יש לך חשבון?")}</span>
            <button class="gate-alt" data-community-action="show-login">התחברות</button>
          </div>${uiMessageHtml()}`);
      }
      if (!state.signupStarted && state.ui.recovery.view === "form") return recoveryFormHtml();
      if (!state.signupStarted && state.ui.gateView !== "login") {
        return gateCard(`<div style="font-weight:800;font-size:20px;margin-bottom:8px;">המעגלים שלך</div>
          <div style="color:var(--color-text);font-size:15px;line-height:1.5;margin-bottom:12px;">${bidiText("מעגל הוא קבוצה קטנה של חברים או זוג, שרואים זה את האימונים, השיאים והשבוע של זה.")}</div>
          <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:18px;">${bidiText("הכניסה בקישור הזמנה שמקבלים מחבר/ה במעגל. הקישור לא נוגע ליומן האימונים הפרטי שלכם.")}</div>
          ${signupExplainerHtml()}
          <button class="save-btn" data-community-action="start-signup">יש לי קישור הזמנה</button>
          <div style="display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:18px;">
            <span style="color:var(--color-text-muted);font-size:14px;">${bidiText("כבר יש לך חשבון?")}</span>
            <button class="gate-alt" data-community-action="show-login">התחברות</button>
          </div>${uiMessageHtml()}`);
      }
      if (!state.signupStarted) {
        return gateCard(`<button class="gate-back" data-community-action="gate-back">‹ חזרה</button>
          <div style="font-weight:800;font-size:20px;margin:6px 0 8px;">התחברות</div>
          <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:14px;">${bidiText("התחברות מחזירה את הפרופיל והמעגלים שלך, גם במכשיר חדש.")}</div>
          ${passkeySignInHtml("login")}<form id="communityLogin">${field("communityLogin", "username", LOGIN_IDENTIFIER_LABEL, `<input class="text-input" name="username" dir="ltr" autocapitalize="off" autocomplete="username webauthn" placeholder="${esc(LOGIN_IDENTIFIER_LABEL)}" required/>`)}${field("communityLogin", "password", "סיסמה", `<input class="text-input" name="password" type="password" dir="ltr" autocomplete="current-password" placeholder="סיסמה" required/>`)}<button class="save-btn" type="submit" style="margin-top:12px;">התחברות</button></form>
          ${uiMessageHtml()}${LOGIN_RECOVERY_NOTE}`);
      }
      ensureAnonymousSession();
      return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">מתחברים…</div><div style="color:var(--color-text-muted);font-size:13px;">שנייה אחת.</div>${uiMessageHtml()}`);
    }
    if ((state.profileLoadError && !state.profile) || (state.redemptionLoadError && !state.redemption) || (state.circles.loadError && !state.circles.loaded)) {
      return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">בעיה בטעינת החשבון</div><div style="color:var(--color-text-muted);font-size:13px;margin-bottom:14px;">לא הצלחנו לטעון את פרטי החשבון והמעגלים. ייתכן שזו בעיית רשת זמנית.</div><button class="save-btn" data-community-action="retry-join-load">ניסיון חוזר</button>`);
    }
    if (!state.circles.loaded && (state.circles.loading || !state.redemption)) {
      return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">טוענים את המעגלים…</div><div style="color:var(--color-text-muted);font-size:13px;">שנייה אחת.</div>`);
    }
    // No circle and no bootstrap code: the only way in is an invite.
    // Me needs no circle: a member who has left their last one must still be
    // able to reach sign-out, export and account deletion.
    const meWithoutCircle = !!(opts && opts.allowNoCircle && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim());
    if (!inAny && !state.redemption && !meWithoutCircle) return renderJoinStep();
    if (state.user.is_anonymous) {
      return gateCard(`${renderJoinProgress(1)}<div style="font-weight:800;font-size:18px;margin-bottom:6px;">יצירת חשבון</div><div style="color:var(--color-text-muted);font-size:13px;line-height:1.7;margin-bottom:14px;">${CREDENTIALS_INTRO_TEXT}</div><form id="communityCredentials">${field("communityCredentials", "username", LOGIN_NAME_LABEL, `<input class="text-input" name="username" dir="ltr" autocapitalize="off" autocomplete="username" placeholder="${esc(USERNAME_RULE_TEXT)}" data-live-validate="username" data-live-validate-form="communityCredentials" required/>`)}${field("communityCredentials", "password", "סיסמה", `<input class="text-input" name="password" type="password" dir="ltr" autocomplete="new-password" placeholder="${esc(PASSWORD_RULE_TEXT)}" data-live-validate="password" data-live-validate-form="communityCredentials" required/>`)}${field("communityCredentials", "passwordConfirm", "אימות סיסמה", `<input class="text-input" name="passwordConfirm" type="password" dir="ltr" autocomplete="new-password" placeholder="הקלידו שוב" data-live-validate="passwordConfirm" data-live-validate-form="communityCredentials" required/>`)}<button class="save-btn" type="submit" style="margin-top:12px;">יצירת חשבון</button></form>${uiMessageHtml()}`);
    }
    if (!state.profile || !String(state.profile.display_name || "").trim()) {
      return gateCard(`${renderJoinProgress(2)}<div style="font-weight:800;font-size:18px;margin-bottom:6px;">איך יקראו לך במעגל?</div><div style="color:var(--color-text-muted);font-size:13px;line-height:1.7;margin-bottom:14px;">${CLUB_NAME_HINT_TEXT}</div>${profileFormHtml("communityProfile", {}, false)}${uiMessageHtml()}`);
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
    return gateCard(`<button class="gate-back" data-community-action="gate-back">‹ חזרה</button>${renderJoinProgress(0)}
      <div style="font-weight:800;font-size:18px;margin:0 0 6px;">${waiting ? "מצטרפים למעגל…" : "קישור הזמנה"}</div>
      <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:14px;">${bidiText("הדביקו את קישור ההזמנה שקיבלתם מחבר/ה במעגל. הקישור לא נוגע ליומן האימונים הפרטי שלכם.")}</div>
      ${j.error ? `<div class="field-error" role="alert" data-join-error="1" style="margin-bottom:10px;">${esc(j.error)}</div>` : ""}
      ${j.error && j.token && !j.busy ? `<button class="save-btn" data-community-action="c-join-retry" style="margin-bottom:12px;">נסו שוב</button>` : ""}
      <form id="circleJoin">${field("circleJoin", "link", "קישור הזמנה", `<input class="text-input" name="link" dir="ltr" inputmode="url" autocomplete="off" autocapitalize="off" placeholder="https://…#invite=…" value="${esc(j.draft || "")}" data-circle-join-draft required/>`)}<button class="save-btn" type="submit"${j.busy ? " disabled" : ""} style="margin-top:12px;">${j.busy ? "מצטרפים…" : "הצטרפות"}</button></form>
      <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:16px;">
        <button class="gate-alt" data-community-action="back-to-login">כבר יש לכם חשבון? התחברות</button>
        ${meLinkHtml()}
      </div>
      <form id="communityInviteCode" style="margin-top:18px;border-top:1px solid var(--color-border);padding-top:14px;">${field("communityInviteCode", "code", "קוד פתיחה (למי שפותח את המעגל הראשון, בלי קישור)", `<input class="text-input" name="code" dir="ltr" inputmode="text" autocomplete="off" autocapitalize="off" maxlength="128" placeholder="קוד פתיחה" value="${esc(state.ui.inviteCodeDraft)}" data-invite-code required/>`)}<button class="save-btn" type="submit"${state.ui.redeemingCode ? " disabled" : ""} style="margin-top:12px;">${state.ui.redeemingCode ? "בודקים…" : "אישור קוד"}</button></form>
      ${uiMessageHtml()}`);
  }

  // The way to Me from a screen that has no avatar: for a member with an
  // account and a profile, whose circles are gone.
  function meLinkHtml() {
    return state.user && !state.user.is_anonymous && state.profile && String(state.profile.display_name || "").trim()
      ? `<button class="gate-alt" data-community-action="c-open-me">הפרופיל וההגדרות שלי</button>` : "";
  }

  // Signed in, a profile, but in no circle (a member who opened a first-owner
  // code, or one who left their last circle).
  function renderFirstCircle() {
    // A friend who arrived with a founder link (or the owner's first-circle
    // link) lands on the create-circle sheet, once. Closing it leaves the
    // button below.
    if (state.circles.founderLanding) {
      state.circles.founderLanding = false;
      if (!state.circles.sheet && typeof openCircleSheetFor === "function") openCircleSheetFor("create");
    }
    return gateCard(`<div style="font-weight:800;font-size:18px;margin-bottom:6px;">עוד אין לך מעגל</div>
      <div style="color:var(--color-text-muted);font-size:14px;line-height:1.6;margin-bottom:14px;">${bidiText("אפשר ליצור מעגל ולהזמין אליו חברים, או להצטרף למעגל קיים עם קישור הזמנה.")}</div>
      <button class="save-btn" data-community-action="c-create-open">יצירת מעגל</button>
      <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:12px;"><button class="gate-alt" data-community-action="c-join-open">יש לי קישור הזמנה</button>${meLinkHtml()}</div>
      ${state.circles.join.error ? `<div class="field-error" role="alert" style="margin-top:10px;">${esc(state.circles.join.error)}</div>` : ""}${uiMessageHtml()}`);
  }

  // The profile: display name and emoji, nothing else (decisions.md).
  function profileFormHtml(formId, p, showExtras) {
    const name = uiDraft(formId + ".displayName", p.display_name || "");
    const emoji = uiDraft(formId + ".emoji", p.emoji || "🙂");
    return `<form id="${formId}"${showExtras ? ' class="chart-card"' : ""}>
      ${showExtras ? `<div style="font-weight:800;font-size:16px;margin-bottom:12px;">הפרופיל שלי</div>` : ""}
      ${field(formId, "displayName", CLUB_NAME_LABEL, `<input class="text-input" name="displayName" dir="auto" value="${esc(name)}" data-draft="${formId}.displayName" placeholder="למשל דנה כהן" maxlength="40" required/>`)}
      ${field(formId, "emoji", "האימוג'י שלך", `<input class="text-input" name="emoji" dir="auto" value="${esc(emoji)}" data-draft="${formId}.emoji" maxlength="16" required/>`)}
      <div class="chip-row" role="group" aria-label="בחירת אימוג'י">${EMOJI_CHOICES.map((e) => `<button type="button" class="chip-btn" data-community-action="c-emoji-pick" data-emoji="${esc(e)}" data-form="${formId}" aria-label="${esc(e)}">${e}</button>`).join("")}</div>
      <button class="${showExtras ? "chip-btn primary" : "save-btn"}" type="submit" style="margin-top:12px;">${showExtras ? "שמירת פרופיל" : "המשך"}</button>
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
        return `<div class="log-row" style="flex-wrap:wrap;gap:8px;"><span style="min-width:0;"><span aria-hidden="true">${esc(t.emoji)}</span> ${bidiText(t.by)} <span style="color:var(--color-text-muted);">${esc("תייג/ה אותך באימון" + (day ? " מ-" : ""))}${day ? `<bdi>${esc(day)}</bdi>` : ""}</span></span>
          <span class="chip-row" style="margin:0;"><button class="chip-btn primary" data-community-action="c-tag-confirm" data-id="${esc(t.post_id)}"${state.circles.busy["tag:" + t.post_id] ? " disabled" : ""}>התאמנו יחד</button><button class="chip-btn" data-community-action="c-tag-decline" data-id="${esc(t.post_id)}">לא</button></span></div>`;
      }).join("")}
      <div class="footer-note" style="margin-top:8px;">${esc("רק אחרי האישור האימון נספר גם לשבוע שלך.")}</div>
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
  // ---- Drawings (src/art.js, BL-92) ---------------------------------------------------------
  function art(name, size) { return window.BoxLogArt && typeof window.BoxLogArt[name] === "function" ? window.BoxLogArt[name]({ size }) : ""; }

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
  function homeNextUpHtml(sum) {
    if (!sum) return "";
    const today = nextUpToday();
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    const done = CirclesCore.daysThisWeek(days, CirclesCore.jerusalemDay(new Date()));
    const pick = window.BoxLogProgress.pickNextUp({
      today, hour: new Date().getHours(), hasData: !!sum.hasData, paused: homeSignedIn() && isPausedNow(),
      loggedToday: days.includes(today), restToday: isRestDay(today), weekMet: done >= sum.target,
      seen: nextUpSeen(), circlePrs: circlePrsForNextUp(),
    });
    if (!pick && isRestDay(today) && !days.includes(today)) {
      return `<div class="next-up-rest" data-next-up="rest"><span>היום יום מנוחה. השבוע נשאר רגוע.</span>
        <button class="link-btn next-up-undo" data-community-action="c-next-rest-undo">ביטול</button></div>`;
    }
    if (!pick) return "";
    const head = `<p class="next-up__label">הבא בתור</p>`;
    if (pick.kind === "pr") {
      const p = pick.post;
      return `<section class="next-up" data-next-up="pr" aria-label="הבא בתור">${head}
        <p class="next-up__title">${bidiText("שיא חדש במעגל: " + p.name)}</p>${p.lift ? `<p class="next-up__sub">${bidiText(p.lift)}</p>` : ""}
        <div class="next-up__actions"><button class="chip-btn primary" data-community-action="c-next-react" data-id="${esc(p.id)}" data-key="${esc(pick.key)}" aria-label="${esc("אש לשיא של " + p.name)}"><span aria-hidden="true">🔥</span> כל הכבוד</button>
          <button class="chip-btn" data-community-action="c-next-feed" data-id="${esc(p.circle)}" data-key="${esc(pick.key)}">לפיד</button></div></section>`;
    }
    return `<section class="next-up" data-next-up="log" aria-label="הבא בתור">${head}
      <p class="next-up__title">רשמת אימון היום?</p>
      <div class="next-up__actions"><button class="chip-btn primary" data-community-action="c-next-log" data-key="${esc(pick.key)}">לרישום</button>
        <button class="chip-btn" data-community-action="c-next-rest" data-key="${esc(pick.key)}">יום מנוחה</button></div></section>`;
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

  // ---- Iron Ledger Home (BL-93) -------------------------------------------------------------
  // The home is a floor, a board and lines, not a stack of cards (brand board, "what we kept").
  // Every number and line links to its source: the 2/3 to the week (Progress), the bar to this
  // week in the Calendar, a day of the week strip to that day, a line of the board to the log on
  // that lift, a circle line to the circle's feed, the greeting to Me.
  const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const WEEK_LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
  /** Tonnes (or kilograms under one tonne) as words. 0 is never a headline (BL-73). */
  function ironText(kg) {
    const k = Number(kg) || 0;
    if (k <= 0) return null;
    return k >= 1000 ? { n: (Math.round(k / 100) / 10).toLocaleString("he-IL"), u: "טון" } : { n: Math.round(k).toLocaleString("he-IL"), u: "ק״ג" };
  }
  // A section head: the <h2> is written out at each call, so every heading id is a literal in the source.
  const homeSh = (h2, small) => `<div class="home-sh">${h2}${small ? `<span class="home-sh__small">${bidiText(small)}</span>` : ""}</div>`;

  // [מתחילים] and [היום מנוחה] as equals. Rest is logged on this device and keeps the week calm;
  // it is never a miss. The rest button is a toggle (aria-pressed); a day with sets is a training day.
  function homeActionsHtml(sum) {
    const today = nextUpToday();
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    const trained = days.includes(today);
    const rest = !trained && isRestDay(today);
    const start = `<button class="chip-btn primary home-act home-act--go home-log-cta" data-action="switch-tab" data-tab="add">${sum && sum.hasData ? "מתחילים" : "רישום האימון הראשון"}</button>`;
    const restBtn = trained ? "" : `<button class="chip-btn home-act home-act--rest" data-community-action="c-next-home-rest" aria-pressed="${rest}">${rest ? "היום מנוחה ✓" : "היום מנוחה"}</button>`;
    return `<div class="home-actions${trained ? " home-actions--one" : ""}">${start}${restBtn}</div>`;
  }

  // The whiteboard: today's lifts with an X per logged set. Before the first set today it holds
  // the last session's lifts as today's plan, boxes empty. A line opens the log on that lift.
  function homeBoardHtml(sum) {
    const b = sum && sum.board;
    if (!b || (!b.today.length && !b.plan.length)) return "";
    const isPlan = !b.today.length;
    const rows = isPlan ? b.plan : b.today;
    const d = new Date();
    const date = `${d.getDate()}.${d.getMonth() + 1}`;
    const sub = isPlan && b.planFrom ? "מהאימון של " + shortHebDate(b.planFrom) : "";
    const box = (on) => `<span class="home-board__box${on ? " is-x" : ""}">${on ? '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="home-board__x" d="M5 6c4 4 9 9 14 13M19 5c-5 4-9 9-14 14"/></svg>' : ""}</span>`;
    const line = (r) => {
      const n = Math.min(6, r.sets);
      const boxes = Array.from({ length: n }, () => box(!isPlan)).join("");
      const what = isPlan ? `${r.sets === 1 ? "סט אחד" : r.sets + " סטים"} · ${r.text}` : `${r.sets === 1 ? "סט אחד נרשם" : r.sets + " סטים נרשמו"} · ${r.text}`;
      const aria = `${r.name}, ${what}. לרישום סט`;
      return `<li><button class="home-board__row" data-action="log-same-lift" data-id="${esc(r.id)}" aria-label="${esc(aria)}">
        <span class="home-board__what"><b>${bidiText(r.name)}</b><span>${bidiText(what)}</span></span>
        <span class="home-board__boxes" aria-hidden="true">${boxes}</span></button></li>`;
    };
    return `<section class="home-board" data-last-session="1" data-board="${isPlan ? "plan" : "today"}" aria-labelledby="homeBoardTitle">
      <div class="home-board__head"><h2 id="homeBoardTitle" class="home-board__title">היום על הלוח</h2><span class="home-board__date">${esc(date)}</span></div>
      ${sub ? `<p class="home-board__sub">${bidiText(sub)}</p>` : ""}
      <ul class="home-board__rows">${rows.map(line).join("")}</ul></section>`;
  }

  // The week as columns: height = how much iron moved that day. A rest day is a line and the
  // word, never an empty gap. A day opens in the Calendar.
  function homeWeekHtml(sum) {
    if (!sum || !Array.isArray(sum.week)) return "";
    const max = Math.max(1, ...sum.week.map((d) => d.kg));
    const cols = sum.week.map((d, i) => {
      const rest = !d.trained && !d.future && typeof window.boxlogIsRestDay === "function" && window.boxlogIsRestDay(d.date);
      const pct = d.kg > 0 ? Math.max(12, Math.round((d.kg / max) * 100)) : d.trained ? 12 : 0;
      const iron = ironText(d.kg);
      const said = d.trained ? (iron ? `${iron.n} ${iron.u}` : "אימון") : rest ? "מנוחה" : d.future ? "עוד לא" : d.today ? "היום עוד לא" : "בלי אימון";
      const cls = `home-week__v${d.today ? " is-today" : ""}${rest ? " is-rest" : ""}`;
      const top = d.trained && iron ? `<span class="home-week__t">${esc(iron.n)}</span>` : rest ? `<span class="home-week__rest">מנוחה</span>` : "";
      const body = `${top}<span class="${cls}" data-h="${Math.round((pct * 0.8) / 4) * 4}"></span>`;
      const label = `יום ${WEEKDAYS[i]}: ${said}`;
      return d.future
        ? `<div class="home-week__d is-future" role="img" aria-label="${esc(label)}">${body}</div>`
        : `<button class="home-week__d" data-action="open-day" data-date="${esc(d.date)}" aria-label="${esc(label + ". פותח את היום ביומן")}"${d.today ? ' aria-current="date"' : ""}>${body}</button>`;
    }).join("");
    const letters = WEEK_LETTERS.map((l, i) => `<span${sum.week[i] && sum.week[i].today ? ' class="is-now"' : ""}>${l}</span>`).join("");
    return `<section class="home-week" data-home-week="1" aria-labelledby="homeWeekTitle">${homeSh(`<h2 id="homeWeekTitle" class="home-sh__title">השבוע</h2>`, "גובה העמודה = כמה ברזל זז")}
      <div class="home-week__cols">${cols}</div><div class="home-week__days" aria-hidden="true">${letters}</div></section>`;
  }

  // The latest PRs with the percent improvement, from the log on this device. Lines, not cards.
  function homePrsHtml(sum) {
    if (!sum.prs.length) return "";
    return `<section class="home-lines" data-home-prs="1" aria-labelledby="homePrsTitle">${homeSh(`<h2 id="homePrsTitle" class="home-sh__title">השיאים האחרונים</h2>`)}<ul class="home-lines__list">${sum.prs.map((p) => `<li class="home-line" data-last-pr="1">
        <span class="home-line__tag" aria-hidden="true">שיא</span>
        <span class="home-line__body"><b>${bidiText(p.name)}</b><span>${esc(p.text)}</span></span>
        <span class="home-line__num num"><bdi>+${esc(String(p.pct))}%</bdi></span></li>`).join("")}</ul></section>`;
  }

  // First run: nothing logged yet. The empty bar on the floor says the rest.
  function homeFirstRunHtml() {
    return `<section class="home-first" data-home-first-run="1" aria-labelledby="homeFirstTitle"><div class="home-first__art">${art("kettlebell", "lg")}</div>
      <h2 id="homeFirstTitle" class="home-first__title">מתחילים כאן</h2>
      <p class="home-first__text">${bidiText("בוחרים תרגיל, רושמים סט אחד, ושומרים. השבוע, השיאים והשבועות ביעד יופיעו כאן. הכול נשאר במכשיר שלך, בלי חשבון.")}</p></section>`;
  }

  // "מה קרה במעגל" (BL-81): the last three events from all my circles, one line each with the
  // author's emoji and the time; a tap opens that circle's feed. Not shown with no circle.
  // It replaces the "latest posts" list that sat under the circles list; the Circle tab is unchanged.
  function homeHappeningsHtml() {
    if (!configured || !homeSignedIn() || !state.circles.list.length) return "";
    const feeds = state.circles.list.map((c) => ({ circleId: c.id, rows: (state.circles.feed[c.id] && state.circles.feed[c.id].rows) || [] }));
    const anyLoaded = state.circles.list.some((c) => state.circles.feed[c.id] && state.circles.feed[c.id].loaded);
    if (!anyLoaded) return "";
    const liftName = (r) => {
      const m = r.metadata || {};
      if (m.movement || m.movement_name) return m.movement || m.movement_name;
      if (m.movement_id && typeof movementById === "function") { const mv = movementById(m.movement_id); if (mv && mv.name) return mv.name; }
      return "";
    };
    const events = CirclesCore.happenings(feeds, { me: state.user.id, partners: state.posts.partners, limit: 3, liftName });
    const head = homeSh(`<h2 id="homeHappenTitle" class="home-sh__title">מה קרה במעגל</h2>`);
    if (!events.length) {
      return `<section class="happen" data-home-happen="empty" aria-labelledby="homeHappenTitle">${head}<p class="happen__empty">עוד שקט במעגלים. אימון שישותף יופיע כאן.</p></section>`;
    }
    const when = (iso) => (typeof relativeTime === "function" ? relativeTime(iso) : "");
    const rows = events.map((e) => `<li><button class="happen__row" data-community-action="c-open-circle" data-id="${esc(e.circleId)}" data-happen="${esc(e.kind)}">
        <span class="happen__avatar" aria-hidden="true">${esc(e.emoji || "🙂")}</span>
        <span class="happen__text"><span class="happen__who">${bidiText(e.who)}</span> <span class="happen__what">${bidiText(e.text)}</span>
          <span class="happen__time">${esc(when(e.at))}</span></span></button></li>`).join("");
    return `<section class="happen" data-home-happen="list" aria-labelledby="homeHappenTitle">${head}<ul class="happen__list">${rows}</ul></section>`;
  }

  // Circles on Home: one compact card. The full gate, feed, week and invites are on the
  // Circle tab.
  // BL-07 (club Q-79): what Home knows about the member's circles. "list" and "none" come from this session's own
  // load (the profile loads before it); "signed-out" once the session check says no member is here, or the member has
  // not finished signing up; otherwise "unknown" (the session, the profile or the list is still loading, a two-step
  // code is owed, or the load failed). Create and join show only for "none" and "signed-out".
  const HOME_NO_CIRCLE_LINE = "עוד אין לך מעגל. אפשר ליצור אחד או להצטרף עם קישור.";
  function homeCirclesState() {
    if (!state.sessionChecked) return "unknown";
    if (!state.user || state.user.is_anonymous) return "signed-out";
    if (!state.circles.loaded) return "unknown";
    if (!homeSignedIn()) return "signed-out";
    return state.circles.list.length ? "list" : "none";
  }
  function homeCirclesCardHtml() {
    if (!configured) return "";
    const known = homeCirclesState();
    // Unknown: the last list this device saw, or the card's place kept empty (the height of the "no circle" card, so
    // nothing jumps when the answer comes). Never the create/join doors.
    const hinted = known === "unknown" ? readHomeCirclesHint() : null;
    const list = known === "list" ? state.circles.list : (hinted || []);
    const head = homeSh(`<h2 id="homeCirclesTitle" class="home-sh__title">המעגלים שלי</h2>`);
    if (known === "unknown" && !list.length) {
      return `<div class="ach-section" data-home-circles="pending" aria-busy="true" style="margin-top:6px;">${head}<div aria-hidden="true"><div class="home-circles-reserve" data-text="${esc(HOME_NO_CIRCLE_LINE)}" style="font-size:13.5px;line-height:1.6;"></div>
      <div class="chip-row" style="margin-top:10px;"><span class="chip-btn home-circles-reserve" data-text="יצירת מעגל" style="visibility:hidden;"></span><span class="chip-btn home-circles-reserve" data-text="הצטרפות עם קישור" style="visibility:hidden;"></span></div></div></div>`;
    }
    if (list.length) {
      // A hinted row opens the Circle tab, which waits for the real list; nothing acts on a circle not loaded yet.
      const live = known === "list";
      const open = (c) => (live ? `data-community-action="c-open-circle" data-id="${esc(c.id)}"` : `data-action="switch-tab" data-tab="community"`);
      const rows = list.map((c) => `<button class="log-row" ${open(c)} style="width:100%;text-align:inherit;">
        <span style="display:flex;gap:10px;align-items:center;min-width:0;"><span aria-hidden="true" style="font-size:22px;">${esc(c.emoji)}</span><span style="min-width:0;"><span style="font-weight:700;">${bidiText(c.name)}</span><span style="display:block;color:var(--color-text-muted);font-size:12px;">${esc(c.type === "couple" ? "זוג" : "חברים")}${c.role === "owner" && c.type !== "couple" ? " · בעלות" : ""}</span></span></span>
        <span style="color:var(--color-text-muted);transform:scaleX(-1);display:inline-flex;" aria-hidden="true">${ICONS_CHEVRON()}</span></button>`).join("");
      const wait = live ? "" : " disabled";
      return `<div class="ach-section" data-home-circles="${live ? "list" : "hint"}" style="margin-top:6px;">${head}<div class="log-list">${rows}</div>
        <div class="chip-row" style="margin-top:10px;"><button class="chip-btn" data-community-action="c-create-open"${wait}>יצירת מעגל</button><button class="chip-btn" data-community-action="c-join-open"${wait}>הצטרפות עם קישור</button></div></div>`;
    }
    // No account, or no circle yet: one line and the two doors. Signed out, both go to
    // the Circle tab, which has the sign-up and login screens; signed in, they open the
    // create and join sheets right here.
    const here = known === "none";
    const create = here ? `data-community-action="c-create-open"` : `data-action="switch-tab" data-tab="community"`;
    const join = here ? `data-community-action="c-join-open"` : `data-action="switch-tab" data-tab="community"`;
    const line = here ? HOME_NO_CIRCLE_LINE : "מעגל הוא קבוצה קטנה של חברים שרואים זה את האימונים של זה.";
    return `<div class="ach-section" data-home-circles="none" style="margin-top:6px;">${head}<div style="color:var(--color-text-muted);font-size:13.5px;line-height:1.6;">${bidiText(line)}</div>
      <div class="chip-row" style="margin-top:10px;"><button class="chip-btn" ${create}>יצירת מעגל</button><button class="chip-btn" ${join}>הצטרפות עם קישור</button></div></div>`;
  }

  // ---- Home's hero (BL-70, Iron Ledger in BL-93) ----------------------------------------------
  // On the photo floor: the date, the greeting for the hour (a tap opens Me), the huge count of
  // this week's workouts against the target (a tap opens the week in Progress), the bar that
  // takes a plate per workout (a tap opens this week in the Calendar; BL-97 adds the surprise),
  // and the iron moved this week. Kind numbers (BL-73): before the first workout the big number
  // is the target, never "0/3"; the line under it says what is next.
  let lastBarbellPlates = null;
  function barbellSvg(load) {
    const grow = lastBarbellPlates != null && load.plates > lastBarbellPlates;
    lastBarbellPlates = load.plates;
    if (!window.BoxLogArt || typeof window.BoxLogArt.bar !== "function") return "";
    return window.BoxLogArt.bar({ n: load.plates, max: load.slots, newIdx: grow ? load.plates - 1 : -1, cls: "home-barbell__art" });
  }

  function homeCountHtml(sum, done, paused) {
    const target = sum ? sum.target : 3;
    const signedIn = homeSignedIn();
    if (paused) {
      const mine = state.circles.mine;
      return `<div class="home-count" data-week-ring="paused"><span class="home-count__label"><b>השבוע בהפסקה</b><span>${bidiText("עד " + shortHebDate(mine.pausedUntil) + ". המעגל רואה \"בהפסקה\".")}</span></span></div>`;
    }
    const copy = window.BoxLogProgress.ringCopy(done, target);
    const next = window.BoxLogProgress.weekNextLine(done, target, new Date().getDay());
    const weeks = window.BoxLogProgress.weeksMetLine(sum ? sum.weeksMet : 0);
    const own = typeof window.communityWeeklyTarget === "function" && window.communityWeeklyTarget() > 0;
    const big = done > 0 ? `<span class="home-count__n">${done}</span><span class="home-count__of">/${target}</span>` : `<span class="home-count__n">${target}</span>`;
    const note = own ? "" : `<span class="home-count__note">יעד ברירת מחדל: ${target} בשבוע.</span>`;
    const setTarget = signedIn && !own ? `<button class="chip-btn ghost home-count__set" data-community-action="c-open-me">קביעת יעד</button>` : "";
    return `<div class="home-count-row"><button class="home-count" data-action="switch-tab" data-tab="history" data-week-ring="${esc(copy.framing)}" aria-label="${esc(`${copy.title}. ${next}. ${weeks}. פותח את ההתקדמות`)}">
        <span class="home-count__big num" aria-hidden="true">${big}</span>
        <span class="home-count__label" aria-hidden="true"><b>${done > 0 ? "אימונים השבוע" : "שבוע חדש"}</b>
          <span class="home-week-next" data-week-next="1">${bidiText(next)}</span>
          <span class="home-week-met" data-weeks-met="${sum ? sum.weeksMet : 0}">${bidiText(weeks)}</span>${note}</span></button>${setTarget}</div>`;
  }

  function homeIntroHtml(sum) {
    const signedIn = homeSignedIn();
    const p = state.profile || {};
    const localName = typeof userName !== "undefined" && userName ? String(userName) : "";
    const name = String((signedIn ? p.display_name : localName) || "").trim();
    const now = new Date();
    const date = now.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" });
    const hello = window.BoxLogProgress.greetingFor(now.getHours());
    const days = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    const done = CirclesCore.daysThisWeek(days, CirclesCore.jerusalemDay(now));
    const paused = signedIn && isPausedNow();
    const load = window.BoxLogProgress.barbellLoad(done, sum ? sum.target : 3, paused);
    const avatar = signedIn
      ? `<button class="avatar-badge home-intro__avatar" data-community-action="c-open-me" aria-label="הפרופיל וההגדרות שלי">${esc(p.emoji || "🙂")}</button>`
      : "";
    const toMe = signedIn ? 'data-community-action="c-open-me"' : 'data-action="switch-tab" data-tab="me"';
    const iron = ironText(sum && sum.weekKg);
    const ton = iron ? `<p class="home-ton" data-home-ton="1"><span class="home-ton__n num">${esc(iron.n)}</span><span>${iron.u} השבוע</span></p>` : "";
    return `<header class="home-intro photo-floor"${signedIn ? ' id="communityHead"' : ' data-home-head="1"'}>
      <div class="home-intro__top"><p class="home-intro__date">${bidiText(date)}</p>
        <div class="home-intro__actions">${signedIn ? renderNotificationBell() : ""}${avatar}</div></div>
      <h1 id="pageTitle-home" class="home-intro__greeting"><button class="home-greet" ${toMe}>${esc(hello)}${name ? `, <bdi>${esc(name)}</bdi>` : ""}.</button></h1>
      ${homeCountHtml(sum, done, paused)}
      <div class="home-barbell" data-barbell-plates="${load.plates}" data-barbell-slots="${load.slots}">
        <button class="home-barbell__btn" data-action="open-day" data-date="${esc(nextUpToday())}" aria-label="${esc(load.label + ". " + load.line + ". פותח את השבוע ביומן")}">${barbellSvg(load)}</button>
        ${ton}</div>
    </header>`;
  }

  function renderHomeScreen() {
    const sum = typeof window.homeSummary === "function" ? window.homeSummary() : null;
    const signedIn = homeSignedIn();
    const own = !sum ? `<div class="empty">טוען…</div>`
      : !sum.hasData ? homeActionsHtml(sum) + homeFirstRunHtml()
      : homeActionsHtml(sum) + homeBoardHtml(sum) + homeWeekHtml(sum) + homeNextUpHtml(sum) + homePrsHtml(sum);
    return circleScene("home", "בית", (signedIn ? pendingTagsHtml() : "") + own + homeHappeningsHtml() + homeCirclesCardHtml(), homeIntroHtml(sum));
  }
  function ICONS_CHEVRON() { return typeof ICONS !== "undefined" && ICONS.chevron ? ICONS.chevron : "›"; }

  // ---- Circle ---------------------------------------------------------------------------
  function circleSwitcherHtml(c) {
    const chips = state.circles.list.map((x) => `<button class="subtabbtn${x.id === c.id ? " active" : ""}" style="flex:0 0 auto;min-width:72px;padding:8px 12px;" data-community-action="c-pick" data-id="${esc(x.id)}" aria-pressed="${x.id === c.id ? "true" : "false"}"><span aria-hidden="true">${esc(x.emoji)}</span> ${esc(x.name)}</button>`).join("");
    const add = `<button class="subtabbtn" style="flex:0 0 auto;min-width:44px;padding:8px 12px;" data-community-action="c-create-open" aria-label="מעגל חדש">+</button>`;
    return `<div class="subtabbar" role="group" aria-label="המעגלים שלי" style="overflow-x:auto;gap:4px;">${chips}${add}</div>`;
  }
  // ---- The circle in Iron Ledger (BL-95) ------------------------------------------------------
  // The header stands on the pair photo: the circle's name huge, what kind of circle and since
  // when, the owner's settings and the invite. Under it, "השבוע, ביחד": who came, day by day, a
  // tally per person and the box filled when everyone came. No score, no ranking, no weights.
  function circleHeaderHtml(c) {
    const count = circleMemberCount(c.id);
    const mine = state.circles.list.find((x) => x.id === c.id);
    const since = mine && mine.joined_at ? new Date(mine.joined_at).toLocaleDateString("he-IL", { month: "long", year: "numeric" }) : "";
    const kind = c.type === "couple" ? "מעגל זוגי · מעגל של שניים" : `מעגל חברים${count ? " · " + (count === 1 ? "חבר/ה אחד" : count + " חברים") : ""}`;
    const sub = kind + (c.mode === "weekly_competition" ? " · תחרות שבועית" : "") + (since ? " · מאז " + since : "");
    const actions = [
      canInvite(c) ? `<button class="chip-btn primary" data-community-action="c-invite-open" data-id="${esc(c.id)}">הזמנה</button>` : "",
      circleIsOwner(c) ? `<button class="chip-btn" data-community-action="c-settings-open" data-id="${esc(c.id)}">הגדרות המעגל</button>` : "",
      `<button class="chip-btn ghost circle-leave" data-community-action="c-leave-ask" data-id="${esc(c.id)}">עזיבת המעגל</button>`,
    ].join("");
    return `<header class="circle-head photo-floor photo-floor--pair" id="communityHead">
      <h1 id="pageTitle-community" class="circle-head__tab">מעגל <span class="circle-head__emoji" aria-hidden="true">${esc(c.emoji)}</span></h1>
      <h2 class="circle-head__name">${bidiText(c.name)}</h2>
      <p class="circle-head__sub">${bidiText(sub)}</p>
      ${c.welcome_line ? `<p class="circle-head__welcome" data-welcome-line="1">${bidiText(c.welcome_line)}</p>` : ""}
      <div class="circle-head__actions">${actions}</div></header>`;
  }
  // Days of this week (Sunday to Saturday) each member came, from what this device knows: my own
  // log, and the workouts and PRs others shared into this circle's feed.
  function circleWeekTogether(c) {
    const today = CirclesCore.jerusalemDay(new Date());
    const t = new Date(today + "T12:00:00Z");
    const start = new Date(t.getTime() - t.getUTCDay() * 86400000);
    const days = [];
    for (let i = 0; i < 7; i++) days.push(new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10));
    const came = days.map(() => new Set());
    const mineDays = typeof window.communityTrainingDays === "function" ? window.communityTrainingDays() : [];
    days.forEach((d, i) => { if (mineDays.includes(d)) came[i].add(state.user.id); });
    for (const r of (state.circles.feed[c.id] && state.circles.feed[c.id].rows) || []) {
      if (r.author_id === state.user.id || (r.post_type !== "POST_WORKOUT" && r.post_type !== "POST_PR")) continue;
      const d = String((r.metadata && r.metadata.workout_date) || r.occurred_on || "").slice(0, 10);
      const i = days.indexOf(d);
      if (i >= 0) came[i].add(r.author_id);
    }
    const size = Math.max(c.type === "couple" ? 2 : 1, circleMemberCount(c.id) || 0);
    return { days, today, came: came.map((set) => set.size), size };
  }
  function circleTogetherHtml(c) {
    const w = circleWeekTogether(c);
    const couple = c.type === "couple";
    const names = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
    const letters = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
    const tally = (n) => {
      const k = Math.min(5, n);
      let lines = "";
      for (let i = 0; i < Math.min(4, k); i++) lines += `<path d="M${6 + i * 6} 6v20"/>`;
      if (k >= 5) lines += '<path d="M3 22L29 10"/>';
      return k ? `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">${lines}</svg>` : "";
    };
    const cells = w.days.map((d, i) => {
      const n = w.came[i];
      const all = n > 0 && n >= w.size;
      const who = n === 0 ? (d > w.today ? "עוד לא" : "אף אחד") : couple ? (all ? "שניכם" : "אחד מכם") : (all ? "כולם" : n === 1 ? "אחד" : `${n}`);
      return `<li class="together__c${all ? " is-all" : n ? " is-some" : ""}${d === w.today ? " is-today" : ""}" aria-label="${esc(`יום ${names[i]}: ${who}`)}">${tally(n)}<span class="together__d" aria-hidden="true">${letters[i]}</span></li>`;
    }).join("");
    const total = w.came.reduce((a, b) => a + b, 0);
    const both = w.came.filter((n) => n > 0 && n >= w.size).length;
    const stat = total
      ? `<div class="together__stat" data-together-total="${total}"><span class="together__n num">${total}</span><p>${couple ? (both ? `אימונים השבוע, של שניכם.<br>${both === 1 ? "יום אחד ביחד." : both + " ימים ביחד."}` : "אימונים השבוע, של שניכם.") : "אימונים השבוע במעגל."}</p></div>`
      : "";
    return `<section class="together" data-together="1" aria-labelledby="togetherTitle">
      <div class="home-sh"><h2 id="togetherTitle" class="home-sh__title">השבוע, ביחד</h2><span class="home-sh__small">בלי ניקוד. רק מי הגיע.</span></div>
      <ol class="together__grid">${cells}</ol>
      <div class="together__legend" aria-hidden="true"><span><i></i>${couple ? "אחד מכם" : "חלק מהמעגל"}</span><span><i class="is-all"></i>${couple ? "שניכם" : "כולם"}</span></div>
      ${stat}</section>`;
  }
  function circleSectionTabsHtml(c) {
    const secs = [["feed", "הפיד"], ["week", "השבוע"]];
    if (c.benchmark_enabled) secs.push(["benchmark", "בנצ'מרק"]);
    secs.push(["members", "חברים"]);
    const cur = secs.some((s) => s[0] === state.circles.section) ? state.circles.section : "feed";
    return `<div class="subtabbar" role="tablist" aria-label="תצוגת המעגל">${secs.map((s) => `<button class="subtabbtn${cur === s[0] ? " active" : ""}" id="circleTab-${s[0]}" role="tab" aria-selected="${cur === s[0]}" aria-controls="circlePanel" tabindex="${cur === s[0] ? "0" : "-1"}" data-community-action="c-section" data-section="${s[0]}">${esc(s[1])}</button>`).join("")}</div>`;
  }

  function feedSectionHtml(c) {
    const f = state.circles.feed[c.id] || { rows: [], done: true, loaded: false, loading: false, error: false };
    // The cards are the posts the client holds (state.posts.held): loadFeed()
    // fills it from circle_feed, in the order they are drawn, and window.holdPosts
    // is the one other way in.
    const held = Array.isArray(state.posts.held) ? state.posts.held : [];
    if (held.length) {
      const cards = held.map((p) => renderPostCard(p)).join("");
      return `<div class="log-list" id="communityHeldPosts">${cards}</div>${f.done ? "" : `<button class="chip-btn" data-community-action="c-feed-more" style="margin:10px auto;display:block;"${f.loading ? " disabled" : ""}>${f.loading ? "טוען…" : "עוד"}</button>`}`;
    }
    if (!state.circles.feed[c.id] || (!f.loaded && f.loading)) return `<div class="empty" aria-busy="true">טוען…</div>`;
    if (f.error && !f.loaded) return `<div class="chart-card"><div style="color:var(--color-text-muted);font-size:13px;margin-bottom:10px;">לא הצלחנו לטעון את הפיד.</div><button class="chip-btn" data-community-action="c-feed-retry">ניסיון חוזר</button></div>`;
    return `<div class="empty" data-empty="feed">${esc(c.type === "couple" ? "עוד אין כלום כאן. אימון שתשמרו יופיע אצל שניכם." : "עוד אין כלום בפיד. שיא שתשתפו, או אימון בהגדרת שיתוף מלאה, יופיעו כאן.")}</div>`;
  }

  // The week: each member's percent of their OWN target, paused marked, weeks
  // met. Never a ranking, never an absolute number. Couples see their two
  // weeks side by side.
  function weekCardHtml(m) {
    let figure;
    if (m.paused) figure = `<div style="color:var(--color-text-muted);font-weight:700;" data-week-paused="1">בהפסקה</div>`;
    else if (m.hidden) figure = `<div style="color:var(--color-text-muted);">לא משתף/ת</div>`;
    else if (m.percent == null) figure = `<div style="color:var(--color-text-muted);">${esc(m.workouts != null ? m.workouts + " אימונים" : "")}</div>`;
    else figure = `<div class="mono" style="color:var(--color-accent);font-weight:800;font-size:22px;"><bdi>${m.percent}%</bdi></div>`;
    const bar = m.paused || m.percent == null ? "" : `<div class="week-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${m.barPercent}" aria-label="${esc("אחוז מהיעד של " + m.name)}"><span style="width:${m.barPercent}%;"></span></div>`;
    const met = m.weeksMet != null ? `<div style="color:var(--color-text-muted);font-size:12px;margin-top:4px;">${esc(m.weeksMet === 1 ? "שבוע אחד עמד ביעד" : m.weeksMet + " שבועות עמדו ביעד")}</div>` : "";
    return `<div class="chart-card" data-week-member="${esc(m.userId)}"${m.isMe ? ' data-week-me="1"' : ""} style="margin:0;">
      <div class="flex" style="align-items:center;gap:8px;margin-bottom:6px;"><span aria-hidden="true" style="font-size:22px;">${esc(m.emoji)}</span><span style="font-weight:800;min-width:0;">${bidiText(m.name)}${m.isMe ? ` <span style="color:var(--color-text-muted);font-weight:600;">(אני)</span>` : ""}</span></div>
      ${figure}${bar}${met}</div>`;
  }
  function weekSectionHtml(c) {
    const w = state.circles.week[c.id];
    if (!w || (!w.loaded && w.loading)) return `<div class="empty" aria-busy="true">טוען…</div>`;
    if (w.error && !w.loaded) return `<div class="chart-card"><div style="color:var(--color-text-muted);font-size:13px;margin-bottom:10px;">לא הצלחנו לטעון את השבוע.</div><button class="chip-btn" data-community-action="c-week-retry">ניסיון חוזר</button></div>`;
    const view = CirclesCore.weekView(w.rows, state.user.id);
    const grid = c.type === "couple"
      ? `<div class="week-pair" data-week-layout="pair">${view.map(weekCardHtml).join("")}</div>`
      : `<div class="week-list" data-week-layout="list">${view.map(weekCardHtml).join("")}</div>`;
    const note = c.mode === "weekly_competition"
      ? "תחרות שבועית: משווים אחוז מהיעד האישי, אף פעם לא מספרים מוחלטים."
      : "כל אחד מול היעד של עצמו. אין דירוג. השבוע מתחיל ביום ראשון.";
    return grid + `<div class="footer-note" style="margin-top:10px;">${esc(note)}</div>` + sharingWeekButtonHtml(c);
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

  function membersSectionHtml(c) {
    const list = state.circles.members[c.id];
    if (!list) return `<div class="empty" aria-busy="true">טוען…</div>`;
    const owner = circleIsOwner(c);
    return `<div class="log-list">${list.map((m) => `<div class="log-row" data-member="${esc(m.user_id)}"><span style="min-width:0;"><span aria-hidden="true">${esc(m.emoji)}</span> ${bidiText(m.display_name || "חבר/ה")}${m.role === "owner" ? ` <span class="badge-tag">${esc(c.type === "couple" ? "בעלות משותפת" : "בעלות")}</span>` : ""}${m.user_id === state.user.id ? " (אני)" : ""}</span>
        ${owner && m.role !== "owner" && m.user_id !== state.user.id ? `<button class="chip-btn danger" data-community-action="c-remove-ask" data-id="${esc(c.id)}" data-user="${esc(m.user_id)}" data-name="${esc(m.display_name || "")}">הסרה</button>` : ""}</div>`).join("")}</div>`;
  }

  function renderCircleScreen() {
    const gate = renderCircleGate();
    if (gate) return circleScene("community", "מעגל", gate);
    const c = currentCircle();
    if (!c) return circleScene("community", "מעגל", renderFirstCircle());
    const sec = state.circles.section;
    let body;
    if (sec === "week") body = weekSectionHtml(c);
    else if (sec === "benchmark" && c.benchmark_enabled) body = circleBenchmarkSectionHtml(c);
    else if (sec === "members") body = membersSectionHtml(c);
    else body = feedSectionHtml(c);
    const titles = { feed: "הפיד", week: "השבוע", benchmark: "בנצ'מרק החודש", members: "חברים" };
    const shown = sec === "benchmark" && !c.benchmark_enabled ? "feed" : (titles[sec] ? sec : "feed");
    // The circle's header is the page's title block on the photo: the tab's name is the h1 (the
    // same title on every visit, as on every tab), the circle's own name the big h2 under it.
    const inner = circleSwitcherHtml(c) + circleTogetherHtml(c) + pendingTagsHtml() + circleSectionTabsHtml(c)
      + `<div role="tabpanel" id="circlePanel" aria-labelledby="circleTab-${shown}"><div class="ach-section">${sectionHead("var(--color-accent)", esc(titles[shown]))}</div>${body}</div>`;
    return circleScene("community", "מעגל", inner, circleHeaderHtml(c));
  }

  // ---- Me ---------------------------------------------------------------------------------
  function shareSettingsHtml() {
    const labels = [
      ["share_workouts", "לשתף אימונים (מה עשיתי)"],
      ["share_prs", "לשתף שיאים"],
      ["share_percent", "לשתף אחוז מהיעד"],
      ["share_weekly_count", "לשתף את מספר האימונים השבועי"],
      ["show_weights", "להראות משקלים מוחלטים"],
    ];
    if (!state.circles.list.length) return "";
    return `<div class="ach-section" id="circleShareSettings" style="margin-top:18px;">${sectionHead("var(--color-accent)", "מה אני משתף")}
      <div style="color:var(--color-text-muted);font-size:12px;line-height:1.6;margin-bottom:8px;">ההגדרה שלכם תמיד קובעת. מה שמוסתר לא נשלח לשרת בכלל. משקל הגוף נשאר במכשיר.</div>
      ${state.circles.list.map((c) => {
        const d = CirclesCore.effectiveDefaults(c);
        return `<div class="chart-card" style="margin-bottom:10px;"><div style="font-weight:800;margin-bottom:6px;"><span aria-hidden="true">${esc(c.emoji)}</span> ${bidiText(c.name)}</div>
          <div class="log-list">${labels.map((l) => `<label class="log-row" style="justify-content:space-between;gap:12px;cursor:pointer;min-height:44px;align-items:center;"><span style="font-size:13px;">${esc(l[1])}</span><input type="checkbox" data-share-setting="${l[0]}" data-circle="${esc(c.id)}"${d[l[0]] ? " checked" : ""} aria-label="${esc(l[1] + " ב" + c.name)}"/></label>`).join("")}</div></div>`;
      }).join("")}
    </div>`;
  }
  function targetAndPauseHtml() {
    if (!state.circles.list.length) return "";
    const mine = state.circles.mine;
    const targetField = (c) => {
      const cur = mine.targets[c.id] || 0;
      const opts = [];
      for (let n = 1; n <= 21; n++) opts.push(`<option value="${n}"${cur === n ? " selected" : ""}>${n}</option>`);
      return `<label class="field"><span class="field-label"><span aria-hidden="true">${esc(c.emoji)}</span> ${bidiText(c.name)}: כמה אימונים בשבוע</span><select class="text-input" data-weekly-target="1" data-circle="${esc(c.id)}" aria-label="${esc("יעד שבועי ב" + c.name)}"><option value=""${cur ? "" : " selected"}>עוד לא נקבע</option>${opts.join("")}</select></label>`;
    };
    const paused = isPausedNow();
    return `<div class="ach-section" id="circleTargetPanel" style="margin-top:18px;">${sectionHead("var(--color-accent)", "יעד שבועי והפסקה")}
      ${state.circles.list.map(targetField).join("")}
      <div class="footer-note" style="margin:6px 0 10px;">כל אימון נספר. כל מעגל רואה כמה אחוז מהיעד שלו עשיתם. שבוע שלא עמדתם בו לא מאפס כלום. ההפסקה אחת לכל המעגלים.</div>
      ${paused
        ? `<div style="font-size:13px;margin-bottom:8px;">${esc("את/ה בהפסקה עד " + shortHebDate(mine.pausedUntil) + ". המעגל רואה \"בהפסקה\".")}</div><button class="chip-btn primary" data-community-action="c-pause" data-days="0">חזרה מהפסקה</button>`
        : `<div class="field-label" style="margin-bottom:4px;">הפסקה (נפגעתי, חופשה)</div><div class="chip-row"><button class="chip-btn" data-community-action="c-pause" data-days="7">שבוע</button><button class="chip-btn" data-community-action="c-pause" data-days="14">שבועיים</button><button class="chip-btn" data-community-action="c-pause" data-days="30">חודש</button></div>`}
    </div>`;
  }
  // Any member can send a friend a link to start a circle of their own.
  const FOUNDER_EXPLAIN_TEXT = "החבר/ה מקבלים קישור, נרשמים ופותחים מעגל משלהם. הם לא מצטרפים למעגלים שלך, ואתם לא רואים שום דבר ממה שהם עושים. הקישור תקף 7 ימים, לשימוש אחד.";
  function founderLinkPanelHtml() {
    return `<div class="ach-section" id="founderLinkPanel" style="margin-top:18px;">${sectionHead("var(--color-accent)", "חבר שרוצה מעגל משלו")}
      <div class="footer-note" style="margin:0 0 10px;">${bidiText(FOUNDER_EXPLAIN_TEXT)}</div>
      <button class="chip-btn" data-community-action="c-founder-open">קישור לחבר שרוצה מעגל משלו</button>
    </div>`;
  }
  function renderMeScreen() {
    const gate = renderCircleGate({ allowNoCircle: true });
    if (gate) return circleScene("me", "אני", gate);
    const p = state.profile || {};
    const marksOn = termMarksSwitchOn();
    const marksRetired = marksOn && !termMarksVisible();
    const termMarkPanel = `<div class="ach-section" style="margin-top:18px;">${sectionHead("var(--color-text-muted)", "מונחים והסברים")}
      <label class="log-row" style="justify-content:space-between;gap:12px;cursor:pointer;">
        <span style="font-size:13px;">סימוני הסבר על מונחים<span style="color:var(--color-text-muted);display:block;font-size:11px;line-height:1.5;">${bidiText(marksRetired ? "העיגול הקטן עם ? ליד מונחים כמו AMRAP. הוא מפסיק להופיע אחרי שפותחים שלושה הסברים, וזה כבר קרה — אפשר להחזיר אותו בכל רגע." : "העיגול הקטן עם ? ליד מונחים כמו AMRAP. הוא נעלם מעצמו אחרי שפותחים שלושה הסברים.")}</span></span>
        <input type="checkbox" data-term-marks="1"${marksOn ? " checked" : ""} aria-label="סימוני הסבר על מונחים"/>
      </label>
      <button class="chip-btn" data-community-action="term-glossary-open" style="margin-top:10px;">כל המונחים</button>
    </div>`;
    const head = `<div class="chart-card" id="communityHead" style="margin-bottom:12px;"><div class="flex" style="justify-content:space-between;align-items:center;gap:10px;"><div style="font-weight:800;font-size:16px;"><span aria-hidden="true">${esc(p.emoji || "🙂")}</span> ${bidiText(p.display_name || "")}</div>${renderNotificationBell()}</div></div>`;
    const profile = profileFormHtml("communityProfile", p, true);
    const inner = head + profile + `<div class="chip-row" style="margin:-4px 0 8px;"><button class="chip-btn" type="button" data-community-action="migrate">סנכרון היסטוריה פרטית</button></div>`
      // Appearance lives once, in Settings (audit M7); Me links there.
      + `<div class="ach-section" style="margin-top:18px;">${sectionHead("var(--color-accent)", "מראה")}<button class="exercise-row" data-action="open-settings" style="margin:0;"><span style="font-weight:700;font-size:13.5px;">ערכת צבעים, מצב כהה וגודל טקסט</span><span style="color:var(--color-text-muted);flex-shrink:0;" aria-hidden="true">‹</span></button></div>`
      + targetAndPauseHtml() + shareSettingsHtml() + renderMyAchievements() + renderSharePromptPrefPanel() + renderBlockedMembersPanel() + renderNotifPrefsPanel() + termMarkPanel
      + recoveryPanelHtml()
      + passkeyPanelHtml()
      + mfaPanelHtml()
      + founderLinkPanelHtml()
      + `<button class="chip-btn" data-action="open-support" style="display:block;margin:20px auto 0;">פנייה</button>`
      + selfExportButtonHtml("display:block;margin:20px auto 0;")
      + `<button class="link-btn link-btn--tap" data-community-action="sign-out" style="display:block;margin:20px auto 0;">התנתקות</button>`
      + `<button class="link-btn link-btn--tap" data-community-action="delete-account" style="display:block;margin:10px auto 8px;color:var(--color-danger);">בקשת מחיקת חשבון</button>`;
    return circleScene("me", "אני", inner);
  }

  window.renderCommunityApp = function () { resetTermMarkBudget(); return renderCircleScreen(); };
  window.renderHomeApp = function () { resetTermMarkBudget(); return renderHomeScreen(); };
  window.renderMeApp = function () { resetTermMarkBudget(); return renderMeScreen(); };
  /** The display name the circles see, for the nav card and Settings; "" without a profile (audit M7). */
  window.communityProfileName = function () {
    return state.user && !state.user.is_anonymous && state.profile && state.profile.display_name ? String(state.profile.display_name) : "";
  };
  /** The member's weekly target in a circle, or 0 when none is set. The ring on Home and after a workout reads it. */
  window.communityWeeklyTarget = function () {
    const c = state && state.circles;
    const cur = c && c.mine && c.mine.targets ? currentCircle() : null;
    const t = cur ? c.mine.targets[cur.id] : 0;
    return typeof t === "number" && t > 0 ? t : 0;
  };
