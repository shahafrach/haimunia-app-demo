#!/usr/bin/env node
// BL-148. A logged WOD reads like the gym whiteboard. The owner's WOD (a custom AMRAP named
// "אימון": KB swings, KB cleans, bike) is logged through the form, Scaled with a weight per
// movement, then opened from Home: the title is the format and time, the result is "5 סבבים"
// with no zero reps, and every movement sits on its own line with its weight. Three styles,
// light and dark at 393x852, 320 wide at 200% text, and 1440.
//
// Usage:
//   node wod-readable.mjs                  # local working tree
//   TARGET_URL=<url> node wod-readable.mjs # a deployed site
//   BL148_SHOTS=<dir> node wod-readable.mjs  # also screenshots of the sheet and the row
import { chromium } from "playwright";
import { resolveTarget } from "./lib/target.mjs";
import { switchTab, dismissWelcomeModal, dismissCelebrationIfOpen, dismissFirstLogArrival, consoleErrorCollector } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
const target = await resolveTarget();
console.log(`Target: ${target.url}${target.local ? " (local static server)" : ""}`);
const browser = await chromium.launch();
const shotDir = process.env.BL148_SHOTS || "";
const DESC = "30 KB Swings (American) @ 20kg, 20 KB Clean @ 16kg, 18 Bike (Calories)";
const RUNS = [
  ["sky", "light", 393, 852, 1], ["sky", "dark", 393, 852, 1], ["poster", "light", 393, 852, 1], ["poster", "dark", 393, 852, 1],
  ["calm", "light", 393, 852, 1], ["calm", "dark", 393, 852, 1], ["sky", "light", 320, 720, 2], ["poster", "dark", 360, 780, 2], ["calm", "light", 844, 390, 2], ["sky", "dark", 1440, 900, 1],
];

for (const [style, theme, width, height, scale] of RUNS) {
  const tag = `[${style} ${theme} ${width}${scale > 1 ? " 200%" : ""}]`;
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  const page = await context.newPage();
  await page.addInitScript(({ s, t }) => { try { localStorage.setItem("haimunia-demo:style", s); localStorage.setItem("haimunia-demo:theme", t); } catch (e) { /* none */ } }, { s: style, t: theme });
  if (scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; });` });
  const errors = await consoleErrorCollector(page);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible" });
  await dismissWelcomeModal(page);

  // Log: the owner's WOD, 5 rounds, Scaled, the swings at 16 kg.
  await switchTab(page, "tabWodBtn");
  await page.evaluate((d) => window.addCustomWod("אימון", "amrap", d), DESC);
  await page.waitForSelector("[data-wod-amrap-minutes] .stepper-val", { timeout: 5000 });
  check(`${tag} the form asks the AMRAP's length, 12 by default`, (await page.inputValue("[data-wod-amrap-minutes] .stepper-val")) === "12");
  await page.fill("[data-field='wodRounds'].stepper-val", "5");
  await page.dispatchEvent("[data-field='wodRounds'].stepper-val", "change");
  await page.click('[data-action="set-rx"][data-rx="0"]');
  const scaledFields = await page.locator('.stepper-val[data-action="wod-scaled-step"]').count();
  check(`${tag} Scaled asks a weight for each weighted movement`, scaledFields === 2, String(scaledFields));
  await page.fill('.stepper-val[data-action="wod-scaled-step"][data-field="0"]', "16");
  await page.dispatchEvent('.stepper-val[data-action="wod-scaled-step"][data-field="0"]', "change");
  await page.click("[data-action='save-wod']");
  await dismissFirstLogArrival(page);
  await dismissCelebrationIfOpen(page);

  // Home: one short line.
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForSelector('[data-home-today-row="wod"] [data-action="open-wod-sheet"]', { timeout: 5000 });
  const row = await page.evaluate(() => document.querySelector('[data-home-today-row="wod"] .wod-row-line').innerText.replace(/\s+/g, " ").trim());
  check(`${tag} the Home row reads "name · result · Scaled"`, row === "AMRAP 12 דק׳ · 5 סבבים · Scaled", row);
  if (shotDir) await page.locator('[data-home-today-row="wod"]').screenshot({ path: `${shotDir}/row-${style}-${theme}-${width}${scale > 1 ? "-200" : ""}.png` });

  // The sheet.
  await page.click('[data-home-today-row="wod"] [data-action="open-wod-sheet"]');
  await page.waitForSelector("#wodSheetOverlay", { timeout: 5000 });
  await page.waitForTimeout(450);
  const r = await page.evaluate(() => {
    const s = document.getElementById("wodSheetOverlay");
    const lis = [...s.querySelectorAll("[data-wod-move]")].map((li) => { const b = li.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, text: li.innerText.replace(/\s+/g, " ").trim() }; });
    const sheet = s.querySelector(".modal-sheet").getBoundingClientRect();
    return { title: s.querySelector("#wodSheetTitle").innerText.trim(), result: s.querySelector('[data-wod-field="result"]').innerText.replace(/\s+/g, " ").trim(),
      lis, sheetW: sheet.width, overflow: s.querySelector(".modal-sheet").scrollWidth - s.querySelector(".modal-sheet").clientWidth, text: s.innerText };
  });
  check(`${tag} the title is the format and time`, r.title === "AMRAP 12 דק׳", r.title);
  check(`${tag} the result is "5 סבבים", Scaled, no zero reps`, /5 סבבים/.test(r.result) && /Scaled/.test(r.result) && !/0 חזרות/.test(r.result), r.result);
  const ownLines = r.lis.length === 3 && r.lis.every((li, i) => i === 0 || li.top >= r.lis[i - 1].bottom - 1);
  check(`${tag} every movement on its own line`, ownLines, JSON.stringify(r.lis.map((l) => [Math.round(l.top), l.text])));
  check(`${tag} weights sit on their movements`, /16/.test(r.lis[0].text) && /Rx 20/.test(r.lis[0].text) && /16/.test(r.lis[1].text) && !/ק״ג/.test(r.lis[2].text), r.lis.map((l) => l.text).join(" | "));
  check(`${tag} the Rx hint shows only where the scaled weight differs`, !/Rx/.test(r.lis[1].text), r.lis[1].text);
  const g = await page.evaluate(() => {
    const broken = [];
    for (const name of document.querySelectorAll("#wodSheetOverlay .wod-move__name")) {
      const walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        for (const m of n.data.matchAll(/\S+/g)) {
          const rg = document.createRange(); rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
          const tops = new Set([...rg.getClientRects()].map((x) => Math.round(x.top)));
          if (tops.size > 1) broken.push(m[0]);
        }
      }
    }
    const li = document.querySelector("#wodSheetOverlay [data-wod-move='0']");
    const top = (sel) => li.querySelector(sel).getBoundingClientRect().top;
    const reps = li.querySelector(".wod-move__reps").getBoundingClientRect(), nm = li.querySelector(".wod-move__name > bdi").getBoundingClientRect();
    return { broken, sameLine: Math.abs(reps.top - nm.top) < reps.height, kgBelow: top(".wod-move__kg") >= top(".wod-move__name small") };
  });
  check(`${tag} no word breaks mid-word`, g.broken.length === 0, g.broken.join(", "));
  check(`${tag} reps and name share the first line`, g.sameLine);
  if (scale > 1) check(`${tag} at large text the weight stacks under the English`, g.kgBelow);
  check(`${tag} the sheet has no sideways scroll`, r.overflow <= 1, String(r.overflow));
  check(`${tag} no "משקל מותאם" line without a movement`, !r.text.includes("משקל מותאם"));
  if (shotDir) await page.screenshot({ path: `${shotDir}/sheet-${style}-${theme}-${width}${scale > 1 ? "-200" : ""}.png` });
  check(`${tag} no console errors`, errors.length === 0, errors.join(" | "));
  await context.close();
}

// Daily use: the class WOD from the whiteboard, from Home, at 393 and at 320 with 200% text.
for (const [width, height, scale] of [[393, 852, 1], [320, 720, 2]]) {
  const tag = `[quick ${width}${scale > 1 ? " 200%" : ""}]`;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  if (scale > 1) await page.addInitScript({ content: `document.addEventListener("DOMContentLoaded", () => { const st = new CSSStyleSheet(); st.replaceSync("html{font-size:200% !important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, st]; });` });
  const errors = await consoleErrorCollector(page);
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible" });
  await dismissWelcomeModal(page);
  await page.evaluate(() => window.switchAppTab("home"));
  let taps = 0;
  const tap = async (sel) => { taps++; await page.click(sel); };
  await tap('[data-action="home-mode"][data-v="wod"]');
  await tap("[data-home-wod-today]");
  await page.waitForSelector("#wodBuilderOverlay.open", { timeout: 5000 });
  await tap("[data-action='builder-set-format'][data-format='amrap']");
  await page.fill("#wodBuilderBoard", "30 KB Swings 24kg\n20 Burpees\n10 Thrusters 40kg");
  const fits = await page.evaluate(() => { const o = document.querySelector("#wodBuilderOverlay .modal-sheet") || document.getElementById("wodBuilderOverlay"); return o.scrollWidth - o.clientWidth; });
  check(`${tag} the builder has no sideways scroll`, fits <= 1, String(fits));
  await tap("[data-action='create-wod']");
  await page.waitForSelector("[data-field='wodRounds'].stepper-val", { timeout: 5000 });
  await page.fill("[data-field='wodRounds'].stepper-val", "6");
  await page.dispatchEvent("[data-field='wodRounds'].stepper-val", "change");
  await tap('[data-action="set-rx"][data-rx="1"]');
  await tap("[data-action='save-wod']");
  await dismissFirstLogArrival(page);
  await dismissCelebrationIfOpen(page);
  check(`${tag} logged in 6 taps or fewer and 2 typed fields`, taps <= 6, String(taps));
  await page.evaluate(() => window.switchAppTab("home"));
  await page.click('[data-home-today-row="wod"] [data-action="open-wod-sheet"]');
  await page.waitForSelector("#wodSheetOverlay", { timeout: 5000 });
  const m = await page.evaluate(() => [...document.querySelectorAll("#wodSheetOverlay [data-wod-move]")].map((li) => li.innerText.replace(/\s+/g, " ").trim()));
  check(`${tag} the whiteboard reads back, one movement a line`, m.length === 3 && /קטלבל סווינג/.test(m[0]) && /24/.test(m[0]) && /תראסטר/.test(m[2]), m.join(" | "));
  if (shotDir) await page.screenshot({ path: `${shotDir}/quick-${width}${scale > 1 ? "-200" : ""}.png` });
  check(`${tag} no console errors`, errors.length === 0, errors.join(" | "));
  await context.close();
}

await browser.close();
await target.close();
console.log(failed ? "\nwod-readable: FAILED" : "\nwod-readable: all checks passed");
process.exit(failed ? 1 : 0);
