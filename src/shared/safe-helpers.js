// @boxlog/safe-helpers (COMM-368): the one source of HTML and CSS-selector escaping, bidi
// isolation, prototype-safe bags, the untrusted-value cleaners and id generation.
// Contract (src/shared/README.md): bump VERSION (and src/shared/package.json) on every behavior
// change; import nothing (this loads first and everything is downstream of it); pure functions
// only, no DOM, storage or network.
// Consumers: bare identifiers through `const esc = SAFE.esc` in src/format.js, src/sanitize.js and
// src/constants.js (classic scripts share one lexical scope), or window.BoxLogSafe (cloud.js).
(function (global) {
  "use strict";

  // Bumped on every behavior change; a consumer repo records the version it vendored.
  const VERSION = "2.0.0";

  // Owned here, not in src/constants.js: cleanId is a security boundary and must not depend on a
  // file that loads later. constants.js reads LIMITS.idLen back, so there is one number.
  const LIMITS = { idLen: 128 };

  // ---------- HTML escaping ----------
  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  // The one HTML escape in the product, for every innerHTML/template-literal sink.
  function esc(str) { return String(str ?? "").replace(/[&<>"']/g, (c) => ESC_MAP[c]); }

  // ---------- Bidi isolation ----------
  // A safety helper, not formatting: in this RTL app, mixed-script text (rep schemes, Latin
  // movement names, weights) interpolated bare is reordered by the Unicode bidi algorithm, and
  // what is painted is a plausible, DIFFERENT workout. One reviewed definition, shared by app.js
  // and cloud.js. Three levels:
  //
  // 1. LINE. Each line goes in its own <bdi> (dir="auto"), so `21-15-9 Thrusters + Pull-ups.
  //    Rx 43/30 ק"ג.` resolves LTR and a Hebrew line RTL. Per line, not per field.
  //    Open product question: an LTR-first line with a Hebrew tail resolves LTR here, while
  //    cloud.js bidiIsolateProse() (the share card) gives any line with Hebrew an RTL base.
  //    Change both or neither (bidi-rtl-geometry.mjs pins the rep scheme at the line start).
  // 2. RUN. Inside an RTL line, `עשיתי 3×5 @ 60 היום` painted `60 @ 5×3`: digits act as R for
  //    adjacent neutrals (UBA N1). Rule: in each stretch with no RTL character, the run spans
  //    first to last anchor (Latin letter or digit) and is isolated only if a neutral sits between
  //    anchors. Outer neutrals (brackets, a final ".") stay with the paragraph (UBA N0, L4), and
  //    contiguous anchors (`Thrusters`, `+12`) are left alone. A run holds no RTL character, so
  //    forcing it LTR cannot flip Hebrew. Runs are isolated only in lines whose first strong
  //    character is RTL: isolating the leading run of an LTR line would hide it from the
  //    first-strong scan and re-create the bug.
  //    <bdi dir="ltr">, not FSI/PDI: markup adds no characters to copied text, and a run like
  //    `3×5 @ 60` has no strong character for dir="auto" to read.
  // 3. CONTAINER. `.mono` states direction:ltr, so `90 ק״ג × 1` painted `ק״ג × 1 90`
  //    (bidi-measurement-order.mjs). bidiUnit() STATES an RTL base for a measurement instead of
  //    inferring it (`1RM משוער 90 ק״ג` starts with a Latin R), with the same run finder.
  //
  // Escaping is unchanged: runs are found on the RAW text (post-escape `&quot;` would read as the
  // word "quot") and every character still leaves through esc(). Never use these in an attribute,
  // <textarea>, <option> or SVG <text>; those keep bare esc().

  // Strong RTL: Hebrew through Mandaic (0590-08FF) plus the presentation forms. Explicit ranges,
  // not \p{Script=...}, so any engine a consumer serves can run it.
  const BIDI_RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
  // The bidi controls break a run: an isolate must never hold half of an unbalanced pair.
  const BIDI_CONTROL_RE = /[\u200E-\u200F\u202A-\u202E\u2066-\u2069]/;
  // Strong LTR, Latin only: a run of another LTR script cannot reorder against itself.
  const BIDI_LTR_RE = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]/;
  // Digits anchor a run without being strong.
  const BIDI_DIGIT_RE = /[0-9]/;
  // Tags and entities, for the already-HTML variant. See bidiAtomsFromHtml.
  const BIDI_HTML_TOKEN_RE = /(<[^>]*>|&[#0-9A-Za-z]{1,10};)/;

  // "R" strong right-to-left · "L" strong Latin letter · "D" digit ·
  // "B" opaque break (a bidi control, or a whole HTML tag) · "N" neutral.
  function bidiClassOf(ch) {
    if (BIDI_RTL_RE.test(ch)) return "R";
    if (BIDI_CONTROL_RE.test(ch)) return "B";
    if (BIDI_LTR_RE.test(ch)) return "L";
    if (BIDI_DIGIT_RE.test(ch)) return "D";
    return "N";
  }

  // A line as a list of atoms: `out` is emitted, `cls` is what the run finder
  // sees. For plain text an atom is one character.
  function bidiAtomsFromText(text) {
    const atoms = [];
    for (let i = 0; i < text.length; i++) atoms.push({ out: text[i], cls: bidiClassOf(text[i]) });
    return bidiJoinPercent(atoms);
  }

  // A percent sign belongs to the number before it (BL-73). Classed neutral, it fell outside
  // the number's isolate, and in a Hebrew sentence "עלייה של 7.8%" painted as "%7.8".
  function bidiJoinPercent(atoms) {
    for (let k = 1; k < atoms.length; k++) {
      if (atoms[k].out === "%" && atoms[k - 1].cls === "D") atoms[k].cls = "D";
    }
    return atoms;
  }

  // bidiHtml's input is ALREADY HTML. A tag is one opaque atom that also breaks a run, so no
  // isolate straddles a tag; an entity (&quot; and the rest of esc()'s output) is one neutral atom.
  // split() with one capturing group puts the tokens at odd indices.
  function bidiAtomsFromHtml(html) {
    const atoms = [];
    const parts = html.split(BIDI_HTML_TOKEN_RE);
    for (let p = 0; p < parts.length; p++) {
      const part = parts[p];
      if (!part) continue;
      if (p % 2 === 1) { atoms.push({ out: part, cls: part.charAt(0) === "<" ? "B" : "N" }); continue; }
      for (let i = 0; i < part.length; i++) atoms.push({ out: part[i], cls: bidiClassOf(part[i]) });
    }
    return bidiJoinPercent(atoms);
  }

  // HTML's first-strong rule over atoms. No strong character: false, and the line is left alone.
  function bidiBaseIsRtl(atoms) {
    for (let i = 0; i < atoms.length; i++) {
      if (atoms[i].cls === "R") return true;
      if (atoms[i].cls === "L") return false;
    }
    return false;
  }

  // The run finder. `escape` is applied to each emitted stretch - esc() for
  // plain text, identity for already-escaped HTML.
  function bidiWrapRuns(atoms, escape) {
    let out = "";
    const emit = (from, to) => {
      if (to <= from) return;
      let s = "";
      for (let k = from; k < to; k++) s += atoms[k].out;
      out += escape(s);
    };
    let i = 0;
    while (i < atoms.length) {
      if (atoms[i].cls === "R" || atoms[i].cls === "B") { emit(i, i + 1); i++; continue; }
      // A maximal stretch with no RTL character and no control/tag in it.
      let j = i;
      while (j < atoms.length && atoms[j].cls !== "R" && atoms[j].cls !== "B") j++;
      let first = -1, last = -1;
      for (let k = i; k < j; k++) {
        if (atoms[k].cls === "L" || atoms[k].cls === "D") { if (first < 0) first = k; last = k; }
      }
      let hasInteriorNeutral = false;
      if (first >= 0) {
        for (let k = first; k <= last; k++) if (atoms[k].cls === "N") { hasInteriorNeutral = true; break; }
      }
      if (hasInteriorNeutral) {
        emit(i, first);
        // lang="en" so a screen reader reads the Latin run in English. Partial by construction:
        // a bare single-word run ("Fran") takes emit(i, j) below, untagged.
        out += '<bdi dir="ltr" lang="en">';
        emit(first, last + 1);
        out += "</bdi>";
        emit(last + 1, j);
      } else {
        emit(i, j);
      }
      i = j;
    }
    return out;
  }

  function bidiSame(v) { return v; }

  // A PLAIN-TEXT value for an innerHTML sink: escaped, each line and each embedded LTR run inside an
  // RTL line isolated. Joined back on "\n", so pre-wrap surfaces break where they did.
  function bidiText(value) {
    return String(value ?? "")
      .split("\n")
      .map((line) => {
        const atoms = bidiAtomsFromText(line);
        return "<bdi>" + (bidiBaseIsRtl(atoms) ? bidiWrapRuns(atoms, esc) : esc(line)) + "</bdi>";
      })
      .join("\n");
  }

  // The same for ALREADY-escaped HTML (a comment body with @mention buttons): one isolate over the
  // whole run, since markup makes splitting on "\n" unsafe.
  function bidiHtml(html) {
    const s = String(html ?? "");
    const atoms = bidiAtomsFromHtml(s);
    return "<bdi>" + (bidiBaseIsRtl(atoms) ? bidiWrapRuns(atoms, bidiSame) : s) + "</bdi>";
  }

  // A MEASUREMENT (number, Hebrew unit, × or @), with its RTL base STATED, so it paints in order
  // inside any container, `.mono` included. Single-line by design.
  function bidiUnit(value) {
    const atoms = bidiAtomsFromText(String(value ?? ""));
    return '<bdi dir="rtl">' + bidiWrapRuns(atoms, esc) + "</bdi>";
  }

  // bidiUnit for already-escaped HTML: readouts with their own markup in one `.mono` box (a date
  // next to a result), where the isolate has to go around both boxes.
  function bidiUnitHtml(html) {
    const atoms = bidiAtomsFromHtml(String(html ?? ""));
    return '<bdi dir="rtl">' + bidiWrapRuns(atoms, bidiSame) + "</bdi>";
  }

  // ---------- CSS selector escaping ----------
  // Escape a value for use inside a CSS attribute selector.
  function cssSel(v) {
    if (typeof CSS !== "undefined" && CSS.escape) return CSS.escape(String(v ?? ""));
    return String(v ?? "").replace(/["\\\]]/g, "\\$&");
  }

  // ---------- Prototype-safe lookup tables ----------
  // Accumulator objects keyed by untrusted strings must have no prototype: a
  // record whose key is "__proto__" (only reachable through an imported
  // backup) must never resolve to Object.prototype.
  function bag() { return Object.create(null); }

  // ---------- Untrusted value cleaners ----------
  // cleanStr strips C0 controls, bidi format controls (an RLO turned "safe_photo<RLO>gnp.exe" into
  // "safe_photoexe.png") and zero-width characters (an invisible name passed "has a name" checks).
  // No member types these; one strip covers every caller in app.js and cloud.js.
  const UNSAFE_STR_RANGES = [
    [0x0000, 0x001f], [0x007f, 0x007f],
    [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff],
  ];
  const UNSAFE_STR_RE = new RegExp(
    "[" + UNSAFE_STR_RANGES.map(([a, b]) => (a === b
      ? String.fromCodePoint(a)
      : String.fromCodePoint(a) + "-" + String.fromCodePoint(b))).join("") + "]",
    "g"
  );
  function cleanStr(v, max) {
    if (typeof v !== "string") return "";
    return v.replace(UNSAFE_STR_RE, "").trim().slice(0, max);
  }
  // The same, keeping tab, LF and CR, for genuinely multi-line fields (a training note lost its
  // line breaks to cleanStr and its lines fused together).
  const MULTILINE_UNSAFE_RANGES = [
    [0x0000, 0x0008], [0x000b, 0x000c], [0x000e, 0x001f], [0x007f, 0x007f],
    [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff],
  ];
  const MULTILINE_UNSAFE_RE = new RegExp(
    "[" + MULTILINE_UNSAFE_RANGES.map(([a, b]) => (a === b
      ? String.fromCodePoint(a)
      : String.fromCodePoint(a) + "-" + String.fromCodePoint(b))).join("") + "]",
    "g"
  );
  function cleanMultilineStr(v, max) {
    if (typeof v !== "string") return "";
    return v.replace(MULTILINE_UNSAFE_RE, "").trim().slice(0, max);
  }
  function cleanNum(v, min, max, fallback) {
    const n = typeof v === "number" ? v : parseFloat(v);
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
  }
  function cleanId(v) {
    const raw = typeof v === "string" ? v : "";
    // opaque identifier: conservative charset, never reaches HTML as markup
    const id = raw.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, LIMITS.idLen);
    return id || null;
  }
  function cleanISODate(v) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(v + "T00:00:00");
    return isNaN(d.getTime()) ? null : v;
  }
  // A missing ts falls back to the record's own date, not the clock: a ts-less legacy record must
  // get the same ts on every load, or last-write-wins between devices trusts a fabricated "now".
  // No fallback date given: Date.now().
  function cleanTs(v, fallbackDateIso) {
    const n = Number(v);
    if (isFinite(n) && n > 0 && n <= 4102444800000) return Math.floor(n); // cap at year 2100
    if (fallbackDateIso) {
      const d = new Date(fallbackDateIso + "T00:00:00Z");
      if (!isNaN(d.getTime())) return d.getTime();
    }
    return Date.now();
  }

  // ---------- Id generation ----------
  function uid(prefix) {
    let r;
    try { r = (self.crypto && self.crypto.randomUUID) ? self.crypto.randomUUID() : null; } catch (e) { r = null; }
    if (!r) {
      try {
        const a = new Uint8Array(16); self.crypto.getRandomValues(a);
        r = Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
      } catch (e) { r = Date.now().toString(36) + Math.random().toString(36).slice(2); }
    }
    return prefix + "-" + r;
  }

  // ---- The product name ----
  // Values in cloud-config.js, accessors here: this file loads first (app.js calls
  // brandChampionTitle() at parse time), and the config is read at CALL time, so a missing config
  // gives the default name instead of a white screen.
  function brandCfg() {
    var c = global.HAIMUNIA_CONFIG;
    return (c && c.brand) || {};
  }
  function brandName() { return brandCfg().appName || "BOX-LOG"; }
  function brandWordmark() { return brandCfg().wordmark || brandName(); }
  function brandChampionTitle() { return brandCfg().championTitle || ("אלוף " + brandName()); }

  // BL-25 (strict CSP): a colour token as a class, never as a style attribute. Takes the
  // colour string a data table holds (var() of a --color- name) and returns its u-bg-* class
  // from app.css; anything else gives "", so no caller can smuggle a value in.
  // test/csp-inline-style-guard.test.mjs checks that every token the tables use has its class.
  function bgClass(value) {
    var m = /^var\(--(?:color-)?([a-z0-9-]+)\)$/.exec(String(value == null ? "" : value).trim());
    return m ? "u-bg-" + m[1] : "";
  }

  // Also bare globals: app.js and cloud.js call these inside template literals, like esc().
  global.brandName = brandName;
  global.brandWordmark = brandWordmark;
  global.brandChampionTitle = brandChampionTitle;
  global.bgClass = bgClass;

  // Frozen: no later script can swap out the one reviewed escape function.
  global.BoxLogSafe = Object.freeze({
    VERSION,
    LIMITS: Object.freeze(LIMITS),
    esc, cssSel, bag,
    bidiText, bidiHtml, bidiUnit, bidiUnitHtml,
    cleanStr, cleanMultilineStr, cleanNum, cleanId, cleanISODate, cleanTs,
    uid,
    brandName, brandWordmark, brandChampionTitle,
    bgClass,
  });
})(typeof window !== "undefined" ? window : globalThis);
