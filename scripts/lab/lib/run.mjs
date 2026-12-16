// One persona run (persona x device x text x theme): its steps, and a check of every screen it passes.
//
// Every screen: axe-core with the WCAG 2.2 AA rule set (0 violations), no sideways scroll, every visible
// control at least 44x44 px... measured as the smaller side of its box, nothing that is not the page's own
// error in the console, and no LayoutProbe report. A screenshot of each screen goes to the report.
//
// BL-40, BOX-LOG runs (app "boxlog") also check, on every screen that shows the tab bar, that the bar's bottom is
// the viewport's bottom after a resize (100px short and back), a keyboard close (300px short, then focusout) and a
// resume (visibilitychange and pageshow). A failure that belongs to a queue row still open (open-rows.mjs) makes the
// run OPEN, not PASS: red in every count, named with its row, and not the workflow's failure until the row merges.
// A persona that needs an unmerged row is SKIP with the row's ID. BOX-LOG screens are also checked for sideways
// scroll at 320, 375 and 390 px wide (NARROW_WIDTHS), the viewport put back after.
import { avatarPainted } from "../../browser-check/lib/png.mjs";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { openRowsOf } from "./open.mjs";

const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

export class Run {
  constructor({ persona, title, device, text, theme, outDir, app = "club" }) {
    this.persona = persona; this.title = title; this.device = device; this.text = text; this.theme = theme; this.app = app;
    this.id = `${persona}-${device}-${text}-${theme}`;
    this.outDir = outDir;
    fs.mkdirSync(outDir, { recursive: true });
    this.steps = []; this.screens = []; this.notes = [];
    this.t0 = Date.now();
    this.status = "PASS";
    this.ctxs = [];
    this.skipped = null;
    this.extraConsole = [];
  }
  /** The whole run is not run: needs `row` (a queue row ID) merged first. */
  skipAll(row, why) { this.skipped = { row, why }; console.log(`SKIP  [${this.id}] needs ${row}: ${why}`); }
  /** Contexts whose logs (console, forbidden requests, probes) belong to this run. */
  track(c) { this.ctxs.push(c); return c; }
  note(s) { this.notes.push(String(s).slice(0, 400)); }

  async step(name, fn) {
    const rec = { name, ok: true, error: null, checks: [], seconds: 0, skipped: false };
    const t0 = Date.now();
    const api = {
      check: (ok, what, detail = "") => { rec.checks.push({ ok: !!ok, what, detail: String(detail).slice(0, 300) }); if (!ok) rec.ok = false; return !!ok; },
      skip: (why) => { rec.skipped = true; rec.error = "not covered: " + why; },
    };
    try { await fn(api); } catch (e) {
      rec.ok = false;
      const lines = String((e && e.message) || e).split("\n");
      rec.error = lines.slice(0, 2).join(" | ").slice(0, 400);
    }
    rec.seconds = Math.round(Date.now() - t0) / 1000;
    this.steps.push(rec);
    console.log(`${rec.skipped ? "SKIP" : rec.ok ? "PASS" : "FAIL"}  [${this.id}] ${name}${rec.error ? " — " + rec.error : ""}${rec.checks.filter((c) => !c.ok).map((c) => " ✗ " + c.what + (c.detail ? " (" + c.detail + ")" : "")).join("")}`);
    return rec.ok;
  }

  /** Check the screen on `page` as it is now, and photograph it. */
  async screen(page, name, { scope, tabbar = this.app === "boxlog" } = {}) {
    const n = this.screens.length + 1;
    const file = `${this.id}-${String(n).padStart(2, "0")}-${name.replace(/[^a-z0-9-]+/gi, "-")}.png`;
    const rec = { name, file, ok: true, axe: [], sideways: false, small: [], error: null, tabbar: null };
    try {
      await page.waitForTimeout(450); // sheets slide in; measure what stays
      // A sheet still fading in reads as low contrast to axe; wait (at most 2 s) for every running animation.
      await page.evaluate(() => Promise.race([Promise.all((document.getAnimations ? document.getAnimations() : []).map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 2000))])).catch(() => {});
      // A fade still running after that is stalled (a cold headless WebKit start, the first run of a job: A-webkit-100-light
      // read a whole sheet at 3:1, #747e8d on #203555, in 2 of ~8 runs). A member's screen always reaches the end, so the
      // finite animations are finished and the end is measured. Infinite ones are left as they are.
      await page.evaluate(() => { for (const a of (document.getAnimations ? document.getAnimations() : [])) { try { const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null; if (a.playState === "running" && t && Number.isFinite(t.endTime)) a.finish(); } catch (e) { /* leave it */ } } }).catch(() => {});
      const facts = await page.evaluate((sc) => {
        const de = document.documentElement;
        const open = [...document.querySelectorAll(".modal-overlay.open")].pop();
        const root = (sc && document.querySelector(sc)) || open || document.querySelector("#app") || document.body;
        const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && r.bottom > 0 && r.top < innerHeight; };
        const ctrls = [...root.querySelectorAll("button, a[href], summary, input:not([type=hidden]), select, textarea, [role=button]")].filter(vis);
        const small = ctrls.map((e) => {
          // A checkbox or radio inside its label is the label's target.
          const t = (e.matches("input[type=checkbox], input[type=radio]") && e.closest("label")) || e;
          const r = t.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height), what: ((e.getAttribute("aria-label") || e.textContent || e.name || e.id || e.tagName) + "").trim().replace(/\s+/g, " ").slice(0, 32) };
        }).filter((x) => Math.min(x.w, x.h) < 44 && x.w > 0);
        return { sideways: de.scrollWidth > de.clientWidth + 1, scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, small };
      }, scope || null);
      rec.sideways = facts.sideways;
      if (facts.sideways) rec.sidewaysDetail = `${facts.scrollWidth}>${facts.clientWidth}`;
      rec.small = facts.small.slice(0, 8).map((s) => `${s.what} ${s.w}x${s.h}`);
      rec.smallCount = facts.small.length;
      await page.evaluate(AXE_SOURCE).catch(() => {});
      const runAxe = (only) => page.evaluate(async ({ tags, only }) => {
        if (!window.axe) return { error: "axe did not load" };
        const r = await window.axe.run(document, { runOnly: only ? { type: "rule", values: only } : { type: "tag", values: tags }, resultTypes: ["violations"] });
        return { violations: r.violations.map((v) => {
          const n = v.nodes[0];
          const d = n && n.any && n.any[0] && n.any[0].data;
          const colours = d && d.fgColor ? ` (${d.fgColor} on ${d.bgColor}, ${d.contrastRatio}:1)` : "";
          return { id: v.id, impact: v.impact, nodes: v.nodes.length, sample: ((n && n.target.join(" ")) || "") + colours, help: v.help };
        }) };
      }, { tags: AXE_TAGS, only });
      let axe = await runAxe(null);
      // Contrast is measured once more after 1.5 s: a screen still fading or repainting (seen on a cold WebKit start)
      // reads as low contrast for a moment. Only what is still there the second time counts; the first reading is noted.
      if (!axe.error && axe.violations.some((v) => v.id === "color-contrast")) {
        const first = axe.violations.find((v) => v.id === "color-contrast");
        await page.waitForTimeout(1500);
        const again = await runAxe(["color-contrast"]);
        if (!again.error) {
          axe = { violations: axe.violations.filter((v) => v.id !== "color-contrast").concat(again.violations) };
          if (!again.violations.length) { this.note(`screen ${name}: color-contrast×${first.nodes} on the first reading only [${first.sample}]`); console.log(`  NOTE [${this.id}] screen ${name}: color-contrast×${first.nodes} on the first reading only [${first.sample}]`); }
        }
      }
      if (axe.error) rec.error = axe.error; else rec.axe = axe.violations;
      page.__labShotUntil = Infinity; // see device.mjs: WebKit's screenshot style is refused by the CSP
      await page.screenshot({ path: path.join(this.outDir, file), animations: "disabled", caret: "hide" }).catch(() => { rec.file = null; });
      page.__labShotUntil = Date.now() + 1000;
      if (tabbar) {
        // BL-40 (coordinator, 2026-12-08): no sideways scroll at 320, 375 and 390 px wide too, not only the device's width.
        rec.narrow = await sidewaysAtWidths(page, NARROW_WIDTHS);
        if (rec.narrow.length) { rec.sideways = true; rec.sidewaysDetail = [rec.sidewaysDetail, "at " + rec.narrow.join(", ")].filter(Boolean).join("; "); }
        rec.tabbar = await tabbarAfterResize(page, { shortView: this.app === "boxlog" });
        // BL-116 (BL-111): the header avatar shows the member's emoji, not an empty circle (WebKit here).
        rec.avatar = await avatarPainted(page).catch((e) => ({ ok: false, why: String(e.message || e).slice(0, 80) }));
      }
    } catch (e) {
      rec.error = String(e.message || e).slice(0, 300);
    }
    rec.tabbarBad = !!(rec.tabbar && rec.tabbar.shown && rec.tabbar.off.some((d) => d !== 0));
    rec.avatarBad = !!(rec.avatar && !rec.avatar.ok);
    rec.ok = !rec.error && !rec.sideways && rec.axe.length === 0 && rec.small.length === 0 && !rec.tabbarBad && !rec.avatarBad;
    this.screens.push(rec);
    console.log(`${rec.ok ? "  ok " : "  BAD"}  [${this.id}] screen ${name}${rec.axe.length ? " axe:" + rec.axe.map((v) => v.id).join(",") : ""}${rec.sideways ? " sideways " + rec.sidewaysDetail : ""}${rec.small.length ? " <44px:" + rec.smallCount : ""}${rec.tabbarBad ? " tabbar-off:" + rec.tabbar.off.join("/") : ""}${rec.avatarBad ? " avatar-blank:" + JSON.stringify(rec.avatar) : ""}${rec.error ? " " + rec.error : ""}`);
    return rec;
  }

  /** Close the run: fold in the contexts' logs. expectProbes: report names this run may send. */
  finish({ expectProbes = [], expectConsole = [] } = {}) {
    const logs = this.ctxs.map((c) => c.log);
    this.console = logs.flatMap((l) => l.console)
      .filter((t) => !/frame-ancestors|Failed to load resource: net::ERR_BLOCKED_BY_CLIENT/.test(t))
      .filter((t) => !expectConsole.some((re) => re.test(t))).slice(0, 12);
    this.forbidden = [...new Set(logs.flatMap((l) => l.forbidden))].slice(0, 12);
    this.probes = logs.flatMap((l) => l.probes).map((p) => ({ name: p.p_name, screen: p.p_screen, message: p.p_message }));
    this.unexpectedProbes = this.probes.filter((p) => !expectProbes.includes(p.name));
    this.http = [...new Set(logs.flatMap((l) => l.http))].slice(0, 12);
    this.usage = [...new Set(logs.flatMap((l) => l.usage))];
    this.seconds = Math.round((Date.now() - this.t0) / 1000);
    this.console = this.console.concat(this.extraConsole).slice(0, 12);
    const stepFail = this.steps.some((s) => !s.ok && !s.skipped);
    const screenFail = this.screens.some((s) => !s.ok);
    if (stepFail || screenFail || this.console.length || this.forbidden.length || this.unexpectedProbes.length) this.status = "FAIL";
    // BL-40: a BOX-LOG run whose every failure is a screen check owned by an open queue row is OPEN (red, with the rows).
    this.openRows = [];
    if (this.status === "FAIL" && this.app === "boxlog") {
      const rows = openRowsOf(this);
      if (rows) { this.status = "OPEN"; this.openRows = rows; }
    }
    if (this.skipped) { this.status = "SKIP"; this.openRows = [this.skipped.row]; }
    // Q-75 (1): every reason in the job log too; the report artifact cannot be downloaded from every place.
    if (this.status === "FAIL" || this.status === "OPEN") {
      if (this.status === "OPEN") console.log(`  OPEN [${this.id}] every failure belongs to an open row: ${this.openRows.join(", ")}`);
      for (const c of this.console) console.log(`  WHY  [${this.id}] console: ${c}`);
      for (const f of this.forbidden) console.log(`  WHY  [${this.id}] tried to leave the machine: ${f}`);
      for (const p of this.unexpectedProbes) console.log(`  WHY  [${this.id}] probe ${p.name} on ${p.screen}: ${p.message}`);
      for (const h of this.http) console.log(`  WHY  [${this.id}] backend answered ${h}`);
      for (const s of this.screens.filter((x) => !x.ok)) {
        console.log(`  WHY  [${this.id}] screen ${s.name}:${(s.axe || []).map((v) => ` axe ${v.id}×${v.nodes} [${v.sample}] ${v.help}`).join(";")}${s.sideways ? " sideways " + (s.sidewaysDetail || "") : ""}${(s.small || []).length ? " <44px: " + s.small.join("; ") : ""}${s.tabbarBad ? " tab bar off the bottom (px; resize/keyboard/resume): " + s.tabbar.off.join("/") : ""}${s.avatarBad ? " header avatar blank: " + JSON.stringify(s.avatar) : ""}${s.error ? " " + s.error : ""}`);
      }
    }
    return this.toJSON();
  }
  toJSON() {
    return { id: this.id, persona: this.persona, title: this.title, app: this.app, device: this.device, text: this.text, theme: this.theme, status: this.status,
      openRows: this.openRows || [], skipped: this.skipped,
      seconds: this.seconds, steps: this.steps, screens: this.screens, notes: this.notes, console: this.console, forbidden: this.forbidden,
      probes: this.probes, unexpectedProbes: this.unexpectedProbes, http: this.http, usage: this.usage };
  }
}

export const NARROW_WIDTHS = [320, 375, 390];

/** BL-40: the widths (of `widths`) at which the page scrolls sideways, as "320px 412>320". The viewport is put back. */
export async function sidewaysAtWidths(page, widths) {
  const full = page.viewportSize();
  const bad = [];
  try {
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: full.height });
      await new Promise((r) => setTimeout(r, 250));
      const f = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      if (f.sw > f.cw + 1) bad.push(`${w}px ${f.sw}>${f.cw}`);
    }
  } finally {
    await page.setViewportSize(full);
    await new Promise((r) => setTimeout(r, 250));
  }
  return bad;
}

/**
 * BL-40: the tab bar against the viewport's bottom edge, three times: after the viewport goes 100px short and back
 * (a resize), after it goes 300px short and back with a focusout (the keyboard closing), and after visibilitychange
 * and pageshow (a resume). Returns { shown, off: [px, px, px] } (bottom minus innerHeight; 0 is right), or
 * { shown: false } when this screen has no visible tab bar.
 * BL-126 (BOX-LOG only, shortView): a fourth reading, the iOS 26 installed web view, where what is visible ends
 * 59 px above the layout viewport's bottom. visualViewport is replaced for a moment with one 59 px shorter and a
 * resize is fired: the bar must end at the visible bottom (the reading is bottom minus that), not at innerHeight.
 * Installed screens only: a browser tab keeps bottom:0, as Safari moves its own bars.
 */
export async function tabbarAfterResize(page, { shortView = false } = {}) {
  const measure = () => page.evaluate(() => {
    const b = document.getElementById("bottomTabBar");
    if (!b) return null;
    const r = b.getBoundingClientRect(); const s = getComputedStyle(b);
    if (!r.height || s.display === "none" || s.visibility === "hidden") return null;
    return Math.round(r.bottom) - innerHeight;
  });
  if ((await measure()) === null) return { shown: false, off: [] };
  const full = page.viewportSize();
  const settle = () => new Promise((r) => setTimeout(r, 350));
  const off = [];
  await page.setViewportSize({ width: full.width, height: full.height - 100 }); await settle();
  await page.setViewportSize(full); await settle();
  off.push(await measure());
  await page.setViewportSize({ width: full.width, height: full.height - 300 }); await settle();
  await page.setViewportSize(full);
  await page.evaluate(() => { const a = document.activeElement; if (a && a.blur) a.blur(); document.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); window.dispatchEvent(new FocusEvent("focusout")); });
  await settle();
  off.push(await measure());
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
  await settle();
  off.push(await measure());
  if (shortView) {
    // Installed only (the pin is the installed app's): a browser tab (R, two tabs) leaves the bar to the browser.
    const installed = await page.evaluate(() => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true);
    if (installed) off.push(await page.evaluate(async () => {
      const real = window.visualViewport;
      const vis = innerHeight - 59;
      const fake = new EventTarget();
      Object.defineProperties(fake, { offsetTop: { value: 0 }, offsetLeft: { value: 0 }, height: { value: vis }, width: { value: innerWidth }, scale: { value: 1 } });
      Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
      window.dispatchEvent(new Event("resize"));
      await new Promise((r) => setTimeout(r, 350));
      const r = document.getElementById("bottomTabBar").getBoundingClientRect();
      const d = Math.round(r.bottom) - vis;
      if (real) Object.defineProperty(window, "visualViewport", { configurable: true, get: () => real }); else delete window.visualViewport;
      window.dispatchEvent(new Event("resize"));
      await new Promise((res) => setTimeout(res, 350));
      return d;
    }));
  }
  return { shown: true, off: off.map((d) => (d === null ? 9999 : d)) };
}
