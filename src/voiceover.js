// @ts-check
// BL-144: the VoiceOver layer. Loaded after the first paint by theme-init.js; it adds no markup a sighted member
// sees and changes no behaviour of the owners of the sheets and toasts. It only fills three gaps a blind member
// meets on an iPhone (scripts/browser-check/voiceover.mjs checks each; docs/ops/VOICEOVER.md is the manual pass):
//  1. One polite live region (#blAnnounce) that is on the page before anything is said. VoiceOver on iOS often
//     skips a live region that arrives already holding its text, and that is how the app paints its toasts
//     (#appToastBar), the record band and the save notes: a render writes a new role="status" node. So each new
//     status node's text is said here once (by its place, so a redraw with the same words says nothing), and the
//     node itself is set to aria-live="off" so a reader that does hear inserted regions does not say it twice.
//  2. An undo is heard: its own new toast is said, or, if it paints none, בוטל (a toast that only goes says nothing).
//  3. Focus moves into a sheet when it opens, onto its heading, and back to the control that opened it when it
//     closes, for every sheet whose owner did not already do it (the owner always goes first; this only acts
//     when, a moment later, focus is still outside the open sheet, or was dropped on the page when it closed).
(function () {
  if (window.BLAnnounce) return;
  const SHEETS = ".modal-overlay:not(.sheet-ghost), .date-sheet-overlay:not(.sheet-ghost)";
  const LIVE = '[role="status"], [aria-live="polite"]';

  // ---- 1. the announcer ----------------------------------------------------------------------------------
  const region = document.createElement("div");
  region.id = "blAnnounce";
  region.className = "sr-only";
  region.setAttribute("role", "status");
  region.setAttribute("aria-live", "polite");
  region.setAttribute("aria-atomic", "true");
  document.body.appendChild(region);
  let lastSaid = "", lastAt = 0, timer = 0;
  /** @type {string[]} what arrives in one beat is said as one message, in order */
  let batch = [];
  /** Says text once, politely. The same words within a second are one announcement. @param {string} text */
  function announce(text) {
    const t = String(text || "").replace(/[\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
    if (!t) return;
    const now = Date.now();
    if ((t === lastSaid && now - lastAt < 1000) || batch.indexOf(t) >= 0) return;
    lastSaid = t; lastAt = now;
    batch.push(t);
    if (timer) return;
    region.textContent = "";
    // A beat between clearing and writing, so the same words twice in a row are still a change.
    timer = window.setTimeout(() => { region.textContent = batch.join(". "); batch = []; timer = 0; }, 80);
  }
  /** @type {Map<string, string>} a status node's place -> the words last said from it */
  const slots = new Map();
  /** @param {Element} el */
  function slotOf(el) {
    if (el.id) return "#" + el.id;
    const data = [...el.attributes].find((a) => a.name.startsWith("data-"));
    return (data ? data.name : el.className.toString()) || el.tagName;
  }
  /** @param {Element} el */
  const silent = (el) => !!el.closest('[aria-hidden="true"], [hidden], [inert]') || el.getClientRects().length === 0;
  /** @param {Element} el */
  function mirror(el) {
    if (el === region || el.id === "loading" || region.contains(el)) return;
    el.setAttribute("data-vo-mirror", "");
    if (el.getAttribute("role") !== "alert") el.setAttribute("aria-live", "off");
    say(el);
  }
  /** @type {Map<string, number>} a place -> its pending announcement */
  const pending = new Map();
  /** @type {Map<string, string>} a place -> the words waiting to be said */
  const pendingVal = new Map();
  /** The words of a status node, without its buttons (a toast's "בטלו" is a control, not news). A record's toast
   *  text is itself a button (a tap opens the record, N4): its words are the news. @param {Element} el */
  function wordsOf(el) {
    const copy = /** @type {Element} */ (el.cloneNode(true));
    copy.querySelectorAll("button:not(.toast-card__text), [aria-hidden='true']").forEach((b) => b.remove());
    return (copy.textContent || "").replace(/\s+/g, " ").trim();
  }
  /** Says a status node once its words have held still (a counting number says only where it lands). Its
   *  aria-label, when it has one, is what it says: that is the finished sentence, ready before the count ends.
   *  @param {Element} el */
  function say(el) {
    const key = slotOf(el);
    const text = ((el.getAttribute("aria-label") || "").trim() || wordsOf(el));
    const value = text + "|" + (/** @type {HTMLElement} */ (el).dataset.toastN || "");
    if (pendingVal.get(key) === value) return;
    pendingVal.set(key, value);
    clearTimeout(pending.get(key));
    pending.set(key, window.setTimeout(() => {
      pending.delete(key); pendingVal.delete(key);
      // A render that redrew the node with the same words (Home's in-card toast) left the new one waiting on
      // this timer: say it from the node now in its place.
      const now = el.isConnected ? el : key[0] === "#" ? document.getElementById(key.slice(1)) : null;
      if (!now || silent(now) || !text || slots.get(key) === value) return;
      slots.set(key, value);
      announce(text);
    }, 350));
  }

  // ---- 3. sheets: focus in, focus back ----------------------------------------------------------------------
  /** @type {{ overlay: Element, opener: HTMLElement | null, key: string }[]} */
  const stack = [];
  /** @type {HTMLElement | null} */
  let lastTouched = null;
  document.addEventListener("pointerdown", (e) => { const t = /** @type {Element} */ (e.target); lastTouched = t && t.closest ? /** @type {HTMLElement|null} */ (t.closest("button, a[href], input, select, textarea, [tabindex]")) : null; }, true);
  document.addEventListener("focusin", (e) => { if (!(/** @type {Element} */ (e.target)).closest(SHEETS)) lastTouched = /** @type {HTMLElement} */ (e.target); }, true);
  /** @param {Element} o */
  const isOpen = (o) => o.isConnected && o.classList.contains("open") && getComputedStyle(o).display !== "none" && o.getAttribute("data-sheet-state") !== "out";
  /** A selector that finds the same control after a render redrew it. @param {HTMLElement} el */
  function keyOf(el) {
    if (el.id) return "#" + CSS.escape(el.id);
    const a = el.getAttribute("data-action");
    if (!a) return "";
    let k = `[data-action="${CSS.escape(a)}"]`;
    for (const d of ["data-id", "data-date", "data-tab", "data-page", "data-k", "data-d"]) { const v = el.getAttribute(d); if (v != null) k += `[${d}="${CSS.escape(v)}"]`; }
    return k;
  }
  /** @param {Element} o */
  function opened(o) {
    if (stack.some((s) => s.overlay === o)) return;
    const active = /** @type {HTMLElement|null} */ (document.activeElement);
    const opener = active && active !== document.body && !o.contains(active) ? active : lastTouched;
    stack.push({ overlay: o, opener, key: opener ? keyOf(opener) : "" });
    // The owner focuses first (APP_DIALOGS, CLOUD_DIALOGS, BLSheet, the date sheet); only if it did not.
    setTimeout(() => {
      if (!isOpen(o) || o.contains(document.activeElement)) return;
      const dlg = o.getAttribute("role") === "dialog" ? o : o.querySelector('[role="dialog"]') || o;
      const by = dlg.getAttribute("aria-labelledby");
      /** @type {HTMLElement|null} */
      let to = (by && /** @type {HTMLElement|null} */ (document.getElementById(by))) || o.querySelector("h1, h2, h3");
      if (to && !o.contains(to)) to = null;
      if (to && !to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
      if (!to) to = o.querySelector("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])");
      if (to) to.focus({ preventScroll: true });
    }, 120);
  }
  /** @param {number} i */
  function closed(i) {
    const [s] = stack.splice(i, 1);
    setTimeout(() => {
      const a = document.activeElement;
      const lost = !a || a === document.body || !a.isConnected || !!(a.closest(SHEETS) && !isOpen(/** @type {Element} */ (a.closest(SHEETS))));
      if (!lost || stack.some((t) => isOpen(t.overlay))) return;
      /** @type {HTMLElement|null} */
      let back = s.opener && s.opener.isConnected && s.opener.getClientRects().length ? s.opener : null;
      if (!back && s.key) back = /** @type {HTMLElement|null} */ (document.querySelector(s.key));
      if (back) back.focus({ preventScroll: true });
    }, 120);
  }
  function scanSheets() {
    document.querySelectorAll(SHEETS).forEach((o) => { if (isOpen(o)) opened(o); });
    for (let i = stack.length - 1; i >= 0; i--) if (!isOpen(stack[i].overlay)) closed(i);
  }

  // ---- one observer for both -------------------------------------------------------------------------------
  let sheetsDirty = false;
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "childList") {
        r.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          const el = /** @type {Element} */ (n);
          if (el.matches(LIVE)) mirror(el);
          el.querySelectorAll(LIVE).forEach(mirror);
          if (el.matches(SHEETS) || el.querySelector(SHEETS)) sheetsDirty = true;
        });
        if (r.removedNodes.length) sheetsDirty = true;
      } else if (r.type === "attributes") {
        const t = /** @type {Element} */ (r.target);
        if (t.matches(SHEETS)) sheetsDirty = true;
        else if (r.attributeName === "hidden" && t.hasAttribute("data-vo-mirror")) say(t);
      }
      // Words written into a status node this layer silenced are said here instead.
      const host = r.target.nodeType === 1 ? /** @type {Element} */ (r.target) : r.target.parentElement;
      const m = host && host.closest("[data-vo-mirror]");
      if (m && r.type !== "attributes") say(m);
    }
    if (sheetsDirty) { sheetsDirty = false; requestAnimationFrame(scanSheets); }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden", "data-sheet-state"] });
  scanSheets();

  // ---- 2. undo ---------------------------------------------------------------------------------------------
  document.addEventListener("click", (e) => {
    const t = /** @type {Element} */ (e.target);
    const act = t && t.closest ? t.closest('[data-action="toast-action"]') : null;
    // The undo usually paints its own toast (נמחק: ...), which is then the news; if it paints none, say בוטל.
    if (act && (act.textContent || "").trim() === "בטלו") { const before = lastAt; setTimeout(() => { if (lastAt === before) announce("בוטל"); }, 800); }
  }, true);

  /** @type {any} */ (window).BLAnnounce = announce;
})();
