// A small stand-in for scripts/e2e/lib/harness.mjs's Person: the methods scripts/e2e/lib/flows.mjs calls (tap,
// type, waitVisible, waitHidden, has, text, reveal), without the e2e harness's playwright import (this directory
// has its own) and without its routing, which refuses every host but the local stack.
const DEFAULT_TIMEOUT = 12000;

export class Person {
  constructor(name, ctx, page) {
    this.name = name; this.ctx = ctx; this.page = page; this.ua = "android";
    this.s = null; this.recover = null; this.installWaited = true;
    this.errors = []; this.failures = [];
    this.cnt = { taps: 0, typed: 0, scrolls: 0, small: [], below: [], waits: [], covered: [] };
    page.setDefaultTimeout(DEFAULT_TIMEOUT);
    page.on("console", (m) => { if (m.type() === "error") this.errors.push(m.text().slice(0, 300)); });
    page.on("pageerror", (e) => this.errors.push("pageerror: " + String(e.message).slice(0, 300)));
  }
  loc(target) { return typeof target === "string" ? this.page.locator(target).first() : target; }
  /** BL-116: a control on a closed Me page is opened first (app.js openMePageFor). */
  async reveal(target) {
    if (typeof target !== "string") return;
    await this.page.evaluate((sel) => typeof window.openMePageFor === "function" && window.openMePageFor(sel), target).catch(() => {});
  }
  async tap(target, opts = {}) {
    await this.reveal(target);
    const loc = this.loc(target);
    const timeout = opts.timeout || DEFAULT_TIMEOUT;
    await loc.waitFor({ state: "visible", timeout });
    await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    for (let attempt = 0; attempt < 2; attempt++) {
      const by = await loc.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1));
        if (!hit || el.contains(hit) || hit.contains(el)) return "";
        const o = hit.closest("[data-cloud-dialog], .modal-overlay, [data-share-bar], #bottomNavWrap") || hit;
        return String(o.getAttribute("data-cloud-dialog") || o.id || (o.getAttribute("data-share-bar") && "share-bar") || o.className || o.tagName);
      }).catch(() => "");
      if (!by || !this.recover) break;
      this.cnt.covered.push(by);
      await this.recover(by);
    }
    await loc.click({ timeout });
    this.cnt.taps++;
  }
  async type(target, value) {
    await this.reveal(target);
    const loc = this.loc(target);
    await loc.waitFor({ state: "visible" });
    await loc.fill(String(value));
    await loc.dispatchEvent("change");
    this.cnt.typed++;
  }
  async text() { return this.page.evaluate(() => (document.body.innerText || "").replace(/\s+/g, " ").trim()); }
  async has(selector) { return this.page.locator(selector).first().isVisible().catch(() => false); }
  async waitVisible(selector, timeout = DEFAULT_TIMEOUT) {
    const end = Date.now() + timeout;
    for (;;) {
      await this.reveal(selector);
      const left = end - Date.now();
      try { await this.page.locator(selector).first().waitFor({ state: "visible", timeout: Math.max(1, Math.min(1000, left)) }); return true; } catch (e) { if (left <= 1000) return false; }
    }
  }
  async waitHidden(selector, timeout = DEFAULT_TIMEOUT) {
    try { await this.page.locator(selector).first().waitFor({ state: "hidden", timeout }); return true; } catch (e) { return false; }
  }
}
