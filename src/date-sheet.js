// BL-22: the one date picker. Every date field in the app is a <button class="date-field">
// rendered by dateFieldHtml(); a tap opens this sheet instead of the platform's date input.
// The sheet: quick chips (היום, אתמול, שלשום and the 4 weekdays before them), then
// "תאריך אחר", a month grid (Sunday first, right to left, future days off, logged days dotted).
// One tap on a chip or a day picks and closes. The sheet is built once per open and is never
// re-rendered under the finger: month changes swap only the grid's days.
//
// The field carries its value in the button's own `value` (an ISO date or ""). Picking sets it
// and dispatches a bubbling "change", so the app's listeners are the same ones a date input had.
(function () {
  const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const DAY_LETTERS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
  const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = () => iso(new Date());
  const parse = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
  const shortDate = (d) => `${d.getDate()}.${d.getMonth() + 1}${d.getFullYear() !== new Date().getFullYear() ? "." + d.getFullYear() : ""}`;

  // The words a field shows, and a screen reader hears, for a value.
  function dateFieldText(value, emptyText) {
    const d = parse(value);
    if (!d) return emptyText || "בחירת תאריך";
    const rel = value === today() ? "היום" : value === daysAgo(1) ? "אתמול" : value === daysAgo(2) ? "שלשום" : "";
    const long = `יום ${DAY_NAMES[d.getDay()]}, ${d.getDate()} ב${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? " " + d.getFullYear() : ""}`;
    return rel ? `${rel} · ${long}` : long;
  }

  // opts: { id, value, label (what the date is for), max ("" for none, default today),
  //         dots (true: mark logged days), clearable (true: offer "ללא תאריך"), empty (text when unset) }
  function dateFieldHtml(opts) {
    const o = opts || {};
    const value = o.value || "";
    const max = o.max === undefined ? today() : o.max;
    const text = dateFieldText(value, o.empty);
    return `<button type="button" class="date-field" id="${escHtml(o.id)}" value="${escHtml(value)}" data-date-field data-max="${escHtml(max)}"${o.dots ? " data-dots" : ""}${o.clearable ? " data-clearable" : ""}${o.empty ? ` data-empty="${escHtml(o.empty)}"` : ""} data-label="${escHtml(o.label || "תאריך")}" aria-haspopup="dialog" aria-label="${escHtml(`${o.label || "תאריך"}: ${text}`)}">
      <span class="date-field__icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg></span>
      <span class="date-field__text">${escHtml(text)}</span>
    </button>`;
  }

  // Brings a field's words in line with its value (after code sets .value directly).
  function syncDateField(el) {
    if (!el) return;
    const text = dateFieldText(el.value, el.dataset.empty);
    const t = el.querySelector(".date-field__text");
    if (t) t.textContent = text;
    el.setAttribute("aria-label", `${el.dataset.label || "תאריך"}: ${text}`);
  }

  // The app supplies the days that hold a workout (a Set of ISO dates).
  let markedProvider = null;
  function setDateSheetMarkedDays(fn) { markedProvider = typeof fn === "function" ? fn : null; }

  let open = null; // { overlay, field, fieldId, max, marked, year, month, prevOverflow }

  function chipHtml(value, top, sub, current) {
    return `<button type="button" class="date-chip${current ? " is-current" : ""}" data-ds-pick="${value}" aria-pressed="${current}" aria-label="${escHtml(dateFieldText(value))}"><span class="date-chip__top">${escHtml(top)}</span><span class="date-chip__sub num">${escHtml(sub)}</span></button>`;
  }

  function gridDaysHtml() {
    const { year, month, max, marked } = open;
    const current = open.field.value;
    const t = today();
    const first = new Date(year, month, 1);
    const count = new Date(year, month + 1, 0).getDate();
    let cells = "";
    for (let i = 0; i < first.getDay(); i++) cells += `<span class="date-grid__pad" aria-hidden="true"></span>`;
    for (let day = 1; day <= count; day++) {
      const d = new Date(year, month, day);
      const v = iso(d);
      const future = !!max && v > max;
      const dot = marked && marked.has(v);
      const label = `${dateFieldText(v)}${dot ? ", יש אימון" : ""}${future ? ", לא זמין" : ""}`;
      cells += `<button type="button" class="date-grid__day${v === current ? " is-current" : ""}${dot ? " has-dot" : ""}${v === t ? " is-today" : ""}" data-ds-pick="${v}" aria-label="${escHtml(label)}" aria-pressed="${v === current}"${v === t ? ' aria-current="date"' : ""}${future ? " disabled" : ""} tabindex="-1"><span class="num">${day}</span></button>`;
    }
    return cells;
  }

  function canGoNext() {
    if (!open.max) return true;
    const m = parse(open.max);
    return open.year < m.getFullYear() || (open.year === m.getFullYear() && open.month < m.getMonth());
  }

  // Swaps the days and the month name only; the buttons around them stay where the finger is.
  function paintGrid(focusDay) {
    const o = open.overlay;
    o.querySelector(".date-grid__month").textContent = `${MONTHS[open.month]} ${open.year}`;
    o.querySelector(".date-grid__days").innerHTML = gridDaysHtml();
    const next = o.querySelector('[data-ds-nav="1"]');
    next.disabled = !canGoNext();
    const nextYear = o.querySelector('[data-ds-nav="12"]');
    const m = open.max && parse(open.max);
    nextYear.disabled = !!m && (open.year + 1 > m.getFullYear());
    rovingTabStop(focusDay);
  }

  // One tab stop in the grid: the chosen day, else today, else the first day that can be picked.
  function rovingTabStop(focusDay) {
    const days = Array.from(open.overlay.querySelectorAll(".date-grid__day:not([disabled])"));
    if (!days.length) return;
    const pick = (focusDay && days.find((b) => b.dataset.dsPick === focusDay)) || days.find((b) => b.classList.contains("is-current")) || days.find((b) => b.classList.contains("is-today")) || days[days.length - 1];
    days.forEach((b) => { b.tabIndex = b === pick ? 0 : -1; });
    if (focusDay) pick.focus();
  }

  function moveMonth(delta) {
    const d = new Date(open.year, open.month + delta, 1);
    if (open.max) { const m = parse(open.max); if (d > new Date(m.getFullYear(), m.getMonth(), 1)) { d.setFullYear(m.getFullYear()); d.setMonth(m.getMonth()); } }
    open.year = d.getFullYear(); open.month = d.getMonth();
    paintGrid();
  }

  function showGrid() {
    const g = open.overlay.querySelector(".date-sheet__grid");
    const btn = open.overlay.querySelector("[data-ds-other]");
    g.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    paintGrid();
    const stop = open.overlay.querySelector('.date-grid__day[tabindex="0"]');
    if (stop) stop.focus();
  }

  function openDateSheet(field) {
    if (open) closeDateSheet();
    const max = field.dataset.max || "";
    const value = field.value || "";
    const base = parse(value) || parse(max) || new Date();
    let marked = null;
    if (field.hasAttribute("data-dots") && markedProvider) { try { marked = markedProvider(); } catch (e) { marked = null; } }
    const chips = [];
    const labels = ["היום", "אתמול", "שלשום"];
    for (let n = 0; n < 7; n++) {
      const v = daysAgo(n);
      if (max && v > max) continue;
      const d = parse(v);
      chips.push(chipHtml(v, n < 3 ? labels[n] : `יום ${DAY_LETTERS[d.getDay()]}`, n < 3 ? `${DAY_LETTERS[d.getDay()]} ${shortDate(d)}` : shortDate(d), v === value));
    }
    const valueInChips = chips.some((c) => c.includes('aria-pressed="true"'));
    const overlay = document.createElement("div");
    overlay.className = "date-sheet-overlay";
    overlay.id = "dateSheetOverlay";
    overlay.innerHTML = `<div class="date-sheet" role="dialog" aria-modal="true" aria-labelledby="dateSheetTitle">
        <div class="date-sheet__head">
          <h2 id="dateSheetTitle" class="date-sheet__title">${escHtml(field.dataset.label || "תאריך")}</h2>
          <button type="button" class="date-sheet__close" data-ds-close aria-label="סגירה"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
        <div class="date-sheet__chips" role="group" aria-label="השבוע האחרון">${chips.join("")}</div>
        <button type="button" class="date-sheet__other" data-ds-other aria-expanded="false" aria-controls="dateSheetGrid">תאריך אחר</button>
        <div class="date-sheet__grid" id="dateSheetGrid" hidden>
          <div class="date-grid__nav">
            <button type="button" class="date-grid__navbtn" data-ds-nav="-12" aria-label="שנה קודמת"><span aria-hidden="true">»</span></button>
            <button type="button" class="date-grid__navbtn" data-ds-nav="-1" aria-label="חודש קודם"><span aria-hidden="true">›</span></button>
            <div class="date-grid__month" aria-live="polite"></div>
            <button type="button" class="date-grid__navbtn" data-ds-nav="1" aria-label="חודש הבא"><span aria-hidden="true">‹</span></button>
            <button type="button" class="date-grid__navbtn" data-ds-nav="12" aria-label="שנה הבאה"><span aria-hidden="true">«</span></button>
          </div>
          <div class="date-grid__week" aria-hidden="true">${DAY_LETTERS.map((l) => `<span>${l}</span>`).join("")}</div>
          <div class="date-grid__days" role="group" aria-label="ימי החודש"></div>
        </div>
        ${field.hasAttribute("data-clearable") ? `<button type="button" class="date-sheet__clear" data-ds-pick="">ללא תאריך</button>` : ""}
      </div>`;
    open = { overlay, field, fieldId: field.id, max, marked, year: base.getFullYear(), month: base.getMonth(), prevOverflow: document.body.style.overflow };
    document.body.appendChild(overlay);
    document.body.style.overflow = "hidden";
    overlay.addEventListener("click", onClick);
    // Capture on the document: the sheet owns every key while it is up, wherever focus sits.
    document.addEventListener("keydown", onKey, true);
    // A value outside the chips opens on the grid, at that value's month.
    if (value && !valueInChips) showGrid();
    else {
      const first = overlay.querySelector('.date-chip.is-current') || overlay.querySelector(".date-chip");
      if (first) first.focus();
    }
  }

  function closeDateSheet() {
    if (!open) return null;
    const o = open;
    open = null;
    document.removeEventListener("keydown", onKey, true);
    o.overlay.remove();
    document.body.style.overflow = o.prevOverflow || "";
    return o;
  }

  // Picks, closes, then tells the app. The sheet is gone before the page repaints, so nothing
  // under the finger moves while the sheet is still on screen.
  function pick(value) {
    const o = closeDateSheet();
    if (!o) return;
    const field = o.field;
    const changed = field.value !== value;
    field.value = value;
    syncDateField(field);
    if (changed) field.dispatchEvent(new Event("change", { bubbles: true }));
    const back = document.getElementById(o.fieldId) || field;
    if (back && back.isConnected && typeof back.focus === "function") back.focus();
  }

  function onClick(e) {
    e.stopPropagation();
    const t = e.target;
    if (t === open.overlay) { cancel(); return; }
    const b = t.closest("button");
    if (!b || b.disabled) return;
    if (b.hasAttribute("data-ds-pick")) pick(b.dataset.dsPick);
    else if (b.hasAttribute("data-ds-close")) cancel();
    else if (b.hasAttribute("data-ds-other")) { if (open.overlay.querySelector(".date-sheet__grid").hidden) showGrid(); }
    else if (b.dataset.dsNav) moveMonth(Number(b.dataset.dsNav));
  }

  function cancel() {
    const o = closeDateSheet();
    if (!o) return;
    const back = document.getElementById(o.fieldId) || o.field;
    if (back && back.isConnected) back.focus();
  }

  function onKey(e) {
    if (!open) return;
    // Kept here: the app's own dialog keys (Escape, the Tab trap) belong to the sheet below.
    e.stopPropagation();
    if (e.key === "Tab" && !open.overlay.contains(document.activeElement)) { e.preventDefault(); const f = open.overlay.querySelector("button"); if (f) f.focus(); return; }
    if (e.key === "Escape") { e.preventDefault(); cancel(); return; }
    if (e.key === "Tab") {
      const f = Array.from(open.overlay.querySelectorAll("button:not([disabled])")).filter((b) => b.tabIndex !== -1 && !b.closest("[hidden]"));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    const day = e.target.closest && e.target.closest(".date-grid__day");
    if (!day) return;
    // Right to left: the right arrow is the day before, the left arrow the day after.
    const step = { ArrowRight: -1, ArrowLeft: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const d = parse(day.dataset.dsPick);
      moveMonth(e.key === "PageUp" ? -1 : 1);
      const n = Math.min(d.getDate(), new Date(open.year, open.month + 1, 0).getDate());
      rovingTabStop(iso(new Date(open.year, open.month, n)));
      return;
    }
    if (!step) return;
    e.preventDefault();
    const d = parse(day.dataset.dsPick);
    d.setDate(d.getDate() + step);
    const target = iso(d);
    if (open.max && target > open.max) return;
    if (d.getMonth() !== open.month || d.getFullYear() !== open.year) { open.year = d.getFullYear(); open.month = d.getMonth(); paintGrid(target); }
    else rovingTabStop(target);
  }

  // Any date field anywhere, now or rendered later.
  document.addEventListener("click", (e) => {
    const f = e.target && e.target.closest && e.target.closest("[data-date-field]");
    if (!f || f.disabled) return;
    e.preventDefault();
    openDateSheet(f);
  });

  window.dateFieldHtml = dateFieldHtml;
  window.dateFieldText = dateFieldText;
  window.syncDateField = syncDateField;
  window.openDateSheet = openDateSheet;
  window.closeDateSheet = closeDateSheet;
  window.setDateSheetMarkedDays = setDateSheetMarkedDays;
  window.isDateSheetOpen = () => !!open;
})();
