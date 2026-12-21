// @ts-check
// WP-A (I-01): the one sheet system. Every sheet and dialog in the app is a .modal-overlay (index.html,
// app.js, cloud.js and the circles' sheets) or the date sheet (.date-sheet-overlay, src/date-sheet.js).
// Their owners keep opening and closing them as before (a class, or a render); this file presents them:
//  - an iOS presentation curve in and out, with a scrim that fades (src/sheet.css);
//  - a grabber, and drag-to-dismiss that follows the finger, with velocity, and a scrim that tracks it;
//  - detents (medium, then large) for the sheets listed in DETENTS;
//  - a centered dialog on desktop (app.css desktop block), which fades and settles;
//  - for sheets opened through BLSheet.open: Escape, the Tab trap, focus return and the back gesture.
// The other sheets already have Escape, the trap and back from their owners (app.js APP_DIALOGS,
// cloud.js CLOUD_DIALOGS, date-sheet.js); this file never adds a second handler to those.
// Closing animates in every case: a class removed keeps the overlay drawn (data-sheet-state=out) until
// it has slid away; an overlay removed by a render is replaced by an inert copy (.sheet-ghost) that
// slides away. A render that redraws an open sheet is not a new presentation and does not animate.
// A drag dismisses through the overlay's own backdrop tap (a click on the overlay itself), the one
// close path every dismissible sheet already has. Nothing moves under prefers-reduced-motion.
(function () {
  if (window.BLSheet) return;
  const SEL = ".modal-overlay:not(.sheet-ghost), .date-sheet-overlay:not(.sheet-ghost)";
  /** Sheets that open at half height and expand: lists read at a glance. */
  const DETENTS = ["#notificationsOverlay", '[data-cloud-dialog="reactors"]'];
  /** Dismiss past this share of the sheet's height, or faster than this (px per ms) downward. */
  const DISMISS_SHARE = 0.3, DISMISS_VELOCITY = 0.5;
  // Automated browsers see the end state at once (geometry checks measure right after a tap), unless a check
  // asks for the motion itself (window.__blMotion: ios-shell.mjs, lab persona T).
  const still = !!navigator.webdriver && !window.__blMotion;
  if (still) document.documentElement.setAttribute("data-motion-off", "");
  const reduced = () => still || !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const desktop = () => document.documentElement.getAttribute("data-layout") === "desktop" && !!(window.matchMedia && window.matchMedia("(min-width: 1024px)").matches);
  const msVar = (name, fallback) => {
    if (reduced()) return 0;
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
    return isFinite(v) ? v : fallback;
  };

  /** @type {Map<string, HTMLElement>} key -> the overlay presented under that key */
  const live = new Map();
  /** @type {WeakMap<HTMLElement, number>} pending end of an exit */
  const exitTimers = new WeakMap();

  function isOpen(el) {
    return el.isConnected && !el.classList.contains("sheet-ghost") && (el.classList.contains("open") || el.classList.contains("date-sheet-overlay"));
  }
  function keyOf(el) {
    return el.id || el.getAttribute("data-cloud-dialog") || el.getAttribute("data-sheet-key") || el.className;
  }
  /** @returns {HTMLElement|null} */
  function panelOf(el) {
    const kids = /** @type {HTMLElement[]} */ ([...el.children]);
    return kids.find((k) => k.matches(".modal-sheet, .date-sheet, .confirm-sheet")) || kids.find((k) => !k.matches(".sheet-grabber")) || null;
  }
  function kindOf(el, panel) {
    if (el.hasAttribute("data-sheet-kind")) return /** @type {string} */ (el.getAttribute("data-sheet-kind"));
    const cs = getComputedStyle(el);
    if (cs.alignItems === "center" && !desktop()) return "alert";
    if (el.id === "welcomeOverlay" || el.id === "navMenuOverlay" || el.id === "settingsOverlay") return "page";
    if (panel && panel.getBoundingClientRect().height >= window.innerHeight - 2) return "page";
    return "sheet";
  }
  /** A sheet the finger may close: it has a backdrop tap that closes it (or a BLSheet.open owner). */
  function dismissible(el) {
    if (el.hasAttribute("data-sheet-static")) return false;
    return own.has(el) ? own.get(el).dismissible : (el.hasAttribute("data-action") || el.hasAttribute("data-cloud-dialog") || el.classList.contains("date-sheet-overlay"));
  }

  // BL-149: a sheet already on screen when this file arrives (a tap before it loaded) is marked
  // data-sheet-bare: it keeps the height and place it was drawn with (no grabber added under the finger,
  // no detent offset) until it closes, and gets both the next time it opens.
  function decorate(el) {
    const grabber = !el.hasAttribute("data-sheet-bare");
    const panel = panelOf(el);
    if (!panel) return null;
    panel.setAttribute("data-sheet-panel", "");
    const kind = kindOf(el, panel);
    el.setAttribute("data-sheet", kind);
    if (grabber && kind === "sheet" && dismissible(el) && !panel.querySelector(":scope > .sheet-grabber")) {
      const g = document.createElement("div");
      g.className = "sheet-grabber";
      g.setAttribute("aria-hidden", "true");
      panel.insertBefore(g, panel.firstChild);
    }
    if (kind === "sheet" && DETENTS.some((s) => el.matches(s))) el.setAttribute("data-sheet-detents", "medium");
    return panel;
  }

  function enter(el, animate, detent) {
    const t = exitTimers.get(el);
    if (t) { clearTimeout(t); exitTimers.delete(el); }
    const panel = decorate(el);
    if (!panel) return;
    live.set(keyOf(el), el);
    pin(el);
    const medium = detent === "large" || el.hasAttribute("data-sheet-bare") ? 0 : mediumOffset(el, panel);
    el.setAttribute("data-sheet-state", "in");
    const ms = animate ? msVar(el.getAttribute("data-sheet") === "alert" || desktop() ? "--sheet-alert-ms" : "--sheet-in-ms", 500) : 0;
    if (ms) {
      el.setAttribute("data-sheet-enter", "");
      const t = window.setTimeout(() => el.removeAttribute("data-sheet-enter"), ms + 40);
      el.addEventListener("animationend", (e) => { if (e.target === panel) { clearTimeout(t); el.removeAttribute("data-sheet-enter"); } }, { once: true });
    }
    setOffset(el, panel, medium);
    el.dataset.sheetDetent = medium > 0 ? "medium" : "large";
  }

  function finishExit(el) {
    exitTimers.delete(el);
    if (el.getAttribute("data-sheet-state") !== "out") return;
    el.removeAttribute("data-sheet-state");
    el.removeAttribute("data-sheet-bare");
    const panel = el.querySelector("[data-sheet-panel]");
    if (panel) /** @type {HTMLElement} */ (panel).style.removeProperty("transform");
    el.style.removeProperty("--sheet-dim");
    if (el.classList.contains("sheet-ghost")) el.remove();
    const o = own.get(el);
    if (o && o.removeOnClose) { own.delete(el); el.remove(); }
  }
  function exit(el) {
    el.removeAttribute("data-sheet-enter");
    const panel = /** @type {HTMLElement|null} */ (el.querySelector("[data-sheet-panel]"));
    el.removeAttribute("data-sheet-drag");
    // The inline offset and dim stay: the exit runs from where a drag left the sheet.
    void panel;
    el.setAttribute("data-sheet-state", "out");
    const ms = msVar(el.getAttribute("data-sheet") === "alert" || desktop() ? "--sheet-alert-ms" : "--sheet-out-ms", 320);
    if (!ms) { finishExit(el); return; }
    exitTimers.set(el, window.setTimeout(() => finishExit(el), ms + 40));
  }
  /** An overlay a render took away: an inert copy slides away in its place. */
  function ghostExit(el) {
    if (reduced() || !el.querySelector("[data-sheet-panel]")) return;
    const g = /** @type {HTMLElement} */ (el.cloneNode(true));
    g.classList.remove("open");
    g.classList.add("sheet-ghost");
    g.removeAttribute("id");
    g.removeAttribute("data-cloud-dialog");
    g.removeAttribute("role");
    g.removeAttribute("aria-modal");
    g.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    g.setAttribute("aria-hidden", "true");
    g.setAttribute("inert", "");
    g.setAttribute("data-sheet-state", "in");
    const was = /** @type {HTMLElement|null} */ (el.querySelector("[data-sheet-panel]"));
    const gp = /** @type {HTMLElement|null} */ (g.querySelector("[data-sheet-panel]"));
    if (was && gp && was.style.transform) gp.style.transform = was.style.transform;
    document.body.appendChild(g);
    void g.getBoundingClientRect();
    exit(g);
  }

  function scan() {
    const open = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(SEL)]).filter(isOpen);
    const openKeys = new Set(open.map(keyOf));
    // BL-149: what was presented before this read. The loop below forgets a redrawn overlay's old element,
    // and the redraw must still find it, or a render of an open sheet slid it up again from the bottom.
    const before = new Map(live);
    for (const [key, el] of [...live]) {
      if (open.includes(el)) continue;
      live.delete(key);
      if (el.isConnected) exit(el);
      else if (!openKeys.has(key)) ghostExit(el);
      if (drag && drag.el === el) { stopListening(); drag = null; }
    }
    for (const el of open) {
      if (live.get(keyOf(el)) === el) {
        // Still the same overlay: a render may have redrawn its panel (the circles' sheets).
        const p = panelOf(el);
        if (p && !p.hasAttribute("data-sheet-panel")) enter(el, false, el.dataset.sheetDetent);
        continue;
      }
      const was = before.get(keyOf(el));
      const prev = live.get(keyOf(el)) || (was && !was.isConnected ? was : null);
      if (prev && prev.hasAttribute("data-sheet-bare")) el.setAttribute("data-sheet-bare", "");
      const redraw = !!prev || el.getAttribute("data-sheet-state") === "in";
      enter(el, !redraw, prev ? prev.dataset.sheetDetent : el.dataset.sheetDetent);
    }
  }

  // ---- Detents and the drag ----
  function mediumOffset(el, panel) {
    if (!el.hasAttribute("data-sheet-detents") || desktop()) return 0;
    const h = panel.getBoundingClientRect().height;
    const want = Math.round(window.innerHeight * 0.5);
    return h > want + 40 ? h - want : 0;
  }
  function setOffset(el, panel, y) {
    if (y) panel.style.transform = `translate3d(0,${y}px,0)`; else panel.style.removeProperty("transform");
  }
  const rubber = (d, dim) => (1 - 1 / ((d * 0.55) / dim + 1)) * dim;

  /** @type {null|{el:HTMLElement,panel:HTMLElement,startX:number,startY:number,base:number,y:number,h:number,on:boolean,scroller:HTMLElement|null,samples:Array<[number,number]>}} */
  let drag = null;
  function topSheet() {
    let best = null;
    for (const el of live.values()) if (isOpen(el)) best = el;
    return best;
  }
  function scrollerIn(t, panel) {
    for (let n = t; n && n !== panel.parentElement; n = n.parentElement) {
      if (!(n instanceof HTMLElement)) continue;
      const o = getComputedStyle(n).overflowY;
      if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
      if (n === panel) break;
    }
    return null;
  }
  function onTouchStart(e) {
    if (e.touches.length !== 1 || desktop()) return;
    const el = topSheet();
    if (!el) return;
    const kind = el.getAttribute("data-sheet");
    if (kind === "alert") return;
    const panel = /** @type {HTMLElement|null} */ (el.querySelector("[data-sheet-panel]"));
    const t = /** @type {Element} */ (e.target);
    if (!panel || !panel.contains(t)) return;
    if (t.closest("input, textarea, select, [contenteditable=true], input[type=range]")) return;
    // A page (full height) moves only from its head, where the grabber would be.
    if (kind === "page" && !t.closest(".modal-head, .sheet-grabber")) return;
    if (!dismissible(el) && !el.hasAttribute("data-sheet-detents")) return;
    const p = e.touches[0];
    const base = el.dataset.sheetDetent === "medium" ? mediumOffset(el, panel) : 0;
    drag = { el, panel, startX: p.clientX, startY: p.clientY, base, y: base, h: panel.getBoundingClientRect().height, on: false, scroller: scrollerIn(t, panel), samples: [[e.timeStamp, p.clientY]] };
    document.addEventListener("touchmove", onTouchMove, { passive: false });
  }
  function onTouchMove(e) {
    if (!drag || !drag.el.isConnected) { stopListening(); drag = null; return; }
    const p = e.touches[0];
    const dx = p.clientX - drag.startX, dy = p.clientY - drag.startY;
    if (!drag.on) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dx) > Math.abs(dy)) { stopListening(); drag = null; return; }
      const atTop = !drag.scroller || drag.scroller.scrollTop <= 0;
      const expanding = dy < 0 && drag.base > 0;
      if (!(dy > 0 && atTop) && !expanding) { stopListening(); drag = null; return; }
      drag.on = true;
      drag.startY = p.clientY; // no jump: the drag starts where the finger took it
      drag.el.setAttribute("data-sheet-drag", "");
      drag.el.removeAttribute("data-sheet-enter");
    }
    e.preventDefault();
    const d = p.clientY - drag.startY;
    let y = drag.base + d;
    if (y < 0) y = -rubber(-y, drag.h);
    else if (!dismissible(drag.el) && y > drag.base) y = drag.base + rubber(y - drag.base, drag.h);
    drag.y = y;
    setOffset(drag.el, drag.panel, y);
    drag.el.style.setProperty("--sheet-dim", String(Math.max(0, Math.min(1, 1 - (y - drag.base) / drag.h))));
    drag.samples.push([e.timeStamp, p.clientY]);
    if (drag.samples.length > 5) drag.samples.shift();
  }
  function stopListening() {
    document.removeEventListener("touchmove", onTouchMove);
  }
  function onTouchEnd() {
    stopListening();
    const d = drag;
    drag = null;
    if (!d || !d.on) return;
    const s = d.samples, a = s[0], b = s[s.length - 1];
    const v = b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0; // px per ms, positive downward
    d.el.removeAttribute("data-sheet-drag");
    d.el.style.removeProperty("--sheet-dim");
    const medium = mediumOffset(d.el, d.panel);
    const goDown = d.y - d.base > d.h * DISMISS_SHARE || (v > DISMISS_VELOCITY && d.y > d.base + 10);
    if (dismissible(d.el) && goDown && !(d.base === 0 && medium > 0 && d.y < medium + d.h * DISMISS_SHARE && v < DISMISS_VELOCITY * 2)) {
      dismiss(d.el);
      return;
    }
    // Settle on a detent: large on an upward flick or past the middle, else medium.
    let to = 0;
    if (medium > 0) to = v < -DISMISS_VELOCITY ? 0 : v > DISMISS_VELOCITY ? medium : (d.y > medium / 2 ? medium : 0);
    d.el.dataset.sheetDetent = to > 0 ? "medium" : "large";
    setOffset(d.el, d.panel, to);
  }

  /** Closes a sheet the way its backdrop tap does. Returns false when the sheet stayed open. */
  function dismiss(el) {
    const o = own.get(el);
    if (o) { o.close("drag"); return true; }
    el.click(); // the overlay's own close path (app.js, cloud.js and date-sheet.js read target === overlay)
    scan(); // the close was synchronous: start the exit from where the finger left it
    if (isOpen(el) && el.getAttribute("data-sheet-state") === "in") { setOffset(el, /** @type {HTMLElement} */ (el.querySelector("[data-sheet-panel]")), 0); return false; }
    return true;
  }

  // ---- BLSheet.open: a sheet with no owner of its own (new code) ----
  /** @type {Map<HTMLElement, {close:(reason?:string)=>void, dismissible:boolean, removeOnClose:boolean}>} */
  const own = new Map();
  /**
   * Opens a sheet. `content` is an element or markup for the panel's inside.
   * @param {{content: string|Element, labelledBy?: string, label?: string, kind?: "sheet"|"alert", dismissible?: boolean,
   *   detents?: boolean, className?: string, onClose?: (reason: string) => void}} opts
   * @returns {{overlay: HTMLElement, panel: HTMLElement, close: (reason?: string) => void}}
   */
  function open(opts) {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay open";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    if (opts.labelledBy) overlay.setAttribute("aria-labelledby", opts.labelledBy);
    else if (opts.label) overlay.setAttribute("aria-label", opts.label);
    overlay.setAttribute("data-sheet-key", "own-" + Math.random().toString(36).slice(2));
    if (opts.kind) overlay.setAttribute("data-sheet-kind", opts.kind);
    if (opts.kind === "alert") overlay.classList.add("u-ai-center");
    if (opts.detents) overlay.setAttribute("data-sheet-detents", "medium");
    const panel = document.createElement("div");
    panel.className = "modal-sheet" + (opts.className ? " " + opts.className : "");
    if (typeof opts.content === "string") panel.innerHTML = opts.content; else panel.appendChild(opts.content);
    overlay.appendChild(panel);
    const back = /** @type {HTMLElement|null} */ (document.activeElement);
    const canDismiss = opts.dismissible !== false;
    let closed = false;
    const close = (reason = "close") => {
      if (closed) return;
      closed = true;
      overlay.classList.remove("open");
      if (reason !== "history" && pushed) { pushed = false; window.haimuniaOwnHistoryBack = true; try { history.back(); } catch (e) { window.haimuniaOwnHistoryBack = false; } setTimeout(() => { window.haimuniaOwnHistoryBack = false; }, 600); }
      window.removeEventListener("popstate", onPop);
      try { window.dispatchEvent(new CustomEvent("haimunia-dialog-closed")); } catch (e) { /* never break a sheet for a notification */ }
      if (back && back.isConnected && back.focus) back.focus();
      if (opts.onClose) opts.onClose(reason);
      if (reduced() || !overlay.hasAttribute("data-sheet")) { own.delete(overlay); overlay.remove(); }
    };
    own.set(overlay, { close, dismissible: canDismiss, removeOnClose: true });
    overlay.addEventListener("click", (e) => { if (e.target === overlay && canDismiss) close("backdrop"); });
    let pushed = false;
    const onPop = () => { if (!pushed) return; pushed = false; if (canDismiss) close("history"); else { try { history.pushState({ ownSheet: true }, ""); pushed = true; } catch (e) { /* no history */ } } };
    document.body.appendChild(overlay);
    try { history.pushState({ ownSheet: true }, ""); pushed = true; } catch (e) { /* no history API */ }
    window.addEventListener("popstate", onPop);
    try { window.dispatchEvent(new CustomEvent("haimunia-dialog-opened")); } catch (e) { /* ignore */ }
    scan();
    const first = /** @type {HTMLElement|null} */ (panel.querySelector("[autofocus], button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"));
    if (first) first.focus({ preventScroll: true });
    return { overlay, panel, close };
  }
  function topOwn() {
    let best = null;
    for (const el of own.keys()) if (isOpen(el)) best = el;
    return best;
  }
  document.addEventListener("keydown", (e) => {
    const el = topOwn();
    if (!el) return;
    const o = own.get(el);
    if (!o) return;
    if (e.key === "Escape") { if (o.dismissible) { e.preventDefault(); e.stopImmediatePropagation(); o.close("escape"); } return; }
    if (e.key !== "Tab") return;
    const f = /** @type {HTMLElement[]} */ ([...el.querySelectorAll("button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex='-1'])")]).filter((n) => !n.closest("[hidden]"));
    if (!f.length) { e.preventDefault(); return; }
    const a = document.activeElement;
    if (!el.contains(a)) { e.preventDefault(); f[0].focus(); }
    else if (e.shiftKey && a === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && a === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }, true);

  // ---- BL-149: an overlay never scrolls ----
  // An overlay clips (overflow:hidden), but a clipped box still scrolls from code. Its owner focuses the
  // first button about 50 ms after the open (app.js focusFirstAppDialogEl, cloud.js, date-sheet.js), while
  // the panel is still below the screen on its way up: the browser scrolled the overlay to show that
  // button, so the sheet leapt to the top at once and then slid on from there, settling where the scroll
  // left it (the owner's iPhone: "it jumps up, then settles"). The overlay goes back to 0 in the same
  // task as the focus, before a frame is drawn, and again on any later scroll of the overlay itself.
  function pin(o) {
    if (!(o instanceof HTMLElement) || !o.hasAttribute("data-sheet") || !o.matches(SEL)) return;
    if (getComputedStyle(o).overflowY !== "hidden") return;
    if (o.scrollTop) o.scrollTop = 0;
    if (o.scrollLeft) o.scrollLeft = 0;
  }
  document.addEventListener("focusin", (e) => {
    const t = /** @type {Element} */ (e.target);
    if (t && t.closest) pin(t.closest(SEL));
  }, true);
  document.addEventListener("scroll", (e) => pin(e.target), true);

  // ---- Wiring ----
  let queued = false;
  const observer = new MutationObserver(() => { if (!queued) { queued = true; queueMicrotask(() => { queued = false; scan(); }); } });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  document.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
  document.addEventListener("touchend", onTouchEnd, { passive: true, capture: true });
  document.addEventListener("touchcancel", onTouchEnd, { passive: true, capture: true });
  // Sheets already open when this file arrives are shown as they are, not presented again.
  for (const el of /** @type {HTMLElement[]} */ ([...document.querySelectorAll(SEL)]).filter(isOpen)) { el.setAttribute("data-sheet-bare", ""); enter(el, false); }

  window.BLSheet = {
    /** Opens a sheet with no other owner: Escape, Tab trap, back and drag close it. */
    open,
    /** Animated close of any sheet the way its backdrop tap closes it (false: it stayed open). */
    dismiss,
    /** True while `el` (an overlay) is presented and not closing. */
    isPresented: (el) => !!el && el.getAttribute("data-sheet-state") === "in" && isOpen(el),
    /** Re-reads the DOM now (tests; an owner that changes a sheet without a class or a render). */
    refresh: scan,
  };
  try { window.dispatchEvent(new CustomEvent("blsheet-ready")); } catch (e) { /* ignore */ }
})();
