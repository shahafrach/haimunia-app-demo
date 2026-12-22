// @ts-check
// WP-A (I-02, I-05, I-08): the navigation shell. Loaded after the first render, with src/sheet.js.
//  - A stack of drill-in screens (a Me page, a lift's page, the month recap). Each push adds one history
//    entry ({navDepth, navGen}), so the system back (Android, the browser, iOS's own swipe in Safari)
//    pops exactly one screen. popstate is reconciled from the entry it lands on (BLNav.onPop, called by
//    app.js's one screen listener), so a pop is never counted twice whichever way it came.
//  - Push and pop slide like iOS: in RTL the new screen comes from the left and leaves to the left, the
//    one under it moves a third of the way and dims. Both are still copies of the screen (a .nav-snap
//    layer under the tab bar), so the live screen is final from the first frame.
//  - Edge swipe-back: a pan that starts at the leading edge (the right edge in RTL) moves the screen with
//    the finger and pops it past a third of the width or on a flick. It never starts inside a sheet, on a
//    horizontal scroller that still has room to scroll that way, or when there is nothing to pop.
//    A system back gesture that lands while the finger is down wins: the drag is dropped, the pop runs once.
//  - Scroll memory: the offset of every tab and every screen is kept on the way out and given back on the
//    way in (key from window.blScreenKey, app.js). A pushed screen starts at the top.
// Nothing here pins, nudges or reads scroll events (BL-130): offsets are read and written only at a switch.
(function () {
  if (window.BLNav) return;
  const reduced = () => (!!navigator.webdriver && !window.__blMotion) || !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const rtl = () => (document.documentElement.getAttribute("dir") || getComputedStyle(document.documentElement).direction) === "rtl";
  const DUR = 340, EASE = "cubic-bezier(.32,.72,0,1)", EDGE = 24, COMMIT_SHARE = 1 / 3, FLICK = 0.4;

  /** @type {Array<{key:string, close:()=>void, under:HTMLElement|null, y:number}>} */
  const stack = [];
  let gen = 1;
  /** @type {Map<string, number>} */
  const scrolls = new Map();

  const keyNow = () => { try { return typeof window.blScreenKey === "function" ? String(window.blScreenKey()) : ""; } catch (e) { return ""; } };
  const scrollY = () => (typeof window.pageScrollTop === "function" ? window.pageScrollTop() : window.scrollY || 0);
  const scrollTo = (y) => { if (typeof window.pageScrollTo === "function") window.pageScrollTo(y); else window.scrollTo(0, y); };
  function remember() { const k = keyNow(); if (k) scrolls.set(k, scrollY()); }
  function restore(fallback = 0) { const k = keyNow(); scrollTo(k && scrolls.has(k) ? /** @type {number} */ (scrolls.get(k)) : fallback); }

  // ---- Still copies of the screen ----
  function snapshot() {
    const app = document.getElementById("app");
    if (!app) return null;
    const r = app.getBoundingClientRect();
    const c = /** @type {HTMLElement} */ (app.cloneNode(true));
    c.removeAttribute("id");
    c.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    c.querySelectorAll(".side-rail, .modal-overlay, [data-cloud-dialog]").forEach((n) => n.remove());
    c.setAttribute("aria-hidden", "true");
    c.setAttribute("inert", "");
    c.style.top = r.top + "px";
    c.style.width = r.width + "px";
    c.style.insetInlineStart = (rtl() ? window.innerWidth - r.right : r.left) + "px";
    const wrap = document.createElement("div");
    wrap.className = "nav-snap";
    wrap.appendChild(c);
    return wrap;
  }
  /** Two copies in one layer: `over` moves fully, `under` a third, with a dim between them. */
  function stage(under, over) {
    const layer = document.createElement("div");
    layer.className = "nav-snap nav-layer";
    layer.setAttribute("aria-hidden", "true");
    under.classList.add("nav-snap--under");
    over.classList.add("nav-snap--over");
    const dim = document.createElement("div");
    dim.className = "nav-dim";
    over.style.zIndex = "3";
    layer.append(under, dim, over);
    document.body.appendChild(layer);
    return { layer, under, over, dim };
  }
  /** p: 0 = `over` covers the screen, 1 = `over` is gone. sign: the side `over` leaves to. */
  function paint(s, p, sign) {
    const w = window.innerWidth;
    s.over.style.transform = `translate3d(${sign * p * w}px,0,0)`;
    s.under.style.transform = `translate3d(${-sign * (1 - p) * w * 0.3}px,0,0)`;
    s.dim.style.opacity = String((1 - p) * 0.12);
  }
  function animate(s, from, to, sign, ms) {
    return new Promise((resolve) => {
      if (reduced() || !s.over.animate) { paint(s, to, sign); resolve(undefined); return; }
      const w = window.innerWidth, o = { duration: ms, easing: EASE, fill: /** @type {FillMode} */ ("forwards") };
      const a = s.over.animate([{ transform: `translate3d(${sign * from * w}px,0,0)` }, { transform: `translate3d(${sign * to * w}px,0,0)` }], o);
      s.under.animate([{ transform: `translate3d(${-sign * (1 - from) * w * 0.3}px,0,0)` }, { transform: `translate3d(${-sign * (1 - to) * w * 0.3}px,0,0)` }], o);
      s.dim.animate([{ opacity: (1 - from) * 0.12 }, { opacity: (1 - to) * 0.12 }], o);
      a.onfinish = () => resolve(undefined);
      a.oncancel = () => resolve(undefined);
      setTimeout(() => resolve(undefined), ms + 120); // never leave a layer over the app
    });
  }
  // In RTL a pushed screen arrives from the left and a popped one leaves to the left.
  const leaveSign = () => (rtl() ? -1 : 1);

  /** Runs `change` (the app's own screen change) and slides from the old screen to the new one. */
  function slide(dir, change, keepUnder) {
    const before = reduced() ? null : snapshot();
    change();
    if (!before) return null;
    const after = snapshot();
    if (!after) return null;
    const s = dir === "push" ? stage(before, after) : stage(after, before);
    const keep = keepUnder ? /** @type {HTMLElement} */ (before.cloneNode(true)) : null;
    const done = () => s.layer.remove();
    if (dir === "push") animate(s, 1, 0, leaveSign(), DUR).then(done);
    else animate(s, 0, 1, leaveSign(), DUR).then(done);
    return keep;
  }

  /** A drill-in: `open` shows the screen, `close` takes it away again (no history of its own). */
  function push(key, open, close) {
    const y = scrollY();
    remember();
    const under = slide("push", () => { open(); scrollTo(0); }, true);
    stack.push({ key, close, under, y });
    try { history.pushState({ navDepth: stack.length, navGen: gen }, ""); } catch (e) { /* no history API */ }
  }
  /** Back from a drill-in by the app's own button. `close` is the app's change; the entry is consumed. */
  function pop(close) {
    const top = stack.pop();
    slide("pop", () => { close(); if (top) scrollTo(top.y); else restore(); });
    if (top) { try { history.back(); } catch (e) { /* no history API */ } }
  }
  /** Leaves every drill-in for a tab switch (no slide; iOS switches tabs in place). */
  function tab(change) {
    remember();
    if (stack.length) { stack.length = 0; gen++; }
    change();
    restore();
  }
  /** The active tab tapped again: back to its root when a screen is drilled in, else to its top. */
  function retap(toRoot, drilled) {
    if (drilled || stack.length) {
      const n = stack.length, y = n ? stack[0].y : 0;
      const first = n ? stack[0] : null;
      stack.length = 0;
      slide("pop", () => { if (first) { first.close(); scrollTo(y); } else { toRoot(); restore(); } });
      if (n) { try { history.go(-n); } catch (e) { /* no history API */ } }
      return;
    }
    try { window.scrollTo({ top: 0, behavior: reduced() ? "auto" : "smooth" }); } catch (e) { scrollTo(0); }
  }
  /** popstate, from app.js. True when the pop was a screen pop (handled here). */
  function onPop(state) {
    if (gesture) cancelGesture();
    if (state && typeof state.navDepth === "number" && state.navGen !== gen) { try { history.back(); } catch (e) { /* stale entry */ } return true; }
    const depth = state && typeof state.navDepth === "number" ? state.navDepth : (!state || state.appAnchor ? 0 : -1);
    if (depth < 0 || stack.length <= depth) return false;
    while (stack.length > depth + 1) stack.pop();
    const top = /** @type {typeof stack[0]} */ (stack.pop());
    slide("pop", () => { top.close(); scrollTo(top.y); });
    return true;
  }

  // ---- Edge swipe-back ----
  /** @type {null|{x0:number,y0:number,on:boolean,s:ReturnType<typeof stage>|null,samples:Array<[number,number]>,p:number}} */
  let gesture = null;
  function sheetOpen() { return !!document.querySelector(".modal-overlay.open, [data-cloud-dialog], .date-sheet-overlay:not(.sheet-ghost)"); }
  /** A horizontal scroller that can still move the way the finger goes keeps the touch. */
  function scrollerTakes(t) {
    for (let n = t; n && n !== document.body; n = n.parentElement) {
      if (!(n instanceof HTMLElement) || n.scrollWidth <= n.clientWidth + 1) continue;
      const o = getComputedStyle(n).overflowX;
      if (o !== "auto" && o !== "scroll") continue;
      // The finger moves toward the trailing side, which shows content on the leading side.
      return rtl() ? n.scrollLeft < -1 : n.scrollLeft > 1;
    }
    return false;
  }
  function onStart(e) {
    if (e.touches.length !== 1 || !stack.length || sheetOpen()) return;
    const x = e.touches[0].clientX;
    const fromEdge = rtl() ? window.innerWidth - x : x;
    if (fromEdge > EDGE) return;
    if (scrollerTakes(/** @type {Element} */ (e.target))) return;
    gesture = { x0: x, y0: e.touches[0].clientY, on: false, s: null, samples: [[e.timeStamp, x]], p: 0 };
    document.addEventListener("touchmove", onMove, { passive: false });
  }
  function onMove(e) {
    if (!gesture) return;
    const t = e.touches[0];
    const dx = (t.clientX - gesture.x0) * leaveSign(), dy = t.clientY - gesture.y0;
    if (!gesture.on) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dx <= 0 || Math.abs(dy) > dx) { endListen(); gesture = null; return; }
      const top = stack[stack.length - 1];
      const over = snapshot();
      if (!over) { endListen(); gesture = null; return; }
      const under = top.under ? /** @type {HTMLElement} */ (top.under.cloneNode(true)) : document.createElement("div");
      under.classList.add("nav-snap");
      gesture.s = stage(under, over);
      gesture.on = true;
      gesture.x0 = t.clientX;
    }
    e.preventDefault();
    const d = Math.max(0, (t.clientX - gesture.x0) * leaveSign());
    gesture.p = Math.min(1, d / window.innerWidth);
    paint(/** @type {NonNullable<typeof gesture.s>} */ (gesture.s), gesture.p, leaveSign());
    gesture.samples.push([e.timeStamp, t.clientX]);
    if (gesture.samples.length > 5) gesture.samples.shift();
  }
  function endListen() { document.removeEventListener("touchmove", onMove); }
  function onEnd() {
    endListen();
    const g = gesture;
    gesture = null;
    if (!g || !g.on || !g.s) return;
    const a = g.samples[0], b = g.samples[g.samples.length - 1];
    const v = b[0] > a[0] ? ((b[1] - a[1]) * leaveSign()) / (b[0] - a[0]) : 0;
    const s = g.s;
    const commit = (g.p > COMMIT_SHARE && v > -FLICK) || v > FLICK;
    const ms = Math.max(160, Math.min(DUR, DUR * (commit ? 1 - g.p : g.p)));
    if (!commit) { animate(s, g.p, 0, leaveSign(), ms).then(() => s.layer.remove()); return; }
    animate(s, g.p, 1, leaveSign(), ms).then(() => {
      const top = stack.pop();
      if (top) { top.close(); scrollTo(top.y); }
      requestAnimationFrame(() => s.layer.remove());
      try { history.back(); } catch (e) { /* no history API */ }
    });
  }
  function cancelGesture() {
    endListen();
    if (gesture && gesture.s) gesture.s.layer.remove();
    gesture = null;
  }
  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchend", onEnd, { passive: true });
  document.addEventListener("touchcancel", () => { if (gesture && gesture.s) { const s = gesture.s; animate(s, gesture.p, 0, leaveSign(), 200).then(() => s.layer.remove()); } endListen(); gesture = null; }, { passive: true });

  // savedY: where restore() will put the screen now showing, so a render can draw that far first (שיאים, P1-4).
  const savedY = () => { const k = keyNow(); return (k && scrolls.get(k)) || 0; };
  window.BLNav = { push, pop, tab, retap, onPop, depth: () => stack.length, remember, restore, savedY };
})();
