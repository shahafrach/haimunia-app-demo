// @ts-check
// WP-D (I-24): Me as an iOS account sheet. app.js draws Me inside #meSheet (a .modal-overlay that
// src/sheet.js presents: the slide up, the grabber, the drag down that closes it through the backdrop
// action). This file adds what makes it a sheet over a screen rather than a screen of its own:
//  - the screen it was opened from stays behind it, a still copy that steps back a little (the tab bar
//    with it), and comes forward again on close, where the live screen is waiting at the same place;
//  - one history entry for the sheet and one for an open page, so the system back closes a page, then
//    the sheet;
//  - a Me page slides in and out inside the sheet;
//  - a swipe from the leading edge (the right edge in RTL) goes back a page, or closes the sheet;
//  - Escape does the same.
// Loaded after the first render with sheet.js (app.js loadShell). Before it arrives Me still opens and
// closes; it only has none of the above. Nothing moves under prefers-reduced-motion.
(function () {
  if (window.BLMe) return;
  const W = /** @type {any} */ (window);
  const reduced = () => (!!navigator.webdriver && !W.__blMotion) || !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const desktop = () => document.documentElement.getAttribute("data-layout") === "desktop";
  const rtl = () => (document.documentElement.getAttribute("dir") || getComputedStyle(document.documentElement).direction) === "rtl";
  const leaveSign = () => (rtl() ? -1 : 1);
  const EASE = "cubic-bezier(.32,.72,0,1)", DUR = 340, EDGE = 24;
  const ms = (name, fallback) => {
    if (reduced()) return 0;
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
    return isFinite(v) ? v : fallback;
  };
  /** @type {HTMLElement|null} */
  let under = null;
  let pushed = 0; // history entries this sheet holds: 1 for the sheet, 2 with a page open
  let own = 0; // popstates this file caused itself
  let ownTimer = 0;
  let y = 0;
  const sheet = () => document.getElementById("meSheet");
  const openPage = () => /** @type {HTMLElement|null} */ (document.querySelector("#meSheet [data-me-page]:not([hidden])"));
  const indexEl = () => /** @type {HTMLElement|null} */ (document.querySelector("#meSheet [data-me-index]"));
  /** The layer on top: Me only when nothing is open over it. */
  function meOnTop() {
    const s = sheet();
    if (!s) return false;
    const layers = document.querySelectorAll(".modal-overlay.open:not(.sheet-ghost), [data-cloud-dialog], .date-sheet-overlay:not(.sheet-ghost)");
    return layers[layers.length - 1] === s;
  }
  function back(n) {
    if (n < 1) return;
    own++;
    clearTimeout(ownTimer);
    ownTimer = window.setTimeout(() => { own = 0; }, 700);
    try { history.go(-n); } catch (e) { own = 0; }
  }

  // ---- The screen behind ----
  function still() {
    const app = document.getElementById("app");
    if (!app) return null;
    const layer = document.createElement("div");
    layer.className = "me-under";
    layer.setAttribute("aria-hidden", "true");
    layer.setAttribute("inert", "");
    const screen = document.createElement("div");
    screen.className = "me-under__screen";
    for (const src of [app, document.getElementById("bottomNavWrap")]) {
      if (!src) continue;
      const r = src.getBoundingClientRect();
      const c = /** @type {HTMLElement} */ (src.cloneNode(true));
      c.removeAttribute("id");
      c.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
      c.querySelectorAll(".modal-overlay, [data-cloud-dialog]").forEach((n) => n.remove());
      c.classList.add("me-under__part");
      c.style.top = r.top + "px";
      c.style.height = r.height + "px";
      c.style.width = r.width + "px";
      c.style.insetInlineStart = (rtl() ? window.innerWidth - r.right : r.left) + "px";
      screen.appendChild(c);
    }
    layer.appendChild(screen);
    return layer;
  }
  function willOpen() {
    y = typeof W.pageScrollTop === "function" ? W.pageScrollTop() : window.scrollY || 0;
    if (under) under.remove();
    under = still();
    if (under) {
      document.body.appendChild(under);
      const u = under;
      if (reduced()) u.setAttribute("data-in", "");
      else requestAnimationFrame(() => requestAnimationFrame(() => u.setAttribute("data-in", "")));
    }
    try { history.pushState({ meSheet: 1 }, ""); pushed = 1; } catch (e) { pushed = 0; }
  }
  function didOpen() {
    const done = /** @type {HTMLElement|null} */ (document.querySelector("#meSheet .me-sheet__done"));
    if (done) done.focus({ preventScroll: true });
  }
  function willClose(how) {
    if (how !== "history") back(pushed);
    pushed = 0;
    const u = under;
    under = null;
    if (!u) return;
    u.removeAttribute("data-in");
    window.setTimeout(() => u.remove(), ms("--sheet-out-ms", 320) + 60);
  }
  function didClose(toFrom) {
    if (!toFrom) return;
    if (typeof W.pageScrollTo === "function") W.pageScrollTo(y);
    const opener = /** @type {HTMLElement|null} */ (document.querySelector(desktop() ? '[data-rail="me"]' : "#meAvatarBtn:not([hidden]), .journal-head__av"));
    if (opener) opener.focus({ preventScroll: true });
  }
  /** Called after every render: a route change that went around closeMe leaves nothing behind. */
  function sync(isMe) {
    if (isMe) return;
    if (under) { under.remove(); under = null; }
    if (pushed) { back(pushed); pushed = 0; }
  }

  // ---- Pages inside the sheet ----
  function slide(el, from, fade) {
    if (!el || reduced() || !el.animate) return;
    const w = el.getBoundingClientRect().width || window.innerWidth;
    el.animate([{ transform: `translate3d(${from * w}px,0,0)`, opacity: fade ? 0.6 : 1 }, { transform: "translate3d(0,0,0)", opacity: 1 }], { duration: DUR, easing: EASE });
  }
  function push(id) {
    W.openMePage(id);
    slide(openPage(), leaveSign(), false);
    if (pushed === 1) { try { history.pushState({ meSheet: 1, mePage: id }, ""); pushed = 2; } catch (e) { /* no history API */ } }
  }
  function pop(how) {
    if (how !== "history" && pushed === 2) back(1);
    if (pushed === 2) pushed = 1;
    W.openMePage("");
    slide(indexEl(), -leaveSign() * 0.3, true);
  }
  /** popstate (app.js, before the navigation shell). True when it was the sheet's. */
  function onPop(state) {
    if (own) { own--; return true; }
    if (!sheet()) return false;
    if (state && state.meSheet) {
      // Back onto the sheet's entry from a page's own entry (not from a dialog opened over Me).
      if (!state.mePage && pushed === 2 && openPage() && !desktop()) pop("history");
      return true;
    }
    pushed = 0;
    W.closeMe(undefined, "history");
    return true;
  }

  // ---- Swipe from the leading edge: back a page, or close ----
  /** @type {null|{x0:number,y0:number,on:boolean,el:HTMLElement,page:boolean,samples:Array<[number,number]>,d:number}} */
  let g = null;
  function onStart(e) {
    if (e.touches.length !== 1 || desktop() || !meOnTop()) return;
    const x = e.touches[0].clientX;
    if ((rtl() ? window.innerWidth - x : x) > EDGE) return;
    const page = openPage();
    const panel = /** @type {HTMLElement|null} */ (document.querySelector("#meSheet .me-sheet__panel"));
    if (!panel) return;
    g = { x0: x, y0: e.touches[0].clientY, on: false, el: page || panel, page: !!page, samples: [[e.timeStamp, x]], d: 0 };
    document.addEventListener("touchmove", onMove, { passive: false });
  }
  function onMove(e) {
    if (!g) return;
    const t = e.touches[0];
    const dx = (t.clientX - g.x0) * leaveSign(), dy = t.clientY - g.y0;
    if (!g.on) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dx <= 0 || Math.abs(dy) > dx) { stop(); g = null; return; }
      g.on = true;
      g.x0 = t.clientX;
    }
    e.preventDefault();
    g.d = Math.max(0, (t.clientX - g.x0) * leaveSign());
    g.el.style.transform = `translate3d(${leaveSign() * g.d}px,0,0)`;
    if (!g.page) { const s = sheet(); if (s) s.style.setProperty("--sheet-dim", String(1 - Math.min(1, g.d / window.innerWidth))); }
    g.samples.push([e.timeStamp, t.clientX]);
    if (g.samples.length > 5) g.samples.shift();
  }
  function stop() { document.removeEventListener("touchmove", onMove); }
  function onEnd() {
    stop();
    const s = g;
    g = null;
    if (!s || !s.on) return;
    const a = s.samples[0], b = s.samples[s.samples.length - 1];
    const v = b[0] > a[0] ? ((b[1] - a[1]) * leaveSign()) / (b[0] - a[0]) : 0;
    const w = window.innerWidth;
    const commit = (s.d > w / 3 && v > -0.4) || v > 0.4;
    const to = commit ? w : 0;
    const time = reduced() ? 0 : Math.max(160, Math.min(DUR, DUR * (commit ? 1 - s.d / w : s.d / w)));
    const finish = () => {
      if (!commit) { s.el.style.removeProperty("transform"); const o = sheet(); if (o) o.style.removeProperty("--sheet-dim"); return; }
      if (s.page) { s.el.style.removeProperty("transform"); pop(); return; }
      s.el.style.visibility = "hidden"; // the copy sheet.js slides away is already off screen
      W.closeMe();
    };
    if (!time || !s.el.animate) { finish(); return; }
    const anim = s.el.animate([{ transform: `translate3d(${leaveSign() * s.d}px,0,0)` }, { transform: `translate3d(${leaveSign() * to}px,0,0)` }], { duration: time, easing: EASE, fill: "forwards" });
    anim.onfinish = () => { finish(); anim.cancel(); };
  }
  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchend", onEnd, { passive: true });
  document.addEventListener("touchcancel", () => { stop(); if (g && g.on) { g.el.style.removeProperty("transform"); const o = sheet(); if (o) o.style.removeProperty("--sheet-dim"); } g = null; }, { passive: true });
  // Capture, before any other Escape handler runs: Me acts only while nothing is open over it.
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !meOnTop()) return;
    e.preventDefault();
    if (openPage() && !desktop()) pop(); else W.closeMe();
  }, true);

  W.BLMe = { willOpen, didOpen, willClose, didClose, sync, push, pop, onPop, depth: () => pushed };
  // Me was already open when this file arrived (a deep link): it gets its history entry now.
  if (sheet()) { try { history.pushState({ meSheet: 1 }, ""); pushed = 1; } catch (e) { /* no history API */ } }
})();
