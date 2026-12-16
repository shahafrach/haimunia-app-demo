#!/usr/bin/env node
// BL-22: the in-app date sheet in a real Chromium. Phone 390 light and dark, 320 at 200% text,
// desktop 1440 (a centered dialog): every target is 44px and inside the screen, the grid has
// seven columns right to left with Sunday on the right, one tap on a chip closes the sheet and
// the field shows the new day.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const SHOTS = process.env.SHOTS || "";
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server)`);
const browser = await chromium.launch();
const RUNS = [[390, 844, "light", 1], [390, 844, "dark", 1], [320, 700, "light", 2], [360, 740, "light", 2], [375, 812, "dark", 2], [1440, 900, "light", 1]];
for (const [width, height, theme, scale] of RUNS) {
  const label = `${width} ${theme}${scale > 1 ? " 200%" : ""}`;
  const tag = `${width}-${theme}${scale > 1 ? "-200" : ""}`;
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page);
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:theme","${theme}")}catch(e){}` });
  if (scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; }); /* BL-25: a constructed sheet, since the CSP blocks an injected <style> */` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  await dismissWelcomeModal(page);
  await page.evaluate(async () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    let i = 0;
    for (const ago of [9, 4, 2]) { await window.dbPut({ id: "s-" + i, ts: Date.now() - ago * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 100, reps: 5, sets: 1, date: day(ago), isPR: false, est1RM: 116.7, durationSeconds: 0, groupId: null, blockLabel: "" }); i++; }
    await window.reloadFromDb();
    window.startLogSameLift("back-squat");
  });
  await page.waitForSelector("#logDateInput", { timeout: 8000 });
  const field = await page.$eval("#logDateInput", (b) => { const r = b.getBoundingClientRect(); return { tag: b.tagName, h: r.height }; });
  check(`${label}: the log date is a 44px button, not a native input`, field.tag === "BUTTON" && field.h >= 44, JSON.stringify(field));
  await page.click("#logDateInput");
  await page.waitForSelector("#dateSheetOverlay .date-chip");
  await page.click("#dateSheetOverlay [data-ds-other]");
  const g = await page.evaluate(() => {
    const sheet = document.querySelector("#dateSheetOverlay .date-sheet");
    const r = sheet.getBoundingClientRect();
    const small = [...sheet.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => { const q = b.getBoundingClientRect(); return { t: (b.getAttribute("aria-label") || b.textContent).trim().slice(0, 18), h: Math.round(q.height), w: Math.round(q.width), l: Math.round(q.left), r: Math.round(q.right) }; })
      .filter((b) => b.h < 44 || b.w < 44 || b.l < -1 || b.r > innerWidth + 1);
    const days = [...sheet.querySelectorAll(".date-grid__day")];
    const d1 = days[0].getBoundingClientRect(), d2 = days[1].getBoundingClientRect();
    const first = new Date(); first.setDate(1);
    const heads = [...sheet.querySelectorAll(".date-grid__week span")].map((s) => s.getBoundingClientRect().left);
    // Every day number fits its own cell (no "121110"), and the title is on screen and inside the sheet.
    const crowded = days.filter((b) => { const n = b.querySelector(".num").getBoundingClientRect(), c = b.getBoundingClientRect(); return n.left < c.left - 0.5 || n.right > c.right + 0.5; }).map((b) => b.textContent.trim());
    const head = sheet.querySelector(".date-sheet__title").getBoundingClientRect();
    const titleShown = head.top >= Math.max(0, r.top) - 1 && head.bottom <= innerHeight;
    return { crowded, titleShown, sheetTop: Math.round(r.top), scrolls: sheet.scrollHeight > sheet.clientHeight ? getComputedStyle(sheet).overflowY : "fits", small, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, rtl: d2.left < d1.left || first.getDay() === 6,
      sundayRight: heads[0] > heads[6], centered: Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 2, bottomGap: Math.round(innerHeight - r.bottom),
      dots: sheet.querySelectorAll(".date-grid__day.has-dot").length, future: sheet.querySelectorAll(".date-grid__day:disabled").length,
      daysInMonth: new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(), today: new Date().getDate() };
  });
  check(`${label}: every control in the sheet is 44px and inside the screen`, g.small.length === 0, JSON.stringify(g.small));
  check(`${label}: every day number sits inside its own cell`, g.crowded.length === 0, g.crowded.join(","));
  check(`${label}: the title is on screen, the sheet starts below the top and scrolls inside itself`, g.titleShown && g.sheetTop >= 0 && (g.scrolls === "fits" || g.scrolls === "auto"), `top ${g.sheetTop}, ${g.scrolls}`);
  check(`${label}: the page does not scroll sideways`, g.sw <= g.cw + 1, `${g.sw}/${g.cw}`);
  check(`${label}: Sunday is on the right and days run right to left`, g.sundayRight && g.rtl);
  check(`${label}: future days are off`, g.future === g.daysInMonth - g.today, `${g.future}`);
  check(`${label}: logged days are dotted`, g.dots >= 1, `${g.dots}`);
  if (width >= 1024) check(`${label}: a centered dialog on desktop`, g.centered && g.bottomGap > 40, `bottom gap ${g.bottomGap}`);
  else check(`${label}: a bottom sheet on the phone`, g.centered && g.bottomGap <= 1, `bottom gap ${g.bottomGap}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sheet-${tag}.png` });
  // One tap on אתמול picks and closes; the field shows it.
  await page.click("#dateSheetOverlay .date-chip:nth-child(2)");
  const after = await page.evaluate(() => ({ open: !!document.getElementById("dateSheetOverlay"), text: document.getElementById("logDateInput").textContent, focus: document.activeElement && document.activeElement.id }));
  check(`${label}: one tap on אתמול closes the sheet and the field shows it`, !after.open && /אתמול/.test(after.text) && after.focus === "logDateInput", JSON.stringify(after));
  // Keyboard: Enter opens, Escape closes, focus comes back.
  await page.focus("#logDateInput");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#dateSheetOverlay");
  await page.keyboard.press("Escape");
  const esc = await page.evaluate(() => ({ open: !!document.getElementById("dateSheetOverlay"), focus: document.activeElement && document.activeElement.id }));
  check(`${label}: Enter opens it, Escape closes it and focus returns`, !esc.open && esc.focus === "logDateInput", JSON.stringify(esc));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/field-${tag}.png` });
  check(`${label}: no console errors`, errors.length === 0, errors.join(" | "));
  await ctx.close();
}
await browser.close();
console.log(failed ? "\ndate-sheet: FAILED" : "\ndate-sheet: all checks passed");
process.exit(failed ? 1 : 0);
