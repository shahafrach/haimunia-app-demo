// BL-143: the connection pill. Loaded by cloud.js when the page is idle, and at once on "offline".
//
// The log never needs the network: every save goes to IndexedDB first and to the outbox after
// (cloud.js flushOutbox, src/outbox.js). So no connection is a state, not an error: one calm
// pill says "אין חיבור" for as long as it lasts, instead of a failure per action. Down means
// navigator.onLine is false, or the last upload met a dead connection while the browser still
// said yes (window.__netFail, set by cloud.js netAfter: a captive or a dying Wi-Fi).
//
// When the connection is back and what waited has gone out, cloud.js calls confirm() once:
// "החיבור חזר. הכול נשמר", for 2.6 s. Nothing here sends anything.
(function () {
  "use strict";
  if (window.BoxNet) return;
  var ICON_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8.8a15 15 0 0 1 4.2-2.6M10.7 5.1A15 15 0 0 1 22 8.8M5 12.9a10 10 0 0 1 5.2-2.8M19 12.9a10 10 0 0 0-2.3-1.6M8.5 16.4a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/></svg>';
  var ICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  var TEXT_DOWN = "אין חיבור";
  var TEXT_BACK = "החיבור חזר. הכול נשמר";
  var CONFIRM_MS = 2600;
  var el = null, shown = "", okTimer = 0, outTimer = 0, lingerTimer = 0;

  if (!document.querySelector('link[href="./src/offline.css"]')) {
    var l = document.createElement("link");
    l.rel = "stylesheet"; l.href = "./src/offline.css";
    document.head.appendChild(l);
  }

  function pill() {
    if (el && el.isConnected) return el;
    el = document.createElement("div");
    el.id = "netPill";
    el.className = "net-pill";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.hidden = true;
    el.dataset.net = "";
    document.body.appendChild(el);
    return el;
  }
  function isDown() { return navigator.onLine === false || window.__netFail === true; }
  function show(kind) {
    var p = pill();
    clearTimeout(outTimer);
    if (shown !== kind) {
      p.innerHTML = (kind === "down" ? ICON_OFF : ICON_OK) + "<span>" + (kind === "down" ? TEXT_DOWN : TEXT_BACK) + "</span>";
      p.classList.toggle("is-ok", kind === "ok");
      p.dataset.net = kind;
      shown = kind;
    }
    if (p.hidden) {
      p.hidden = false;
      // One frame hidden-to-shown, so the spring runs from the start state.
      requestAnimationFrame(function () { requestAnimationFrame(function () { p.classList.add("is-in"); }); });
    } else p.classList.add("is-in");
  }
  function hide() {
    if (!el || el.hidden) { shown = ""; return; }
    el.classList.remove("is-in");
    shown = "";
    var p = el;
    outTimer = setTimeout(function () { if (!p.classList.contains("is-in")) { p.hidden = true; p.dataset.net = ""; } }, 220);
  }
  function update() {
    var down = isDown();
    if (down) document.documentElement.dataset.net = "down";
    else delete document.documentElement.dataset.net;
    clearTimeout(lingerTimer);
    if (down) { clearTimeout(okTimer); okTimer = 0; show("down"); }
    // Back online: the down pill stays a moment, so the confirmation replaces it instead of a blink.
    else if (shown === "down") lingerTimer = setTimeout(hide, 1500);
    else if (!okTimer) hide();
  }
  function confirm() {
    if (isDown()) return update();
    delete document.documentElement.dataset.net;
    clearTimeout(lingerTimer);
    show("ok");
    clearTimeout(okTimer);
    okTimer = setTimeout(function () { okTimer = 0; update(); }, CONFIRM_MS);
  }
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  window.BoxNet = { update: update, confirm: confirm, isDown: isDown };
  update();
})();
