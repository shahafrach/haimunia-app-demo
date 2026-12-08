#!/usr/bin/env node
// The treated photos (BL-91) in a real Chromium: text over each photo at its WORST pixel.
//
// A photo is the floor under the top of a screen. The only type allowed on it is
// --color-on-photo (chalk in dark, ink in light), never the accent. Node cannot decode
// WebP, so the measurement is here:
//   1. every file in assets/photos, decoded by the browser, pixel by pixel: the contrast of
//      --color-on-photo against the worst pixel is at least 4.5:1, in the file's theme;
//   2. the photo tokens follow the theme: the system's dark, the system's light, and a
//      forced choice either way (data-theme), on Home and on the welcome sheet;
//   3. on Home, every text element inside the floor is drawn in --color-on-photo, never
//      in the accent, in both themes;
//   4. the old scene photos are gone (nothing requests assets/scenes/).
// The backend is the in-page mock (lib/mockCloud.mjs); nothing reaches a real project.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { resolveLocalOnlyTarget, projectRoot } from "./lib/target.mjs";
import { consoleErrorCollector, dismissWelcomeModal } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const PHOTOS = fs.readdirSync(path.join(projectRoot, "assets/photos")).filter((f) => f.endsWith(".webp")).sort();
const target = await resolveLocalOnlyTarget();
const browser = await chromium.launch();

async function open(scheme, theme) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, locale: "he-IL", serviceWorkers: "block" });
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  const scenes = [];
  page.on("request", (r) => { if (/\/assets\/scenes\//.test(r.url())) scenes.push(r.url()); });
  await installMockCloud(page);
  if (theme) await page.addInitScript({ content: `localStorage.setItem("haimunia-demo:theme", ${JSON.stringify(theme)});` });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  return { ctx, page, errors, scenes };
}

// In the page: the on-photo color as RGB, and helpers to measure.
const measureFn = async ({ files, mode }) => {
  const probe = document.createElement("span");
  probe.style.color = "var(--color-on-photo)";
  document.body.appendChild(probe);
  const rgb = getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number);
  probe.remove();
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const textL = lum(...rgb);
  const out = [];
  for (const f of files) {
    if (!f.endsWith(`-${mode}.webp`)) continue;
    const blob = await (await fetch(`./assets/photos/${f}`)).blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const x = c.getContext("2d");
    x.drawImage(bmp, 0, 0);
    const d = x.getImageData(0, 0, bmp.width, bmp.height).data;
    let worst = Infinity;
    for (let i = 0; i < d.length; i += 4) {
      const L = lum(d[i], d[i + 1], d[i + 2]);
      const hi = Math.max(L, textL), lo = Math.min(L, textL);
      const r = (hi + 0.05) / (lo + 0.05);
      if (r < worst) worst = r;
    }
    out.push({ f, w: bmp.width, h: bmp.height, worst });
  }
  return { rgb, out };
};

const floorOf = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  return el ? getComputedStyle(el, "::before").backgroundImage : null;
}, sel);

// 1 + 2 + 3: system light, system dark, and both forced choices.
for (const [scheme, theme, mode] of [["light", null, "light"], ["dark", null, "dark"], ["dark", "light", "light"], ["light", "dark", "dark"]]) {
  const label = `${theme ? "forced " + theme : "system " + scheme}`;
  const { ctx, page, errors, scenes } = await open(scheme, theme);

  // The welcome sheet is open on a first visit: its floor is the grip photo.
  const welcome = await floorOf(page, "#welcomeOverlay .scene-page__intro.photo-floor");
  check(`${label}: the welcome sheet's floor is the ${mode} grip photo`, !!welcome && welcome.includes(`grip-${mode}.webp`), welcome || "no floor");
  await dismissWelcomeModal(page);
  await page.evaluate(() => window.switchAppTab("home"));
  await page.waitForSelector(".home-intro.photo-floor", { timeout: 8000 });
  const home = await floorOf(page, ".home-intro.photo-floor");
  check(`${label}: Home's floor is the ${mode} floor photo`, !!home && home.includes(`floor-${mode}.webp`), home || "no floor");

  if (!theme) {
    const { rgb, out } = await page.evaluate(measureFn, { files: PHOTOS, mode });
    check(`${label}: every ${mode} photo was measured`, out.length === PHOTOS.filter((f) => f.endsWith(`-${mode}.webp`)).length && out.length >= 4, `${out.length} files`);
    for (const r of out) {
      check(`${label}: on-photo rgb(${rgb.join(",")}) over ${r.f} (${r.w}x${r.h}) at the worst pixel: ${r.worst.toFixed(2)}:1`, r.worst >= 4.5);
      check(`${label}: ${r.f} is at most 860 px wide (2x at 430)`, r.w <= 860, String(r.w));
    }
  }

  const colors = await page.evaluate(() => {
    const floor = document.querySelector(".home-intro.photo-floor");
    const probe = (v) => { const s = document.createElement("span"); s.style.color = `var(${v})`; document.body.appendChild(s); const c = getComputedStyle(s).color; s.remove(); return c; };
    const onPhoto = probe("--color-on-photo"), accent = probe("--color-accent"), accentFill = probe("--color-accent-fill");
    const bad = [];
    for (const el of floor.querySelectorAll("*")) {
      if (el.closest("button, svg")) continue; // a control carries its own surface
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const c = getComputedStyle(el).color;
      if (c !== onPhoto || c === accent || c === accentFill) bad.push(`${el.className || el.tagName}: ${c}`);
    }
    return { onPhoto, bad };
  });
  check(`${label}: every text in Home's floor is --color-on-photo (${colors.onPhoto}), never the accent`, colors.bad.length === 0, colors.bad.slice(0, 3).join(" | "));
  check(`${label}: nothing requests the old scene photos`, scenes.length === 0, scenes.join(" "));
  check(`${label}: no console errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
await target.close();
console.log(failed ? "\nphotos-contrast: FAILED" : "\nphotos-contrast: all checks passed");
process.exit(failed ? 1 : 0);
