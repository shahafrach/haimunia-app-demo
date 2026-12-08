// @ts-check
"use strict";
// ---- Iron Ledger drawings (BL-92) ----------------------------------------------------------
//
// The one place the app's drawings live, from the brand's source/art.js (brand/iron-ledger on
// coord-boxlog): the bar that takes a plate per workout, a plate, the mark (a tally of five:
// four plates and the bar that strikes through them), the wordmark, the reactions drawn in one
// hand, and the kettlebell, rest, whiteboard and pair drawings for tiles and empty states.
//
// Flat front, dark outline, plates in hot iron. No people, no faces, no mascots. Every color is
// a token through a class (index.html, ".il-*"), never a literal, never a style attribute, so
// the drawings follow the theme. Decorative unless given a label.
//
// Classic <script>, wrapped in an IIFE; publishes window.BoxLogArt. Loaded before app.js;
// every caller guards on it, so a missing file degrades to text only (sw.js OPTIONAL_ASSETS).
(function () {
  /** @param {unknown} s */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c);
  /** @param {{label?: string}} o */
  const a11y = (o) => (o && o.label ? `role="img" aria-label="${esc(o.label)}"` : 'aria-hidden="true"');
  const f2 = (/** @type {number} */ n) => (Math.round(n * 100) / 100).toString();

  // ---- The bar: viewBox 0 -20 360 196, axis y=86, floor y=164 --------------------------------
  const AX = 86, MID = 180;
  /** How far the bar bends down at x, for a bend of b (the third plate bends it, BL-97). */
  const dy = (/** @type {number} */ x, /** @type {number} */ b) => b * ((x - MID) / MID) ** 2;
  const ang = (/** @type {number} */ x, /** @type {number} */ b) => Math.atan((2 * b * (x - MID)) / (MID * MID)) * 180 / Math.PI;

  /**
   * One plate on the bar, at its centre x, in the bar's coordinates.
   * @param {number} xc @param {number} b @param {{ghost?: boolean, isNew?: boolean, w?: number, i?: number}} [o]
   */
  function barPlate(xc, b, o) {
    const opts = o || {};
    const w = opts.w || 18, h = 152;
    const at = `transform="translate(${f2(xc)} ${f2(AX + dy(xc, b))}) rotate(${f2(ang(xc, b))})"`;
    if (opts.ghost) return `<g ${at}><rect class="il-slot" x="${f2(-w / 2 + 1)}" y="-74" width="${f2(w - 2)}" height="148" rx="3"/></g>`;
    const cls = `il-plate${opts.isNew ? " il-plate--new" : ""}`;
    return `<g class="${cls}" ${at} data-plate="${opts.i == null ? "" : opts.i}"><g class="il-plate__body">
      <rect class="il-plate__face" x="${f2(-w / 2)}" y="${-h / 2}" width="${f2(w)}" height="${h}" rx="3.5"/>
      <rect class="il-plate__rim" x="${f2(-w / 2 + 4)}" y="-68" width="${f2(Math.max(2, w - 8))}" height="136" rx="2"/>
      <rect class="il-plate__hub" x="${f2(-Math.min(3.5, w / 4))}" y="-10" width="${f2(Math.min(7, w / 2))}" height="20" rx="1"/></g></g>`;
  }

  /**
   * The bar with n of max plates a side (empty slots are dashed), bent by `bend` and lifted by
   * `lift` (both 0 at rest). `newIdx` marks the plate that just landed (it slams, BL-97).
   * @param {{n?: number, max?: number, bend?: number, lift?: number, newIdx?: number, label?: string, cls?: string}} [o]
   */
  function bar(o) {
    const opts = o || {};
    const max = Math.max(1, Math.min(7, Math.floor(opts.max || 3)));
    const n = Math.max(0, Math.min(max, Math.floor(opts.n || 0)));
    const bend = opts.bend || 0, lift = opts.lift || 0, newIdx = opts.newIdx == null ? -1 : opts.newIdx;
    const pts = []; for (let x = 0; x <= 360; x += 10) pts.push(`${x},${f2(AX + dy(x, bend))}`);
    const knurl = []; for (let x = 112; x <= 248; x += 4) knurl.push(`<line class="il-bar__knurl" x1="${x}" y1="${f2(AX - 2.5 + dy(x, bend))}" x2="${x + 3}" y2="${f2(AX + 2.5 + dy(x, bend))}"/>`);
    // Up to four plates sit at the studio's 21-unit pitch; more share the same sleeve.
    const step = max <= 4 ? 21 : 63 / (max - 1), w = Math.min(18, step - 3);
    let plates = "";
    for (let i = 0; i < max; i++) {
      const L = 74 - i * step, R = 286 + i * step, ghost = i >= n, isNew = i === newIdx;
      plates += barPlate(L, bend, { ghost, isNew, w, i }) + barPlate(R, bend, { ghost, isNew, w, i });
    }
    const coll = [84, 276].map((x) => `<rect class="il-collar" x="${x - 4}" y="${f2(AX - 13 + dy(x, bend))}" width="8" height="26" rx="2" transform="rotate(${f2(ang(x, bend))} ${x} ${f2(AX + dy(x, bend))})"/>`).join("");
    const shadow = `<ellipse class="il-shadow" cx="180" cy="168" rx="${f2(170 - lift * 1.2)}" ry="${f2(Math.max(2, 6 - lift * 0.05))}"/>`;
    const line = pts.join(" ");
    return `<svg class="il-bar${opts.cls ? " " + esc(opts.cls) : ""}" viewBox="0 -20 360 196" ${a11y(opts)} focusable="false" data-plates="${n}" data-slots="${max}">${shadow}<g class="il-bar__lift" transform="translate(0 ${f2(-lift)})">
      <polyline class="il-bar__edge" points="${line}"/><polyline class="il-bar__steel" points="${line}"/>
      ${knurl.join("")}${coll}${plates}</g></svg>`;
  }

  // ---- Small drawings: viewBox 0 0 48 48 (or their own), sized by .art--sm/md/lg --------------
  /**
   * @param {string} name @param {string} body @param {{label?: string, size?: "sm"|"md"|"lg"}} [o] @param {string} [box]
   */
  function svg(name, body, o, box) {
    const opts = o || {};
    return `<svg class="art art--${opts.size || "md"} art-${name}" viewBox="${box || "0 0 48 48"}" ${a11y(opts)} focusable="false">${body}</svg>`;
  }
  /** One plate, face on: the hot-iron disc with its hub. */
  const plate = (/** @type {any} */ o) => svg("plate",
    '<circle class="il-fill-plate il-edge" cx="24" cy="24" r="20"/><circle class="il-line-edge" cx="24" cy="24" r="14"/>'
    + '<circle class="il-fill-steel il-edge-thin" cx="24" cy="24" r="4.5"/>', o);
  /** The bar at rest with two plates a side, small, for a tile or an empty state. */
  const barbell = (/** @type {any} */ o) => svg("barbell",
    '<path class="il-bar-small" d="M3 24h42"/>'
    + '<rect class="il-fill-plate il-edge" x="9" y="11" width="5" height="26" rx="1.5"/><rect class="il-fill-plate il-edge" x="15" y="14" width="4" height="20" rx="1.2"/>'
    + '<rect class="il-fill-plate il-edge" x="34" y="11" width="5" height="26" rx="1.5"/><rect class="il-fill-plate il-edge" x="29" y="14" width="4" height="20" rx="1.2"/>', o);
  /** The kettlebell: steel handle, hot-iron bell. */
  const kettlebell = (/** @type {any} */ o) => svg("kettlebell",
    '<ellipse class="il-shadow" cx="24" cy="44.5" rx="15" ry="1.6"/>'
    + '<path class="il-handle" d="M15.5 21c-2.4-12 20.4-12 17 0"/>'
    + '<path class="il-fill-plate il-edge" d="M11 32c0-8 5.6-12.8 13-12.8S37 24 37 32c0 4.8-2.4 8.8-4.8 11.2H15.8C13.4 40.8 11 36.8 11 32z"/>', o);
  /** Two bars, one above the other: trained together (the partner moment, the together tile). */
  const pair = (/** @type {any} */ o) => svg("pair",
    '<path class="il-bar-small" d="M4 14h40M4 34h40"/>'
    + '<rect class="il-fill-plate il-edge" x="10" y="6" width="4" height="16" rx="1.2"/><rect class="il-fill-plate il-edge" x="34" y="6" width="4" height="16" rx="1.2"/>'
    + '<rect class="il-fill-plate il-edge" x="10" y="26" width="4" height="16" rx="1.2"/><rect class="il-fill-plate il-edge" x="34" y="26" width="4" height="16" rx="1.2"/>', o);
  /** The whiteboard: the plan, a line crossed off per set. */
  const board = (/** @type {any} */ o) => svg("board",
    '<rect class="il-board il-edge" x="5" y="7" width="38" height="31" rx="2"/>'
    + '<path class="il-ink" d="M11 16h14M11 23h18M11 30h10"/>'
    + '<path class="il-hot" d="M31 13l5 5M36 13l-5 5M33 20l5 5M38 20l-5 5"/><path class="il-ink" d="M17 38l-4 7M31 38l4 7"/>', o);
  /** Rest: the bar on the rack, and the word, written by hand. */
  const rest = (/** @type {any} */ o) => svg("rest",
    '<path class="il-rack" d="M60 176V40M300 176V40"/><path class="il-rack__hook" d="M52 70h18v-14M308 70h-18v-14"/>'
    + '<line class="il-bar__edge" x1="20" y1="62" x2="340" y2="62"/><line class="il-bar__steel" x1="20" y1="62" x2="340" y2="62"/>'
    + '<text class="il-hand" x="180" y="136" text-anchor="middle">מנוחה</text><path class="il-ink" d="M110 150c46-5 94-6 140-1"/>', o, "0 0 360 176");

  // ---- The mark and the wordmark ---------------------------------------------------------------
  /**
   * The symbol: a tally of five. Four plates and the bar that strikes through them, one plate
   * in hot iron (today's workout). currentColor is the tile; the plates are cut out of it.
   * @param {{label?: string, cls?: string}} [o]
   */
  function symbol(o) {
    const opts = o || {};
    return `<svg class="il-mark${opts.cls ? " " + esc(opts.cls) : ""}" viewBox="0 0 64 64" ${a11y(opts)} focusable="false">
      <rect class="il-mark__tile" x="1" y="1" width="62" height="62" rx="6"/>
      <rect class="il-mark__cut" x="12" y="19" width="7" height="26" rx="1.5"/><rect class="il-mark__cut" x="21" y="13" width="7" height="38" rx="1.5"/>
      <rect class="il-mark__hot" x="36" y="13" width="7" height="38" rx="1.5"/><rect class="il-mark__cut" x="45" y="19" width="7" height="26" rx="1.5"/>
      <rect class="il-mark__bar" x="4" y="29" width="56" height="6" rx="1.5" transform="rotate(-16 32 32)"/></svg>`;
  }
  /** The wordmark: BOX, a short hot-iron bar slanted 16 degrees like the mark's, LOG. */
  function wordmark(/** @type {{cls?: string}} */ o) {
    const opts = o || {};
    return `<span class="il-wm${opts.cls ? " " + esc(opts.cls) : ""}" role="img" aria-label="BOX-LOG"><span aria-hidden="true">BOX</span><i aria-hidden="true"></i><span aria-hidden="true">LOG</span></span>`;
  }

  // ---- Reactions, drawn in one hand: כבוד (chalk), כבד (plate), חזק (kettlebell) --------------
  const REACT = {
    chalk: '<path d="M10.5 20.5c-3.2.3-5.6-1.8-5.3-4.6.3-2.4 2.6-3.6 4.4-3.2.4-3 3.1-4.9 6-4.4 2.3.4 3.8 2.1 4.2 4 2.4-.6 4.9 1.1 5 3.6.2 2.8-2 4.7-4.6 4.5"/><path d="M12.8 24.6l-.6 2.3M16.6 23.2l.1 3.6M20.4 24.4l.9 2.2M7.6 9.2l-1.8-1.9M25.8 9.8l1.9-1.7M16.4 4.8l.1-2.2"/>',
    plate: '<path d="M16.2 3.6c7 .2 12.3 5.6 12.1 12.6-.2 6.9-5.8 12.1-12.6 11.9C8.8 27.9 3.6 22.3 3.8 15.6 4 8.6 9.4 3.4 16.2 3.6z"/><path d="M16 9.4c3.7 0 6.6 2.9 6.6 6.6 0 3.7-3 6.5-6.7 6.5-3.6-.1-6.4-3-6.4-6.6.1-3.6 2.9-6.5 6.5-6.5z"/><path d="M15.9 14.4c.9 0 1.6.7 1.6 1.6s-.7 1.6-1.6 1.6-1.6-.8-1.6-1.6.7-1.6 1.6-1.6z"/>',
    kettlebell: '<path d="M11.6 11.2c-.3-3.1 1.6-5.6 4.5-5.7 2.9-.1 4.9 2.2 4.6 5.4"/><path d="M9.4 12.6c4.6-1.6 8.8-1.7 13.3.1 2.7 1.6 4 4.8 3.6 8-.4 3.6-2.6 6.2-6.2 6.7-2.6.3-5.3.3-7.9-.1-3.5-.6-5.8-3.4-6-6.9-.2-3.3 1-6.2 3.2-7.8z"/><path d="M13.2 19.2h5.4"/>',
  };
  /** @param {"chalk"|"plate"|"kettlebell"} kind @param {{label?: string}} [o] */
  function reaction(kind, o) {
    const body = Object.prototype.hasOwnProperty.call(REACT, kind) ? REACT[/** @type {keyof typeof REACT} */ (kind)] : "";
    return `<svg class="il-react il-react--${esc(kind)}" viewBox="0 0 32 32" ${a11y(o || {})} focusable="false">${body}</svg>`;
  }

  /** @type {any} */ (window).BoxLogArt = Object.freeze({ bar, symbol, wordmark, reaction, plate, barbell, kettlebell, pair, board, rest });
})();
