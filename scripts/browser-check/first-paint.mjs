#!/usr/bin/env node
// BL-30: the first run's welcome sheet paints before the deferred scripts run.
// theme-init.js sets data-first-run on <html> when the device has no app
// database and the URL carries no query or hash; app.js clears it once boot
// has decided (finishBootFirstRun). This check holds the four cases:
//   1. fresh device, scripts held back: the sheet is on screen from HTML alone
//   2. fresh device, full boot: the sheet stays open (app.js owns it) and the
//      attribute is gone
//   3. a device that has booted before: no early sheet, even with scripts held
//   4. a link with a query (an invitation): no early sheet
// Usage: node first-paint.mjs
import { chromium } from "playwright";
import { resolveTarget } from "./lib/target.mjs";
import { consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const target = await resolveTarget();
const browser = await chromium.launch();

// Holds every deferred script, so the page shows what the HTML, tokens.css,
// frame-guard.js and theme-init.js paint on their own.
async function holdScripts(page) {
  await page.route(/\.js(\?|$)/, (route) => {
    const u = route.request().url();
    if (/\/(theme-init|frame-guard)\.js/.test(u)) return route.continue();
    return route.abort();
  });
}
const state = (page) => page.evaluate(() => {
  const o = document.getElementById("welcomeOverlay");
  const r = o.getBoundingClientRect();
  return {
    firstRun: document.documentElement.hasAttribute("data-first-run"),
    boot: document.documentElement.getAttribute("data-boot"),
    shown: getComputedStyle(o).display !== "none" && r.height > 0,
    open: o.classList.contains("open"),
    title: document.getElementById("welcomeTitle").textContent,
    emojis: document.querySelectorAll("#welcomeEmojis button").length,
    dateShown: getComputedStyle(document.getElementById("welcomeBoxStartInput")).display !== "none",
  };
});

// 1. Fresh device, scripts held back.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  await holdScripts(page);
  await page.goto(target.url, { waitUntil: "load" });
  await page.waitForTimeout(300);
  const s = await state(page);
  check("fresh, no scripts: data-first-run is set", s.firstRun, JSON.stringify(s));
  check("fresh, no scripts: the welcome sheet is on screen", s.shown);
  check("fresh, no scripts: the first-run title and the ten emojis are in the markup", /BOX/.test(s.title) && s.emojis === 10);
  check("fresh, no scripts: the start date stays hidden, as in the first run", !s.dateShown);
  await ctx.close();
}

// 2. Fresh device, full boot; then 3. the same device again, scripts held.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#welcomeOverlay.open", { timeout: 10000 });
  let s = await state(page);
  check("fresh, full boot: app.js opened the sheet and cleared data-first-run", s.open && !s.firstRun && s.boot === "done", JSON.stringify(s));
  const pressed = await page.$$eval("#welcomeEmojis button[aria-pressed=\"true\"]", (b) => b.length);
  check("fresh, full boot: one emoji is chosen", pressed === 1);
  await page.click("#welcomeSkipBtn");
  await page.waitForTimeout(300);
  check("no console errors", errors.length === 0, errors.join(" | "));

  const page2 = await ctx.newPage();
  await holdScripts(page2);
  await page2.goto(target.url, { waitUntil: "load" });
  await page2.waitForTimeout(300);
  s = await state(page2);
  check("returning device, no scripts: no early welcome sheet", !s.firstRun && !s.shown, JSON.stringify(s));
  await ctx.close();
}

// 4. A link with a query.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  await holdScripts(page);
  await page.goto(target.url + "?join=abc", { waitUntil: "load" });
  await page.waitForTimeout(300);
  const s = await state(page);
  check("link with a query, no scripts: no early welcome sheet", !s.firstRun && !s.shown, JSON.stringify(s));
  await ctx.close();
}

await browser.close();
await target.close?.();
if (failed) { console.log("\nfirst-paint: FAILED"); process.exit(1); }
console.log("\nfirst-paint: all checks passed");
