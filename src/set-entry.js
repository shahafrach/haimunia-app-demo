// @ts-nocheck
// WP-DAILY-1: set entry at the bar, the parts the first screen does not need. Loaded after the first
// render (app.js loadSetEntry), a classic script in app.js's global scope: the live lines while a
// number is typed in Home's card or the edit sheet, and the lift page's sessions. A save reads the
// fields itself (syncTypedFields), so nothing is lost if this file arrives late.
(function () {
  if (document.querySelector('link[href="./src/set-entry.css"]')) return;
  const l = document.createElement("link");
  l.rel = "stylesheet"; l.href = "./src/set-entry.css";
  document.head.appendChild(l);
})();
// Typing a number in the card or the edit sheet changes the state and the lines that follow it, without
// drawing the screen again (the keyboard stays up).
function homeRefreshLive() {
  const c = homeComposer;
  const line = document.querySelector("[data-home-e1rm]");
  if (line && c.ex) {
    const r = homeE1rmInner(c.ex);
    line.innerHTML = r.html;
    line.classList.toggle("is-hit", r.hit);
    line.dataset.homeE1rm = r.hit ? "above" : "below";
  }
  const pl = document.querySelector("[data-home-plates]");
  if (pl && c.ex) pl.textContent = homePlatesText(c.ex, weight);
  const save = document.querySelector('[data-action="home-save"]');
  if (save) save.innerHTML = homeSaveLabel(homeSetEntries(c).length);
}
document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t || !t.dataset || !(t.dataset.homeNum || t.dataset.editNum)) return;
  const k = t.dataset.homeNum || t.dataset.editNum;
  const v = readTypedNumber(t);
  const bad = Number.isNaN(v);
  if (bad) t.setAttribute("aria-invalid", "true"); else t.removeAttribute("aria-invalid");
  if (v === null || bad) return;
  const x = clampTyped(k, v);
  if (t.dataset.homeNum) {
    if (k === "w") weight = x; else if (k === "r") reps = x; else sets = x;
    homeRefreshLive();
  } else if (editSheet) {
    if (k === "w") editSheet.weight = x; else if (k === "r") editSheet.reps = x; else editSheet.sets = x;
  }
});
document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (e.key !== "Enter" || !t || !t.dataset || !(t.dataset.homeNum || t.dataset.editNum)) return;
  e.preventDefault();
  t.blur();
});
// Leaving the field puts the number it holds on screen (an empty or invalid field shows the last good one).
document.addEventListener("focusout", (e) => {
  const t = e.target;
  if (!t || !t.dataset || !(t.dataset.homeNum || t.dataset.editNum)) return;
  // No draw here: a tap on שמירה right after typing must land on the button it pressed.
  const k = t.dataset.homeNum || t.dataset.editNum;
  const src = t.dataset.homeNum ? { w: weight, r: reps, s: sets } : editSheet ? { w: editSheet.weight, r: editSheet.reps, s: editSheet.sets } : null;
  if (src) t.value = k === "w" ? kgText(src.w) : String(src[k]);
  t.removeAttribute("aria-invalid");
});
document.addEventListener("focusin", (e) => {
  const t = e.target;
  if (t && t.dataset && (t.dataset.homeNum || t.dataset.editNum) && typeof t.select === "function") t.select();
});

// WP-DAILY-1 (P1-2): the lift's history one row a session, newest first: the date, the sets in one line,
// the best set and how the session's best estimate moved against the session before. A tap opens the
// session's sets, each one editable. Not a flat list of every set.
function liftSessionsHtml(list) {
  if (!list.length) return "";
  const byDay = new Map();
  for (const e of list) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
  const days = [...byDay.keys()].sort();
  // BL-115: "שיא" only on a set that beat the best before it (the same rule as the day rows).
  const celebratableIds = celebratablePrEntryIds();
  const estOf = (e) => Number(e.est1RM) || estimate1RM(e.weight, e.reps) || 0;
  let prevBest = 0;
  const rows = days.map((d) => {
    const day = byDay.get(d).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0));
    const lifts = day.filter((e) => e.type !== "duration");
    const holds = day.filter((e) => e.type === "duration");
    const best = lifts.length ? lifts.reduce((b, e) => (estOf(e) > estOf(b) ? e : b)) : null;
    const bestEst = best ? estOf(best) : 0;
    let trend = "";
    if (best && prevBest > 0) {
      const diff = Math.round((bestEst - prevBest) * 2) / 2;
      trend = diff > 0 ? `<span class="sess-row__trend is-up" aria-label="${esc(`עלייה של ${halfKg(diff)} ק״ג ב${EST_LABEL}`)}">▲ <span class="num">${esc(halfKg(diff))}</span></span>`
        : diff < 0 ? `<span class="sess-row__trend" aria-label="${esc(`ירידה של ${halfKg(-diff)} ק״ג ב${EST_LABEL}`)}">▼ <span class="num">${esc(halfKg(-diff))}</span></span>`
        : `<span class="sess-row__trend" aria-label="ללא שינוי">=</span>`;
    }
    if (best) prevBest = bestEst;
    const expanded = [];
    for (const e of lifts) for (let k = 0; k < Math.max(1, Math.min(20, Number(e.sets) || 1)); k++) expanded.push({ weight: Number(e.weight) || 0, reps: Number(e.reps) || 1 });
    const n = expanded.length + holds.reduce((k, e) => k + Math.max(1, Number(e.sets) || 1), 0);
    const pr = day.some((e) => isFlameworthyEntry(e, celebratableIds));
    const line = expanded.length ? sessionWeightsHtml(expanded, -1) : `<span class="num">${bidiUnit(holds.map((e) => setText(e)).join(" · "))}</span>`;
    const sets = day.map((e) => `<button class="row" data-action="edit-entry" data-id="${esc(e.id)}"><span class="row__main"><b><span class="num">${bidiUnit(setText(e))}</span>${isFlameworthyEntry(e, celebratableIds) ? ' <span class="tag">שיא</span>' : ""}</b>${e.type !== "duration" && e.weight > 0 ? `<span>${EST_SHORT} <span class="num">${esc(estKgText(estOf(e)))}</span></span>` : ""}</span><span class="chev" aria-hidden="true">${ICONS.chevronsLeft}</span></button>`).join("");
    return `<details class="sess-row" data-lift-session="${esc(d)}"><summary><span class="sess-row__head"><b class="num">${esc(fmtDate(d))}</b><span><span class="num">${n}</span> ${n === 1 ? "סט" : "סטים"}</span>${pr ? '<span class="tag">שיא</span>' : ""}${trend}</span>
      <span class="sess-row__line">${line}</span>${best ? `<span class="sess-row__best">הכי טוב: <span class="num">${bidiUnit(setText({ ...best, sets: 1 }))}</span> · ${EST_SHORT} <span class="num">${esc(estKgText(bestEst))}</span></span>` : ""}</summary>
      <div class="rows">${sets}</div></details>`;
  }).reverse();
  return `<p class="day-h">אימונים, לפי יום</p><div class="sess-rows">${rows.join("")}</div>`;
}

// ---- The lift page (BL-104, moved here from app.js by WP-DAILY-1) ----
// BL-107 (S4 "pageLift" chart): one calm line with its area, a dot per training day, the best day
// ringed, and the first and last dates level under it, time left to right. Nothing on every point.
function renderLiftChart(points, unit) {
  const n = points.length;
  if (!n) return "";
  const label0 = `גרף: ${n === 1 ? "נתון יחיד" : `${n} ימי אימון`}, ${points.map((p) => `${p.date}: ${p.v} ${unit}`).join(", ")}`;
  // Under three days there is no line to read: the same compact readout as every chart here.
  if (n < CHART_MIN_TREND_POINTS) return renderCompactChart(points.map((p) => ({ dateLabel: p.date, est1RM: p.v, isPR: false })), label0);
  const W = 320, H = 170, P = 18, B = 24;
  const vals = points.map((p) => p.v), mn = Math.min(...vals), mx = Math.max(...vals), span = (mx - mn) || 1;
  const x = (i) => P + i * (W - 2 * P) / (n - 1);
  const y = (v) => P + (1 - (v - mn) / span) * (H - P - B - 6);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${x(0).toFixed(1)},${H - B} ${line} ${x(n - 1).toFixed(1)},${H - B}`;
  const bestI = vals.indexOf(mx);
  const dots = points.map((p, i) => `<circle class="lift-chart__pt${i === bestI ? " is-best" : ""}" cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${i === bestI ? 5.5 : 3.5}"/>`).join("");
  const label = `גרף: ${n} ימי אימון, מ-${points[0].date} (${points[0].v} ${unit}) עד ${points[n - 1].date} (${points[n - 1].v} ${unit}), הכי גבוה ${mx} ${unit}`;
  return `<svg class="lift-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    <polygon class="lift-chart__ar" points="${area}"/><polyline class="lift-chart__ln" points="${line}"/>${dots}
    <text direction="ltr" x="${P}" y="${H - 6}" text-anchor="start">${esc(points[0].date)}</text><text direction="ltr" x="${W - P}" y="${H - 6}" text-anchor="end">${esc(points[n - 1].date)}</text></svg>
    <p class="lift-chart__note">כל נקודה היא יום אימון. משמאל לימין: מהישן לחדש.</p>`;
}
// Wave 5.8: the lift's records as one card (WP-DAILY-1's page with WP-DAILY-3's records): the heaviest set at
// each rep count on file (repRecordFor, exact reps) with the day it was first lifted, and the best training-day
// volume (src/records.js liftRecords). One row of small cards that wraps (320 px, 200% text).
function renderRepMaxRow(m, list) {
  const firstAt = (r, kg) => list.filter((e) => e.type !== "duration" && Number(e.reps) === r && Number(e.weight) === kg).sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  const cells = STANDARD_REPS.map((r) => ({ r, rec: repRecordFor(m.id, r) })).filter((c) => c.rec).map((c) => {
    const d = firstAt(c.r, c.rec);
    // BL-120: "5 חזרות", not "5RM".
    return `<li class="rm" data-rm="${c.r}"><small>${c.r === 1 ? "חזרה אחת" : `${c.r} חזרות`}</small><b class="num">${bidiUnit(`${kgText(c.rec)} ק״ג`)}</b>${d ? `<small class="num">${esc(fmtDate(d.date))}</small>` : ""}</li>`;
  });
  const R = recs(), vol = R ? R.liftRecords(list).volume : null;
  if (vol) cells.push(`<li class="rm" data-rm="volume"><small>נפח באימון</small><b class="num">${bidiUnit(`${Math.round(vol.kg).toLocaleString("en-US")} ק״ג`)}</b><small class="num">${esc(fmtDate(vol.date))}</small></li>`);
  if (!cells.length) return "";
  return `<p class="day-h">שיאים</p><ul class="rm-row" data-lift-records="1">${cells.join("")}</ul>`;
}
// BL-74: then and now, from the local log. The best estimate of the latest training day, and of the last
// training day on or before a month ago and a year ago (each with its date). Same estimate and rounding as
// the card above it; drawn in the rep-max cells so every app style dresses it the same way.
function liftThenNowHtml(list) {
  const days = bestPerDay(list.filter((e) => e.type !== "duration"), (e) => Number(e.est1RM) || estimate1RM(e.weight, e.reps));
  if (days.length < 2) return "";
  const est = (e) => Number(e.est1RM) || estimate1RM(e.weight, e.reps);
  const last = days[days.length - 1];
  const at = (n) => { const cut = localISODateDaysAgo(n); let hit = null; for (const d of days) if (d.date <= cut && d !== last) hit = d; return hit; };
  const cells = [["לפני שנה", at(365)], ["לפני חודש", at(30)]].filter((c) => c[1]);
  if (!cells.length) return "";
  const nowV = est(last);
  const cell = (label, d, delta) => `<li class="rm" data-lift-then="${esc(label)}"><small>${label}</small><b class="num">${bidiUnit(`${estKgText(est(d))} ק״ג`)}</b><small>${esc(fmtDate(d.date))}</small>${delta ? `<small class="lift-then__delta">${delta}</small>` : ""}</li>`;
  const change = (d) => { const diff = Math.round((nowV - est(d)) * 2) / 2; return diff === 0 ? "ללא שינוי" : `<bdi>${diff > 0 ? "+" : "−"}${esc(halfKg(Math.abs(diff)))}</bdi> ק״ג עד היום`; };
  return `<p class="day-h">אז והיום, ${EST_SHORT}</p><ul class="rm-row lift-then" data-lift-then-now="1">${cells.map((c) => cell(c[0], c[1], change(c[1]))).join("")}${cell("היום", last, "")}</ul>`;
}
function renderLiftPage(m, byExercise) {
  const list = entriesFor(m.id);
  const g = liftGain(list);
  const back = `<div class="phead"><button type="button" class="icon-round" data-action="select-history" data-id="${esc(m.id)}" aria-label="חזרה לשיאים">${HOME_ICONS.back}</button><h2 class="phead__title"><bdi>${esc(movementHeName(m))}</bdi></h2></div>`;
  let summary = "";
  let lead = "";
  if (g) {
    const days = bestPerDay(list.filter((e) => e.type !== "duration"), (e) => e.est1RM).map((e) => ({ date: fmtDate(e.date), v: estKgText(Number(e.est1RM) || estimate1RM(e.weight, e.reps)) }));
    // BL-120: lead with what was lifted: the heaviest set, then the best per rep count, then the estimate.
    const top = bestLiftedSetFor(m.id);
    lead = top ? `<div class="card lift-top" data-lift-top="1"><p class="eyebrow">הסט הכי כבד</p><p class="lift-top__big mono">${bidiUnit(setText(top))}</p><p class="lift-card__since">${esc(fmtDate(top.date))}</p></div>` : "";
    summary = `<div class="card lift-card"><p class="eyebrow">${EST_LABEL}</p><p class="lift-card__big mono">${bidiUnit(`${estKgText(g.best)} ק״ג`)}</p>
    <p class="lift-card__since">${g.ests.length > 1 && g.pct > 0.05 ? `<span class="tag"><span class="num">${esc(gainPctText(g.pct))}</span></span> ` : ""}מאז ${esc(fmtDate(g.firstDate))}</p>${renderLiftChart(days.map((d) => ({ date: d.date, v: Number(d.v) })), "ק״ג")}</div>`;
  } else {
    const holds = bestPerDay(list.filter((e) => e.type === "duration"), (e) => e.durationSeconds).map((e) => ({ date: fmtDate(e.date), v: e.durationSeconds }));
    const best = bestDurationFor(m.id);
    if (best) summary = `<div class="card lift-card"><p class="eyebrow">ההחזקה הכי ארוכה</p><p class="lift-card__big mono">${bidiUnit(formatDuration(best))}</p>${renderLiftChart(holds, "שניות")}</div>`;
  }
  // WP-DAILY-3: the percentages sit under the estimate they are taken from.
  const R = g ? recs() : null;
  const pct = R ? R.pctHtml(g.best || bestEst1RM(m.id) || 0, list, recH()) : ""; // the estimate the card above shows
  return `<div class="lift-page" data-lift-page="${esc(m.id)}">${back}${lead}${renderRepMaxRow(m, list)}${summary}${pct}${g ? liftThenNowHtml(list) : ""}
    ${typeof liftSessionsHtml === "function" ? liftSessionsHtml(list) : (loadSetEntry(), "")}
    <button type="button" class="secondary-btn lift-page__log" data-action="home-ex" data-id="${esc(m.id)}">רישום <bdi>${esc(movementHeName(m))}</bdi> היום</button></div>`;
}

// ---- The edit sheet's body and save (BL-107, moved here from app.js by WP-DAILY-1) ----
async function saveEditSheet() {
  syncTypedFields();
  const es = editSheet;
  const e = es && entries.find((x) => x.id === es.id);
  if (!e) { closeEditSheet(); return; }
  const keep = { selectedId, movementExplicitlyChosen, logEntryType, weight, reps, sets, durationSeconds, logDate, logDateExplicitlyChosen, editingEntryId };
  selectedId = e.exerciseId; movementExplicitlyChosen = true;
  logEntryType = es.type; weight = es.weight; reps = es.reps; sets = es.sets;
  if (es.type === "duration") durationSeconds = es.durationSeconds;
  logDate = e.date; logDateExplicitlyChosen = true; editingEntryId = e.id;
  editSheet = null;
  // N4 (daily P2-2): the card's next set came from this row; after a fix it comes from the fixed row
  // (unless the member already changed the card's numbers by hand).
  const card = homeComposer, cardSets = card.step === "num" && card.ex === e.exerciseId ? homeSetEntries(card) : [];
  let follows = cardSets.length > 0 && cardSets[cardSets.length - 1].id === e.id;
  if (follows) { homeApplyPlan(); follows = weight === keep.weight && reps === keep.reps && sets === keep.sets; weight = es.weight; reps = es.reps; sets = es.sets; }
  try { await saveSet(); }
  finally {
    if (follows && !appConfirmDialog) { homeApplyPlan(); keep.weight = weight; keep.reps = reps; keep.sets = sets; }
    // A save stopped by the unusual-weight question finishes from that question, with this state.
    if (!appConfirmDialog) {
      selectedId = keep.selectedId; movementExplicitlyChosen = keep.movementExplicitlyChosen; logEntryType = keep.logEntryType;
      weight = keep.weight; reps = keep.reps; sets = keep.sets; durationSeconds = keep.durationSeconds;
      logDate = keep.logDate; logDateExplicitlyChosen = keep.logDateExplicitlyChosen; editingEntryId = keep.editingEntryId;
    }
  }
  releaseScrollLockIfLastDialog();
  render();
}
function editSheetStepper(k, label, value) {
  return `<div class="stepper" role="group" aria-label="${esc(label)}">
    <button type="button" data-action="edit-inc" data-k="${k}" data-d="1" aria-label="${esc("הוספה ל" + label)}">${HOME_ICONS.plus}</button>
    <label class="stepper__val">${numFieldHtml("data-edit-num", k, label, value)}<small aria-hidden="true">${esc(label)}</small></label>
    <button type="button" data-action="edit-inc" data-k="${k}" data-d="-1" aria-label="${esc("הורדה מ" + label)}">${HOME_ICONS.minus}</button></div>`;
}
function renderEditSheet() {
  const es = editSheet;
  const e = es && entries.find((x) => x.id === es.id);
  if (!e) return "";
  const mov = movementById(e.exerciseId);
  const nums = es.type === "duration"
    ? `<div class="steppers">${editSheetStepper("w", "משקל (ק״ג)", Math.round(es.weight * 100) / 100)}</div><p class="edit-sheet__note">זמן ההחזקה: <span class="num">${bidiUnit(formatDuration(es.durationSeconds))}</span></p>`
    : `<div class="steppers">${editSheetStepper("w", "משקל (ק״ג)", Math.round(es.weight * 100) / 100)}<div class="steppers__pair">${editSheetStepper("r", "חזרות", es.reps)}${editSheetStepper("s", "סטים", es.sets)}</div></div>`;
  return `<div class="modal-overlay open confirm-overlay" id="editSheetOverlay" data-action="close-edit-sheet" role="dialog" aria-modal="true" aria-labelledby="editSheetTitle">
      <div class="modal-sheet confirm-sheet edit-sheet">
        <h2 id="editSheetTitle" class="confirm-sheet__title">עריכת אימון</h2>
        <p class="confirm-sheet__body"><b><bdi>${esc(mov ? movementHeName(mov) : "?")}</bdi></b> · ${esc(fmtDate(e.date))}</p>
        ${nums}
        <div class="edit-sheet__btns">
          <button type="button" class="chip-btn primary" data-action="save-edit-sheet">שמירת שינויים</button>
          <button type="button" class="chip-btn danger" data-action="delete-entry" data-id="${esc(e.id)}">מחיקה</button>
        </div>
      </div>
    </div>`;
}
