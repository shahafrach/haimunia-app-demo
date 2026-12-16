// @ts-check
"use strict";
// ---- Circles: sheets, the post-save bar, and the click vocabulary ------------
//
// The dialogs a circle needs (create, owner settings, invite, the circles-for-
// this-workout picker, the medal picker), the small bar that confirms a
// workout was shared, and handleCirclesAction(): every data-community-action
// that starts with "c-" lands here, so cloud.js's big dispatcher gains one
// line instead of forty.
//
// One sheet is open at a time (state.circles.sheet) and it is one entry in
// cloud.js's CLOUD_DIALOGS, so the focus trap, Escape and backdrop-tap come
// from the machinery every other dialog already uses.
//
// Classic <script>, no IIFE, loaded before cloud.js.

  function sheetFrame(titleId, title, inner) {
    return `<div class="u-ai-flex-end u-p-0 modal-overlay open" role="dialog" aria-modal="true" aria-labelledby="${titleId}" data-cloud-dialog="circleSheet">
      <div class="u-r-20-20-0-0 u-overflow-auto u-w-100pct modal-sheet c4-sheet">
        <div class="c4-sheet__body">
          <div class="c4-sheet__head">
            <h2 id="${titleId}" class="u-mt-0 u-fw-800 u-fs-17 u-mb-0">${esc(title)}</h2>
            ${sheetCloseBtnHtml("c-sheet-close")}
          </div>
          ${inner}
        </div>
      </div>
    </div>`;
  }

  // BL-107b (S4 "create" sheet): the kind as a segmented choice (radios, so the form keeps one value),
  // the name, the emoji, and my weekly target as a stepper.
  function createSheetHtml() {
    const type = uiDraft("circleCreate.type", "friends");
    const target = Math.max(1, Math.min(21, Number(uiDraft("circleCreate.target", 3)) || 3));
    const opt = (value, title) => `<label class="c4-segopt"><input type="radio" name="type" value="${value}" data-draft="circleCreate.type"${type === value ? " checked" : ""}/><span>${esc(title)}</span></label>`;
    const hint = type === "couple"
      ? "שניים, שניכם בעלי המעגל. רואים את השבוע זה של זו, והאימונים מלאים. משקלים מוסתרים."
      : "עד 20 חברים, בלי דירוג. רואים מי התאמן, שיאים ואחוזים מהיעד.";
    return sheetFrame("circleCreateTitle", "יצירת מעגל", `<form id="circleCreate">
      <p class="c4-group-h" id="circleCreateTypeLabel">סוג המעגל</p>
      <div class="seg c4-typeseg" role="radiogroup" aria-labelledby="circleCreateTypeLabel">${opt("friends", "חברים")}${opt("couple", "זוג")}</div>
      <p class="c4-note">${esc(hint)}</p>
      ${(state.ui.fieldErrors.circleCreate || {}).type ? `<span class="field-error" role="alert">${esc(state.ui.fieldErrors.circleCreate.type)}</span>` : ""}
      ${field("circleCreate", "name", "שם המעגל", `<input class="text-input" name="name" dir="auto" maxlength="40" value="${esc(uiDraft("circleCreate.name", ""))}" data-draft="circleCreate.name" placeholder="למשל: שנינו, חבורת הבוקר" required/>`)}
      ${field("circleCreate", "emoji", "אימוג׳י", `<input class="text-input" name="emoji" dir="auto" maxlength="16" value="${esc(uiDraft("circleCreate.emoji", "🔥"))}" data-draft="circleCreate.emoji"/>`)}
      <div class="chip-row c4-emojis" role="group" aria-label="בחירת אימוג׳י">${EMOJI_CHOICES.map((e) => `<button type="button" class="chip-btn" data-community-action="c-emoji-pick" data-emoji="${esc(e)}" data-form="circleCreate" aria-label="${esc(e)}" aria-pressed="${uiDraft("circleCreate.emoji", "🔥") === e}">${e}</button>`).join("")}</div>
      <p class="c4-group-h" id="circleCreateTargetLabel">היעד השבועי שלי</p>
      <input type="hidden" name="target" value="${target}"/>
      <div class="c4-stepper" role="group" aria-labelledby="circleCreateTargetLabel">
        <button type="button" data-community-action="c-create-target" data-delta="1" aria-label="יותר אימונים בשבוע"${target >= 21 ? " disabled" : ""}>${C4_ICONS.plus}</button>
        <div class="c4-stepper__val" aria-live="polite"><span class="num">${target}</span><small>אימונים בשבוע</small></div>
        <button type="button" data-community-action="c-create-target" data-delta="-1" aria-label="פחות אימונים בשבוע"${target <= 1 ? " disabled" : ""}>${C4_ICONS.minus}</button></div>
      <p class="c4-note">לכל אחד, מול עצמו. אפשר לשנות אחר כך בגלגל השיניים.</p>
      <button class="primary-btn" type="submit"${state.circles.busy.create ? " disabled" : ""}>${state.circles.busy.create ? "יוצרים…" : "יצירת המעגל"}</button>
    </form>`);
  }

  function settingsSheetHtml(c) {
    const mode = uiDraft("circleSettings.mode", c.mode);
    const policy = uiDraft("circleSettings.invite_policy", c.invite_policy);
    const bench = uiDraft("circleSettings.benchmark_enabled", c.benchmark_enabled);
    return sheetFrame("circleSettingsTitle", "הגדרות המעגל", `<form id="circleSettings">
      ${field("circleSettings", "name", "שם המעגל", `<input class="text-input" name="name" dir="auto" maxlength="40" value="${esc(uiDraft("circleSettings.name", c.name))}" data-draft="circleSettings.name" required/>`)}
      ${field("circleSettings", "emoji", "אימוג'י", `<input class="text-input" name="emoji" dir="auto" maxlength="16" value="${esc(uiDraft("circleSettings.emoji", c.emoji))}" data-draft="circleSettings.emoji"/>`)}
      <div class="chip-row" role="group" aria-label="בחירת אימוג'י">${EMOJI_CHOICES.map((e) => `<button type="button" class="chip-btn" data-community-action="c-emoji-pick" data-emoji="${esc(e)}" data-form="circleSettings" aria-label="${esc(e)}">${e}</button>`).join("")}</div>
      ${field("circleSettings", "mode", "מצב", `<select class="text-input" name="mode" data-draft="circleSettings.mode"><option value="together"${mode === "together" ? " selected" : ""}>ביחד (בלי דירוג)</option><option value="weekly_competition"${mode === "weekly_competition" ? " selected" : ""}>תחרות שבועית (אחוז מהיעד האישי)</option></select>`)}
      <label class="u-jc-space-between u-gap-12 u-cursor-pointer u-mt-8 log-row"><span class="u-fs-13">בנצ'מרק של החודש</span><input type="checkbox" name="benchmark_enabled" data-draft="circleSettings.benchmark_enabled"${bench ? " checked" : ""} aria-label="בנצ'מרק של החודש"/></label>
      ${field("circleSettings", "invite_policy", "מי מזמין", `<select class="text-input" name="invite_policy" data-draft="circleSettings.invite_policy"><option value="owner"${policy === "owner" ? " selected" : ""}>רק בעלי המעגל</option><option value="any_member"${policy === "any_member" ? " selected" : ""}>כל חבר/ה במעגל</option></select>`)}
      ${field("circleSettings", "welcome_line", "שורת פתיחה (עד 200 תווים)", `<textarea class="text-input" name="welcome_line" maxlength="200" rows="2" data-draft="circleSettings.welcome_line">${esc(uiDraft("circleSettings.welcome_line", c.welcome_line))}</textarea>`)}
      <button class="u-mt-14 save-btn" type="submit"${state.circles.busy.settings ? " disabled" : ""}>${state.circles.busy.settings ? "שומרים…" : "שמירה"}</button>
    </form>`);
  }

  // ---- The gear sheet (BL-105, proto "pageCircleSettings"; BL-12b's invite) --------------------
  // Invite code and QR, my weekly target, the members, the owner's settings, leave. The invite
  // is made on a tap: a code and a short link (#j=CODE, 202612080001), shown once, as large type
  // and as a QR of the link. Closing the sheet forgets them.
  // BL-124: vendor/qrcode.js (57 KB) is not loaded at boot. It comes on demand, the first time an
  // invite section is drawn, and stays in sw.js OPTIONAL_ASSETS so it works offline. A QR asked for
  // before it arrives is a hidden placeholder, swapped for the SVG once the script loads.
  let qrLibPromise = null;
  function loadQrLib() {
    if (typeof (/** @type {any} */ (window).qrcode) === "function") return Promise.resolve();
    if (qrLibPromise) return qrLibPromise;
    qrLibPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "./vendor/qrcode.js";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { qrLibPromise = null; s.remove(); reject(new Error("qrcode.js failed to load")); };
      document.head.appendChild(s);
    });
    qrLibPromise.then(() => {
      // Built with DOM calls, not markup: the community layer keeps no innerHTML/outerHTML sink.
      for (const el of document.querySelectorAll("[data-qr-pending]")) {
        const qr = c4QrParts(el.getAttribute("data-qr-text") || "");
        if (!qr) { el.remove(); continue; }
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        for (const [k, v] of Object.entries({ class: "c4-qr", viewBox: `0 0 ${qr.size} ${qr.size}`, role: "img", "aria-label": "קוד QR להצטרפות למעגל", "shape-rendering": "crispEdges", "data-invite-qr": "1" })) svg.setAttribute(k, v);
        const bg = document.createElementNS(NS, "rect");
        bg.setAttribute("class", "c4-qr__bg"); bg.setAttribute("width", String(qr.size)); bg.setAttribute("height", String(qr.size));
        const ink = document.createElementNS(NS, "path");
        ink.setAttribute("class", "c4-qr__ink"); ink.setAttribute("d", qr.d);
        svg.append(bg, ink);
        el.replaceWith(svg);
      }
    }, () => {});
    return qrLibPromise;
  }
  function c4QrSvg(text) {
    // vendor/qrcode.js's top-level `var qrcode` is window.qrcode; without it, no QR (the code and link stay).
    const make = /** @type {any} */ (window).qrcode;
    if (!text) return "";
    if (typeof make !== "function") {
      loadQrLib().catch(() => {});
      return `<span data-qr-pending="1" data-qr-text="${esc(text)}" hidden></span>`;
    }
    const qr = c4QrParts(text);
    if (!qr) return "";
    return `<svg class="c4-qr" viewBox="0 0 ${qr.size} ${qr.size}" role="img" aria-label="קוד QR להצטרפות למעגל" shape-rendering="crispEdges" data-invite-qr="1"><rect class="c4-qr__bg" width="${qr.size}" height="${qr.size}"/><path class="c4-qr__ink" d="${qr.d}"/></svg>`;
  }
  // The QR's size (modules plus a 3-module quiet zone on each side) and its path, or null.
  function c4QrParts(text) {
    const make = /** @type {any} */ (window).qrcode;
    if (typeof make !== "function" || !text) return null;
    let qr;
    try { qr = make(0, "M"); qr.addData(text); qr.make(); } catch (e) { return null; }
    const n = qr.getModuleCount(), q = 3;
    let d = "";
    for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) d += `M${col + q} ${r + q}h1v1h-1z`;
    return { size: n + 2 * q, d };
  }
  function inviteSectionHtml(c, sheet) {
    if (!canInvite(c)) return "";
    loadQrLib().catch(() => {});
    const err = sheet.error ? `<div class="u-m-0-0-10 field-error" role="alert">${esc(sheet.error)}</div>` : "";
    if (!sheet.link && state.circles.busy.invite) {
      return `<div class="card c4-invite-card" data-invite-ready="0" aria-busy="true"><p class="c4-eyebrow">קוד הזמנה</p><p class="c4-code c4-code--wait" aria-hidden="true">····-····</p><p class="c4-note">מכינים קוד…</p></div>`;
    }
    if (!sheet.link) {
      return `<div class="card c4-invite-card" data-invite-ready="0">${err}<p class="c4-eyebrow">הזמנה למעגל</p>
        <p class="c4-invite__text">${bidiText("קוד וקישור לשבוע, למי שתרצו להזמין. הם מוצגים רק עכשיו.")}</p>
        <form id="circleInvite"><details class="c4-more"><summary>כמה אנשים יכולים להצטרף</summary>${field("circleInvite", "max_uses", "מספר בין 1 ל-20 (אופציונלי)", `<input class="text-input" name="max_uses" inputmode="numeric" dir="ltr" maxlength="2" placeholder="${c.type === "couple" ? "1" : "5"}" value="${esc(uiDraft("circleInvite.max_uses", ""))}" data-draft="circleInvite.max_uses"/>`)}</details>
        <button class="primary-btn" type="submit"${state.circles.busy.invite ? " disabled" : ""}>${C4_ICONS.qr}${state.circles.busy.invite ? "יוצרים…" : "יצירת קוד הזמנה"}</button></form></div>`;
    }
    // BL-116: "שליחת הזמנה" is the one primary action, the phone's share sheet (shareInvite falls back
    // to the copy where there is none); the copy is the quiet second. No raw link field: the code and
    // the QR are what a person types or scans.
    return `<div class="card c4-invite-card" data-invite-ready="1" data-invite-link="${esc(sheet.link)}">${err}<p class="c4-eyebrow">קוד הזמנה</p>
      ${sheet.code ? `<p class="c4-code" dir="ltr" data-invite-code="1">${esc(CirclesCore.formatJoinCode(sheet.code))}</p>` : ""}${c4QrSvg(sheet.link)}
      <button class="primary-btn" data-community-action="c-invite-share">${C4_ICONS.share}שליחת הזמנה</button>
      <button class="c4-secondary" data-community-action="c-invite-copy">${sheet.copied ? "הועתק" : "העתקת הקישור"}</button>
      <p class="c4-note">${bidiText("תקף שבוע. בטלפון אחר מקלידים את הקוד במסך ההצטרפות. שלחו רק למי שרוצים להזמין.")}</p>
      <form id="circleInvite" class="c4-newcode"><details class="c4-more c4-more--row"><summary><span class="c4-row__main"><b>קוד חדש, או הגבלת מספר המצטרפים</b></span>${C4_ICONS.chev}</summary>${field("circleInvite", "max_uses", "כמה אנשים יכולים להצטרף (1 עד 20, אופציונלי)", `<input class="text-input" name="max_uses" inputmode="numeric" dir="ltr" maxlength="2" placeholder="${c.type === "couple" ? "1" : "5"}" value="${esc(uiDraft("circleInvite.max_uses", ""))}" data-draft="circleInvite.max_uses"/>`)}
        <button class="c4-secondary" type="submit"${state.circles.busy.invite ? " disabled" : ""}>${state.circles.busy.invite ? "יוצרים…" : "יצירת קוד חדש"}</button></details></form></div>`;
  }
  function gearSheetHtml(c, sheet) {
    const target = c4MyTarget(c);
    // BL-116: an unset target shows "—", not the default it would start from.
    const set = c4TargetIsSet(c);
    const met = c4WeeksMetEver(target);
    const owner = circleIsOwner(c);
    const body = `${inviteSectionHtml(c, sheet)}
      <p class="c4-group-h" id="c4TargetLabel">יעד שבועי</p>
      <div class="c4-stepper" role="group" aria-labelledby="c4TargetLabel">
        <button type="button" data-community-action="c-target-step" data-id="${esc(c.id)}" data-delta="1" aria-label="יותר אימונים בשבוע"${target >= 21 ? " disabled" : ""}>${C4_ICONS.plus}</button>
        <div class="c4-stepper__val" aria-live="polite"><span class="num" data-target-value="1">${set ? target : "—"}</span><small>${set ? "אימונים בשבוע" : "עוד לא נקבע"}</small></div>
        <button type="button" data-community-action="c-target-step" data-id="${esc(c.id)}" data-delta="-1" aria-label="פחות אימונים בשבוע"${target <= 1 ? " disabled" : ""}>${C4_ICONS.minus}</button></div>
      <p class="c4-note">${bidiText(`לכל אחד, מול עצמו. שבוע שלא הושג לא מוחק כלום: ${met === 0 ? "כל שבוע שיושג יישמר" : met === 1 ? "השבוע שהושג נשמר" : met + " השבועות שהושגו נשמרים"}.`)}</p>
      <p class="c4-group-h">חברים</p>${membersSectionHtml(c)}
      ${owner ? `<button class="c4-row c4-row--btn" data-community-action="c-settings-open" data-id="${esc(c.id)}"><span class="c4-row__main"><b>שם, אימוג׳י ואתגר החודש</b><span>מי מזמין, שורת פתיחה, מצב המעגל</span></span>${C4_ICONS.chev}</button>` : ""}
      <button class="c4-danger" data-community-action="c-leave-ask" data-id="${esc(c.id)}">${C4_ICONS.door}יציאה מהמעגל</button>`;
    return sheetFrame("circleGearTitle", "הגדרות המעגל", body);
  }
  // The switcher: my circles, one shown at a time (the last one is remembered), new and join.
  function switchSheetHtml() {
    const cur = currentCircle();
    const rows = state.circles.list.map((c) => {
      const roster = state.circles.members[c.id];
      const n = Array.isArray(roster) ? roster.length : 0;
      const on = cur && c.id === cur.id;
      return `<button class="c4-row c4-row--btn" data-community-action="c-pick" data-id="${esc(c.id)}" aria-current="${on ? "true" : "false"}" aria-pressed="${on ? "true" : "false"}"><span class="av av--lg" aria-hidden="true">${esc(c.emoji || "🙂")}</span><span class="c4-row__main"><b><bdi>${esc(c.name)}</bdi></b><span>${esc(c.type === "couple" ? "מעגל זוגי" : "מעגל חברים")}${n === 1 ? " · רק אני כאן" : n ? ` · ${n} חברים` : ""}</span></span>${on ? `<span class="c4-tag">מוצג</span>` : C4_ICONS.chev}</button>`;
    }).join("");
    return sheetFrame("circleSwitchTitle", "המעגלים שלי", `<div class="c4-rows">${rows}</div>
      <p class="c4-note">${bidiText("מוצג מעגל אחד בכל פעם, והאפליקציה זוכרת את האחרון. כל אימון יכול להופיע בכמה מעגלים.")}</p>
      <div class="c4-btns"><button class="c4-secondary" data-community-action="c-create-open">${C4_ICONS.plus}יצירת מעגל</button><button class="c4-secondary" data-community-action="c-join-open">${C4_ICONS.qr}הצטרפות בקוד</button></div>`);
  }

  function founderSheetHtml(sheet) {
    // BL-116: the same order as the invite: "שליחת הקישור" (the share sheet, the copy where there is
    // none) first, the copy second. The link field stays: a founder link has no code to type instead.
    const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
    const intro = `<div class="u-c-text-muted u-fs-13 u-lh-1_6 u-mb-10">${bidiText(FOUNDER_EXPLAIN_TEXT)}</div>`;
    const err = sheet.error ? `<div class="u-mb-10 field-error" role="alert" data-founder-error="1">${esc(sheet.error)}</div>` : "";
    const body = sheet.link
      ? `<div data-founder-ready="1">
          <label class="field"><span class="field-label">הקישור לחבר/ה</span><input class="text-input" id="founderLink" dir="ltr" readonly value="${esc(sheet.link)}" data-select-on-focus/></label>
          <div class="u-m-6-0-10 footer-note">${esc("הקישור מוצג רק עכשיו, תקף 7 ימים ופועל פעם אחת.")}</div>
          ${canShare ? `<button class="primary-btn" data-community-action="c-founder-share">${C4_ICONS.share}שליחת הקישור</button>` : ""}
          <button class="${canShare ? "c4-secondary" : "primary-btn"}" data-community-action="c-founder-copy">${sheet.copied ? "הועתק" : "העתקת הקישור"}</button>
        </div>`
      : `<button class="save-btn" data-community-action="c-founder-create"${state.circles.busy.founder ? " disabled" : ""}>${state.circles.busy.founder ? "יוצרים…" : "יצירת קישור"}</button>`;
    return sheetFrame("circleFounderTitle", "קישור לחבר שרוצה מעגל משלו", intro + err + body);
  }

  // BL-31: "משהו להוסיף?", one optional line on the day's post. The counter shows near the limit only.
  const SHARE_LINE_WARN = 110;
  function shareLineCountText(n) { return n >= SHARE_LINE_WARN ? `${n}/${window.communityShareLineMax || 140}` : ""; }
  function shareLineFieldHtml(sheet) {
    const max = window.communityShareLineMax || 140;
    const n = String(sheet.body || "").length;
    return `<label class="u-mt-14 field share-line"><span class="field-label">משהו להוסיף? (לא חובה)</span>
      <textarea class="text-input" data-share-line maxlength="${max}" rows="2" dir="auto" aria-describedby="shareLineCount">${esc(sheet.body || "")}</textarea>
      <span class="share-line__count" id="shareLineCount" aria-live="polite" data-share-line-count>${shareLineCountText(n)}</span></label>`;
  }
  function shareSheetHtml(sheet) {
    const day = sheet.day;
    const list = sheet.loading || !sheet.picked
      ? `<div class="empty" aria-busy="true">טוען…</div>`
      : circlePickListHtml(sheet.picked, "data-share-pick", (c) => {
        const d = CirclesCore.effectiveDefaults(c);
        return d.show_weights ? "עם משקלים" : "בלי משקלים מוחלטים";
      });
    return sheetFrame("circleShareTitle", "לאילו מעגלים האימון הזה?", `<div class="u-c-text-muted u-fs-13 u-lh-1_6">${bidiText("האימון של " + shortHebDate(day) + ". מעגל שמבטלים בו נמחק ממנו הפוסט של האימון הזה, ושום דבר אחר לא משתנה. מעגל שמסמנים מקבל את כל האימון של היום, גם אם הוסר ממנו קודם.")}</div>
      ${list}
      ${sheet.loading ? "" : shareLineFieldHtml(sheet)}
      ${sheet.error ? `<div class="u-mt-8 field-error" role="alert">${esc(sheet.error)}</div>` : ""}
      <button class="u-mt-14 save-btn" data-community-action="c-share-apply"${sheet.saving || sheet.loading ? " disabled" : ""}>${sheet.saving ? "שומרים…" : "שמירה"}</button>`);
  }

  function medalSheetHtml(sheet) {
    return sheetFrame("circleMedalTitle", "שיתוף מדליה", `<div class="u-fs-14 u-lh-1_6">${bidiText(sheet.body)}</div>
      ${circlePickListHtml(sheet.picked, "data-medal-circle")}
      ${sheet.error ? `<div class="u-mt-8 field-error" role="alert">${esc(sheet.error)}</div>` : ""}
      <button class="u-mt-14 save-btn" data-community-action="c-medal-send"${sheet.saving ? " disabled" : ""}>${sheet.saving ? "משתפים…" : "שיתוף"}</button>`);
  }

  function joinSheetHtml() {
    const j = state.circles.join;
    return sheetFrame("circleJoinTitle", "הצטרפות למעגל", `<div class="u-c-text-muted u-fs-0_9375rem u-lh-1_6 u-mb-10">${bidiText("הקלידו את הקוד שקיבלתם, או הדביקו את הקישור. אפשר להיות עד 10 מעגלים.")}</div>
      ${j.error ? `<div class="u-mb-10 field-error" role="alert" data-join-error="1">${esc(j.error)}</div>` : ""}
      ${j.error && j.token && !j.busy ? `<button class="u-mb-12 save-btn" data-community-action="c-join-retry">נסו שוב</button>` : ""}
      <form id="circleJoin">${field("circleJoin", "link", "קוד או קישור הזמנה", `<input class="text-input" name="link" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345" value="${esc(j.draft || "")}" data-circle-join-draft required/>`)}<button class="u-mt-12 save-btn" type="submit"${j.busy ? " disabled" : ""}>${j.busy ? "מצטרפים…" : "הצטרפות"}</button></form>`);
  }

  function renderCircleSheet() {
    const sheet = state.circles.sheet;
    if (!sheet) return "";
    const c = circleById(sheet.clubId);
    if (sheet.kind === "create") return createSheetHtml();
    if (sheet.kind === "join") return joinSheetHtml();
    if (sheet.kind === "settings" && c) return settingsSheetHtml(c);
    if ((sheet.kind === "gear" || sheet.kind === "invite") && c) return gearSheetHtml(c, sheet);
    if (sheet.kind === "switch") return switchSheetHtml();
    if (sheet.kind === "founder") return founderSheetHtml(sheet);
    if (sheet.kind === "share") return shareSheetHtml(sheet);
    if (sheet.kind === "medal") return medalSheetHtml(sheet);
    return "";
  }

  // ---- The bar after a save ----------------------------------------------------------
  function renderCircleShareBar() {
    const b = state.circles.shareBar;
    if (!b) return "";
    const where = b.names.length === 1 ? "ב" + b.names[0] : "ב-" + b.names.length + " מעגלים";
    const text = b.queued ? "האימון יישלח " + where + " כשהחיבור יחזור" : "האימון שותף " + where;
    return `<div role="status" aria-live="polite" data-share-bar="1" data-dock="1" class="u-position-fixed u-inset-inline-0 u-bottom-calc-bottom-nav-reserve-n-108 u-d-flex u-jc-center u-p-0-16 u-z-index-60">
      <div class="u-maxw-448 u-w-100pct u-bg-surface u-bd-1-solid-accent u-r-14 u-p-10-14 u-sh-card-shadow u-d-flex u-ai-center u-gap-10 u-fwr-wrap">
        <span class="u-fs-13 u-fw-700 u-flex-1-1-auto u-minw-0">${bidiText(text)}</span>
        <button class="chip-btn" data-community-action="c-share-bar-change" data-day="${esc(b.day)}">שינוי</button>
        <button class="u-c-text-muted icon-btn" data-community-action="c-share-bar-close" aria-label="סגירה"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </div></div>`;
  }

  // The share control Calendar and Progress draw beside a result: one icon, one
  // sheet, the circles for that day. (Replaces the per-record "publish" menu.)
  window.renderShareControl = function (type, id) {
    if (!window.isCommunitySignedIn || !window.isCommunitySignedIn() || !state.circles.list.length) return "";
    const item = typeof window.communityDayItemFor === "function" ? window.communityDayItemFor(type, id) : null;
    if (!item) return "";
    return `<button data-community-action="c-share-open" data-day="${esc(item.day)}" aria-label="לאילו מעגלים האימון הזה" class="u-c-text-muted u-p-4 u-lh-0">${SHARE_ICONS.club}</button>`;
  };

  function openMedalShareSheet(body) {
    state.circles.sheet = { kind: "medal", body: body, picked: state.circles.list.map((c) => c.id), saving: false, error: "" };
    rerender();
  }
  async function sendMedal() {
    const s = state.circles.sheet;
    if (!s || s.kind !== "medal" || s.saving) return;
    if (!s.picked.length) { s.error = "בחרו לפחות מעגל אחד"; return rerender(); }
    s.saving = true;
    s.error = "";
    rerender();
    const res = await postTextToCircles(s.picked.slice(), s.body);
    s.saving = false;
    if (res.failed && !res.sent && !res.queued) { s.error = failText("השיתוף נכשל, אפשר לנסות שוב", res.error); return rerender(); }
    state.circles.sheet = null;
    track(A.ACHIEVEMENT_SHARED, { member_achievement_id: null, code: null, source: "app_share_button" });
    for (const id of s.picked) delete state.circles.feed[id];
    setMessage(res.queued && !res.sent ? "המדליה תישלח למעגלים כשהחיבור יחזור" : "המדליה שותפה");
  }

  // ---- The click vocabulary -----------------------------------------------------------
  function openCircleSheetFor(kind, clubId) {
    const prefix = { create: "circleCreate.", settings: "circleSettings.", invite: "circleInvite.", gear: "circleInvite." }[kind];
    if (prefix) for (const k of Object.keys(state.circles.drafts)) if (k.indexOf(prefix) === 0) delete state.circles.drafts[k];
    setFieldErrors(kind === "create" ? "circleCreate" : kind === "settings" ? "circleSettings" : "circleInvite", {});
    state.circles.sheet = { kind: kind, clubId: clubId || "", link: "", copied: false, error: "" };
    if (kind === "gear" || kind === "invite") prepareGearInvite(state.circles.sheet);
    rerender();
  }
  function goToTab(name) {
    if (typeof window.switchAppTab === "function") window.switchAppTab(name);
    else rerender();
  }
  function handleCirclesAction(action, el) {
    const id = el.dataset.id;
    if (action.indexOf("c-next-") === 0) return handleNextUpAction(action, el);
    switch (action) {
      case "c-sheet-close": closeSheet(); return true;
      case "c-open-me": goToTab("me"); return true;
      case "c-open-circle": setCurrentCircle(id); state.circles.section = "feed"; goToTab("community"); ensureSectionLoaded(id); return true;
      case "c-pick": setCurrentCircle(id); state.circles.section = "feed"; state.circles.sheet = null; ensureSectionLoaded(id, { freshMembers: true }); rerender(); return true;
      case "c-switch-open": state.circles.sheet = { kind: "switch" }; rerender(); return true;
      case "c-gear-open": openCircleSheetFor("gear", id); return true;
      case "c-create-target": {
        const cur = Math.max(1, Math.min(21, Number(uiDraft("circleCreate.target", 3)) || 3));
        state.circles.drafts["circleCreate.target"] = Math.max(1, Math.min(21, cur + (Number(el.dataset.delta) || 0)));
        rerender();
        return true;
      }
      case "c-target-step": {
        const c = circleById(id);
        if (!c) return true;
        // Unset, the first tap either way sets the default the stepper started from (BL-116).
        const n = c4TargetIsSet(c) ? Math.max(1, Math.min(21, c4MyTarget(c) + (Number(el.dataset.delta) || 0))) : c4MyTarget(c);
        if (n !== c4MyTarget(c) || !c4TargetIsSet(c)) saveWeeklyTarget(c.id, n);
        return true;
      }
      case "c-section": setSection(el.dataset.section); return true;
      case "c-create-open":
        // BL-121: anyone signed up may create a circle. Not signed up yet: sign up first (no invite
        // step), then straight to the create sheet (renderFirstCircle opens it once).
        {
          const signedUp = !!(state.user && !state.user.is_anonymous);
          const ready = (state.user && inCircles()) || (signedUp && state.profile && String(state.profile.display_name || "").trim() && state.profile.recovery_verified_at);
          if (!ready) {
            state.circles.createIntent = true;
            if (!signedUp) startSignup();
            goToTab("community");
            return true;
          }
        }
        openCircleSheetFor("create"); return true;
      case "c-join-open": state.circles.join.error = ""; state.circles.sheet = { kind: "join" }; rerender(); return true;
      case "c-settings-open": openCircleSheetFor("settings", id); return true;
      case "c-invite-open": openCircleSheetFor("gear", id); return true;
      case "c-founder-open": openFounderSheet(); return true;
      case "c-founder-create": createFounderLink(); return true;
      case "c-founder-share": shareFounderLink(); return true;
      case "c-founder-copy": copyFounderLink(); return true;
      case "c-invite-share": shareInvite(el.dataset.scope === "screen" ? screenInviteFor(circleById(id)) : null); return true;
      case "c-invite-copy": copyInvite(el.dataset.scope === "screen" ? screenInviteFor(circleById(id)) : null); return true;
      case "c-screen-invite": { const h = screenInviteFor(circleById(id)); if (h) createInvite(null, h); return true; }
      case "c-leave-ask": {
        const c = circleById(id);
        if (!c) return true;
        state.circles.sheet = null;
        const count = circleMemberCount(id);
        const last = count === 1;
        askConfirm({
          title: "עזיבת המעגל",
          message: "אם תעזבו את \"" + c.name + "\", כל הפוסטים שלכם בו יימחקו: אימונים, שיאים, מדליות והתגובות שלכם. היומן הפרטי נשאר במכשיר."
            + (last ? " אתם החבר/ה האחרון/ה, אז המעגל יימחק."
              : circleIsOwner(c) && c.type !== "couple" ? " אתם הבעלים, והבעלות תעבור לחבר/ה הוותיק/ה ביותר." : ""),
          confirmLabel: "עזיבה ומחיקת הפוסטים", destructive: true, action: "leave-circle", payload: { clubId: id },
        });
        return true;
      }
      case "c-remove-ask":
        state.circles.sheet = null;
        askConfirm({
          title: "הסרת חבר/ה", message: "להסיר את {subject} מהמעגל? הפוסטים שלו/ה במעגל יימחקו.", subject: el.dataset.name || "",
          confirmLabel: "הסרה", destructive: true, action: "remove-member", payload: { clubId: id, userId: el.dataset.user },
        });
        return true;
      case "c-feed-more": loadFeed(state.circles.currentId, true); return true;
      case "c-feed-retry": loadFeed(state.circles.currentId, false); return true;
      case "c-week-day": c4ToggleDay(Number(el.dataset.i)); return true;
      case "c-week-retry": { const c = currentCircle(); if (c) { delete state.circles.week[c.id]; loadWeek(c.id); } return true; }
      case "c-bench-retry": { const c = currentCircle(); if (c) { delete state.circles.benchmark[c.id]; loadBenchmark(c.id); } return true; }
      case "c-bench-pick": pickBenchmark(state.circles.currentId, id || null); return true;
      case "c-tag-confirm": confirmTag(id); return true;
      case "c-tag-decline": declineTag(id); return true;
      case "c-pause": savePause(Number(el.dataset.days) || 0); return true;
      case "c-share-open": openShareSheet(el.dataset.day); return true;
      case "c-share-bar-change": openShareSheet(el.dataset.day); return true;
      case "c-share-bar-close": dismissShareBar(); return true;
      case "c-share-apply": applySharePick(); return true;
      case "c-medal-send": sendMedal(); return true;
      case "c-emoji-pick": {
        state.circles.drafts[el.dataset.form + ".emoji"] = el.dataset.emoji;
        rerender();
        return true;
      }
      case "react": reactToPost(id, el.dataset.kind); return true;
      // BL-03: the link was kept after a lost connection; one tap sends it again.
      case "c-join-retry": if (state.circles.join.token) joinCircleWithToken(state.circles.join.token); return true;
      default: return false;
    }
  }

  // ---- Forms and inputs ------------------------------------------------------------------
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!form || !form.id) return;
    if (form.id === "circleJoin") { event.preventDefault(); joinFromForm(form); }
    else if (form.id === "circleCreate") { event.preventDefault(); createCircle(form); }
    else if (form.id === "circleSettings") { event.preventDefault(); saveCircleSettings(form); }
    else if (form.id === "circleInvite") { event.preventDefault(); createInvite(form); }
    else if (form.id === "circleBenchmark") { event.preventDefault(); logBenchmark(form); }
  });
  // Me's "עריכה" card (BL-106) stays open across re-renders: <details> keeps no state of its own
  // once the page is rebuilt, so its open state lives in state.ui. toggle does not bubble: capture.
  document.addEventListener("toggle", (e) => {
    const t = e.target;
    if (t && t.dataset && t.dataset.meEdit) state.ui.meEditOpen = t.open;
  }, true);
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.draft) state.circles.drafts[t.dataset.draft] = t.type === "checkbox" ? t.checked : t.value;
    if ("circleJoinDraft" in t.dataset) state.circles.join.draft = t.value;
    if ("shareLine" in t.dataset && state.circles.sheet && state.circles.sheet.kind === "share") {
      state.circles.sheet.body = t.value;
      const count = document.querySelector("[data-share-line-count]");
      if (count) count.textContent = shareLineCountText(t.value.length);
    }
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.draft) {
      state.circles.drafts[t.dataset.draft] = t.type === "checkbox" ? t.checked : t.value;
      // Radios re-render so the chosen segment reads as chosen.
      if (t.type === "radio") rerender();
    }
    if ("shareSetting" in t.dataset) setShareSetting(t.dataset.circle, t.dataset.shareSetting, t.checked);
    else if ("weeklyTarget" in t.dataset) { if (t.value) saveWeeklyTarget(t.dataset.circle, t.value); }
    else if ("shareProfile" in t.dataset) { /* reserved */ }
    else if ("prCircle" in t.dataset) togglePrCircle(t.dataset.prCircle);
    else if ("achCircle" in t.dataset) {
      const a = state.achievements.unlock;
      if (a) { const at = a.picked.indexOf(t.dataset.achCircle); if (at >= 0) a.picked.splice(at, 1); else a.picked.push(t.dataset.achCircle); a.error = ""; rerender(); }
    }
    else if ("sharePick" in t.dataset) toggleSharePick(t.dataset.sharePick);
    else if ("medalCircle" in t.dataset) {
      const s = state.circles.sheet;
      if (s && s.kind === "medal") { const at = s.picked.indexOf(t.dataset.medalCircle); if (at >= 0) s.picked.splice(at, 1); else s.picked.push(t.dataset.medalCircle); s.error = ""; rerender(); }
    }
  });

// F-008 (2026-11-15): the read-only link fields select their text on focus. This was an inline
// onfocus handler calling this.select(), which script-src 'self' (no 'unsafe-inline') already blocked;
// one delegated listener does it without inline script.
document.addEventListener("focusin", (e) => {
  const t = e.target;
  if (t && t.matches && t.matches("input[data-select-on-focus]")) { try { t.select(); } catch (err) { /* nothing to select */ } }
});
