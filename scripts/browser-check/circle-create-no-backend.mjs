// Wave 5.8: יצירת מעגל tapped while signed out, with no backend to reach, froze the page. The failed anonymous
// sign-in re-rendered the gate, and the gate's render tried again at once: an endless loop. Now the page stays
// alive, says it could not connect, and offers נסו שוב and חזרה.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const target = await resolveLocalOnlyTarget();
const browser = await chromium.launch();
try {
  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const ctx = await browser.newContext({ viewport: vp, hasTouch: vp.width < 1024, locale: "he-IL" });
    const page = await ctx.newPage();
    await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.fulfill({ status: 204, body: "" }));
    await page.goto(target.url, { waitUntil: "load" });
    await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
    await dismissWelcomeModal(page);
    await page.evaluate(() => window.switchAppTab("community"));
    await page.locator('[data-community-action="c-create-open"]:visible').first().click({ timeout: 5000 });
    await page.waitForTimeout(1500);
    const alive = await Promise.race([page.evaluate(() => 1), new Promise((r) => setTimeout(() => r(0), 3000))]);
    check(`${vp.width}: the page answers after יצירת מעגל with no backend`, alive === 1);
    if (alive !== 1) { await ctx.close().catch(() => {}); continue; }
    const text = await page.evaluate(() => document.getElementById("content").textContent);
    check(`${vp.width}: it says it could not connect`, /לא הצלחנו להתחבר/.test(text), text.replace(/\s+/g, " ").slice(0, 120));
    check(`${vp.width}: נסו שוב and חזרה are offered`, (await page.locator('[data-community-action="start-signup"]:visible').count()) === 1 && (await page.locator('[data-community-action="gate-back"]:visible').count()) >= 1);
    await page.locator('[data-community-action="gate-back"]:visible').first().click();
    check(`${vp.width}: חזרה returns to the circles pitch`, await page.locator("[data-gate-pitch]").first().isVisible().catch(() => false));
    await ctx.close();
  }
} finally {
  await browser.close();
  await target.close();
}
process.exit(failed ? 1 : 0);
