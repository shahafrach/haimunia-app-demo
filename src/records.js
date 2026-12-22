// @ts-check
// WP-DAILY-3: records at a glance, the percentage helper and the second-device landing.
// Loaded on demand after the first screen (app.js recs()), with src/records.css. Pure math up top
// (module.exports for the Node tests); the HTML helpers take the app's own formatters in `h`
// ({esc, bidiUnit, fmtDate, kg, est, round, inc}), so one formatter and one rounding rule serve every surface.
(function () {
  const RM_REPS = [1, 3, 5];
  const PCTS = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95];
  /** @param {unknown} n */
  const num = (n) => (typeof n === "number" && isFinite(n) ? n : 0);

  /**
   * One lift's records from its own entries. rm[r]: the heaviest weight lifted for exactly r reps
   * (repRecordFor's rule), dated the day it was first lifted. volume: the best training day,
   * weight x reps x sets summed over the day.
   * @param {{date: string, ts?: number, type?: string, weight: number, reps: number, sets?: number}[]} list
   */
  function liftRecords(list) {
    const sets = (list || []).filter((e) => e && e.type !== "duration" && num(e.weight) > 0 && num(e.reps) >= 1)
      .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || num(a.ts) - num(b.ts));
    /** @type {Record<number, {weight: number, date: string} | null>} */
    const rm = {};
    for (const r of RM_REPS) rm[r] = null;
    /** @type {Map<string, number>} */
    const days = new Map();
    for (const e of sets) {
      const cur = rm[e.reps];
      if (e.reps in rm && (!cur || e.weight > cur.weight)) rm[e.reps] = { weight: e.weight, date: e.date };
      days.set(e.date, (days.get(e.date) || 0) + e.weight * e.reps * Math.max(1, Math.round(num(e.sets) || 1)));
    }
    let volume = null;
    for (const [date, kg] of days) if (!volume || kg > volume.kg) volume = { kg: Math.round(kg * 10) / 10, date };
    return { rm, volume, any: sets.length > 0 };
  }

  /**
   * The working weights for programmed percentages, from a 1RM.
   * @param {number} base the 1RM the percentages are of
   * @param {(kg: number) => number} round the app's plate rounding
   */
  function pctLoads(base, round) {
    if (!(num(base) > 0)) return [];
    return PCTS.map((pct) => ({ pct, kg: round(base * pct / 100) }));
  }

  /**
   * A benchmark's best result in each effort: Rx (Rx+ rides with it) and Scaled.
   * @param {{value: number, effort: unknown, date: string}[]} attempts
   * @param {boolean | null} lower true when a lower score is better; null when results do not compare (EMOM)
   */
  function benchBest(attempts, lower) {
    const out = { rx: null, scaled: null };
    if (lower === null) return out;
    for (const a of attempts || []) {
      if (!a || !isFinite(a.value)) continue;
      const k = a.effort === false ? "scaled" : "rx";
      const b = out[k];
      if (!b || (lower ? a.value < b.value : a.value > b.value)) out[k] = a;
    }
    return out;
  }

  /**
   * What Home says on an empty log of a signed-in member.
   * @param {{phase: string, ageDays: number | null, arrived: boolean} | null} info from cloud.js
   * @param {boolean} empty no set and no WOD on this device
   * @param {boolean} dismissed the member chose to start a new log here
   * @returns {"" | "loading" | "failed" | "elsewhere"}
   */
  function landingState(info, empty, dismissed) {
    if (!info || !empty) return "";
    if (info.phase === "pulling") return "loading";
    if (info.phase === "failed") return "failed";
    if (info.phase !== "pulled" || dismissed) return "";
    return info.arrived || (info.ageDays !== null && info.ageDays >= 1) ? "elsewhere" : "";
  }

  // ---- HTML ------------------------------------------------------------------------
  const kgv = (h, v) => h.bidiUnit(`${h.kg(v)} ק״ג`);
  const NF = new Intl.NumberFormat("en-US"); // one formatter, not one per call (P1-4)
  const vol = (kg) => NF.format(Math.round(kg));
  function cell(h, label, rec, value) {
    return `<span class="rec-cell"${rec ? "" : ' data-empty="1"'}><small>${label}</small><b class="num">${rec ? value : "—"}</b><small class="num">${rec ? h.esc(h.fmtDate(rec.date)) : ""}</small></span>`;
  }
  /** The four records of a lift's row in שיאים. */
  function liftGridHtml(list, h) {
    const r = liftRecords(list);
    if (!r.any) return "";
    const said = [];
    const c = RM_REPS.map((n) => {
      const rec = r.rm[n], label = n === 1 ? "חזרה אחת" : `${n} חזרות`;
      if (rec) said.push(`${label}: ${h.kg(rec.weight)} ק״ג, ${h.fmtDate(rec.date)}`);
      return cell(h, label, rec, rec ? kgv(h, rec.weight) : "");
    });
    if (r.volume) said.push(`נפח באימון: ${vol(r.volume.kg)} ק״ג, ${h.fmtDate(r.volume.date)}`);
    c.push(cell(h, "נפח באימון", r.volume, r.volume ? h.bidiUnit(`${vol(r.volume.kg)} ק״ג`) : ""));
    return `<span class="rec-grid" aria-hidden="true" data-rec-grid="1">${c.join("")}</span><span class="sr-only">${h.esc(said.join(". "))}</span>`;
  }
  /** A benchmark's best per effort, for its row in שיאים. */
  function benchBestHtml(attempts, lower, h) {
    const b = benchBest(attempts, lower);
    const line = (tag, cls, a) => a ? `<span class="rec-bench"><span class="bench-lvl ${cls}">${tag}</span> <b class="mono">${h.bidiUnit(a.text)}</b> <small class="num">${h.esc(h.fmtDate(a.date))}</small></span>` : "";
    return line("Rx", "rx", b.rx) + line("מותאם", "scaled", b.scaled);
  }
  let base = "est";
  /** The percentage helper on a lift's page. est: the best estimate; single: the heaviest single, when there is one. */
  function pctHtml(est, list, h) {
    if (!(est > 0)) return "";
    const single = liftRecords(list).rm[1];
    const useSingle = base === "single" && !!single;
    const from = useSingle ? single.weight : est;
    const rows = pctLoads(from, h.round).map((p) => `<li><b class="num">${p.pct}%</b><span class="num">${kgv(h, p.kg)}</span></li>`).join("");
    const seg = single ? `<div class="seg rec-pct__base" role="group" aria-label="אחוזים מתוך"><button type="button" data-rec-base="est" aria-pressed="${!useSingle}">משוער <span class="num">${h.esc(h.est(est))}</span></button><button type="button" data-rec-base="single" aria-pressed="${useSingle}">חזרה אחת <span class="num">${h.esc(h.kg(single.weight))}</span></button></div>` : "";
    return `<section class="card rec-pct" data-rec-pct="${useSingle ? "single" : "est"}" aria-labelledby="recPctH"><h3 id="recPctH" class="eyebrow">משקל לפי אחוזים</h3>${seg}
      <ul class="rec-pct__grid">${rows}</ul><p class="rec-note">${useSingle ? "מתוך החזרה האחת הכי כבדה שרשמתם." : `מתוך המקסימום המשוער (${h.esc(h.est(est))} ק״ג) מהסטים שרשמתם, לא ממקסימום שנבדק.`} מעוגל לקפיצה של <span class="num">${h.esc(String(h.inc))}</span> ק״ג.</p></section>`;
  }
  /** Home's card on an empty log of a signed-in member, by landingState(). */
  function landingHtml(state) {
    if (state === "loading") {
      return `<section class="composer rec-land" data-log-landing="loading" aria-busy="true" aria-labelledby="landH"><h2 id="landH" role="status">מביאים את היומן מהחשבון…</h2>${'<span class="skeleton-block rec-skel"></span>'.repeat(3)}</section>`;
    }
    if (state === "failed") {
      return `<section class="composer rec-land" data-log-landing="failed" aria-labelledby="landH"><h2 id="landH">היומן לא נטען מהחשבון</h2><p>בדקו את החיבור ונסו שוב. מה שבמכשיר הזה לא נפגע.</p><button type="button" class="primary-btn" data-community-action="sync-retry">נסו שוב</button></section>`;
    }
    if (state === "elsewhere") {
      return `<section class="composer rec-land" data-log-landing="elsewhere" aria-labelledby="landH"><h2 id="landH">היומן נמצא בטלפון</h2>
        <p>כדי לראות אותו כאן, הפעילו גיבוי בטלפון: אני › גיבוי אוטומטי לענן. היומן יופיע כאן מעצמו.</p>
        <p>בלי גיבוי: בטלפון, אני › ייצוא גיבוי, ואז כאן טוענים את הקובץ.</p>
        <button type="button" class="primary-btn" data-action="import-data">העברה בקובץ</button>
        <button type="button" class="link-btn rec-land__new" data-rec-new-log="1">להתחיל כאן יומן חדש</button></section>`;
    }
    return "";
  }

  const api = { RM_REPS, PCTS, liftRecords, pctLoads, benchBest, landingState, liftGridHtml, benchBestHtml, pctHtml, landingHtml };
  if (typeof window !== "undefined") {
    /** @type {any} */ (window).BoxRecords = Object.freeze(api);
    const NEW_LOG_KEY = "haimunia-demo:newLogHere";
    /** @type {any} */ (window).BoxRecords_dismissed = () => { try { return localStorage.getItem(NEW_LOG_KEY) === "1"; } catch (e) { return false; } };
    document.addEventListener("click", (ev) => {
      const t = /** @type {HTMLElement | null} */ (ev.target instanceof Element ? ev.target.closest("[data-rec-base], [data-rec-new-log]") : null);
      if (!t) return;
      if (t.dataset.recBase) base = t.dataset.recBase;
      else { try { localStorage.setItem(NEW_LOG_KEY, "1"); } catch (e) { /* private mode: asks again next time */ } }
      const w = /** @type {any} */ (window);
      if (typeof w.render === "function") w.render();
      const again = t.dataset.recBase ? document.querySelector(`[data-rec-base="${t.dataset.recBase}"]`) : null;
      if (again instanceof HTMLElement) again.focus();
    });
  }
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
