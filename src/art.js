// @ts-check
"use strict";
// ---- The illustration set (BL-82) --------------------------------------------------------
//
// Four small drawings for headers and empty states: a barbell, a kettlebell, two shoes
// (trained together) and a calendar page. Inline SVG, drawn only in token colors through
// classes (.art-*, index.html), so they follow the palette and the theme with no literal.
// Decorative by default (aria-hidden); pass a label to make one an image with a name.
//
// Classic <script>, wrapped in an IIFE; publishes window.BoxLogArt. Loaded before app.js;
// every caller guards on it, so a missing file degrades to text-only (sw.js OPTIONAL_ASSETS).
(function () {
  /** @param {string} s */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c);
  /**
   * @param {string} name @param {string} body @param {{label?: string, size?: "sm"|"md"|"lg"}} [o]
   */
  function svg(name, body, o) {
    const opts = o || {};
    const a11y = opts.label ? `role="img" aria-label="${esc(opts.label)}"` : 'aria-hidden="true"';
    return `<svg class="art art--${opts.size || "md"} art-${name}" viewBox="0 0 48 48" ${a11y} focusable="false">${body}</svg>`;
  }
  const barbell = (/** @type {any} */ o) => svg("barbell",
    '<path class="art-ink" d="M6 24h36"/>'
    + '<rect class="art-fill art-fill--pr" x="10" y="14" width="5" height="20" rx="1.5"/><rect class="art-fill art-fill--progress" x="16" y="17" width="4" height="14" rx="1.5"/>'
    + '<rect class="art-fill art-fill--pr" x="33" y="14" width="5" height="20" rx="1.5"/><rect class="art-fill art-fill--progress" x="28" y="17" width="4" height="14" rx="1.5"/>', o);
  const kettlebell = (/** @type {any} */ o) => svg("kettlebell",
    '<path class="art-ink" d="M17 22c-1-8 15-8 14 0"/>'
    + '<path class="art-fill art-fill--pr" d="M24 18c8 0 13 6 13 13 0 4-2 7-4 8H15c-2-1-4-4-4-8 0-7 5-13 13-13z"/>'
    + '<path class="art-shine" d="M17 27c1-3 3-5 6-5"/>', o);
  const shoe = (x, y, tone) => `<g transform="translate(${x} ${y})"><path class="art-fill art-fill--${tone}" d="M2 14V7c0-1 1-2 2-2h4l3 4 7 2c2 .5 3 2 3 3.5V14z"/><path class="art-ink" d="M2 15.5h19"/></g>`;
  const shoes = (/** @type {any} */ o) => svg("shoes", shoe(4, 22, "progress") + shoe(22, 14, "violet"), o);
  const calendar = (/** @type {any} */ o) => svg("calendar",
    '<rect class="art-ink" x="8" y="11" width="32" height="29" rx="4"/>'
    + '<path class="art-fill art-fill--accent" d="M8 15a4 4 0 0 1 4-4h24a4 4 0 0 1 4 4v4H8z"/>'
    + '<path class="art-ink" d="M16 8v6M32 8v6"/>'
    + '<circle class="art-fill art-fill--progress" cx="17" cy="27" r="2.2"/><circle class="art-fill art-fill--progress" cx="24" cy="27" r="2.2"/><circle class="art-dot" cx="31" cy="27" r="2.2"/>'
    + '<circle class="art-dot" cx="17" cy="34" r="2.2"/><circle class="art-dot" cx="24" cy="34" r="2.2"/>', o);
  /** @type {any} */ (window).BoxLogArt = Object.freeze({ barbell, kettlebell, shoes, calendar });
})();
