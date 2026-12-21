#!/usr/bin/env node
// BL-129 (the model of the owner's Home app; replaces BL-01's fixed shell and BL-126's visible-viewport pin): on an
// installed phone the document scrolls, the bottom stack is fixed to bottom:0 and the tab bar's own padding covers
// the home indicator. Run as an installed iPhone as far as the engine allows: standalone (display-mode media
// rewritten, navigator.standalone true), safe areas rewritten to their iPhone values (env() cannot be set in a
// desktop engine, so the served CSS has them written in).
//
// The iOS 26 case that left a 59 pt band under the bar (owner's iPhone 393x852 pt): the installed web view's
// initial containing block leaves out the 59 pt status-bar inset (793), while 100lvh is the screen's 852. A
// document locked to height:100% (BL-01) then ended at 793 and nothing painted below. Emulated here as a 793-high
// viewport on an 852-high screen with 100lvh/100vh rewritten to 852px: the check that would have caught the band
// is that the document reaches the screen's bottom (its height >= 852), the bar sits on bottom:0 with the
// home-indicator padding inside it, and no html/body overflow lock exists. What WebKit does with that document on
// a real iPhone (the layout viewport growing to 852) only a real iPhone shows.
//
// BROWSER=webkit runs it in WebKit (the lab on GitHub Actions); the default is Chromium.
// Every request off 127.0.0.1 is answered here with 204: nothing leaves the machine.
import { chromium, webkit } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`); if (!ok) failed = true; }
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const SAFE = (t, top = 44) => t.replace(/env\(\s*safe-area-inset-bottom\s*(,\s*0(px)?)?\s*\)/g, "34px").replace(/env\(\s*safe-area-inset-top\s*(,\s*0(px)?)?\s*\)/g, top + "px");
const W = 375, H = 812;

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local, installed-iPhone emulation, ${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"})`);
const browser = await engine.launch();
const errors = [];

// short: the iOS 26 installed web view (owner's iPhone 393x852 pt): the initial containing block is 59 pt (the
// status-bar inset) shorter than the screen, while 100lvh/100vh still say the screen's 852. Chromium's lvh is its
// own viewport, so the served page has 100lvh/100vh rewritten to the screen's height.
const SW = 393, SH = 852, SHORT = 59;
async function open(standalone, short = false) {
  const vw = short ? SW : W, vh = short ? SH - SHORT : H;
  const context = await browser.newContext({ viewport: { width: vw, height: vh }, screen: { width: vw, height: short ? SH : H }, isMobile: engine === chromium, hasTouch: true, userAgent: UA, locale: "he-IL" });
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !/frame-ancestors/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.fulfill({ status: 204, body: "" }));
  // BL-25: the app CSS is app.css, so it is rewritten along with the page; BL-132: and app-styles.css; WP-C: and
  // tokens.css, which now holds the safe-area tokens (--safe-b, --app-top).
  await page.route(/\/(index\.html|app\.css|app-styles\.css|tokens\.css)?(\?[^/]*)?(#.*)?$/, async (route) => {
    const res = await route.fetch();
    const css = /\/(app(-styles)?|tokens)\.css(\?|#|$)/.test(route.request().url());
    let body = SAFE(await res.text(), short ? SHORT : 44);
    if (standalone) body = body.replace(/\(display-mode:\s*standalone\)/g, "(min-width: 1px)");
    if (short) body = body.replace(/100lvh|100vh/g, SH + "px");
    await route.fulfill({ response: res, body, headers: { ...res.headers(), "content-type": css ? "text/css; charset=utf-8" : "text/html; charset=utf-8" } });
  });
  if (standalone) await page.addInitScript(() => { Object.defineProperty(navigator, "standalone", { get: () => true }); });
  await page.goto(target.url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  await page.evaluate(() => document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open")));
  await page.waitForTimeout(500);
  return { context, page };
}

async function keyboardAndResume(page) {
  // A long enough page to scroll, padded so every engine has room.
  await page.evaluate(() => { const p = document.createElement("div"); p.id = "bl01Pad"; p.setAttribute("aria-hidden", "true"); p.className = "bl01-pad"; document.getElementById("app").appendChild(p); });
  // BL-25: a constructed sheet (CSSOM); the strict CSP blocks an injected <style>.
  await page.evaluate(() => { const s = new CSSStyleSheet(); s.replaceSync(".bl01-pad{ height:2000px; }"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; });
  await page.evaluate(() => window.scrollTo(0, 300));
  const placeBefore = await page.evaluate(() => Math.round(window.scrollY));
  // The keyboard: a field takes focus and the viewport goes 100px short.
  const { width, height } = page.viewportSize();
  await page.evaluate(() => { const i = document.createElement("input"); i.id = "bl01Field"; i.setAttribute("aria-label", "x"); document.getElementById("app").appendChild(i); i.focus({ preventScroll: true }); });
  await page.setViewportSize({ width, height: height - 100 });
  await page.waitForTimeout(200);
  // The keyboard closes.
  await page.setViewportSize({ width, height });
  await page.evaluate(() => { const i = document.getElementById("bl01Field"); i.blur(); i.remove(); });
  await page.waitForTimeout(300);
  // Background and back.
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({ place: Math.round(window.scrollY), pinned: document.documentElement.hasAttribute("data-vv") }));
  await page.evaluate(() => document.getElementById("bl01Pad")?.remove());
  return { placeBefore, ...after };
}

// The model, measured: document reaches the screen's bottom, the stack is fixed to bottom:0 with no transform,
// the bar's bottom is the viewport's bottom and the home-indicator padding is inside the bar.
async function model(page, screenH) {
  return page.evaluate((sh) => {
    const w = document.getElementById("bottomNavWrap"), cs = getComputedStyle(w);
    const bar = document.getElementById("bottomTabBar"), bs = getComputedStyle(bar), b = bar.getBoundingClientRect();
    const html = getComputedStyle(document.documentElement), body = getComputedStyle(document.body);
    return { docH: Math.round(document.documentElement.getBoundingClientRect().height), bodyH: Math.round(document.body.getBoundingClientRect().height), screenH: sh,
      lock: [html.overflowY, body.overflowY].some((o) => o === "hidden"), shellFixed: getComputedStyle(document.getElementById("appShell")).position === "fixed",
      wrapBottom: cs.bottom, wrapMoved: cs.transform !== "none" || (cs.translate !== "none" && cs.translate !== "0px"), barEnd: Math.round(b.bottom) - innerHeight, padBottom: parseFloat(bs.paddingBottom) };
  }, screenH);
}
const modelOk = (m) => m.docH >= m.screenH && m.bodyH >= m.screenH && !m.lock && !m.shellFixed && m.wrapBottom === "0px" && !m.wrapMoved && m.barEnd === 0 && m.padBottom >= 34;

async function barOnEveryTab(page) {
  const out = {};
  const tabs = await page.$$eval("#bottomTabBar [data-tab]", (bs) => bs.map((b) => b.dataset.tab));
  // BL-101: three tabs; the log (with its save bar) is a route under היום, measured too.
  for (const t of [...tabs, "add"]) {
    // BL-150: with no circle the מעגלים tab is hidden; Me's circles row opens it (switchAppTab), measured the same.
    const shown = tabs.includes(t) && await page.isVisible(`#bottomTabBar [data-tab="${t}"]`);
    if (shown) await page.click(`#bottomTabBar [data-tab="${t}"]`);
    else await page.evaluate((r) => window.switchAppTab(r), t);
    await page.waitForTimeout(250);
    out[t] = await page.evaluate(() => {
      const b = document.getElementById("bottomTabBar").getBoundingClientRect();
      return Math.round(b.bottom) - window.innerHeight;
    });
  }
  return out;
}

{
  const { context, page } = await open(true);
  const m = await model(page, H);
  check("installed: the document reaches the screen's bottom, no overflow lock, the stack fixed to bottom:0 with the home-indicator padding in the bar", modelOk(m), JSON.stringify(m));
  const r = await keyboardAndResume(page);
  check("installed: after keyboard and resume the member's place is kept and no pin is left", Math.abs(r.place - r.placeBefore) <= 2 && r.placeBefore > 0 && !r.pinned, JSON.stringify(r));
  const bars = await barOnEveryTab(page);
  check("installed: on every tab the bar's bottom is the viewport's bottom", Object.keys(bars).length >= 4 && Object.values(bars).every((d) => d === 0), JSON.stringify(bars));
  const tapped = await page.evaluate(() => { const b = document.querySelector('#bottomTabBar [data-tab="home"]').getBoundingClientRect(); const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!at && !!at.closest("#bottomTabBar"); });
  check("installed: the bar takes the tap (nothing over it swallows it)", tapped);
  const contentTap = await page.evaluate(() => { const at = document.elementFromPoint(innerWidth / 2, 200); return !!at && !at.closest("#bottomNavWrap"); });
  check("installed: the content above the bar takes taps", contentTap);
  // The last sheet closing nudges the layout viewport (one pixel and back): the member's place is kept.
  const place = await page.evaluate(async () => {
    const pad = document.createElement("div"); pad.className = "bl01-pad"; pad.id = "bl09Pad"; document.getElementById("app").appendChild(pad);
    window.scrollTo(0, 400);
    const sheet = document.createElement("div"); sheet.className = "modal-overlay open"; sheet.id = "bl09Sheet"; document.body.appendChild(sheet);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const before = Math.round(scrollY);
    sheet.classList.remove("open");
    await new Promise((r) => setTimeout(r, 300));
    const after = Math.round(scrollY);
    sheet.remove(); pad.remove();
    return { before, after };
  });
  check("installed: the last sheet closing keeps the member's place", place.before > 0 && Math.abs(place.after - place.before) <= 1, JSON.stringify(place));
  await context.close();
}
{
  const { context, page } = await open(false);
  const r = await keyboardAndResume(page);
  check("browser tab: the document scrolls the content and nothing pins", r.placeBefore > 0 && !r.pinned, JSON.stringify(r));
  const bars = await barOnEveryTab(page);
  check("browser tab: on every tab the bar's bottom is the viewport's bottom", Object.values(bars).every((d) => d === 0), JSON.stringify(bars));
  await context.close();
}
// The iOS 26 installed web view: initial containing block 793, screen 852 (see the top of this file). Today's band
// (BL-126) failed the first check here: the document was 793 high, locked, and the stack drawn above it.
{
  const { context, page } = await open(true, true);
  const seen = async (label) => {
    const m = await model(page, SH);
    const labels = await page.evaluate(() => {
      let n = 0, clipped = 0;
      for (const b of document.querySelectorAll("#bottomTabBar .tabbtn:not([hidden])")) { // BL-150: no circle, two tabs
        const range = document.createRange(); range.selectNodeContents(b);
        const rects = [...range.getClientRects()].filter((x) => x.height > 0);
        n++; if (!rects.length || rects.some((x) => x.bottom > innerHeight + 0.5)) clipped++;
      }
      return { n, clipped };
    });
    check(`installed, iOS 26 web view (${label}): the document reaches the screen's 852, the bar on bottom:0 with the home-indicator padding, every label whole`,
      modelOk(m) && labels.n === 2 && labels.clipped === 0, JSON.stringify({ ...m, ...labels }));
  };
  await seen("first load");
  const bars = await barOnEveryTab(page);
  check("installed, iOS 26 web view: on every tab the bar's bottom is the viewport's bottom", Object.values(bars).every((d) => d === 0), JSON.stringify(bars));
  await keyboardAndResume(page);
  await seen("after the keyboard and a resume");
  await page.setViewportSize({ width: SH - SHORT, height: SW });
  await page.evaluate(() => window.dispatchEvent(new Event("orientationchange")));
  await page.setViewportSize({ width: SW, height: SH - SHORT });
  await page.evaluate(() => window.dispatchEvent(new Event("orientationchange")));
  await page.waitForTimeout(300);
  await seen("after turning the phone and back");
  // A keyboard-stuck offset (Home's viewportPin case): the visual viewport reports itself 120px down the layout
  // viewport. The stack and the docks move down by it; once it clears, nothing is left.
  const stuck = await page.evaluate(async () => {
    const real = window.visualViewport;
    const fake = new EventTarget();
    Object.defineProperties(fake, { offsetTop: { value: 120 }, height: { value: real.height }, scale: { value: 1 }, offsetLeft: { value: 0 }, width: { value: real.width } });
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
    window.dispatchEvent(new Event("resize"));
    await new Promise((r) => setTimeout(r, 400));
    const bar = document.getElementById("bottomNavWrap").getBoundingClientRect();
    const out = { want: Math.round(120 + real.height), got: Math.round(bar.bottom), shift: getComputedStyle(document.documentElement).getPropertyValue("--vv-bottom").trim() };
    delete window.visualViewport; window.dispatchEvent(new Event("resize"));
    await new Promise((r) => setTimeout(r, 400));
    out.cleared = !document.documentElement.hasAttribute("data-vv");
    return out;
  });
  check("installed, stuck visual-viewport offset: the stack follows the visible bottom, then the pin clears", stuck.got === stuck.want && stuck.shift === "120px" && stuck.cleared, JSON.stringify(stuck));
  await seen("after the offset clears");
  await context.close();
}
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
await target.close();
if (failed) { console.log("\nFAILED"); process.exit(1); }
console.log("\ntabbar-bottom: all checks passed.");
