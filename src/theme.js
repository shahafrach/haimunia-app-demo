// @ts-check
"use strict";
// Appearance, on the device only (localStorage, read before paint by theme-init.js): data-theme
// (absent = system), data-transparency, data-style (sky | poster | calm, BL-132) and data-phase
// (the clock's part of the day). Colors are tokens. Publishes window.BoxLogTheme.

(function () {
  const KEYS = Object.freeze({
    theme: "haimunia-demo:theme",
    transparency: "haimunia-demo:transparency",
    style: "haimunia-demo:style",
  });

  /** "auto" is the stored word for "follow the system". */
  const THEMES = Object.freeze([
    Object.freeze({ id: "light", name: "בהיר" }),
    Object.freeze({ id: "dark", name: "כהה" }),
    Object.freeze({ id: "auto", name: "לפי המערכת" }),
  ]);
  const STYLES = Object.freeze([
    Object.freeze({ id: "sky", name: "שמיים חיים" }),
    Object.freeze({ id: "poster", name: "פוסטר" }),
    Object.freeze({ id: "calm", name: "רגוע" }),
  ]);
  const DEFAULTS = Object.freeze({ theme: "auto", transparency: "off", style: "sky" });
  const RETIRED_PALETTE_KEY = "haimunia-demo:palette";

  /** @param {unknown} v */
  function normalizeTheme(v) {
    return v === "light" || v === "dark" || v === "auto" ? v : DEFAULTS.theme;
  }
  /** @param {unknown} v */
  function normalizeTransparency(v) {
    return v === "on" || v === "off" ? v : DEFAULTS.transparency;
  }
  /** @param {unknown} v */
  function normalizeStyle(v) {
    return v === "sky" || v === "poster" || v === "calm" ? v : DEFAULTS.style;
  }
  /** The sky's phase for an hour (theme-init.js has the same cuts). @param {number} hour */
  function phaseFor(hour) {
    const h = Math.floor(Number(hour)) % 24;
    return h >= 5 && h < 11 ? "morning" : h >= 11 && h < 16 ? "noon" : h >= 16 && h < 19 ? "evening" : "night";
  }
  /** @param {Storage | null | undefined} storage */
  function read(storage) {
    const get = (/** @type {string} */ k) => { try { return storage ? storage.getItem(k) : null; } catch (e) { return null; } };
    return {
      theme: normalizeTheme(get(KEYS.theme)),
      transparency: normalizeTransparency(get(KEYS.transparency)),
      style: normalizeStyle(get(KEYS.style)),
    };
  }

  /**
   * @param {"theme"|"transparency"|"style"} kind
   * @param {string} value
   * @param {Storage | null | undefined} storage
   */
  function write(kind, value, storage) {
    try { if (storage) storage.setItem(KEYS[kind], value); } catch (e) { /* private mode: the choice lasts this session only */ }
  }

  /** The OS asks for less transparency. */
  function reducedTransparency() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-transparency: reduce)").matches); } catch (e) { return false; }
  }
  /** Can this browser blur what is behind a surface at all? */
  function blurSupported() {
    try {
      return !!(window.CSS && window.CSS.supports && (window.CSS.supports("backdrop-filter", "blur(1px)") || window.CSS.supports("-webkit-backdrop-filter", "blur(1px)")));
    } catch (e) { return false; }
  }
  /** No light-dark(): the light theme only. */
  function darkSupported() {
    try { return !!(window.CSS && window.CSS.supports && window.CSS.supports("color", "light-dark(Canvas, CanvasText)")); } catch (e) { return true; }
  }

  /** The theme that is actually on screen: "light" or "dark". @param {string} theme */
  function resolveTheme(theme) {
    if (!darkSupported()) return "light";
    if (theme === "light" || theme === "dark") return theme;
    try { return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; } catch (e) { return "light"; }
  }

  /**
   * Stamp the attributes. Idempotent; safe before any render.
   * @param {Document} doc
   * @param {{theme?: string, transparency?: string, style?: string}} prefs
   */
  function apply(doc, prefs) {
    const root = doc.documentElement;
    const theme = normalizeTheme(prefs.theme);
    const transparency = normalizeTransparency(prefs.transparency);
    const look = normalizeStyle(prefs.style);
    root.setAttribute("data-style", look);
    root.setAttribute("data-phase", phaseFor(new Date().getHours()));
    root.removeAttribute("data-palette");
    try { const ls = doc.defaultView && doc.defaultView.localStorage; if (ls) ls.removeItem(RETIRED_PALETTE_KEY); } catch (e) { /* private mode */ }
    if (theme === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", theme);
    root.setAttribute("data-transparency", transparency);
    syncChromeColor(doc);
    return { theme, transparency, style: look };
  }

  /** The browser chrome takes --color-bg (a probe resolves it); one live meta tag. @param {Document} doc */
  function syncChromeColor(doc) {
    try {
      const view = doc.defaultView;
      if (!view || !doc.body) return;
      const probe = doc.createElement("span");
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText = "position:absolute;width:0;height:0;visibility:hidden;background-color:var(--color-bg)";
      doc.body.appendChild(probe);
      const rgb = view.getComputedStyle(probe).backgroundColor;
      probe.remove();
      const m = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(rgb || "");
      if (!m) return;
      const hex = "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
      const tags = doc.querySelectorAll('meta[name="theme-color"]');
      tags.forEach((t, i) => { if (i === 0) { t.setAttribute("content", hex); t.removeAttribute("media"); } else t.remove(); });
    } catch (e) { /* cosmetic only */ }
  }

  /** @type {Record<string, any>} */
  const api = {
    KEYS, THEMES, STYLES, DEFAULTS,
    normalizeTheme, normalizeTransparency, normalizeStyle, phaseFor,
    read, write, apply, resolveTheme, syncChromeColor,
    reducedTransparency, blurSupported, darkSupported,
  };
  /** @type {any} */ (window).BoxLogTheme = Object.freeze(api);
})();
