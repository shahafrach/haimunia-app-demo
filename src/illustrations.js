// @ts-check
"use strict";
// ---- BL-132: the equipment illustrations -------------------------------------------------
// Eight drawings (assets/ill/*.svg: barbell, pull-up rig, kettlebell, dumbbell, plyo box, rings,
// rope, rower) with classes only and no colors in the files. app-styles.css colors them through
// the --ill-* handles, so they follow light, dark and the member's style (data-style).
//
// Loaded on demand after the first render (app.js loadIllustrations), never at boot, and
// precached in sw.js. It places decorative slots (aria-hidden, no text, no focus) and fills each
// with its SVG, parsed as an SVG document and imported (no innerHTML, no inline style):
//   * the header of every tab (shown by the sky and poster styles, hidden by calm),
//   * the quiet and proud places, in all three styles: Home's "next" card, the monthly recap
//     card and page, the circle invite with no circle yet, and the done screen.
// Every fact an illustration sits next to is also in text. Renders replace markup freely, so a
// MutationObserver puts the slots back (one pass per frame; a pass that finds them is a no-op).
(function () {
  const NAMES = ["barbell", "box", "dumbbell", "kettlebell", "pullup", "rings", "rope", "rower"];
  /** @type {Map<string, Promise<Element|null>>} */
  const cache = new Map();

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
    if (!NAMES.includes(name) || slot.firstElementChild || slot.dataset.illBusy) return;
    if (slot.classList.contains("ill-slot--head") && getComputedStyle(slot).display === "none") return;
    slot.dataset.illBusy = "1";
    const svg = await load(name);
    delete slot.dataset.illBusy;
    if (svg && !slot.firstElementChild) slot.appendChild(document.importNode(svg, true));
  }

  /** @param {string} name @param {string} kind */
  function slot(name, kind) {
    const s = document.createElement("span");
    s.className = `ill-slot ill-slot--${kind}`;
    s.setAttribute("aria-hidden", "true");
    s.dataset.illSlot = name;
    return s;
  }

  /** Each tab's own equipment, by its title's id. */
  const HEAD = /** @type {Record<string, string[]>} */ ({
    "pageTitle-home": ["barbell"],
    "pageTitle-calendar": ["kettlebell", "dumbbell"],
    "pageTitle-history": ["kettlebell", "dumbbell"],
    "pageTitle-medals": ["kettlebell", "dumbbell"],
    "pageTitle-wod": ["kettlebell", "dumbbell"],
    "pageTitle-me": ["dumbbell"],
    "pageTitle-add": ["box"],
  });
  /** @param {Element} head */
  function headArt(head) {
    const h1 = head.querySelector("h1[id]");
    const id = h1 ? h1.id : "";
    if (id === "pageTitle-community") return [head.classList.contains("c4-head") ? "pullup" : "rings"];
    return HEAD[id] || (head.classList.contains("journal-head") ? ["kettlebell", "dumbbell"] : ["rope"]);
  }

  /** @param {Element} el @param {string} name @param {string} kind @param {"append"|"prepend"|"after"} [where] */
  function ensure(el, name, kind, where = "append") {
    const host = where === "after" ? el.parentElement : el;
    if (!host || host.querySelector(`:scope > .ill-slot--${kind}`)) return;
    const s = slot(name, kind);
    if (where === "append") el.appendChild(s);
    else if (where === "prepend") el.insertBefore(s, el.firstChild);
    else el.after(s);
  }

  function decorate() {
    for (const head of document.querySelectorAll("#content > .scene-page > :is(.home-intro, .journal-head, .scene-page__intro)")) {
      const names = headArt(head);
      const have = [...head.querySelectorAll(":scope > .ill-slot--head")].map((s) => /** @type {HTMLElement} */ (s).dataset.illSlot).join();
      if (have !== names.join()) {
        head.querySelectorAll(":scope > .ill-slot--head").forEach((s) => s.remove());
        for (const n of names) head.appendChild(slot(n, "head"));
      }
    }
    for (const c of document.querySelectorAll(".next-card[data-next-up]")) ensure(c, "rope", "spot");
    for (const c of document.querySelectorAll(".recap-card")) ensure(c, "rower", "spot");
    for (const c of document.querySelectorAll(".recap-panel > .cal-header")) ensure(c, "rower", "recap", "after");
    for (const c of document.querySelectorAll(".c4-invite .c4-art")) ensure(c, "rings", "art");
    for (const c of document.querySelectorAll("#momentOverlay .done")) ensure(c, c.querySelector(".prband") ? "barbell" : "box", "done", "prepend");
    document.querySelectorAll(".ill-slot:empty").forEach((s) => { fill(/** @type {HTMLElement} */ (s)); });
  }

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; decorate(); });
  }
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  decorate();
  /** @type {any} */ (window).BoxLogIll = Object.freeze({ NAMES, refresh: schedule, load });
})();
