// Wave 5.8 (lab K-webkit-200 step 5b): at 200% text the nav bar's small title stayed at opacity 0 after scrolling,
// so neither title showed. src/large-title.js now sets the bar's opacity from the scroll against the measured
// title. At 200% (and 100% for contrast), in every style, on every tab with a large title: scrolled past the
// header, the bar's opacity is 1 and it carries the h1's text; at rest the large title or the bar is visible.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, consoleErrorCollector } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const target = await resolveLocalOnlyTarget();
const browser = await chromium.launch();
try {
  for (const [w, h, scale] of [[320, 693, 2], [393, 852, 2], [393, 852, 1]]) for (const style of ["sky", "poster", "calm"]) {
    const tag = `${w} ${scale * 100}% ${style}`;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, locale: "he-IL" });
    const page = await ctx.newPage();
    const errors = await consoleErrorCollector(page);
    await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.fulfill({ status: 204, body: "" }));
    await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:style","${style}")}catch(e){}` });
    if (scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; });` });
    await page.goto(target.url, { waitUntil: "load" });
    await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
    await dismissWelcomeModal(page);
    await page.waitForFunction(() => !!document.querySelector(".navbar"), null, { timeout: 8000 }).catch(() => {});
    for (const t of ["home", "calendar", "history", "wod", "community"]) {
      await page.evaluate((t) => window.switchAppTab(t), t);
      await page.waitForTimeout(300);
      const read = () => page.evaluate(() => {
        const n = document.querySelector(".navbar"), h1 = document.querySelector("#content > .scene-page > :is(.home-intro, .journal-head, .scene-page__intro) h1");
        const r = h1 && h1.getBoundingClientRect(), nb = n && n.getBoundingClientRect();
        return { o: n ? +getComputedStyle(n).opacity : -1, vis: n ? getComputedStyle(n).visibility : "", text: n ? n.textContent.trim() : "", h1: h1 ? h1.textContent.replace(/\s+/g, " ").trim() : "",
          h1Shown: !!r && r.height > 0 && r.bottom > (nb ? nb.bottom : 0), head: r ? Math.round(r.bottom + scrollY) : 0, max: document.documentElement.scrollHeight - innerHeight };
      });
      const rest = await read();
      if (!rest.h1) continue;
      check(`${tag} ${t}: at rest a title shows (large or small)`, rest.h1Shown || rest.o === 1, JSON.stringify(rest));
      if (rest.max < rest.head) continue; // too short to scroll the title away
      await page.evaluate((y) => window.scrollTo(0, y), rest.head + 4);
      await page.waitForTimeout(250);
      const past = await read();
      check(`${tag} ${t}: scrolled past the header, the nav title shows (opacity 1)`, past.o === 1 && past.vis === "visible" && past.text === past.h1, JSON.stringify(past));
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(250);
      const end = await read();
      check(`${tag} ${t}: at the end too`, end.o === 1 && end.text === end.h1, JSON.stringify(end));
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      const back = await read();
      check(`${tag} ${t}: back at the top, the large title shows and the bar fades`, back.h1Shown && back.o < 1, JSON.stringify(back));
    }
    check(`${tag}: no console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
    await ctx.close();
  }
} finally {
  await browser.close();
  await target.close();
}
process.exit(failed ? 1 : 0);
