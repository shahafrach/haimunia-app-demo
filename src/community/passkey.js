// @ts-check
"use strict";
// ---- BL-11: sign-in with Face ID (a passkey), port of club Q-38c/e/f and Q-83, client side --------------
//
// Supabase's native passkeys (WebAuthn), relying party box-log.pages.dev (BL-10, set-auth-config.yml).
// EXPERIMENTAL (docs/circles/decisions.md, "Passkeys move to BOX-LOG"): the password and the recovery code
// stay the way in, and every screen here keeps them one tap away.
//
//   * login: "כניסה עם Face ID" is the first button; the username field also offers the passkey quietly
//     (conditional mediation), and that quiet offer is ABORTED when the button is tapped (club Q-83), so the
//     two ceremonies never race;
//   * sign-up: one button right after the recovery code, on the same screen, once the code is saved;
//   * Me: the same button, from a FRESH sign-in only (a password sign-in, a sign-up or a Face ID sign-in on
//     this page in the last 10 minutes; otherwise the password is asked for once, here);
//   * recovery: Face ID, or the recovery code, or a new account with an invite: one sentence says so.
//
// Safari keeps a tap's right to start Face ID only until the first await, so the challenge is fetched BEFORE
// the tap (when a screen with the button renders) and the button shows only once it is ready; the tap then
// calls navigator.credentials.get/create with nothing awaited first (club Q-52, Q-70).
//
// Classic <script>, no IIFE, loaded after recovery.js; it reads state, client, rerender, esc, bidiText,
// field, setFieldErrors, sectionHead, withCaptcha, withStepLimit, isStepTimeout, SIGNIN_TIMEOUT_TEXT and
// recoverySignInEmail from the shared scope, from inside function bodies only.

  const PASSKEY_FRESH_MS = 10 * 60 * 1000;
  const PASSKEY_PREP_MS = 120 * 1000;
  /** Sign-in ceremony: the prepared challenge, the quiet (conditional) offer, busy and the last error. */
  const passkeySignIn = { prep: /** @type {any} */ (null), at: 0, loading: false, cond: /** @type {AbortController | null} */ (null), busy: false, error: "" };
  /** Enrolment: the prepared registration challenge, busy, the last answer, and when this page last signed in. */
  const passkeyEnroll = { prep: /** @type {any} */ (null), at: 0, loading: false, busy: false, error: "", done: false, freshAt: 0, reauthOpen: false };

  function passkeyReady() { return !!(window.PublicKeyCredential && navigator.credentials && client && client.auth); }
  function passkeyAuthSplit() { return !!(client && client.auth && client.auth._startPasskeyAuthentication && client.auth._verifyPasskeyAuthentication); }
  function passkeyRegSplit() { return !!(client && client.auth && client.auth._startPasskeyRegistration && client.auth._verifyPasskeyRegistration); }

  /** What the phone calls it: Face ID on an iPhone or iPad, Touch ID on a Mac, else the screen lock. */
  function passkeyName() {
    const ua = String((navigator && navigator.userAgent) || "");
    const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
    if (/iPhone|iPad|iPod/.test(ua) || touchMac) return "Face ID";
    if (/Macintosh/.test(ua)) return "Touch ID";
    return "טביעת אצבע או נעילת מסך";
  }

  function passkeyErrorText(err) {
    const m = String((err && (err.code || err.error_code || err.name)) || "") + " " + String((err && err.message) || "");
    if (/NotAllowed|Abort|cancel/i.test(m)) return "הכניסה עם " + passkeyName() + " בוטלה. אפשר לנסות שוב, או להיכנס עם הסיסמה.";
    if (/credential_not_found|not.?found/i.test(m)) return "בטלפון הזה אין " + passkeyName() + " שמור לחשבון. נכנסים עם הסיסמה, ואז אפשר להפעיל אותו ב\"אני\".";
    if (/timeout|step_limit/i.test(m)) return SIGNIN_TIMEOUT_TEXT;
    return "הכניסה עם " + passkeyName() + " לא הצליחה. אפשר להיכנס עם הסיסמה.";
  }

  function passkeyB64uToBuf(v) {
    let b = String(v || "").replace(/-/g, "+").replace(/_/g, "/");
    while (b.length % 4) b += "=";
    const bin = atob(b), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function passkeyBufToB64u(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function passkeyRequestOptions(o) {
    try { if (window.PublicKeyCredential && PublicKeyCredential.parseRequestOptionsFromJSON) return PublicKeyCredential.parseRequestOptionsFromJSON(o); } catch (e) { /* by hand below */ }
    const r = Object.assign({}, o, { challenge: passkeyB64uToBuf(o.challenge) });
    if (Array.isArray(o.allowCredentials)) r.allowCredentials = o.allowCredentials.map((c) => Object.assign({}, c, { id: passkeyB64uToBuf(c.id) }));
    return r;
  }
  function passkeyCreationOptions(o, label) {
    let r = null;
    try { if (window.PublicKeyCredential && PublicKeyCredential.parseCreationOptionsFromJSON) r = PublicKeyCredential.parseCreationOptionsFromJSON(o); } catch (e) { r = null; }
    if (!r) {
      r = Object.assign({}, o, { challenge: passkeyB64uToBuf(o.challenge), user: Object.assign({}, o.user, { id: passkeyB64uToBuf(o.user && o.user.id) }) });
      if (Array.isArray(o.excludeCredentials)) r.excludeCredentials = o.excludeCredentials.map((c) => Object.assign({}, c, { id: passkeyB64uToBuf(c.id) }));
    }
    // The phone shows user.name in its passwords list; Supabase fills it with the synthetic address. It is a
    // label only (the account is user.id), so the member's own name goes there (club Q-70 (5)).
    if (label && r.user) r.user = Object.assign({}, r.user, { name: label, displayName: label });
    return r;
  }
  function passkeyAssertionJSON(c) {
    try { if (c && typeof c.toJSON === "function") return c.toJSON(); } catch (e) { /* by hand below */ }
    const r = c.response;
    return { id: c.id, rawId: passkeyBufToB64u(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment || null,
      clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
      response: { clientDataJSON: passkeyBufToB64u(r.clientDataJSON), authenticatorData: passkeyBufToB64u(r.authenticatorData), signature: passkeyBufToB64u(r.signature), userHandle: r.userHandle ? passkeyBufToB64u(r.userHandle) : null } };
  }
  function passkeyAttestationJSON(c) {
    try { if (c && typeof c.toJSON === "function") return c.toJSON(); } catch (e) { /* by hand below */ }
    const r = c.response;
    return { id: c.id, rawId: c.id, type: c.type || "public-key", authenticatorAttachment: c.authenticatorAttachment || undefined,
      clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
      response: { attestationObject: passkeyBufToB64u(r.attestationObject), clientDataJSON: passkeyBufToB64u(r.clientDataJSON) } };
  }

  // ---- BL-60: a repaint that keeps what the member typed ---------------------------------------------------
  // Every answer here arrives on its own time (the challenge, a cancelled or failed ceremony) and repaints the
  // whole tab. The login, recovery and re-auth forms are rebuilt from markup, so a username or password typed
  // before the answer landed was wiped (lab persona N, PR 216). The values, the focused field and its caret are
  // taken before the repaint and put back after it, with the helpers setFieldErrors already uses (cloud.js).
  const PASSKEY_KEPT_FORMS = ["communityLogin", "communityRecover", "communityPasskeyReauth"];
  function passkeyRerender() {
    const kept = [];
    for (const id of PASSKEY_KEPT_FORMS) {
      const form = document.getElementById(id);
      if (form) kept.push([id, captureFormValues(form)]);
    }
    const active = /** @type {any} */ (document.activeElement);
    const focusForm = active && active.form && PASSKEY_KEPT_FORMS.indexOf(active.form.id) >= 0 ? active.form.id : "";
    const focusName = focusForm ? String(active.name || "") : "";
    let caret = null;
    try { if (focusName) caret = [active.selectionStart, active.selectionEnd]; } catch (e) { caret = null; }
    rerender();
    // rerender() is synchronous, so the rebuilt forms are already in the DOM.
    for (const [id, snapshot] of kept) restoreFormValues(id, snapshot);
    if (!focusName) return;
    const form = /** @type {any} */ (document.getElementById(focusForm));
    const el = form && form.elements ? form.elements[focusName] : null;
    if (!el || typeof el.focus !== "function") return;
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    try { if (caret && caret[0] != null) el.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text field */ }
  }

  // ---- Sign-in ------------------------------------------------------------------------------------------

  /** Fetches a sign-in challenge ahead of the tap (good for two minutes), then repaints so the button shows. */
  async function preparePasskeySignIn() {
    const p = passkeySignIn;
    if (!passkeyReady() || !passkeyAuthSplit() || p.loading || p.busy) return;
    if (p.prep && Date.now() - p.at < PASSKEY_PREP_MS) return;
    p.loading = true;
    const had = !!p.prep;
    try {
      const r = await client.auth._startPasskeyAuthentication({ options: {} });
      p.prep = r && !r.error && r.data && r.data.options ? r.data : null;
      p.at = Date.now();
    } catch (e) { p.prep = null; }
    finally { p.loading = false; }
    if (!had && p.prep && passkeySignInScreenOpen()) passkeyRerender();
    else startConditionalPasskey();
  }

  /** The screens that carry the sign-in button: the login form and the "forgot password" form. */
  function passkeySignInScreenOpen() {
    return !!(document.getElementById("communityLogin") || document.getElementById("communityRecover"));
  }

  /** The quiet offer on the username field (autocomplete="username webauthn"), where the browser has it. */
  function startConditionalPasskey() {
    const p = passkeySignIn;
    const prep = p.prep;
    if (!prep || p.cond || p.busy || !document.getElementById("communityLogin")) return;
    if (!window.PublicKeyCredential || typeof PublicKeyCredential.isConditionalMediationAvailable !== "function") return;
    PublicKeyCredential.isConditionalMediationAvailable().then((ok) => {
      if (!ok || p.cond || p.prep !== prep || p.busy) return;
      const ac = new AbortController();
      p.cond = ac;
      let req;
      try { req = navigator.credentials.get({ mediation: "conditional", publicKey: passkeyRequestOptions(prep.options), signal: ac.signal }); }
      catch (e) { p.cond = null; return; }
      Promise.resolve(req).then((cred) => {
        if (p.cond === ac) p.cond = null;
        if (cred && !p.busy) { p.prep = null; finishPasskeySignIn(cred, prep); }
      }, () => { if (p.cond === ac) p.cond = null; });
    }, () => {});
  }

  /** Stops the quiet offer: the button was tapped, or the login screen is gone. */
  function abortConditionalPasskey() {
    const p = passkeySignIn;
    if (!p.cond) return false;
    try { p.cond.abort(); } catch (e) { /* already settled */ }
    p.cond = null;
    return true;
  }

  /** The tap. Nothing is awaited before navigator.credentials.get: it runs inside the tap. */
  function doPasskeySignIn() {
    const p = passkeySignIn;
    if (p.busy) return;
    const prep = p.prep;
    if (!prep || !passkeyAuthSplit()) { p.error = passkeyErrorText(null); passkeyRerender(); return; }
    abortConditionalPasskey();
    let req;
    try { req = navigator.credentials.get({ publicKey: passkeyRequestOptions(prep.options) }); }
    catch (e) { p.error = passkeyErrorText(e); passkeyRerender(); return; }
    p.prep = null;
    p.busy = true; p.error = "";
    passkeyRerender();
    Promise.resolve(req).then((cred) => finishPasskeySignIn(cred, prep), (e) => {
      p.busy = false; p.error = passkeyErrorText(e); passkeyRerender();
      setTimeout(preparePasskeySignIn, 0);
    });
  }

  async function finishPasskeySignIn(cred, prep) {
    const p = passkeySignIn;
    p.busy = true; p.error = "";
    try {
      if (!cred) throw new Error("NotAllowedError");
      const r = await withStepLimit(client.auth._verifyPasskeyAuthentication({ challengeId: prep.challenge_id, credential: passkeyAssertionJSON(cred) }), "passkey-verify");
      if (isStepTimeout(r)) throw new Error("step_limit");
      if (r && r.error) throw r.error;
      // The session is saved and SIGNED_IN is announced by supabase-js; the auth handler in cloud.js loads the
      // account, exactly as after a password sign-in.
      p.busy = false;
      markFreshSignIn();
      state.ui.gateView = "";
      passkeyRerender();
    } catch (e) {
      p.busy = false; p.error = passkeyErrorText(e); passkeyRerender();
      setTimeout(preparePasskeySignIn, 0);
    }
  }

  /** The first thing on the login and recovery screens, once the tap can start Face ID at once. */
  function passkeySignInHtml(where) {
    const p = passkeySignIn;
    if (!passkeyReady() || !passkeyAuthSplit()) return "";
    const err = p.error ? `<div class="field-error" role="alert" data-passkey-error="1" style="margin-bottom:10px;">${esc(p.error)}</div>` : "";
    if (p.busy) return `<div data-passkey-signin="busy" role="status" style="font-weight:700;margin:4px 0 12px;">נכנסים עם ${esc(passkeyName())}…</div>`;
    if (!p.prep) { if (!p.loading) setTimeout(preparePasskeySignIn, 0); return err; }
    const label = (p.error ? "נסו שוב עם " : "כניסה עם ") + passkeyName();
    const or = where === "recover" ? "או עם קוד השחזור:" : "או עם שם משתמש וסיסמה:";
    return `${err}<button class="save-btn" type="button" data-community-action="passkey-signin" data-passkey-signin="ready">${esc(label)}</button>
      <div style="color:var(--color-text-muted);font-size:13px;margin:12px 0 8px;">${bidiText(or)}</div>`;
  }

  // ---- Enrolment ----------------------------------------------------------------------------------------

  /** Called on every password sign-in, sign-up and Face ID sign-in of this page. */
  function markFreshSignIn() { passkeyEnroll.freshAt = Date.now(); }
  function passkeyFresh() { return !!passkeyEnroll.freshAt && Date.now() - passkeyEnroll.freshAt < PASSKEY_FRESH_MS; }
  function passkeyCanEnroll() { return passkeyReady() && passkeyRegSplit() && !!state.user && !state.user.is_anonymous; }

  async function preparePasskeyEnroll() {
    const g = passkeyEnroll;
    if (!passkeyCanEnroll() || !passkeyFresh() || g.loading || g.busy) return;
    if (g.prep && Date.now() - g.at < PASSKEY_PREP_MS) return;
    g.loading = true;
    const had = !!g.prep;
    try {
      const r = await client.auth._startPasskeyRegistration();
      g.prep = r && !r.error && r.data && r.data.options ? r.data : null;
      g.at = Date.now();
    } catch (e) { g.prep = null; }
    finally { g.loading = false; }
    if (!had && g.prep) passkeyRerender();
  }

  function passkeyLabel() {
    const n = String((state.profile && state.profile.display_name) || "").trim().slice(0, 40);
    return n ? n + " · " + brandName() : brandName();
  }

  /** The tap. Nothing is awaited before navigator.credentials.create: it runs inside the tap. */
  function doPasskeyEnroll() {
    const g = passkeyEnroll;
    if (g.busy) return;
    const prep = g.prep;
    if (!prep || !passkeyFresh()) { g.error = passkeyName() + " לא הופעל. נסו שוב."; passkeyRerender(); return; }
    let req;
    try { req = navigator.credentials.create({ publicKey: passkeyCreationOptions(prep.options, passkeyLabel()) }); }
    catch (e) { g.prep = null; g.error = passkeyName() + " לא הופעל. אפשר לנסות שוב."; passkeyRerender(); setTimeout(preparePasskeyEnroll, 0); return; }
    g.prep = null;
    g.busy = true; g.error = "";
    passkeyRerender();
    Promise.resolve(req).then((cred) => {
      if (!cred) throw new Error("NotAllowedError");
      return client.auth._verifyPasskeyRegistration({ challengeId: prep.challenge_id, credential: passkeyAttestationJSON(cred) });
    }).then((r) => {
      if (r && r.error) throw r.error;
      g.busy = false; g.done = true; g.error = "";
      passkeyRerender();
    }, () => {
      g.busy = false; g.error = passkeyName() + " לא הופעל. אפשר לנסות שוב, והסיסמה ממשיכה לעבוד.";
      passkeyRerender();
      setTimeout(preparePasskeyEnroll, 0);
    });
  }

  /** The one button: right after the recovery code at sign-up, and in Me. "" where it cannot be offered. */
  function passkeyEnrollButtonHtml(disabled, quiet) {
    const g = passkeyEnroll;
    if (!passkeyCanEnroll()) return "";
    if (g.done) return `<div data-passkey-enrolled="1" role="status" style="font-weight:700;margin:10px 0;">${esc(passkeyName())} הופעל. בפעם הבאה נכנסים במבט.</div>`;
    const err = g.error ? `<div class="field-error" role="alert" data-passkey-error="1" style="margin:8px 0;">${esc(g.error)}</div>` : "";
    if (g.busy) return `<div role="status" style="font-weight:700;margin:10px 0;">מפעילים את ${esc(passkeyName())}…</div>`;
    if (!passkeyFresh()) return err;
    if (!g.prep) { if (!g.loading) setTimeout(preparePasskeyEnroll, 0); return err; }
    return `${err}<button class="chip-btn${quiet ? "" : " primary"}" type="button" data-community-action="passkey-enroll" data-passkey-enroll="ready"${disabled ? " disabled" : ""}>הפעלת ${esc(passkeyName())}</button>`;
  }

  /** Me: Face ID, experimental, from a fresh sign-in; otherwise the password once, here. */
  function passkeyPanelHtml() {
    const g = passkeyEnroll;
    if (!passkeyCanEnroll()) return "";
    // BL-116: one primary on Me's כניסה ושמירה page. With no recovery code yet, making one is it,
    // and Face ID waits as the quiet second.
    const quiet = !!(state.ui.recovery && state.ui.recovery.has === false);
    let body;
    if (g.done) body = passkeyEnrollButtonHtml(false, quiet);
    else if (passkeyFresh()) body = passkeyEnrollButtonHtml(false, quiet) || `<div style="color:var(--color-text-muted);font-size:13px;margin-top:8px;">מכינים…</div>`;
    else if (g.reauthOpen) body = `<form id="communityPasskeyReauth" style="margin-top:10px;">${field("communityPasskeyReauth", "password", "הסיסמה שלכם, לאישור", `<input class="text-input" name="password" type="password" dir="ltr" autocomplete="current-password" placeholder="סיסמה" required/>`)}<div class="chip-row" style="margin-top:8px;"><button class="chip-btn primary" type="submit"${g.busy ? " disabled" : ""}>המשך</button><button class="chip-btn" type="button" data-community-action="passkey-reauth-cancel">ביטול</button></div></form>`;
    else body = `<button class="chip-btn${quiet ? "" : " primary"}" type="button" data-community-action="passkey-reauth-open" style="margin-top:8px;">הפעלת ${esc(passkeyName())}</button>`;
    return `<div class="ach-section" id="passkeyPanel" style="margin-top:18px;">${sectionHead("var(--color-accent)", "כניסה עם " + passkeyName())}
      <div class="chart-card">
        <div style="font-size:13.5px;line-height:1.7;">${bidiText("נכנסים במבט, בלי סיסמה. זה עדיין ניסיוני: הסיסמה וקוד השחזור ממשיכים לעבוד תמיד." + (g.done || passkeyFresh() ? "" : " מפעילים רק אחרי כניסה טרייה, לכן מבקשים כאן את הסיסמה פעם אחת."))}</div>
        ${body}
      </div></div>`;
  }

  /** Me: the password once, so the enrolment comes from a fresh sign-in. */
  async function passkeyReauth(form) {
    const g = passkeyEnroll;
    if (g.busy) return;
    const password = String(form.elements.password.value || "");
    const email = recoverySignInEmail();
    if (!password) return setFieldErrors("communityPasskeyReauth", { password: "יש להזין סיסמה" });
    if (!email) return setFieldErrors("communityPasskeyReauth", { password: "אי אפשר לאמת את הסיסמה כרגע" });
    g.busy = true;
    const checked = await withCaptcha((captchaToken) =>
      withStepLimit(client.auth.signInWithPassword(Object.assign({ email, password }, captchaToken ? { options: { captchaToken } } : {})), "reauth"));
    g.busy = false;
    if (isStepTimeout(checked)) return setFieldErrors("communityPasskeyReauth", { password: SIGNIN_TIMEOUT_TEXT });
    const error = checked && checked.error;
    if (error) return setFieldErrors("communityPasskeyReauth", { password: error.message === "captcha_failed" ? "אימות האבטחה נכשל, נסו שוב" : "הסיסמה שגויה" });
    setFieldErrors("communityPasskeyReauth", {});
    g.reauthOpen = false;
    markFreshSignIn();
    passkeyRerender();
    preparePasskeyEnroll();
  }

  /** After every render: the quiet offer runs only while the login form is on screen. */
  function passkeyAfterRender() {
    if (document.getElementById("communityLogin")) startConditionalPasskey();
    else abortConditionalPasskey();
  }

  function passkeyAction(action) {
    switch (action) {
      case "passkey-signin": doPasskeySignIn(); return true;
      case "passkey-enroll": doPasskeyEnroll(); return true;
      case "passkey-reauth-open": passkeyEnroll.reauthOpen = true; passkeyEnroll.error = ""; passkeyRerender(); return true;
      case "passkey-reauth-cancel": passkeyEnroll.reauthOpen = false; setFieldErrors("communityPasskeyReauth", {}); passkeyRerender(); return true;
      default: return false;
    }
  }

  /** Sign-out: nothing of the session that ended is kept. */
  function passkeyReset() {
    abortConditionalPasskey();
    passkeySignIn.prep = null; passkeySignIn.busy = false; passkeySignIn.error = "";
    passkeyEnroll.prep = null; passkeyEnroll.busy = false; passkeyEnroll.error = ""; passkeyEnroll.done = false;
    passkeyEnroll.freshAt = 0; passkeyEnroll.reauthOpen = false;
  }

  /** The recovery screen's one sentence: the three ways back. */
  function passkeyRecoveryWays() {
    return "חוזרים לחשבון עם " + passkeyName() + ", עם קוד השחזור, ואם שניהם אבדו פותחים חשבון חדש עם קישור הזמנה: יומן האימונים נשאר בטלפון.";
  }
