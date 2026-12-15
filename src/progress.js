// @ts-check
"use strict";
// ---- Progress: the numbers behind the post-workout moment and the Progress tab
//
// Pure: arrays in, plain objects out. No DOM, no storage, no clock (callers pass
// `today`), so test/progress.test.mjs runs it with no browser. app.js draws what
// this returns.
//
// The rules it keeps (docs/circles/decisions.md, docs/design/research.md):
//   * A PR is a real rep-max record: more weight than any earlier set at the
//     same rep count. A first time at a rep count is not a PR (nothing to beat),
//     and nothing is a PR before there is history (minPrior sets of that lift).
//   * An estimated 1RM exists only for sets of 10 reps or fewer, and is always
//     called an estimate. Above 10 reps the formulas stop being trustworthy.
//   * The week starts on Sunday. Counting weeks met never resets anything and a
//     missed week is just a neutral empty square.
//   * A lower result is "flat or lower", never bad: no word or color of failure.
//
// Classic <script>, wrapped in an IIFE; publishes window.BoxLogProgress and, for
// the Node tests, module.exports.

(function () {
  const E1RM_MAX_REPS = 10;
  const DAY_MS = 86400000;

  /** @typedef {{id?: string, exerciseId?: string, date: string, ts?: number, type?: string, weight: number, reps: number, sets?: number, est1RM?: number, isPR?: boolean}} SetEntry */

  /** @param {unknown} n */
  const num = (n) => (typeof n === "number" && isFinite(n) ? n : 0);
  /** @param {number} x */
  const round1 = (x) => Math.round(x * 10) / 10;

  /** Epley, the formula the log screen already uses. @param {number} weight @param {number} reps */
  function epley(weight, reps) {
    if (reps <= 1) return weight;
    return Math.round(weight * (1 + reps / 30) * 10) / 10;
  }

  /** A set an estimate may be made from: weighted, reps mode, 1 to 10 reps. @param {SetEntry} e */
  function e1rmEligible(e) {
    return !!e && e.type !== "duration" && num(e.weight) > 0 && num(e.reps) >= 1 && num(e.reps) <= E1RM_MAX_REPS;
  }

  /** @param {SetEntry} a @param {SetEntry} b */
  function byTime(a, b) {
    return String(a.date).localeCompare(String(b.date)) || num(a.ts) - num(b.ts);
  }

  /**
   * One point per day for one lift: the best estimate of that day, from eligible
   * sets only. `real` is true when the day's best set was a single (reps = 1), a
   * tested max rather than an estimate.
   * @param {SetEntry[]} list every entry of ONE exercise
   * @returns {{date: string, e1rm: number, weight: number, reps: number, real: boolean}[]}
   */
  function e1rmSeries(list) {
    /** @type {Map<string, {date: string, e1rm: number, weight: number, reps: number, real: boolean}>} */
    const byDay = new Map();
    for (const e of list) {
      if (!e1rmEligible(e)) continue;
      const est = epley(e.weight, e.reps);
      const cur = byDay.get(e.date);
      if (!cur || est > cur.e1rm) byDay.set(e.date, { date: e.date, e1rm: est, weight: e.weight, reps: e.reps, real: e.reps === 1 });
    }
    return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  /** (now - prev) / prev as a percent with one decimal. null when there is no earlier value. @param {number} prev @param {number} now */
  function percentImprovement(prev, now) {
    if (!(prev > 0) || !isFinite(now)) return null;
    return Math.round(((now - prev) / prev) * 1000) / 10;
  }

  /**
   * Every real rep-max PR of one lift, oldest first: at most one a day (the day's best gain), each
   * against the records of EARLIER days at the same rep count, with the percent improvement over it.
   * BL-122: a session logs one entry per set, so both the gate and the comparison are by day: four
   * rising sets on a lift's first day are not a record, and three rising sets on one day are one.
   * @param {SetEntry[]} list every entry of ONE exercise
   * @param {{minPrior?: number}} [opts] entries on earlier days that must exist before anything can be a PR
   * @returns {{id: string, date: string, ts: number, weight: number, reps: number, prev: number, pct: number}[]}
   */
  function repMaxPrs(list, opts) {
    const minPrior = opts && typeof opts.minPrior === "number" ? opts.minPrior : 3;
    const sorted = list.filter((e) => e.type !== "duration" && num(e.reps) >= 1 && num(e.weight) > 0).slice().sort(byTime);
    /** @type {Record<number, number>} */
    const best = {};
    const out = [];
    let prior = 0;
    for (let i = 0; i < sorted.length;) {
      const date = sorted[i].date;
      let j = i;
      while (j < sorted.length && sorted[j].date === date) j++;
      const day = sorted.slice(i, j);
      if (prior >= minPrior) {
        let pick = null;
        for (const e of day) {
          const prev = best[e.reps] || 0;
          if (!(prev > 0 && e.weight > prev)) continue;
          const pct = /** @type {number} */ (percentImprovement(prev, e.weight));
          if (!pick || pct > pick.pct) pick = { id: String(e.id || ""), date: e.date, ts: num(e.ts), weight: e.weight, reps: e.reps, prev, pct };
        }
        if (pick) out.push(pick);
      }
      for (const e of day) if (e.weight > (best[e.reps] || 0)) best[e.reps] = e.weight;
      prior += day.length;
      i = j;
    }
    return out;
  }

  // ---- Weeks (Sunday start) ---------------------------------------------------
  /** @param {string} iso */
  function parseDay(iso) {
    const [y, m, d] = String(iso).split("-").map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  }
  /** @param {Date} d */
  function dayISO(d) { return d.toISOString().slice(0, 10); }
  /** The Sunday on or before a day. @param {string} iso */
  function weekStartOf(iso) {
    const d = parseDay(iso);
    return dayISO(new Date(d.getTime() - d.getUTCDay() * DAY_MS));
  }
  /** @param {string} iso @param {number} n */
  function addDays(iso, n) { return dayISO(new Date(parseDay(iso).getTime() + n * DAY_MS)); }

  /** Days trained in the week that starts at `weekStart`. @param {string[]} days distinct ISO days @param {string} weekStart */
  function daysInWeek(days, weekStart) {
    const end = addDays(weekStart, 6);
    return new Set(days.filter((d) => d >= weekStart && d <= end)).size;
  }

  /**
   * The year of weeks, oldest first. A week before the first logged day is
   * "before": an empty outline that counts toward nothing. A week below target is
   * "partial" and carries its fraction. Nothing here ever goes negative.
   * @param {string[]} days every training day
   * @param {number} target workouts per week (0 or less: no target)
   * @param {string} today ISO
   * @param {number} [weeks]
   */
  function weeksYear(days, target, today, weeks) {
    const n = weeks || 52;
    const distinct = [...new Set(days)].sort();
    const first = distinct[0] || null;
    const thisWeek = weekStartOf(today);
    /** @type {{weekStart: string, count: number, met: boolean, fraction: number, before: boolean, current: boolean}[]} */
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const ws = addDays(thisWeek, -7 * i);
      const count = daysInWeek(distinct, ws);
      const before = !first || addDays(ws, 6) < first;
      const met = target > 0 && count >= target;
      out.push({ weekStart: ws, count, met, fraction: target > 0 ? Math.min(1, count / target) : 0, before, current: i === 0 });
    }
    let metCount = 0, run = 0, bestRun = 0;
    for (const w of out) {
      if (w.met) { metCount++; run++; if (run > bestRun) bestRun = run; } else if (!w.current) run = 0;
    }
    return { weeks: out, metCount, bestRun };
  }
  /**
   * Weeks met, ever (BL-106: the ONE definition; Home, the done screen, מעגלים and the digest read it).
   * Every week from the first logged day to this one, against today's target. Never resets: a
   * missed week takes nothing away (decisions.md, "Targets and metrics"; S4 "never resets").
   * @param {string[]} days ISO training days @param {number} target @param {string} today ISO
   */
  function weeksMetEver(days, target, today) {
    const distinct = [...new Set(days || [])].sort();
    if (!distinct.length || !(target > 0)) return 0;
    const span = Math.ceil((Date.parse(weekStartOf(today)) - Date.parse(weekStartOf(distinct[0]))) / (7 * 86400000)) + 1;
    return weeksYear(distinct, target, today, Math.max(1, span)).metCount;
  }

  /**
   * The ring's wording. Show whichever share is smaller (Koo and Fishbach): early
   * in the week what is done, near the end what is left. Never a deficit word.
   * @param {number} done @param {number} target
   * @returns {{big: string, small: string, title: string, sub: string, met: boolean, fraction: number, framing: "none"|"fresh"|"done"|"left"|"met"}}
   */
  function ringCopy(done, target) {
    const d = Math.max(0, Math.floor(done));
    if (!(target > 0)) {
      return { big: String(d), small: d === 1 ? "אימון" : "אימונים", title: d === 1 ? "אימון אחד השבוע" : `${d} אימונים השבוע`, sub: "אפשר לקבוע יעד שבועי בהגדרות המעגל", met: false, fraction: 0, framing: "none" };
    }
    const fraction = Math.min(1, d / target);
    if (d >= target) {
      return { big: String(d), small: "היעד הושג", title: "היעד השבועי הושג", sub: `${d} מתוך ${target} אימונים`, met: true, fraction: 1, framing: "met" };
    }
    if (d === 0) {
      // Never "0 of N" as the headline (BL-73): a new week shows what it holds.
      return { big: String(target), small: "השבוע", title: "שבוע חדש", sub: target === 1 ? "היעד: אימון אחד" : `היעד: ${target} אימונים`, met: false, fraction: 0, framing: "fresh" };
    }
    if (d * 2 <= target) {
      return { big: String(d), small: d === 1 ? "בוצע" : "בוצעו", title: d === 1 ? "אימון אחד בוצע" : `${d} אימונים בוצעו`, sub: `מתוך ${target} אימונים`, met: false, fraction, framing: "done" };
    }
    const left = target - d;
    return { big: String(left), small: left === 1 ? "נשאר" : "נשארו", title: left === 1 ? "נשאר אימון אחד" : `נשארו ${left} אימונים`, sub: `${d} מתוך ${target} אימונים`, met: false, fraction, framing: "left" };
  }

  // ---- Kind numbers (BL-73) ----------------------------------------------------------------
  /**
   * What is next this week, in one line. Never "0 X", never a percent of the target. On the
   * last day of a week that did not reach the target it says the week starts again on Sunday.
   * @param {number} done @param {number} target @param {number} dow 0 Sunday .. 6 Saturday
   */
  function weekNextLine(done, target, dow) {
    const d = Math.max(0, Math.floor(num(done)));
    const t = Math.floor(num(target));
    if (!(t > 0)) return d === 0 ? "כל אימון השבוע נספר" : d === 1 ? "אימון אחד השבוע" : `${d} אימונים השבוע`;
    if (d >= t) return "היעד השבועי הושג";
    if (dow === 6) return "השבוע מתחיל מחדש ביום ראשון";
    const left = t - d;
    return left === 1 ? "עוד אימון אחד השבוע" : `עוד ${left} השבוע`;
  }
  /** Weeks the target was met, with no zero: before the first one it says where they will be. @param {number} n */
  function weeksMetLine(n) {
    const k = Math.max(0, Math.floor(num(n)));
    if (k === 0) return "כל שבוע ביעד ייספר כאן";
    return k === 1 ? "שבוע אחד ביעד" : `${k} שבועות ביעד`;
  }

  // ---- The moment -----------------------------------------------------------------
  /** The heaviest set, ties to more reps. @param {SetEntry[]} sets */
  function topSet(sets) {
    const list = sets.filter((e) => e.type !== "duration" && num(e.reps) > 0);
    if (!list.length) return null;
    return list.reduce((best, e) => (e.weight !== best.weight ? (e.weight > best.weight ? e : best) : (e.reps > best.reps ? e : best)));
  }

  /**
   * Today against the last time, per lift.
   * @param {SetEntry[]} todays sets of one lift, logged on `date`
   * @param {SetEntry[]} earlier every earlier set of that lift (any date before `date`)
   */
  function compareToLast(todays, earlier) {
    const now = topSet(todays);
    if (!now) return null;
    const lastDate = earlier.filter((e) => e.date < now.date).map((e) => e.date).sort().pop() || null;
    const prevSets = lastDate ? earlier.filter((e) => e.date === lastDate) : [];
    const prev = topSet(prevSets);
    if (!prev) return { now: { weight: now.weight, reps: now.reps }, prev: null, deltaKg: 0, trend: /** @type {"new"} */ ("new") };
    const deltaKg = round1(now.weight - prev.weight);
    const trend = deltaKg > 0 || (deltaKg === 0 && now.reps > prev.reps) ? "up" : deltaKg === 0 && now.reps === prev.reps ? "flat" : "lower";
    return { now: { weight: now.weight, reps: now.reps }, prev: { weight: prev.weight, reps: prev.reps, date: prev.date }, deltaKg, trend };
  }

  /**
   * Everything the post-workout screen shows, in the order it shows it.
   * @param {{entries: SetEntry[], date: string, target: number, trainingDays: string[], nameOf?: (id: string) => string, benchmarkPr?: boolean, minPrior?: number}} input
   */
  function workoutMoment(input) {
    const { entries, date, target, trainingDays } = input;
    const nameOf = input.nameOf || ((id) => id);
    const todays = entries.filter((e) => e.date === date && e.type !== "duration");
    const ids = [...new Set(todays.map((e) => String(e.exerciseId)))];
    const lifts = ids.map((id) => {
      const mine = entries.filter((e) => String(e.exerciseId) === id);
      const t = todays.filter((e) => String(e.exerciseId) === id);
      const earlier = mine.filter((e) => e.date < date);
      const prs = repMaxPrs(mine, { minPrior: input.minPrior }).filter((p) => p.date === date);
      const bestPr = prs.length ? prs.reduce((a, b) => (b.pct > a.pct ? b : a)) : null;
      return { id, name: nameOf(id), cmp: compareToLast(t, earlier), pr: bestPr, sets: t.length };
    });
    const prs = lifts.filter((l) => l.pr).map((l) => ({ id: l.id, name: l.name, ...(/** @type {NonNullable<typeof l.pr>} */ (l.pr)) })).sort((a, b) => b.pct - a.pct);
    const allDays = [...new Set([...trainingDays, date])];
    const weekStart = weekStartOf(date);
    const done = daysInWeek(allDays, weekStart);
    const before = daysInWeek(allDays.filter((d) => d !== date), weekStart);
    const weekJustMet = target > 0 && done >= target && before < target;
    const level = weekJustMet || input.benchmarkPr ? 2 : prs.length ? 1 : 0;
    const volume = todays.reduce((sum, e) => sum + num(e.weight) * num(e.reps) * Math.max(1, num(e.sets)), 0);
    return {
      date,
      level: /** @type {0|1|2} */ (level),
      prs,
      lifts,
      sessionNumber: allDays.length,
      sets: todays.reduce((s, e) => s + Math.max(1, num(e.sets)), 0),
      volume: Math.round(volume),
      week: Object.assign({ done, target, weekJustMet }, ringCopy(done, target)),
    };
  }

  // ---- Benchmarks: Rx and scaled never share a list ------------------------------------
  /**
   * @param {{effort: unknown}[]} attempts newest or oldest first, kept as given
   * @returns {{rx: any[], scaled: any[]}} Rx+ rides with Rx (it is Rx, and more); scaled stands alone
   */
  function splitBenchmarkAttempts(attempts) {
    const rx = [], scaled = [];
    for (const a of attempts) (a.effort === false ? scaled : rx).push(a);
    return { rx, scaled };
  }

  // ---- The weekly summary ---------------------------------------------------------------
  /**
   * What the week (Sunday to today) looked like, from the member's own log. Only good news is reported:
   * a lower estimate or an empty week yields no line, never a deficit word (decisions.md).
   * @param {{id: string, name: string, entries: SetEntry[]}[]} lifts
   * @param {string[]} days every training day (lifts and workouts)
   * @param {number} target workouts per week, 0 or less for none
   * @param {string} today ISO
   * @param {{minPrior?: number}} [opts]
   */
  function weekDigest(lifts, days, target, today, opts) {
    const ws = weekStartOf(today);
    const we = addDays(ws, 6);
    /** @param {string} d */
    const inWeek = (d) => d >= ws && d <= we;
    /** @type {{id: string, name: string, weight: number, reps: number, pct: number}[]} */
    const prs = [];
    /** @type {{id: string, name: string, from: number, to: number, pct: number}[]} */
    const e1rm = [];
    for (const lift of lifts) {
      for (const p of repMaxPrs(lift.entries, opts)) if (inWeek(p.date)) prs.push({ id: lift.id, name: lift.name, weight: p.weight, reps: p.reps, pct: p.pct });
      const series = e1rmSeries(lift.entries);
      const before = Math.max(0, ...series.filter((s) => s.date < ws).map((s) => s.e1rm));
      const now = Math.max(0, ...series.filter((s) => inWeek(s.date)).map((s) => s.e1rm));
      if (before > 0 && now > before) e1rm.push({ id: lift.id, name: lift.name, from: before, to: now, pct: /** @type {number} */ (percentImprovement(before, now)) });
    }
    prs.sort((a, b) => b.pct - a.pct);
    e1rm.sort((a, b) => b.pct - a.pct);
    const year = weeksYear(days, target, today);
    // Consecutive weeks on target, ending now. The unfinished current week never breaks the run.
    let run = 0;
    for (let i = year.weeks.length - 1; i >= 0; i--) {
      const w = year.weeks[i];
      if (w.met) run++; else if (!w.current) break;
    }
    const workouts = daysInWeek(days, ws);
    return { weekStart: ws, workouts, target: target > 0 ? target : 0, prs, e1rm, weeksMet: weeksMetEver(days, target, today), run, hasAnything: workouts > 0 || prs.length > 0 };
  }

  /** The short, positive lines for a digest. @param {ReturnType<typeof weekDigest>} d @returns {string[]} */
  function digestLines(d) {
    /** @type {string[]} */
    const out = [];
    if (d.workouts === 0) out.push("שבוע חדש מתחיל. אימון קטן אחד מספיק כדי להתחיל.");
    else out.push(d.target > 0 && d.workouts >= d.target ? `${d.workouts} אימונים השבוע, והיעד של ${d.target} הושג` : d.target > 0 ? `${d.workouts} מתוך ${d.target} אימונים השבוע` : d.workouts === 1 ? "אימון אחד השבוע" : `${d.workouts} אימונים השבוע`);
    if (d.prs.length === 1) out.push("שיא אישי חדש: " + d.prs[0].name);
    else if (d.prs.length > 1) out.push(`${d.prs.length} שיאים אישיים חדשים, בהם ${d.prs[0].name}`);
    // The sentence opens in Hebrew so its base direction is right to left; the renderer
    // (bidiText) isolates the Latin name and the numbers inside it (BL-73).
    for (const e of d.e1rm.slice(0, 2)) out.push(`הערכת 1RM ב-\u2068${e.name}\u2069: ${e.to} ק״ג, עלייה של ${e.pct}%`);
    // Weeks met this year, not a run that a missed week resets (decisions.md; audit M3).
    if (d.weeksMet >= 2) out.push(`${d.weeksMet} שבועות ביעד, סך הכול`);
    return out;
  }

  // ---- "הבא בתור" on Home (BL-80) ----------------------------------------------------------
  /**
   * The one most useful next step, or null. At most one card; a key acted on today (either
   * button) does not come back the same day, so nothing nags twice. Order: a PR in a circle
   * that nobody has cheered yet from me, then "did you log today?" on an afternoon with no
   * workout, no rest day, no pause and the week not yet full.
   * @param {{today: string, hour: number, hasData: boolean, paused?: boolean, loggedToday: boolean,
   *   restToday: boolean, weekMet: boolean, seen?: string[],
   *   circlePrs?: {id: string, name: string, lift: string}[]}} o
   * @returns {null | {kind: "pr", key: string, post: {id: string, name: string, lift: string}} | {kind: "log", key: string}}
   */
  function pickNextUp(o) {
    const seen = new Set(o.seen || []);
    for (const p of o.circlePrs || []) {
      const key = "pr:" + p.id;
      if (!seen.has(key)) return { kind: "pr", key, post: p };
    }
    const key = "log:" + o.today;
    if (o.hasData && !o.paused && !o.loggedToday && !o.restToday && !o.weekMet && num(o.hour) >= 12 && !seen.has(key)) return { kind: "log", key };
    return null;
  }

  // ---- Home's living header (BL-70) -------------------------------------------------------
  /**
   * The greeting for the hour on the member's clock. Night runs past midnight to five.
   * @param {number} hour 0..23
   */
  function greetingFor(hour) {
    const h = Math.floor(Number(hour)) % 24;
    if (h >= 5 && h < 12) return "בוקר טוב";
    if (h >= 12 && h < 17) return "צהריים טובים";
    if (h >= 17 && h < 22) return "ערב טוב";
    return "לילה טוב";
  }

  /**
   * The barbell on Home: one plate per workout this week, up to the target. The rest of the
   * target is drawn as empty slots. An empty bar is a calm state (a new week), never a warning,
   * and the line under it says what is next, never "0 of N".
   * @param {number} done workouts this week
   * @param {number} target the weekly target (the default of 3 when none is set)
   * @param {boolean} [paused]
   */
  function barbellLoad(done, target, paused) {
    const t = Math.max(1, Math.floor(num(target)) || 1);
    const d = Math.max(0, Math.floor(num(done)));
    const plates = Math.min(d, t);
    const left = t - plates;
    let line;
    if (paused) line = "בהפסקה. המוט מחכה לכם בלי לחץ";
    else if (d >= t) line = "המוט מלא, היעד השבועי הושג";
    else if (d === 0) line = "שבוע חדש, המוט מחכה לצלחת הראשונה";
    else line = left === 1 ? "עוד אימון אחד והמוט מלא" : `עוד ${left} אימונים והמוט מלא`;
    const label = paused ? "מוט בהפסקה" : d === 0 ? "מוט ריק, שבוע חדש" : plates === 1 ? "על המוט צלחת אחת" : `על המוט ${plates} צלחות`;
    return { plates, slots: t, left, full: d >= t, line, label };
  }

  // ---- Monthly recap (BL-75) ------------------------------------------------------
  /** "2026-12-15" -> "2026-11". The month before the one `today` is in. @param {string} today */
  function previousMonth(today) {
    const [y, m] = String(today).split("-").map(Number);
    return m > 1 ? `${y}-${String(m - 1).padStart(2, "0")}` : `${y - 1}-12`;
  }
  /** "2026-11" -> "2026-10" (n = -1) or "2026-12" (n = 1). @param {string} month @param {number} n */
  function shiftMonth(month, n) {
    const [y, m] = String(month).split("-").map(Number);
    const k = y * 12 + (m - 1) + n;
    return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
  }
  /**
   * Which month Home's recap card is about, or "" for none: from the 1st of a month the previous one,
   * until the member dismisses it (dismissed holds that month). No workouts that month: no card.
   * @param {string} today ISO @param {string} dismissed "YYYY-MM" or "" @param {number} workouts in that month
   */
  function recapCardMonth(today, dismissed, workouts) {
    const month = previousMonth(today);
    return dismissed === month || !(num(workouts) > 0) ? "" : month;
  }
  /**
   * The month in numbers, from the log on this device. Nothing here compares the member with anyone.
   *   workouts:  training days (sets and WODs), so three sets on one day are one workout;
   *   prs:       real rep-max PRs, once per lift per day (repMaxPrs already keeps one a day);
   *   topLift:   the lift trained on the most days; a tie goes to more sets, then to the name;
   *   together:  days trained together with a circle member, or null outside a circle;
   *   weeksMet:  weeks (Sunday to Saturday) that END in this month with the target met, so each week
   *              belongs to one month and is complete once the month is over; 0 with no target.
   * @param {{month: string, sets: {date: string, id: string, name: string, sets?: number}[], days: string[],
   *   prs: {date: string, id: string}[], target: number, together?: string[]|null}} input
   */
  function monthRecap(input) {
    const month = String(input.month);
    const inMonth = (/** @type {string} */ d) => String(d || "").slice(0, 7) === month;
    const days = [...new Set((input.days || []).filter(inMonth))].sort();
    const prs = new Set((input.prs || []).filter((p) => inMonth(p.date)).map((p) => p.id + "|" + p.date)).size;
    /** @type {Map<string, {id: string, name: string, days: Set<string>, sets: number}>} */
    const lifts = new Map();
    for (const s of input.sets || []) {
      if (!inMonth(s.date) || !s.id) continue;
      let l = lifts.get(s.id);
      if (!l) lifts.set(s.id, (l = { id: s.id, name: String(s.name || s.id), days: new Set(), sets: 0 }));
      l.days.add(s.date);
      l.sets += Math.max(1, num(s.sets) || 1);
    }
    const top = [...lifts.values()].sort((a, b) => b.days.size - a.days.size || b.sets - a.sets || a.name.localeCompare(b.name))[0];
    const target = num(input.target);
    let weeksMet = 0;
    if (target > 0) {
      const all = [...new Set(input.days || [])];
      // The Saturdays of this month, each closing one week.
      for (let d = `${month}-01`; inMonth(d); d = addDays(d, 1)) {
        if (parseDay(d).getUTCDay() === 6 && daysInWeek(all, addDays(d, -6)) >= target) weeksMet++;
      }
    }
    const together = Array.isArray(input.together) ? new Set(input.together.filter((d) => days.includes(d))).size : null;
    return {
      month, workouts: days.length, prs,
      topLift: top ? { id: top.id, name: top.name, days: top.days.size } : null,
      together, weeksMet, target,
    };
  }

  const api = {
    previousMonth, shiftMonth, recapCardMonth, monthRecap,
    weekDigest, digestLines,
    E1RM_MAX_REPS, epley, e1rmEligible, e1rmSeries, percentImprovement, repMaxPrs,
    weekStartOf, addDays, daysInWeek, weeksYear, weeksMetEver, ringCopy, topSet, compareToLast, workoutMoment, splitBenchmarkAttempts,
    weekNextLine, weeksMetLine,
    pickNextUp,
    greetingFor, barbellLoad,
  };
  if (typeof window !== "undefined") /** @type {any} */ (window).BoxLogProgress = Object.freeze(api);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
