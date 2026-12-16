// @ts-check
"use strict";
// ---- Share cards: PR card and week card -----------------------------------
//
// Pure: data in, canvas out. No network, no Supabase, no storage, no reads of
// any member's data other than what the caller hands in. The Sharing pipeline
// session decides what to pass (and passes only what the member's privacy
// setting allows); this module additionally refuses to draw what it was not
// asked to, so a stray field on `data` can never reach the image:
//
//   * every field is read by name from an allow-list (see build*Layout);
//   * an absolute weight is read only when data.showWeight === true;
//   * the week card has no weight field at all, and no ranking: members keep
//     the order the caller gave them and no position number is ever drawn.
//
// The older gym-era painter in src/community/outward.js draws one fixed card
// from hardcoded colours. It is left alone (this session may not edit it, and
// the strip session removes it); this module shares its conventions - 1080x1350,
// canvas direction "rtl", FSI/LRI isolates instead of <bdi> - but reads its
// colours from the app's CSS tokens at render time.
//
// Classic <script>, wrapped in an IIFE so none of its names join the shared
// global scope. Exposes window.boxlogShareCards.

(function () {
  // ---- Constants: the one place to change look and feel -------------------
  const CARD = Object.freeze({ WIDTH: 1080, HEIGHT: 1350, PAD: 84, MIME: "image/png" });

  // S4 type (tokens.css, BL-100): Assistant for text, Rubik for numbers. The
  // S4 share card itself is redrawn in BL-103.
  const FONT_SANS = '"Assistant", system-ui, sans-serif';
  const FONT_MONO = '"Rubik", "Assistant", system-ui, sans-serif';

  // Design tokens read at render time, so a card is drawn in the member's own
  // theme. Keys are the names the painters use; values are the
  // token (tokens.css). With no document (tests, workers) or a token that does
  // not resolve, the fallback is a CSS system color keyword: never a literal.
  const TOKENS = Object.freeze({
    bg: ["--color-bg", "Canvas"],
    bgTop: ["--color-bg-top", "Canvas"],
    surface2: ["--color-surface-2", "Canvas"],
    hair: ["--color-hair", "GrayText"],
    accentSoft: ["--color-accent-soft", "Canvas"],
    accentSoftInk: ["--color-accent-soft-ink", "CanvasText"],
    surface: ["--color-surface", "Canvas"],
    border: ["--color-border-strong", "GrayText"],
    text: ["--color-text", "CanvasText"],
    muted: ["--color-text-muted", "GrayText"],
    accent: ["--color-accent", "CanvasText"],
    accentFill: ["--color-accent-fill", "Highlight"],
    onAccent: ["--color-on-accent", "HighlightText"],
    pr: ["--color-pr", "CanvasText"],
    progress: ["--color-progress", "Highlight"],
    success: ["--color-success", "Highlight"],
  });
  const MARK_TEXT = "BOX-LOG";
  const FILE_NAME = "box-log.png";

  const NAME_MAX = 18;
  const CIRCLE_NAME_MAX = 28;
  const ROWS_PER_COLUMN = 10;
  const PERCENT_MAX = 999;

  // ---- Pure text helpers --------------------------------------------------
  const FSI = "⁨", LRI = "⁦", RLI = "⁧", PDI = "⁩";
  const HEBREW_RE = /[֐-׿יִ-ﭏ]/;

  /** @param {unknown} v @param {number} max */
  function clean(v, max) {
    return String(v == null ? "" : v)
      .replace(/[\u0000-\u001F\u007F⁦-⁩‎‏‪-‮]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  }
  /** Truncate by code point so an emoji or surrogate pair is never split. @param {unknown} v @param {number} max */
  function truncate(v, max) {
    const chars = Array.from(clean(v, 400));
    return chars.length <= max ? chars.join("") : chars.slice(0, Math.max(1, max - 1)).join("").trimEnd() + "…";
  }
  /** An atomic value (name, result) takes its direction from its own first strong character. @param {string} s */
  function isolate(s) { return s ? FSI + s + PDI : ""; }
  /** A number with its unit: always left to right, so "72.5 kg" never reorders inside Hebrew. @param {string} s */
  function ltr(s) { return s ? LRI + s + PDI : ""; }
  /** Prose containing Hebrew gets an explicit RTL base. @param {string} s */
  function prose(s) { return s ? (HEBREW_RE.test(s) ? RLI : FSI) + s + PDI : ""; }

  /** 72.5 -> "72.5", 80 -> "80", 1234.56 -> "1,234.6". null for non-finite. @param {unknown} n @param {number} [decimals] */
  function formatNumber(n, decimals) {
    const x = typeof n === "number" ? n : Number(n);
    if (n === null || n === "" || !Number.isFinite(x)) return null;
    const d = decimals == null ? 1 : decimals;
    const fixed = Math.abs(x).toFixed(d).replace(/\.?0+$/, "");
    const [int, frac] = fixed.split(".");
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (x < 0 && Number(fixed) !== 0 ? "-" : "") + grouped + (frac ? "." + frac : "");
  }
  /** Signed improvement: "+7.5%". Zero and negative are not an improvement -> null. @param {unknown} p */
  function formatImprovement(p) {
    const x = typeof p === "number" ? p : Number(p);
    if (p === null || p === "" || !Number.isFinite(x) || x <= 0) return null;
    return "+" + formatNumber(Math.min(x, PERCENT_MAX), 1) + "%";
  }
  /** Percent of own target, whole number: "85%". null when unknown. @param {unknown} p */
  function formatPercent(p) {
    const x = typeof p === "number" ? p : Number(p);
    if (p === null || p === "" || p === undefined || !Number.isFinite(x) || x < 0) return null;
    return Math.min(Math.round(x), PERCENT_MAX) + "%";
  }
  /** "2026-10-26" -> "26.10.2026". Anything else -> "". @param {unknown} v */
  function formatDate(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v == null ? "" : v));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : "";
  }
  /** Hebrew plural for "N weeks met". @param {number} n */
  function weeksMetText(n) {
    if (n === 1) return "שבוע אחד ביעד";
    return n + " שבועות ביעד";
  }

  // ---- Layout: PR card ----------------------------------------------------
  /**
   * @typedef {Object} PrData
   * @property {string} memberName
   * @property {string} [memberEmoji]
   * @property {string} [lift]               lift name, for a lift PR
   * @property {number} [percent]            improvement over the previous best, in percent
   * @property {number} [weight]             new best; drawn ONLY when showWeight === true
   * @property {number} [previousWeight]     only used to derive percent when it is missing
   * @property {string} [unit]               default "kg"
   * @property {boolean} [showWeight]
   * @property {string} [date]               YYYY-MM-DD
   * @property {{name: string, result: string, rx?: boolean}} [benchmark]
   * @property {{sets: number, reps: number}} [workout]  a plain set, no record (BL-103)
   * @property {string} [line]               the member's own line, quoted on the card (BL-103)
   */
  /** @param {PrData} data */
  function buildPrLayout(data) {
    const d = data || /** @type {PrData} */ ({});
    const member = { name: truncate(d.memberName, NAME_MAX), emoji: truncate(d.memberEmoji, 2) };
    const dateText = formatDate(d.date);
    const base = { member, dateText, line: truncate(d.line, 80) };

    if (d.benchmark && typeof d.benchmark === "object") {
      const b = d.benchmark;
      return Object.assign(base, {
        kind: "benchmark",
        chip: "בנצ'מרק",
        title: truncate(b.name, 28),
        hero: truncate(b.result, 14),
        heroLabel: "תוצאה",
        badge: b.rx === false ? "מותאם" : "Rx",
        weightText: null,
      });
    }

    if (d.workout && typeof d.workout === "object") {
      const sets = Math.max(1, Math.floor(Number(d.workout.sets) || 1)), reps = Math.max(0, Math.floor(Number(d.workout.reps) || 0));
      let weightText = null;
      if (d.showWeight === true) { const w = formatNumber(d.weight, 1); if (w) weightText = w + " " + (clean(d.unit, 6) || "kg"); }
      return Object.assign(base, { kind: "set", chip: "אימון", title: truncate(d.lift, 28), hero: `${sets}×${reps}`, heroLabel: "סטים × חזרות", badge: "", weightText });
    }

    let percent = typeof d.percent === "number" ? d.percent : null;
    if (percent === null && Number(d.previousWeight) > 0 && Number(d.weight) > 0) {
      // Deriving a percent from two weights is not showing a weight.
      percent = (Number(d.weight) / Number(d.previousWeight) - 1) * 100;
    }
    const improvement = formatImprovement(percent);
    let weightText = null;
    if (d.showWeight === true) {
      const w = formatNumber(d.weight, 1);
      if (w) weightText = w + " " + (clean(d.unit, 6) || "kg");
    }
    return Object.assign(base, {
      kind: "lift",
      chip: "שיא אישי",
      title: truncate(d.lift, 28),
      hero: improvement || "שיא חדש",
      heroLabel: improvement ? "שיפור לעומת השיא הקודם" : "",
      badge: "",
      weightText,
    });
  }

  // ---- Layout: week card --------------------------------------------------
  /**
   * @typedef {Object} WeekMember
   * @property {string} name
   * @property {string} [emoji]
   * @property {boolean} [trained]     trained at least once this week
   * @property {number} [percent]       legacy input, read only as "trained" when above 0
   * @property {boolean} [paused]
   *
   * @typedef {Object} WeekData
   * @property {string} circleName
   * @property {string} [circleEmoji]
   * @property {"couple"|"friends"} [type]
   * @property {{label?: string, members: WeekMember[]}[]} weeks   one for friends, up to two for a couple
   */
  /** @param {WeekData} data */
  function buildWeekLayout(data) {
    const d = data || /** @type {WeekData} */ ({});
    const couple = d.type === "couple";
    const src = Array.isArray(d.weeks) ? d.weeks.slice(0, couple ? 2 : 1) : [];
    /** @type {{title: string, rows: any[]}[]} */
    let columns = src.map((w) => ({
      title: truncate(w && w.label, 24),
      rows: (Array.isArray(w && w.members) ? w.members : []).slice(0, 20).map(buildMemberRow),
    }));
    // A big friends circle would make rows unreadably thin: split into two
    // columns, in the caller's order (never sorted - that would be a ranking).
    if (!couple && columns.length === 1 && columns[0].rows.length > ROWS_PER_COLUMN) {
      const all = columns[0].rows;
      columns = [
        { title: columns[0].title, rows: all.slice(0, ROWS_PER_COLUMN) },
        { title: "", rows: all.slice(ROWS_PER_COLUMN) },
      ];
    }
    return {
      kind: "week",
      chip: "השבוע",
      circle: { name: truncate(d.circleName, CIRCLE_NAME_MAX), emoji: truncate(d.circleEmoji, 2) },
      columns,
    };
  }
  // ---- Layout: month card (BL-75) -------------------------------------------
  /**
   * @typedef {Object} MonthData
   * @property {string} monthLabel           "נובמבר 2026"
   * @property {string} [memberName]
   * @property {string} [memberEmoji]
   * @property {number} workouts             training days
   * @property {number} prs                  new PRs, once per lift per day
   * @property {string} [topLift]            the lift done on the most days
   * @property {number} [topLiftDays]
   * @property {number|null} [together]      days trained together; null outside a circle
   * @property {number|null} [weeksMet]      weeks met; null with no target
   */
  /** The member's own month, never beside anyone else's: no ranking, no comparison, no weight. @param {MonthData} data */
  function buildMonthLayout(data) {
    const d = data || /** @type {MonthData} */ ({});
    const n = (/** @type {unknown} */ v) => Math.max(0, Math.floor(Number(v) || 0));
    const tiles = [
      { value: n(d.workouts), label: n(d.workouts) === 1 ? "אימון" : "אימונים" },
      { value: n(d.prs), label: n(d.prs) === 1 ? "שיא חדש" : "שיאים חדשים" },
    ];
    if (d.together != null) tiles.push({ value: n(d.together), label: n(d.together) === 1 ? "יום יחד" : "ימים יחד" });
    if (d.weeksMet != null) tiles.push({ value: n(d.weeksMet), label: n(d.weeksMet) === 1 ? "שבוע ביעד" : "שבועות ביעד" });
    const days = n(d.topLiftDays);
    return {
      kind: "month",
      chip: truncate(d.monthLabel, 24),
      member: { name: truncate(d.memberName, NAME_MAX), emoji: truncate(d.memberEmoji, 2) },
      tiles,
      topLift: d.topLift ? truncate(d.topLift, 28) : "",
      topLiftLine: d.topLift ? (days === 1 ? "יום אחד" : `${days} ימים`) : "",
    };
  }
  /** @param {WeekMember} m */
  function buildMemberRow(m) {
    // BL-107b: the week card says who trained, never who trained more: no percent, no bar, no weeks
    // met beside each other (BL-73). `trained` comes from the caller; old data falls back to a percent.
    const x = m || /** @type {WeekMember} */ ({});
    const paused = x.paused === true;
    const trained = !paused && (x.trained === true || (x.trained == null && Number(x.percent) > 0));
    return { name: truncate(x.name, NAME_MAX), emoji: truncate(x.emoji, 2), paused, trained };
  }

  // ---- Canvas plumbing ----------------------------------------------------
  /**
   * Colours from the document's tokens, read now. A custom property reads back
   * unresolved (light-dark(...), color-mix(...)), so each is resolved the way
   * the page resolves it: through a probe element's computed color.
   */
  function readColors() {
    /** @type {Record<string, string>} */
    const out = {};
    let probe = null;
    try {
      if (typeof document !== "undefined" && document.body && typeof getComputedStyle === "function") {
        probe = document.createElement("span");
        probe.style.cssText = "position:absolute;visibility:hidden;width:0;height:0";
        document.body.appendChild(probe);
      }
    } catch (e) { probe = null; }
    for (const key of Object.keys(TOKENS)) {
      const [name, fallback] = TOKENS[/** @type {keyof typeof TOKENS} */ (key)];
      let v = "";
      if (probe) {
        try { probe.style.color = ""; probe.style.color = `var(${name})`; v = getComputedStyle(probe).color; } catch (e) { v = ""; }
      }
      out[key] = v || fallback;
    }
    if (probe) probe.remove();
    return out;
  }
  function newCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = CARD.WIDTH;
    canvas.height = CARD.HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no_canvas");
    ctx.direction = "rtl";
    ctx.textBaseline = "alphabetic";
    return { canvas, ctx };
  }
  /** Shrink-then-truncate a string to a pixel width. @param {CanvasRenderingContext2D} ctx @param {string} text @param {number} maxW */
  function fitText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    const chars = Array.from(text);
    while (chars.length > 1 && ctx.measureText(chars.join("") + "…").width > maxW) chars.pop();
    return chars.join("").trimEnd() + "…";
  }
  /** Largest font size (<= start) at which `text` fits `maxW`. @param {CanvasRenderingContext2D} ctx @param {string} text @param {number} start @param {number} maxW @param {(px:number)=>string} font */
  function fitSize(ctx, text, start, maxW, font) {
    let px = start;
    ctx.font = font(px);
    while (px > 40 && ctx.measureText(text).width > maxW) { px -= 6; ctx.font = font(px); }
    return px;
  }
  /** @param {CanvasRenderingContext2D} ctx */
  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  /** The S4 mark (a cobalt tile with a soft band) and the wordmark in Rubik, right-aligned at x. @param {CanvasRenderingContext2D} ctx @param {Record<string,string>} c */
  function drawMark(ctx, c, x, baseline, size) {
    ctx.textAlign = "right";
    ctx.fillStyle = c.text;
    ctx.font = `700 ${size}px ${FONT_MONO}`;
    const t = ltr(MARK_TEXT);
    ctx.fillText(t, x, baseline);
    const w = ctx.measureText(t).width;
    const s = size * 0.9, tx = x - w - 14 - s, ty = baseline - s + 2;
    ctx.fillStyle = c.accentFill;
    roundRect(ctx, tx, ty, s, s, s * 0.28);
    ctx.fill();
    ctx.fillStyle = c.accentSoft;
    ctx.fillRect(tx + s * 0.66, ty + s * 0.18, s * 0.2, s * 0.64);
  }
  /** S4 ground (the top tone fading into the well), the mark, the date, and the kind as a soft pill. @param {CanvasRenderingContext2D} ctx @param {Record<string,string>} c @param {string} chip @param {string} [date] */
  function drawFrame(ctx, c, chip, date) {
    const { WIDTH: W, HEIGHT: H, PAD } = CARD;
    const g = ctx.createLinearGradient(0, 0, W * 0.35, H);
    g.addColorStop(0, c.bgTop);
    g.addColorStop(1, c.surface2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = c.hair;
    ctx.lineWidth = 3;
    roundRect(ctx, 18, 18, W - 36, H - 36, 56);
    ctx.stroke();
    drawMark(ctx, c, W - PAD, 128, 40);
    if (date) {
      ctx.textAlign = "left";
      ctx.fillStyle = c.muted;
      ctx.font = `500 32px ${FONT_MONO}`;
      ctx.fillText(ltr(date), PAD, 126);
    }
    ctx.font = `700 32px ${FONT_SANS}`;
    const chipText = isolate(chip);
    const chipW = ctx.measureText(chipText).width + 56;
    ctx.fillStyle = c.accentSoft;
    roundRect(ctx, W / 2 - chipW / 2, 152, chipW, 58, 29);
    ctx.fill();
    ctx.fillStyle = c.accentSoftInk;
    ctx.textAlign = "center";
    ctx.fillText(chipText, W / 2, 192);
  }
  /** The member's own line, quoted, near the foot. @param {CanvasRenderingContext2D} ctx @param {Record<string,string>} c @param {string} [line] */
  function drawFooter(ctx, c, line) {
    const { WIDTH: W, HEIGHT: H, PAD } = CARD;
    if (!line) return;
    ctx.textAlign = "center";
    ctx.fillStyle = c.text;
    ctx.font = `600 40px ${FONT_SANS}`;
    ctx.fillText(fitText(ctx, prose("\"" + line + "\""), W - PAD * 2), W / 2, H - 120);
  }

  // ---- renderPrCard -------------------------------------------------------
  /** @param {PrData} data @returns {HTMLCanvasElement} */
  function renderPrCard(data) {
    const L = buildPrLayout(data);
    const c = readColors();
    const { canvas, ctx } = newCanvas();
    const { WIDTH: W, PAD } = CARD;
    const cx = W / 2, maxW = W - PAD * 2;
    drawFrame(ctx, c, L.kind === "lift" || L.kind === "benchmark" ? "★ " + L.chip : L.chip, L.dateText);

    ctx.textAlign = "center";
    ctx.font = `400 150px ${FONT_SANS}`;
    ctx.fillStyle = c.text;
    if (L.member.emoji) ctx.fillText(L.member.emoji, cx, 400);

    ctx.fillStyle = c.text;
    ctx.font = `800 60px ${FONT_SANS}`;
    ctx.fillText(fitText(ctx, isolate(L.member.name), maxW), cx, 500);

    ctx.fillStyle = c.muted;
    ctx.font = `600 38px ${FONT_SANS}`;
    ctx.fillText(L.kind === "benchmark" ? "סיימ/ה בנצ'מרק" : L.kind === "set" ? "רשמ/ה אימון" : "שבר/ה שיא אישי", cx, 566);

    ctx.fillStyle = c.text;
    ctx.font = `800 78px ${FONT_SANS}`;
    ctx.fillText(fitText(ctx, prose(L.title), maxW), cx, 690);

    // Hero: the improvement (lift) or the result (benchmark), mono, energy.
    const heroText = (L.kind === "lift" && L.hero.startsWith("+")) || L.kind === "set" ? ltr(L.hero) : isolate(L.hero);
    const heroFont = (/** @type {number} */ px) => `600 ${px}px ${FONT_MONO}`;
    const px = fitSize(ctx, heroText, 230, maxW, heroFont);
    ctx.font = heroFont(px);
    ctx.fillStyle = c.pr;
    ctx.fillText(heroText, cx, 900);

    if (L.heroLabel) {
      ctx.fillStyle = c.muted;
      ctx.font = `600 38px ${FONT_SANS}`;
      ctx.fillText(L.heroLabel, cx, 970);
    }
    if (L.badge) {
      ctx.font = `800 40px ${FONT_SANS}`;
      const t = isolate(L.badge);
      const bw = ctx.measureText(t).width + 72;
      ctx.fillStyle = c.surface;
      roundRect(ctx, cx - bw / 2, 1000, bw, 70, 35);
      ctx.fill();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = c.accent;
      ctx.fillText(t, cx, 1049);
    }
    if (L.weightText) {
      ctx.font = `700 52px ${FONT_MONO}`;
      const t = ltr(L.weightText);
      const bw = Math.min(maxW, ctx.measureText(t).width + 96);
      ctx.fillStyle = c.surface;
      roundRect(ctx, cx - bw / 2, 1030, bw, 100, 26);
      ctx.fill();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = c.accent;
      ctx.fillText(t, cx, 1098);
    }
    drawFooter(ctx, c, L.line);
    return canvas;
  }

  // ---- renderWeekCard -----------------------------------------------------
  /** @param {WeekData} data @returns {HTMLCanvasElement} */
  function renderWeekCard(data) {
    const L = buildWeekLayout(data);
    const c = readColors();
    const { canvas, ctx } = newCanvas();
    const { WIDTH: W, HEIGHT: H, PAD } = CARD;
    drawFrame(ctx, c, L.chip);

    ctx.textAlign = "center";
    ctx.font = `400 110px ${FONT_SANS}`;
    ctx.fillStyle = c.text;
    if (L.circle.emoji) ctx.fillText(L.circle.emoji, W / 2, 310);
    ctx.font = `800 68px ${FONT_SANS}`;
    ctx.fillText(fitText(ctx, isolate(L.circle.name), W - PAD * 2), W / 2, 400);

    const top = 450, bottom = H - 170;
    const gap = 40;
    const n = Math.max(1, L.columns.length);
    const colW = (W - PAD * 2 - gap * (n - 1)) / n;
    const compact = n > 1;
    L.columns.forEach((col, i) => {
      // RTL: the first column is on the right.
      const right = W - PAD - i * (colW + gap);
      const left = right - colW;
      let y = top;
      if (col.title) {
        ctx.textAlign = "right";
        ctx.fillStyle = c.muted;
        ctx.font = `600 32px ${FONT_SANS}`;
        ctx.fillText(fitText(ctx, isolate(col.title), colW), right, y + 24);
        y += 54;
      }
      const rows = Math.max(1, col.rows.length);
      const rowH = Math.min(150, (bottom - y) / rows);
      // Few rows: centre the block in the free space instead of hugging the top.
      y += Math.max(0, ((bottom - y) - rowH * rows) / 2) * 0.6;
      const nameSize = Math.round(Math.min(compact ? 34 : 42, rowH * 0.36));
      col.rows.forEach((r, k) => {
        const ry = y + k * rowH;
        const base = ry + rowH * 0.44;
        ctx.textAlign = "right";
        ctx.fillStyle = r.paused ? c.muted : c.text;
        ctx.font = `700 ${nameSize}px ${FONT_SANS}`;
        const label = (r.emoji ? r.emoji + " " : "") + isolate(r.name);
        const markW = compact ? 150 : 200;
        ctx.fillText(fitText(ctx, label, colW - markW - 12), right, base);
        ctx.textAlign = "left";
        if (r.paused) {
          ctx.fillStyle = c.muted;
          ctx.font = `600 ${nameSize}px ${FONT_SANS}`;
          ctx.fillText("בהפסקה", left, base);
        } else if (r.trained) {
          ctx.fillStyle = c.success;
          ctx.font = `700 ${nameSize}px ${FONT_SANS}`;
          ctx.fillText("✓ התאמנו", left, base);
        }
        // A quiet rule between rows; nothing that measures one member against another.
        ctx.fillStyle = c.surface;
        roundRect(ctx, left, ry + rowH * 0.62, colW, 3, 1.5);
        ctx.fill();
      });
    });
    drawFooter(ctx, c, "");
    return canvas;
  }

  // ---- renderMonthCard (BL-75) --------------------------------------------
  /** @param {MonthData} data @returns {HTMLCanvasElement} */
  function renderMonthCard(data) {
    const L = buildMonthLayout(data);
    const c = readColors();
    const { canvas, ctx } = newCanvas();
    const { WIDTH: W, PAD } = CARD;
    const cx = W / 2, maxW = W - PAD * 2;
    drawFrame(ctx, c, L.chip);

    ctx.textAlign = "center";
    let y = 300;
    if (L.member.emoji) {
      ctx.font = `400 100px ${FONT_SANS}`;
      ctx.fillStyle = c.text;
      ctx.fillText(L.member.emoji, cx, y + 40);
      y += 110;
    }
    ctx.fillStyle = c.text;
    ctx.font = `800 58px ${FONT_SANS}`;
    ctx.fillText(fitText(ctx, isolate(L.member.name || "החודש שלי"), maxW), cx, y + 30);
    if (L.member.name) {
      ctx.fillStyle = c.muted;
      ctx.font = `600 36px ${FONT_SANS}`;
      ctx.fillText("החודש שלי", cx, y + 84);
    }

    // Two tiles a row, the first on the right (RTL).
    const gap = 32, tileW = (maxW - gap) / 2, tileH = 200;
    const top = y + 130;
    L.tiles.forEach((t, i) => {
      const row = Math.floor(i / 2), col = i % 2;
      const right = W - PAD - col * (tileW + gap);
      const tx = right - tileW, ty = top + row * (tileH + gap);
      ctx.fillStyle = c.surface;
      roundRect(ctx, tx, ty, tileW, tileH, 32);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.fillStyle = t.value > 0 ? c.accent : c.muted;
      ctx.font = `600 104px ${FONT_MONO}`;
      ctx.fillText(t.value > 0 ? ltr(String(t.value)) : "—", tx + tileW / 2, ty + 116);
      ctx.fillStyle = c.muted;
      ctx.font = `600 36px ${FONT_SANS}`;
      ctx.fillText(fitText(ctx, t.label, tileW - 32), tx + tileW / 2, ty + 172);
    });
    if (L.topLift) {
      const rows = Math.ceil(L.tiles.length / 2);
      const ly = top + rows * (tileH + gap) + 60;
      ctx.textAlign = "center";
      ctx.fillStyle = c.muted;
      ctx.font = `600 36px ${FONT_SANS}`;
      ctx.fillText("התרגיל של החודש", cx, ly);
      ctx.fillStyle = c.text;
      ctx.font = `800 60px ${FONT_SANS}`;
      ctx.fillText(fitText(ctx, isolate(L.topLift), maxW), cx, ly + 72);
      ctx.fillStyle = c.muted;
      ctx.font = `600 36px ${FONT_SANS}`;
      ctx.fillText(L.topLiftLine, cx, ly + 124);
    }
    return canvas;
  }

  // ---- shareCard ----------------------------------------------------------
  /** @param {any} canvas @returns {Promise<Blob>} */
  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      if (canvas && typeof canvas.convertToBlob === "function") { canvas.convertToBlob({ type: CARD.MIME }).then(resolve, reject); return; }
      if (!canvas || typeof canvas.toBlob !== "function") { reject(new Error("no_canvas")); return; }
      canvas.toBlob((/** @type {Blob|null} */ b) => (b ? resolve(b) : reject(new Error("no_canvas"))), CARD.MIME);
    });
  }
  /** Build the File before the tap: iOS drops the user activation across an await. @param {any} canvas */
  async function canvasToFile(canvas) {
    return new File([await canvasToBlob(canvas)], FILE_NAME, { type: CARD.MIME });
  }
  /** @param {File} file */
  function downloadFile(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  /**
   * Share the PNG as a file through the system share sheet (WhatsApp is the
   * target). The decision "shared as a file alone" means `text` is NOT sent
   * with the file unless opts.includeText is true, because WhatsApp and iOS
   * drop or mangle a text+file pair. Falls back to downloading the PNG.
   * Call it from a tap; for the fastest path pass a File made earlier with
   * canvasToFile().
   *
   * @param {any} canvasOrFile
   * @param {string} [text]
   * @param {{includeText?: boolean}} [opts]
   * @returns {Promise<"shared"|"cancelled"|"downloaded"|"failed">}
   */
  async function shareCard(canvasOrFile, text, opts) {
    let file;
    try {
      file = typeof File === "function" && canvasOrFile instanceof File ? canvasOrFile : await canvasToFile(canvasOrFile);
    } catch (e) { return "failed"; }
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function"
        && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        /** @type {ShareData} */
        const payload = { files: [file] };
        if (opts && opts.includeText && text) payload.text = String(text);
        await navigator.share(payload);
        return "shared";
      }
    } catch (err) {
      if (err && /** @type {any} */ (err).name === "AbortError") return "cancelled";
      // Any other share failure falls through to the download.
    }
    try { downloadFile(file); return "downloaded"; } catch (e) { return "failed"; }
  }

  /** Warm the webfonts the cards use; a canvas paints only what is already loaded. */
  async function ensureFonts() {
    if (typeof document === "undefined" || !document.fonts || typeof document.fonts.load !== "function") return;
    const faces = ['700 60px "Assistant"', '600 38px "Assistant"', '400 32px "Assistant"', '600 60px "Rubik"'];
    try { await Promise.all(faces.map((f) => document.fonts.load(f, "אב0123"))); } catch (e) { /* fallback face */ }
  }

  const api = { renderPrCard, renderWeekCard, renderMonthCard, shareCard };
  if (typeof window !== "undefined") {
    /** @type {any} */ (window).boxlogShareCards = Object.assign({}, api, { canvasToFile, ensureFonts });
  }
  // Node (tests): the pure layout half, no canvas needed.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { buildPrLayout, buildWeekLayout, buildMonthLayout, truncate, formatNumber, formatImprovement, formatPercent, formatDate, weeksMetText, readColors, CARD };
  }
})();
