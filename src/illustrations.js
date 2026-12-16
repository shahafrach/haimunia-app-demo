// @ts-check
"use strict";
// ---- BL-132: the equipment illustrations -------------------------------------------------
// Eight drawings (assets/ill/*.svg: barbell, pull-up rig, kettlebell, dumbbell, plyo box, rings,
// rope, rower) with classes only and no colors in the files. app-styles.css colors them through
// the --ill-* handles, which inherit into the drawing, so they follow light, dark and the style.
//
// The slots are part of each render's own markup (app.js illSlot: every tab's head, Home's "next"
// card, the monthly recap card and page, the circle invite with no circle yet, the done screen).
// This file only draws into them, and only inside each slot's own shadow root, so a drawing never
// changes the page's markup or its geometry (the slots are sized in app-styles.css before a drawing
// arrives). It is loaded on demand after the first render (app.js loadIllustrations), never at boot,
// and precached in sw.js. Each file is parsed as an SVG document and imported (no innerHTML, no
// inline style); the drawing's own rules are the .ill rules of app-styles.css, adopted by the
// shadow root as a constructed sheet. Drawings are decorative (aria-hidden on the slot).
(function () {
  const NAMES = ["barbell", "box", "dumbbell", "kettlebell", "pullup", "rings", "rope", "rower"];
  /** @type {Map<string, Promise<Element|null>>} */
  const cache = new Map();
  /** @type {CSSStyleSheet|null} */
  let sheet = null;

  /** The .ill rules of app-styles.css, as one sheet a shadow root can adopt. */
  function illSheet() {
    if (sheet) return sheet;
    const s = new CSSStyleSheet();
    s.insertRule(":host{ display:grid; place-items:center; } ", 0);
    s.insertRule("svg{ inline-size:100%; block-size:auto; }", 1);
    for (const ss of Array.from(document.styleSheets)) {
      if (!ss.href || !/app-styles\.css/.test(ss.href)) continue;
      try {
        for (const r of Array.from(ss.cssRules)) {
          if (r instanceof CSSStyleRule && /^\.ill(\s|$|,)/.test(r.selectorText)) s.insertRule(r.cssText, s.cssRules.length);
        }
      } catch (e) { /* unreadable sheet: the drawing keeps the browser's default paint */ }
    }
    sheet = s;
    return s;
  }

  /** @param {string} name */
  function load(name) {
    let p = cache.get(name);
    if (!p) {
      p = fetch(`./assets/ill/${name}.svg`)
        .then((r) => (r.ok ? r.text() : ""))
        .then((text) => {
          const svg = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
          return svg && svg.namespaceURI === "http://www.w3.org/2000/svg" && svg.localName === "svg" ? svg : null;
        })
        .catch(() => null);
      cache.set(name, p);
    }
    return p;
  }

  /** @param {HTMLElement} slot */
  async function fill(slot) {
    const name = slot.dataset.illSlot || "";
    if (!NAMES.includes(name) || slot.shadowRoot) return;
    if (slot.classList.contains("ill-slot--head") && getComputedStyle(slot).display === "none") return;
    const root = slot.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [illSheet()];
    const svg = await load(name);
    if (svg) root.appendChild(document.importNode(svg, true));
    // Only the done screen (outside #content) says it has its drawing: it then hides its tick.
    if (svg && slot.classList.contains("ill-slot--done")) slot.classList.add("is-drawn");
  }

  // BL-135: one slot a task, so drawing a screen's slots is never one long task at boot.
  function fillAll() {
    const slots = /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll("[data-ill-slot]")));
    let i = 0;
    const step = () => {
      for (const end = Math.min(i + 1, slots.length); i < end; i++) fill(slots[i]);
      if (i < slots.length) setTimeout(step, 0);
    };
    step();
  }
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fillAll(); });
  }
  // Renders replace markup freely; new slots are drawn on the next frame. Drawing touches only
  // shadow roots, which a childList observer does not see, so this never feeds itself.
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  fillAll();
  /** @type {any} */ (window).BoxLogIll = Object.freeze({ NAMES, refresh: schedule, load });
})();
