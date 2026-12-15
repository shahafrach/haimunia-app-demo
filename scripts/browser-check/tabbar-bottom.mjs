#!/usr/bin/env node
// BL-01 (port of club Q-69 / Q-77): on an installed phone the tab bar stays on the screen's bottom edge, also after
// the keyboard and after a resume. Run as an installed iPhone as far as the engine allows: 375x812, screen 375x812,
// standalone (display-mode media rewritten, navigator.standalone true), safe areas rewritten to 44/34 px.
//
// The scenario: the member scrolls the content down, focuses a field (the viewport goes 100px short, as the
// keyboard does, and the browser shifts the document 120px to show the field), the keyboard closes (viewport
// back, focusout), then the app goes to the background and returns (pageshow, visibilitychange -> visible).
// After that, on every tab of the bar:
//   - the bar's bottom is the viewport's bottom;
//   - the document is back at offset 0 (iOS's stuck layout-viewport offset is what lifts the fixed bar there);
//   - the member's place in the content is kept (the content scroller still sits where they left it);
//   - the bottom stack is placed from the top of the screen (top 0, then down by 100lvh less its own height), so a
//     short layout viewport cannot lift it.
// Before BL-01 the document itself was the content scroller, so "offset 0" and "place kept" could not both hold,
// and the wrapper was bottom:0. Browser tabs (not installed) keep the old document scrolling: checked last.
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
const SAFE = (t) => t.replace(/env\(\s*safe-area-inset-bottom\s*(,\s*0(px)?)?\s*\)/g, "34px").replace(/env\(\s*safe-area-inset-top\s*(,\s*0(px)?)?\s*\)/g, "44px");
const W = 375, H = 812;

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local, installed-iPhone emulation, ${process.env.BROWSER === "webkit" ? "WebKit" : "Chromium"})`);
const browser = await engine.launch();
const errors = [];

// short: the iOS 26 installed web view (BL-126, owner's iPhone 393x852 pt): the web view is 59 pt (the status-bar
// inset) shorter than the screen, while 100lvh/100vh still say the screen's 852. Chromium's lvh is its own viewport,
// so the served page has 100lvh/100vh rewritten to the screen's height: that is the state the iPhone was in.
const SW = 393, SH = 852, SHORT = 59;
async function open(standalone, short = false) {
  const vw = short ? SW : W, vh = short ? SH - SHORT : H;
  const context = await browser.newContext({ viewport: { width: vw, height: vh }, screen: { width: vw, height: short ? SH : H }, isMobile: engine === chromium, hasTouch: true, userAgent: UA, locale: "he-IL" });
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !/frame-ancestors/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.fulfill({ status: 204, body: "" }));
  await page.route(/\/(index\.html)?(\?[^/]*)?(#.*)?$/, async (route) => {
    const res = await route.fetch();
    let body = SAFE(await res.text());
    if (standalone) body = body.replace(/\(display-mode:\s*standalone\)/g, "(min-width: 1px)");
    if (short) body = body.replace(/100lvh|100vh/g, SH + "px");
    await route.fulfill({ response: res, body, headers: { ...res.headers(), "content-type": "text/html; charset=utf-8" } });
  });
  if (standalone) await page.addInitScript(() => { Object.defineProperty(navigator, "standalone", { get: () => true }); });
  await page.goto(target.url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  await dismissWelcomeModal(page);
  await page.evaluate(() => document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open")));
  await page.waitForTimeout(500);
  return { context, page };
}

// The element that scrolls the content: the shell when it scrolls, else the document.
const SCROLLER = `(() => { const s = document.getElementById("appShell"); const o = s && getComputedStyle(s).overflowY;
  return (o === "auto" || o === "scroll") ? s : document.scrollingElement; })()`;

async function keyboardAndResume(page) {
  // A long enough page to scroll: the Progress tab with its content, padded so every engine has room.
  await page.evaluate(() => { const p = document.createElement("div"); p.id = "bl01Pad"; p.setAttribute("aria-hidden", "true"); p.className = "bl01-pad"; document.getElementById("app").appendChild(p); });
  await page.addStyleTag({ content: ".bl01-pad{ height:2000px; }" }).catch(() => {});
  await page.evaluate((S) => { const s = eval(S); s.scrollTop = 300; if (s === document.scrollingElement) window.scrollTo(0, 300); }, SCROLLER);
  const placeBefore = await page.evaluate((S) => Math.round(eval(S).scrollTop), SCROLLER);
  // The keyboard: a field takes focus, the viewport goes 100px short, the browser shifts the document to show it.
  await page.evaluate(() => { const i = document.createElement("input"); i.id = "bl01Field"; i.setAttribute("aria-label", "x"); document.getElementById("app").appendChild(i); i.focus({ preventScroll: true }); });
  await page.setViewportSize({ width: W, height: H - 100 });
  await page.evaluate(() => window.scrollBy(0, 120));
  await page.waitForTimeout(200);
  // The keyboard closes.
  await page.setViewportSize({ width: W, height: H });
  await page.evaluate(() => { const i = document.getElementById("bl01Field"); i.blur(); i.remove(); });
  await page.waitForTimeout(300);
  // Background and back.
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(400);
  const after = await page.evaluate((S) => ({ doc: Math.round(window.scrollY), place: Math.round(eval(S).scrollTop) }), SCROLLER);
  await page.evaluate(() => document.getElementById("bl01Pad")?.remove());
  return { placeBefore, ...after };
}

async function barOnEveryTab(page) {
  const out = {};
  const tabs = await page.$$eval("#bottomTabBar [data-tab]", (bs) => bs.map((b) => b.dataset.tab));
  // BL-101: three tabs; the log (with its save bar) is a route under היום, measured too.
  for (const t of [...tabs, "add"]) {
    if (tabs.includes(t)) await page.click(`#bottomTabBar [data-tab="${t}"]`);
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
  const r = await keyboardAndResume(page);
  check("installed: after keyboard and resume the document is back at offset 0", r.doc === 0, JSON.stringify(r));
  check("installed: the member's place in the content is kept (not thrown to the top)", Math.abs(r.place - r.placeBefore) <= 2 && r.placeBefore > 0, JSON.stringify(r));
  const wrap = await page.evaluate(() => { const w = document.getElementById("bottomNavWrap"); const cs = getComputedStyle(w); const b = w.getBoundingClientRect();
    return { top: cs.top, moved: cs.transform !== "none", end: Math.round(b.bottom) - innerHeight }; });
  check("installed: the bottom stack is placed from the top of the screen (top 0, moved down by the screen's height), not bottom:0",
    wrap.top === "0px" && wrap.moved && wrap.end === 0, JSON.stringify(wrap));
  const bars = await barOnEveryTab(page);
  check("installed: on every tab the bar's bottom is the viewport's bottom", Object.keys(bars).length >= 4 && Object.values(bars).every((d) => d === 0), JSON.stringify(bars));
  const tapped = await page.evaluate(() => { const b = document.querySelector('#bottomTabBar [data-tab="home"]').getBoundingClientRect(); const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!at && !!at.closest("#bottomTabBar"); });
  check("installed: the bar takes the tap (nothing over it swallows it)", tapped);
  const contentTap = await page.evaluate(() => { const at = document.elementFromPoint(innerWidth / 2, 200); return !!at && !at.closest("#bottomNavWrap"); });
  check("installed: the content above the bar takes taps (the moved stack covers only the bars)", contentTap);
  // BL-09 (the one layer observer): the last sheet closing alone, with no blur, pageshow or resume, brings the
  // document back to offset 0. A sheet opens, the document is shifted (as the browser does to show a field in it;
  // a tall block after <body> gives the document room to move), then the sheet closes.
  const closed = await page.evaluate(async () => {
    const pad = document.createElement("div"); pad.className = "bl01-pad"; pad.id = "bl09Pad"; pad.setAttribute("aria-hidden", "true"); document.documentElement.appendChild(pad);
    const sheet = document.createElement("div"); sheet.className = "modal-overlay open"; sheet.id = "bl09Sheet"; document.body.appendChild(sheet);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { pad: !!pad };
  });
  await page.setViewportSize({ width: W, height: H - 100 });
  await page.evaluate(() => { document.scrollingElement.scrollTop = 120; });
  await page.waitForTimeout(200);
  const shifted = await page.evaluate(() => Math.round(window.scrollY));
  await page.evaluate(() => document.getElementById("bl09Sheet").classList.remove("open"));
  await page.waitForTimeout(300);
  const afterClose = await page.evaluate(() => Math.round(window.scrollY));
  await page.evaluate(() => { document.getElementById("bl09Sheet").remove(); document.getElementById("bl09Pad").remove(); });
  await page.setViewportSize({ width: W, height: H });
  check("installed: the last sheet closing alone returns the document to offset 0", closed.pad && shifted > 0 && afterClose === 0, JSON.stringify({ shifted, afterClose }));
  await context.close();
}
{
  const { context, page } = await open(false);
  const r = await keyboardAndResume(page);
  check("browser tab: the document still scrolls the content, and nothing resets it", r.placeBefore > 0 && r.doc > 0, JSON.stringify(r));
  const bars = await barOnEveryTab(page);
  check("browser tab: on every tab the bar's bottom is the viewport's bottom", Object.values(bars).every((d) => d === 0), JSON.stringify(bars));
  await context.close();
}
// BL-126: the iOS 26 short web view. Before BL-126 the stack was moved down by 100lvh (852) in a 793-high view:
// its bottom 59 px below the visible bottom, labels clipped. The old checks above ran with lvh == the viewport,
// which Chromium always has, so they could not see it.
{
  const { context, page } = await open(true, true);
  const seen = async (label) => {
    const r = await page.evaluate(() => {
      const vis = window.visualViewport ? visualViewport.offsetTop + visualViewport.height : innerHeight;
      const bar = document.getElementById("bottomTabBar").getBoundingClientRect();
      let labels = 0, clipped = 0;
      for (const b of document.querySelectorAll("#bottomTabBar .tabbtn")) {
        const range = document.createRange(); range.selectNodeContents(b);
        const rects = [...range.getClientRects()].filter((x) => x.height > 0);
        labels++; if (!rects.length || rects.some((x) => x.bottom > vis + 0.5)) clipped++;
      }
      const shell = document.getElementById("appShell").getBoundingClientRect();
      return { vis: Math.round(vis), barBottom: Math.round(bar.bottom), shellBottom: Math.round(shell.bottom), labels, clipped, pinned: document.documentElement.hasAttribute("data-vv") };
    });
    check(`installed, web view ${SHORT}px short of the screen (${label}): the bar's bottom is the visible bottom, every label whole, the shell ends there too`,
      r.pinned && r.barBottom === r.vis && r.labels === 3 && r.clipped === 0 && r.shellBottom === r.vis, JSON.stringify(r));
  };
  await seen("first load");
  const bars = await barOnEveryTab(page);
  check("installed, short web view: on every tab the bar's bottom is the viewport's bottom", Object.values(bars).every((d) => d === 0), JSON.stringify(bars));
  await keyboardAndResume(page);
  await seen("after the keyboard and a resume");
  await page.setViewportSize({ width: SH - SHORT, height: SW });
  await page.evaluate(() => window.dispatchEvent(new Event("orientationchange")));
  await page.setViewportSize({ width: SW, height: SH - SHORT });
  await page.evaluate(() => window.dispatchEvent(new Event("orientationchange")));
  await page.waitForTimeout(300);
  await seen("after turning the phone and back");
  // A keyboard-stuck offset: the visual viewport reports itself 120px down the layout viewport (iOS after the
  // keyboard, the owner's Home app). The stack follows the visible bottom and the share/toast docks lift with it.
  const stuck = await page.evaluate(async () => {
    const real = window.visualViewport;
    const fake = new EventTarget();
    Object.defineProperties(fake, { offsetTop: { value: 120 }, height: { value: real.height }, scale: { value: 1 }, offsetLeft: { value: 0 }, width: { value: real.width } });
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
    window.dispatchEvent(new Event("resize"));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bar = document.getElementById("bottomNavWrap").getBoundingClientRect();
    const out = { want: Math.round(120 + real.height), got: Math.round(bar.bottom), lift: getComputedStyle(document.documentElement).getPropertyValue("--vv-lift").trim() };
    delete window.visualViewport; window.dispatchEvent(new Event("resize"));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return out;
  });
  check("installed, stuck visual-viewport offset: the stack's bottom follows the visible bottom, docks lifted by the same", stuck.got === stuck.want && stuck.lift === "-120px", JSON.stringify(stuck));
  await seen("after the offset clears");
  await context.close();
}
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
await target.close();
if (failed) { console.log("\nFAILED"); process.exit(1); }
console.log("\ntabbar-bottom: all checks passed.");
