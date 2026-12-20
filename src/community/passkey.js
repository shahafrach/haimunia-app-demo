// @ts-check
"use strict";
// Face ID sign-in (Supabase passkeys), BL-11.
// Safari keeps a tap's right to Face ID only until the first await, so every challenge is fetched BEFORE the tap and
// the tap calls navigator.credentials.get/create with nothing awaited first (club Q-52, Q-70; BL-139, BL-146).
// BL-146: InvalidStateError on create means this phone already holds the account's passkey: Me says it is on.
// Classic <script>: community helpers come from the shared scope.

  const PASSKEY_FRESH_MS = 10 * 60 * 1000;
  const PASSKEY_PREP_MS = 120 * 1000;
  const passkeySignIn = { prep: /** @type {any} */ (null), at: 0, loading: false, cond: /** @type {AbortController | null} */ (null), busy: false, error: "" };
  const passkeyEnroll = { prep: /** @type {any} */ (null), at: 0, loading: false, busy: false, error: "", done: false, freshAt: 0, reauthOpen: false,
    count: /** @type {number | null} */ (null), listing: false, already: false };

  function passkeyReady() { return !!(window.PublicKeyCredential && navigator.credentials && client && client.auth); }
  function passkeyAuthSplit() { return !!(client && client.auth && client.auth._startPasskeyAuthentication && client.auth._verifyPasskeyAuthentication); }
  function passkeyRegSplit() { return !!(client && client.auth && client.auth._startPasskeyRegistration && client.auth._verifyPasskeyRegistration); }

  function passkeyName() {
    const ua = String((navigator && navigator.userAgent) || "");
    const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
    if (/iPhone|iPad|iPod/.test(ua) || touchMac) return "Face ID";
    if (/Macintosh/.test(ua)) return "Touch ID";
    return "טביעת אצבע או נעילת מסך";
  }

  function passkeyErrorName(err) {
    const n = String((err && err.name) || "");
    return /^[A-Za-z]{1,40}$/.test(n) ? n : "";
  }

  function reportPasskeyError(step, err) {
    try {
      const a = /** @type {any} */ (window).HaimuniaAnalytics;
      if (!a || typeof a.recordClientError !== "function") return;
      const e = err instanceof Error ? err : Object.assign(new Error(String((err && err.message) || step)), { name: passkeyErrorName(err) || "Error" });
      a.recordClientError("rejection", e, { filename: new URL("src/community/passkey.js", location.href).href, message: step + ": " + passkeyErrorName(err) + " " + String((err && err.message) || "") });
    } catch (e) { /* the report never breaks the tap */ }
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
    for (const [id, snapshot] of kept) restoreFormValues(id, snapshot);
    if (!focusName) return;
    const form = /** @type {any} */ (document.getElementById(focusForm));
    const el = form && form.elements ? form.elements[focusName] : null;
    if (!el || typeof el.focus !== "function") return;
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    try { if (caret && caret[0] != null) el.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text field */ }
  }

  async function preparePasskeySignIn() {
    const p = passkeySignIn;
    if (!passkeyReady() || !passkeyAuthSplit() || p.loading || p.busy) return;
    if (p.prep && Date.now() - p.at < PASSKEY_PREP_MS) return;
    p.loading = true;
    const had = !!p.prep;
    try {
      const r = await withCaptcha((captchaToken) =>
        client.auth._startPasskeyAuthentication({ options: captchaToken ? { captchaToken } : {} }));
      p.prep = r && !r.error && r.data && r.data.options ? r.data : null;
      p.at = Date.now();
    } catch (e) { p.prep = null; }
    finally { p.loading = false; }
    if (!had && p.prep && passkeySignInScreenOpen()) passkeyRerender();
    else startConditionalPasskey();
  }

  function passkeyPrepStale(p) { return !p.prep || Date.now() - p.at >= PASSKEY_PREP_MS; }
  function refreshStalePasskey() {
    const p = passkeySignIn;
    if (!p.prep || p.busy || p.loading || !passkeyPrepStale(p) || !passkeySignInScreenOpen()) return;
    abortConditionalPasskey();
    preparePasskeySignIn();
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshStalePasskey(); });

  function passkeySignInScreenOpen() {
    return !!(document.getElementById("communityLogin") || document.getElementById("communityRecover"));
  }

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

  function abortConditionalPasskey() {
    const p = passkeySignIn;
    if (!p.cond) return false;
    try { p.cond.abort(); } catch (e) { /* already settled */ }
    p.cond = null;
    return true;
  }

  function doPasskeySignIn() {
    const p = passkeySignIn;
    if (p.busy) return;
    const prep = p.prep;
    if (!prep || !passkeyAuthSplit()) { p.error = passkeyErrorText(null); passkeyRerender(); return; }
    abortConditionalPasskey();
    if (passkeyPrepStale(p)) { p.prep = null; p.error = ""; passkeyRerender(); return; }
    let req;
    try { req = navigator.credentials.get({ publicKey: passkeyRequestOptions(prep.options) }); }
    catch (e) { reportPasskeyError("passkey-signin", e); p.error = passkeyErrorText(e); passkeyRerender(); return; }
    p.prep = null;
    p.busy = true; p.error = "";
    passkeyRerender();
    Promise.resolve(req).then((cred) => finishPasskeySignIn(cred, prep), (e) => {
      reportPasskeyError("passkey-signin", e);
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
      p.busy = false;
      markFreshSignIn();
      state.ui.gateView = "";
      passkeyRerender();
    } catch (e) {
      p.busy = false; p.error = passkeyErrorText(e); passkeyRerender();
      setTimeout(preparePasskeySignIn, 0);
    }
  }

  function passkeySignInHtml(where) {
    const p = passkeySignIn;
    if (!passkeyReady() || !passkeyAuthSplit()) return "";
    const err = p.error ? `<div class="u-mb-10 field-error" role="alert" data-passkey-error="1">${esc(p.error)}</div>` : "";
    if (p.busy) return `<div data-passkey-signin="busy" role="status" class="u-fw-700 u-m-4-0-12">נכנסים עם ${esc(passkeyName())}…</div>`;
    if (!p.prep) { if (!p.loading) setTimeout(preparePasskeySignIn, 0); return err; }
    if (!p.loading && passkeyPrepStale(p)) setTimeout(refreshStalePasskey, 0); // BL-139
    const label = (p.error ? "נסו שוב עם " : "כניסה עם ") + passkeyName();
    const or = where === "recover" ? "או עם קוד השחזור:" : "או עם שם משתמש וסיסמה:";
    return `${err}<button class="save-btn" type="button" data-community-action="passkey-signin" data-passkey-signin="ready">${esc(label)}</button>
      <div class="u-c-text-muted u-fs-13 u-m-12-0-8">${bidiText(or)}</div>`;
  }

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

  function passkeyEnrollErrorText(err) {
    const name = passkeyErrorName(err);
    const keep = " אפשר לנסות שוב, והסיסמה ממשיכה לעבוד.";
    if (name === "NotAllowedError" || name === "AbortError") return "ההפעלה של " + passkeyName() + " בוטלה או שהזמן עבר." + keep;
    if (name === "NotSupportedError") return "הטלפון הזה לא מאפשר כאן כניסה עם " + passkeyName() + ". הסיסמה ממשיכה לעבוד.";
    if (name === "SecurityError") return passkeyName() + " לא הופעל: פותחים את האפליקציה מהכתובת box-log.pages.dev." + keep;
    if (err && err.server) return "השרת לא אישר את " + passkeyName() + "." + keep;
    return passkeyName() + " לא הופעל." + keep;
  }

  async function loadPasskeyCount() {
    const g = passkeyEnroll;
    const auth = client && client.auth;
    if (g.count !== null || g.listing || !auth || typeof auth._listPasskeys !== "function" || !passkeyCanEnroll()) return;
    g.listing = true;
    let n = null;
    try {
      const r = await auth._listPasskeys();
      const list = r && !r.error ? (Array.isArray(r.data) ? r.data : r.data && Array.isArray(r.data.passkeys) ? r.data.passkeys : null) : null;
      n = list ? list.length : null;
    } catch (e) { n = null; }
    g.listing = false;
    if (n === null) return;
    g.count = n;
    if (n > 0 && document.getElementById("passkeyPanel")) passkeyRerender();
  }

  function passkeyLabel() {
    const n = String((state.profile && state.profile.display_name) || "").trim().slice(0, 40);
    return n ? n + " · " + brandName() : brandName();
  }

  function doPasskeyEnroll() {
    const g = passkeyEnroll;
    if (g.busy) return;
    const prep = g.prep;
    if (!prep || !passkeyFresh()) { g.error = passkeyName() + " לא הופעל. נסו שוב."; passkeyRerender(); return; }
    let req;
    try { req = navigator.credentials.create({ publicKey: passkeyCreationOptions(prep.options, passkeyLabel()) }); }
    catch (e) { g.prep = null; enrollFailed(e); return; }
    g.prep = null;
    g.busy = true; g.error = "";
    passkeyRerender();
    Promise.resolve(req).then((cred) => {
      if (!cred) throw Object.assign(new Error("no credential"), { name: "NotAllowedError" });
      return Promise.resolve(client.auth._verifyPasskeyRegistration({ challengeId: prep.challenge_id, credential: passkeyAttestationJSON(cred) }))
        .then((r) => { if (r && r.error) throw Object.assign(r.error, { server: true }); return r; });
    }).then(() => {
      g.busy = false; g.done = true; g.error = ""; g.count = Math.max(1, (g.count || 0) + 1);
      passkeyRerender();
    }, enrollFailed);
  }

  function enrollFailed(e) {
    const g = passkeyEnroll;
    g.busy = false;
    if (passkeyErrorName(e) === "InvalidStateError") {
      g.done = true; g.already = true; g.error = ""; g.count = Math.max(1, g.count || 0);
      passkeyRerender();
      return;
    }
    reportPasskeyError("passkey-enroll", e);
    g.error = passkeyEnrollErrorText(e);
    passkeyRerender();
    setTimeout(preparePasskeyEnroll, 0);
  }

  function passkeyEnrollButtonHtml(disabled, quiet) {
    const g = passkeyEnroll;
    if (!passkeyCanEnroll()) return "";
    if (g.done) return g.already
      ? `<div data-passkey-enrolled="already" role="status" class="u-fw-700 u-m-10-0">${esc(passkeyName())} כבר פעיל בטלפון הזה. במסך הכניסה נכנסים במבט.</div>`
      : `<div data-passkey-enrolled="1" role="status" class="u-fw-700 u-m-10-0">${esc(passkeyName())} הופעל. בפעם הבאה נכנסים במבט.</div>`;
    const err = g.error ? `<div class="u-m-8-0 field-error" role="alert" data-passkey-error="1">${esc(g.error)}</div>` : "";
    if (g.busy) return `<div role="status" class="u-fw-700 u-m-10-0">מפעילים את ${esc(passkeyName())}…</div>`;
    if (!passkeyFresh()) return err;
    if (!g.prep) { if (!g.loading) setTimeout(preparePasskeyEnroll, 0); return err; }
    const label = g.count ? "הפעלה גם בטלפון נוסף" : "הפעלת " + passkeyName();
    return `${err}<button class="chip-btn${quiet || g.count ? "" : " primary"}" type="button" data-community-action="passkey-enroll" data-passkey-enroll="ready"${disabled ? " disabled" : ""}>${esc(label)}</button>`;
  }

  function passkeyPanelHtml() {
    const g = passkeyEnroll;
    if (!passkeyCanEnroll()) return "";
    if (g.count === null && !g.listing && client && typeof client.auth._listPasskeys === "function") setTimeout(loadPasskeyCount, 0);
    const has = !!g.count && !g.done;
    const quiet = has || !!(state.ui.recovery && state.ui.recovery.has === false);
    const status = has ? `<div data-passkey-active="1" role="status" class="u-fw-700 u-mt-8">${esc(passkeyName())} כבר פעיל בחשבון. במסך הכניסה נכנסים במבט.</div>` : "";
    let body;
    if (g.done) body = passkeyEnrollButtonHtml(false, quiet);
    else if (passkeyFresh()) body = passkeyEnrollButtonHtml(false, quiet) || `<div class="u-c-text-muted u-fs-13 u-mt-8">מכינים…</div>`;
    else if (g.reauthOpen) body = `<form id="communityPasskeyReauth" class="u-mt-10">${field("communityPasskeyReauth", "password", "הסיסמה שלכם, לאישור", `<input class="text-input" name="password" type="password" dir="ltr" autocomplete="current-password" placeholder="סיסמה" required/>`)}<div class="u-mt-8 chip-row"><button class="chip-btn primary" type="submit"${g.busy ? " disabled" : ""}>המשך</button><button class="chip-btn" type="button" data-community-action="passkey-reauth-cancel">ביטול</button></div></form>`;
    else body = `<button class="u-mt-8 chip-btn${quiet ? "" : " primary"}" type="button" data-community-action="passkey-reauth-open">${esc(has ? "הפעלה גם בטלפון נוסף" : "הפעלת " + passkeyName())}</button>`;
    return `<div class="u-mt-18 ach-section" id="passkeyPanel">${sectionHead("var(--color-accent)", "כניסה עם " + passkeyName())}
      <div class="chart-card">
        <div class="u-fs-13_5 u-lh-1_7">${bidiText("נכנסים במבט, בלי סיסמה. זה עדיין ניסיוני: הסיסמה וקוד השחזור ממשיכים לעבוד תמיד." + (g.done || passkeyFresh() ? "" : " מפעילים רק אחרי כניסה טרייה, לכן מבקשים כאן את הסיסמה פעם אחת."))}</div>
        ${status}${body}
      </div></div>`;
  }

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

  function passkeyReset() {
    abortConditionalPasskey();
    passkeySignIn.prep = null; passkeySignIn.busy = false; passkeySignIn.error = "";
    passkeyEnroll.prep = null; passkeyEnroll.busy = false; passkeyEnroll.error = ""; passkeyEnroll.done = false;
    passkeyEnroll.freshAt = 0; passkeyEnroll.reauthOpen = false;
    passkeyEnroll.count = null; passkeyEnroll.already = false;
  }

  function passkeyRecoveryWays() {
    return "חוזרים לחשבון עם " + passkeyName() + ", עם קוד השחזור, ואם שניהם אבדו פותחים חשבון חדש עם קישור הזמנה: יומן האימונים נשאר בטלפון.";
  }
