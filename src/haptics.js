// @ts-check
// WP-B (I-11): a light tap on steppers and a success tick on save, the way an iPhone answers a touch.
// Loaded on demand after the first render (app.js loadHaptics); app.js's haptic() calls window.BoxHaptics.fire
// once it is here and falls back to the Vibration API (Android) before that.
//
// iPhone: Safari has no Vibration API. Since iOS 18, toggling an <input type="checkbox" switch> plays the
// system's selection haptic, and a click on its <label> toggles it from script. The switch lives off screen,
// hidden from assistive tech, and is clicked inside the tap's own event handler (WebKit plays it only there).
// Elsewhere: navigator.vibrate, short patterns. Nothing fires under prefers-reduced-motion. The visual tick
// on the saved row is the confirmation everywhere; the haptic only adds to it.
//
// Press and hold: on a stepper's + or -, holding repeats the step (after 450 ms, every 90 ms), like iOS.
(function () {
  const PATTERN = { tap: 10, success: [12, 40, 18], pr: [20, 60, 30], week: [20, 60, 30, 60, 40] };
  const reduced = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const ua = navigator.userAgent || "";
  const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  /** @type {HTMLLabelElement | null} */
  let label = null;
  function switchLabel() {
    if (label && document.contains(label)) return label;
    const l = document.createElement("label");
    l.setAttribute("aria-hidden", "true");
    // Through CSSOM (the CSP allows it): off to the side, 1 px, invisible, never under a finger.
    Object.assign(l.style, { position: "fixed", insetBlockStart: "0", insetInlineStart: "0", width: "1px", height: "1px", overflow: "hidden", opacity: "0", pointerEvents: "none" });
    const i = document.createElement("input");
    i.type = "checkbox";
    i.setAttribute("switch", "");
    i.tabIndex = -1;
    l.appendChild(i);
    document.body.appendChild(l);
    label = l;
    return l;
  }
  /** @param {keyof typeof PATTERN} kind */
  function fire(kind) {
    if (reduced()) return false;
    try {
      if (apple) {
        const l = switchLabel();
        l.click();
        // A success is two ticks on iPhone, a beat apart (the selection haptic is the only one on offer).
        if (kind !== "tap") setTimeout(() => l.click(), 90);
        return true;
      }
      if (typeof navigator.vibrate === "function") return navigator.vibrate(PATTERN[kind] || PATTERN.tap);
    } catch (e) { /* optional */ }
    return false;
  }

  // ---- press and hold on a stepper --------------------------------------------------------------------------
  const STEP = '[data-action="home-inc"], [data-action="edit-inc"], [data-action="wod-step"], .stepper-btn';
  let holdTimer = 0, repeatTimer = 0, held = false;
  /** The same control after a render replaced it: matched by its action and data, not by node. */
  function keyOf(/** @type {HTMLElement} */ el) {
    const d = el.dataset;
    return `[data-action="${d.action || ""}"]${d.k ? `[data-k="${d.k}"]` : ""}${d.d ? `[data-d="${d.d}"]` : ""}${d.field ? `[data-field="${d.field}"]` : ""}${d.dir ? `[data-dir="${d.dir}"]` : ""}`;
  }
  function stop() { clearTimeout(holdTimer); clearInterval(repeatTimer); holdTimer = 0; repeatTimer = 0; }
  document.addEventListener("pointerdown", (e) => {
    const t = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest(STEP) : null);
    if (!t || e.button !== 0) return;
    stop();
    held = false;
    const key = keyOf(t);
    holdTimer = window.setTimeout(() => {
      held = true;
      repeatTimer = window.setInterval(() => {
        const cur = /** @type {HTMLElement | null} */ (document.querySelector(key));
        if (!cur || /** @type {HTMLButtonElement} */ (cur).disabled) { stop(); return; }
        cur.click();
      }, 90);
    }, 450);
  }, true);
  for (const ev of ["pointerup", "pointercancel", "pointerleave", "blur"]) window.addEventListener(ev, stop, true);
  // A hold already stepped; the click its release makes must not add one more.
  document.addEventListener("click", (e) => {
    if (held && e.isTrusted && e.target instanceof Element && e.target.closest(STEP)) { e.stopPropagation(); e.preventDefault(); }
    held = false;
  }, true);

  window.BoxHaptics = { fire };
})();
