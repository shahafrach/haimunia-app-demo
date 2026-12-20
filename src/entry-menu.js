// @ts-check
"use strict";
// ---- Long-press menus (I-21) -------------------------------------------------------------------
// The iOS context menu on posts, members and log entries. Hold a row (450 ms), right-click it, or
// press Shift+F10 or the menu key on it: the row lifts as a preview, its actions sit beside it and
// the page dims. Arrows, Home and End move, Enter runs, Escape closes and focus goes back to the row.
// Every action is one the row already has elsewhere (the post's ⋯ menu, the member's "הסרה", the
// entry's edit sheet), run through the app's own click handlers: nothing here is a second copy.
// Loaded on demand after the first screen (circles-ui.js loadEntryMenu); its look: entry-menu.css.
// The hook: EntryMenu.register(kind, provider), and a row opts in with data-menu="<kind>" and
// data-menu-id="<id>". provider(id, row) returns { items: [{ label, run, danger }], reactions } or null.
(function () {
  if (window.EntryMenu) return;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "./src/entry-menu.css";
  document.head.appendChild(css);

  const HOLD_MS = 450;
  const SLOP = 10;
  const TARGETS = '[data-menu], article[data-post-id], [data-member], [data-action="edit-entry"], [data-action="edit-wod-entry"], [data-home-today-row]';
  /** @type {Record<string, (id: string, row: HTMLElement) => any>} */
  const providers = {};
  function register(kind, fn) { providers[kind] = fn; }

  // Runs an action the app already knows, through its own delegated click handlers.
  function fire(attrs) {
    const b = document.createElement("button");
    b.type = "button";
    b.hidden = true;
    for (const k of Object.keys(attrs)) if (attrs[k] != null) b.setAttribute(k, String(attrs[k]));
    document.body.appendChild(b);
    try { b.click(); } finally { b.remove(); }
  }
  const sel = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, "\\$&"));

  function rowOf(node) {
    const el = node && node.closest ? node.closest(TARGETS) : null;
    if (!el || el.closest("[data-entry-menu]") || node.closest("input, textarea, select, [contenteditable='true']")) return null;
    return /** @type {HTMLElement} */ (el);
  }
  function resolve(el) {
    const d = el.dataset;
    const kind = d.menu || (d.postId ? "post" : d.member ? "member" : d.homeTodayRow ? "today" : "entry");
    const again = el.querySelector("[data-id]");
    const id = d.menuId || d.postId || d.member || d.id || (again ? /** @type {HTMLElement} */ (again).dataset.id : "") || "";
    const fn = providers[kind];
    const spec = fn ? fn(id, el) : null;
    if (!spec || !((spec.items && spec.items.length) || (spec.reactions && spec.reactions.length))) return null;
    return { el, kind, id, spec, focus: spec.focus || "" };
  }

  // ---- Providers -----------------------------------------------------------------------------
  register("post", (id, el) => {
    const items = (typeof postMenuItems === "function" ? postMenuItems(findFeedPost(id)) : [])
      .map((m) => ({ label: m.label, danger: m.danger, run: () => fire({ "data-community-action": m.action, "data-id": m.id }) }));
    const core = window.CirclesCore;
    const rs = el.querySelector(".post-actions") && core && typeof reactionStateFor === "function" ? reactionStateFor(id) : null;
    const reactions = rs ? core.REACTION_KINDS.map((k) => ({ emoji: core.REACTION_META[k].emoji, label: core.REACTION_META[k].label, on: rs.mine.indexOf(k) >= 0, run: () => fire({ "data-community-action": "react", "data-kind": k, "data-id": id }) })) : null;
    return { title: "פעולות על הפוסט", items, reactions, focus: `#postMenuBtn-${sel(id)}` };
  });
  register("member", (id, el) => {
    const b = /** @type {HTMLElement|null} */ (el.querySelector('[data-community-action="c-remove-ask"]'));
    if (!b) return null;
    const d = b.dataset;
    return { title: "פעולות על החבר/ה", items: [{ label: "הסרה מהמעגל", danger: true, run: () => fire({ "data-community-action": "c-remove-ask", "data-id": d.id, "data-user": d.user, "data-name": d.name }) }], focus: `[data-member="${sel(id)}"] button` };
  });
  function shareItem(day) {
    const on = typeof window.isCommunitySignedIn === "function" && window.isCommunitySignedIn() && state.circles.list.length > 0;
    return on && day ? [{ label: "שיתוף במעגלים", run: () => fire({ "data-community-action": "c-share-open", "data-day": day }) }] : [];
  }
  register("entry", (id, el) => {
    const wod = el.dataset.action === "edit-wod-entry";
    const e = (wod ? wodEntries : entries).find((x) => x.id === id);
    if (!e) return null;
    const items = [];
    if (!wod && e.type !== "duration") items.push({ label: "שוב, היום", run: () => fire({ "data-action": "home-again", "data-id": id }) });
    items.push({ label: "עריכה", run: () => fire({ "data-action": el.dataset.action, "data-id": id }) });
    items.push(...shareItem(e.date));
    // Delete is immediate and says so with an undo (deleteEntry/deleteWodEntry's offerUndo).
    items.push({ label: "מחיקה", danger: true, run: () => (wod ? deleteWodEntry(id) : deleteEntry(id)) });
    return { title: "פעולות על הרישום", items, focus: `[data-action="${el.dataset.action}"][data-id="${sel(id)}"]` };
  });
  register("today", (id, el) => {
    const again = /** @type {HTMLElement|null} */ (el.querySelector('[data-action="home-again"]'));
    const share = /** @type {HTMLElement|null} */ (el.querySelector('[data-community-action="c-share-open"]'));
    const items = [];
    if (again) items.push({ label: "עוד אחד כזה", run: () => fire({ "data-action": "home-again", "data-id": again.dataset.id }) });
    if (share) items.push(...shareItem(share.dataset.day));
    if (again) items.push({ label: "מחיקת הסט האחרון", danger: true, run: () => deleteEntry(again.dataset.id || "") });
    return items.length ? { title: "פעולות על הרישום", items, focus: again ? `[data-action="home-again"][data-id="${sel(again.dataset.id || "")}"]` : "" } : null;
  });

  // ---- The menu ------------------------------------------------------------------------------
  /** @type {{ root: HTMLElement, t: any } | null} */
  let open = null;
  let swallowUntil = 0;
  const reduced = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function button(cls, label, run) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = label;
    b.addEventListener("click", (e) => { e.stopPropagation(); close(false); run(); });
    return b;
  }
  // The preview is the row itself, cloned inert inside wrappers that carry its nearest ancestors'
  // classes (so ".c4-feed .post-card" still dresses it) and nothing else of their box.
  function preview(el) {
    let node = /** @type {HTMLElement} */ (el.cloneNode(true));
    node.removeAttribute("id");
    node.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    let a = el.parentElement;
    for (let i = 0; a && i < 3 && a.id !== "content" && a !== document.body; i++, a = a.parentElement) {
      const w = document.createElement("div");
      w.className = a.className + " em__ctx";
      w.appendChild(node);
      node = w;
    }
    const pv = document.createElement("div");
    pv.className = "em__preview";
    pv.setAttribute("aria-hidden", "true");
    pv.inert = true;
    pv.appendChild(node);
    return pv;
  }
  function show(t) {
    close(false);
    const { el, spec } = t;
    const r = el.getBoundingClientRect();
    const root = document.createElement("div");
    root.className = "em";
    root.setAttribute("data-entry-menu", t.kind);
    const back = document.createElement("div");
    back.className = "em__back";
    back.addEventListener("click", () => close(true));
    const panel = document.createElement("div");
    panel.className = "em__panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", spec.title || "פעולות");
    if (spec.reactions && spec.reactions.length) {
      const bar = document.createElement("div");
      bar.className = "em__react";
      bar.setAttribute("role", "group");
      bar.setAttribute("aria-label", "תגובות");
      for (const x of spec.reactions) {
        const b = button("em__emoji" + (x.on ? " is-on" : ""), x.emoji, x.run);
        b.setAttribute("aria-label", x.label);
        b.setAttribute("aria-pressed", x.on ? "true" : "false");
        bar.appendChild(b);
      }
      panel.appendChild(bar);
    }
    const pv = preview(el);
    pv.style.width = Math.min(r.width, window.innerWidth - 24) + "px";
    panel.appendChild(pv);
    const list = document.createElement("div");
    list.className = "em__list";
    list.setAttribute("role", "menu");
    list.setAttribute("aria-label", spec.title || "פעולות");
    for (const it of spec.items || []) {
      const b = button("em__item" + (it.danger ? " em__item--danger" : ""), it.label, it.run);
      b.setAttribute("role", "menuitem");
      list.appendChild(b);
    }
    if (list.children.length) panel.appendChild(list);
    const safe = document.createElement("span");
    safe.className = "em__safe";
    root.append(back, safe, panel);
    root.addEventListener("keydown", keys);
    document.body.appendChild(root);
    place(panel, r);
    open = { root, t };
    requestAnimationFrame(() => root.classList.add("is-open"));
    const first = /** @type {HTMLElement|null} */ (list.querySelector(".em__item") || panel.querySelector("button"));
    if (first) first.focus({ preventScroll: true });
  }
  // The panel starts where the row is and stays inside the safe area; when it cannot fit, the
  // preview gives up height first, never the actions.
  function place(panel, r) {
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    const mark = panel.parentElement && panel.parentElement.querySelector(".em__safe");
    const safeTop = (mark ? mark.getBoundingClientRect().top : 0) + 12;
    const room = h - safeTop - 12;
    const pv = /** @type {HTMLElement} */ (panel.querySelector(".em__preview"));
    const over = panel.offsetHeight - room;
    if (over > 0 && pv) pv.style.maxHeight = Math.max(64, pv.offsetHeight - over) + "px";
    const bar = /** @type {HTMLElement|null} */ (panel.querySelector(".em__react"));
    const top = Math.max(safeTop, Math.min(r.top - (bar ? bar.offsetHeight + 8 : 0), h - 12 - panel.offsetHeight));
    // inset-inline-start: the row's own start edge (the right one in Hebrew), kept on screen.
    const w = panel.offsetWidth;
    const rtl = getComputedStyle(document.body).direction === "rtl";
    const start = rtl ? window.innerWidth - r.right : r.left;
    panel.style.top = top + "px";
    panel.style.insetInlineStart = Math.max(12, Math.min(start, window.innerWidth - 12 - w)) + "px";
  }
  function close(restore) {
    if (!open) return;
    const { root, t } = open;
    open = null;
    // Only the lift of the finger that opened the menu is swallowed, never a later tap.
    swallowUntil = 0;
    root.classList.remove("is-open");
    root.removeEventListener("keydown", keys);
    setTimeout(() => root.remove(), reduced() ? 0 : 180);
    if (!restore) return;
    const back = (document.contains(t.el) && t.el.matches("button, [tabindex]") ? t.el : null) || (t.focus ? document.querySelector(t.focus) : null);
    if (back) /** @type {HTMLElement} */ (back).focus({ preventScroll: true });
  }
  function keys(e) {
    if (!open) return;
    const panel = /** @type {HTMLElement} */ (open.root.querySelector(".em__panel"));
    const all = /** @type {HTMLElement[]} */ ([...panel.querySelectorAll("button")]);
    const items = all.filter((b) => b.classList.contains("em__item"));
    const at = items.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    let next = -1;
    if (e.key === "Escape") { e.preventDefault(); close(true); }
    else if (e.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % items.length;
    else if (e.key === "ArrowUp") next = at <= 0 ? items.length - 1 : at - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (e.key === "Tab") {
      // The menu keeps focus while it is open (aria-modal): Tab cycles through its own buttons.
      e.preventDefault();
      const i = all.indexOf(/** @type {HTMLElement} */ (document.activeElement));
      const to = all[(i + (e.shiftKey ? all.length - 1 : 1)) % all.length];
      if (to) to.focus();
    }
    if (next >= 0 && items[next]) { e.preventDefault(); items[next].focus(); }
    e.stopPropagation();
  }

  // ---- Gestures and keys ---------------------------------------------------------------------
  /** @type {{ x: number, y: number, el: HTMLElement, timer: number } | null} */
  let hold = null;
  function cancelHold() {
    if (!hold) return;
    clearTimeout(hold.timer);
    hold.el.classList.remove("em-pressing");
    hold = null;
  }
  function openFor(el, viaPointer) {
    const t = resolve(el);
    if (!t) return false;
    if (viaPointer) {
      swallowUntil = Date.now() + 700;
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (err) { /* no haptics here */ }
    }
    show(t);
    return true;
  }
  document.addEventListener("pointerdown", (e) => {
    if (!open) swallowUntil = 0;
    if (open || e.pointerType === "mouse" || !e.isPrimary) return;
    const el = rowOf(e.target);
    if (!el) return;
    cancelHold();
    el.classList.add("em-pressing");
    hold = { x: e.clientX, y: e.clientY, el, timer: window.setTimeout(() => { const h = hold; hold = null; if (!h) return; h.el.classList.remove("em-pressing"); openFor(h.el, true); }, HOLD_MS) };
  }, { passive: true });
  document.addEventListener("pointermove", (e) => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > SLOP) cancelHold(); }, { passive: true });
  for (const type of ["pointerup", "pointercancel", "scroll"]) document.addEventListener(type, cancelHold, { passive: true, capture: true });
  // Android's long-press and a mouse's right button: the same menu instead of the browser's.
  document.addEventListener("contextmenu", (e) => {
    if (open || Date.now() < swallowUntil) { e.preventDefault(); return; }
    const el = rowOf(e.target);
    if (el && openFor(el, false)) { e.preventDefault(); swallowUntil = Date.now() + 400; }
  });
  // The lift of the finger that opened the menu is not a tap on the row under it.
  document.addEventListener("click", (e) => {
    if (Date.now() < swallowUntil && !(e.target instanceof Element && e.target.closest("[data-entry-menu]"))) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener("keydown", (e) => {
    if (open || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
    const el = rowOf(document.activeElement);
    if (el && openFor(el, false)) e.preventDefault();
  });
  window.addEventListener("resize", () => close(false));

  window.EntryMenu = { register, open: (el) => openFor(el, false), close: () => close(true), isOpen: () => !!open };
})();
