#!/usr/bin/env node
// Medal colors, S4 (BL-106). The medals used to be metal SVG shields drawn
// through <use href="#medalShield">, and a live bug once painted them SVG's
// unstyled black. They are now a round mark on the medal group's member tint
// (.medal-mark.t-lilac for Rx, from --color-tint-lilac) with a line icon in
// the tint's ink. This samples the real pixels of an earned Rx mark: it must
// paint the lilac tint token, not black and not the plain surface a locked
// mark uses.
//
// CONTROL: the same mark with its tint class removed paints the untinted
// surface, so the tint assertion is not vacuous.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend)`);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = await consoleErrorCollector(page);

await installMockCloud(page);
await page.goto(target.url);
await dismissWelcomeModal(page, "בדיקה");

// Log a real Rx WOD to earn an "rx-*" achievement - solid var(--blue) fill,
// the simplest tier to assert an unambiguous "is this actually blue, not
// black" test against.
await page.evaluate(() => {
  const wod = window.allWods().find((w) => w.scoreType === "time");
  window.choosePickedWod(wod.id);
  window.applyFieldValue("wod-step", "wodMinutes", 12);
  window.applyFieldValue("wod-step", "wodSeconds", 0);
  window.setWodRx(true);
});
await page.evaluate(() => window.saveWod());
await page.evaluate(() => { if (window.closeCelebration) window.closeCelebration(); });
await page.evaluate(() => window.openAchievements());
const markHandle = await page.waitForSelector(".medal-badge.earned .medal-mark.t-lilac");

// A point inside the round mark, off its icon: (0.5, 0.12) of the mark's box.
async function sampleMark() {
  const buf = await markHandle.screenshot();
  const b64 = buf.toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = "data:image/png;base64," + b64; });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const [r, g, b, a] = ctx.getImageData(Math.round(img.naturalWidth * 0.5), Math.round(img.naturalHeight * 0.12), 1, 1).data;
    return { r, g, b, a };
  }, b64);
}
const tokenRgb = await page.evaluate(() => {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;background:var(--color-tint-lilac)";
  document.body.appendChild(probe);
  const v = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return (v.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
});
const near = (p, rgb) => p && rgb.length === 3 && Math.abs(p.r - rgb[0]) <= 6 && Math.abs(p.g - rgb[1]) <= 6 && Math.abs(p.b - rgb[2]) <= 6;
const fmt = (p) => (p ? `rgba(${p.r},${p.g},${p.b},${p.a})` : "sample failed");

const tinted = await sampleMark();
check("an earned Rx medal's mark paints a real color, not black", tinted && !(tinted.r < 12 && tinted.g < 12 && tinted.b < 12), fmt(tinted));
check("the mark paints the lilac member tint from the token block", near(tinted, tokenRgb), `${fmt(tinted)} vs token rgb(${tokenRgb.join(",")})`);

await markHandle.evaluate((el) => el.classList.remove("t-lilac"));
const plain = await sampleMark();
check("CONTROL: without its tint class the same mark paints something else (the untinted surface)", plain && !near(plain, tokenRgb), fmt(plain));

check("no console errors", errors.length === 0, errors.join(" | "));

await browser.close();
await target.close();
console.log(failed ? "\nmedal-icon-colors: FAILED" : "\nmedal-icon-colors: all checks passed");
process.exit(failed ? 1 : 0);
