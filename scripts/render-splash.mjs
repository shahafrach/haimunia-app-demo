// BL-144: renders the iPhone launch images (apple-touch-startup-image) into icons/splash/.
//
// One SVG per style (sky, poster, calm), theme (light, dark), iPhone size and orientation, drawn as
// the skeleton of that style's first screen: the page background, the style's hero band (portrait
// only: under 500 pt of height the app has no hero), the tab bar, and the mark in the middle where
// the loading screen draws it. No text (Apple HIG: a launch screen is not a splash ad).
// The colors are not written here: they are read from the running app (tokens.css, app-styles.css)
// in Chromium, so a token change only needs a re-run. src/install-head.js links the images with
// media queries, so a phone downloads only the one that fits it, and only when it is added to
// the Home Screen.
//
// Not part of the app and not a dependency: it borrows the Playwright + Chromium that the browser
// checks install (scripts/browser-check). CHROME_PATH points at a system Chrome where the
// Playwright download is blocked.
//   node scripts/render-splash.mjs            all images
//   node scripts/render-splash.mjs --list     the sizes, as JSON (src/install-head.js holds the same list)
/* global document, getComputedStyle */ // inside page.evaluate: they run in the page
import { createRequire } from "node:module";
import zlib from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Every iPhone on a supported iOS: logical width x height in pt (portrait), pixel ratio, and the
// portrait safe areas in pt (top, bottom). Several models share a size; one image serves each size.
export const SIZES = [
  { w: 440, h: 956, r: 3, top: 62, bottom: 34 }, // 16 Pro Max, 17 Pro Max
  { w: 430, h: 932, r: 3, top: 59, bottom: 34 }, // 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  { w: 428, h: 926, r: 3, top: 47, bottom: 34 }, // 12 Pro Max, 13 Pro Max, 14 Plus
  { w: 420, h: 912, r: 3, top: 62, bottom: 34 }, // Air
  { w: 414, h: 896, r: 3, top: 44, bottom: 34 }, // XS Max, 11 Pro Max
  { w: 414, h: 896, r: 2, top: 48, bottom: 34 }, // XR, 11
  { w: 414, h: 736, r: 3, top: 20, bottom: 0 }, // 8 Plus
  { w: 402, h: 874, r: 3, top: 62, bottom: 34 }, // 16 Pro, 17, 17 Pro
  { w: 393, h: 852, r: 3, top: 59, bottom: 34 }, // 14 Pro, 15, 15 Pro, 16
  { w: 390, h: 844, r: 3, top: 47, bottom: 34 }, // 12, 13, 14, 16e
  { w: 375, h: 812, r: 3, top: 50, bottom: 34 }, // X, XS, 11 Pro, 12 mini, 13 mini
  { w: 375, h: 667, r: 2, top: 20, bottom: 0 }, // SE (2nd and 3rd), 8
];
export const STYLES = ["sky", "poster", "calm"];
export const THEMES = ["light", "dark"];
/** The file for one image, in device pixels. */
export const splashFile = (style, theme, s, landscape) => {
  const [pw, ph] = landscape ? [s.h * s.r, s.w * s.r] : [s.w * s.r, s.h * s.r];
  return `icons/splash/${style}-${theme}-${pw}x${ph}.png`;
};

if (process.argv.includes("--list")) {
  console.log(JSON.stringify(SIZES.map(({ w, h, r }) => [w, h, r])));
  process.exit(0);
}
if (process.argv[1] && path.resolve(process.argv[1]) !== fileURLToPath(import.meta.url)) {
  // Imported (test/install-head.test.mjs reads SIZES): render nothing.
} else {
  await render();
}

async function render() {
  let pw;
  for (const base of [root + "/package.json", root + "/scripts/browser-check/package.json"]) {
    try { pw = createRequire(base)("playwright"); break; } catch (e) { /* try the next */ }
  }
  if (!pw) throw new Error("playwright not found: run npm ci in scripts/browser-check");
  const { startStaticServer } = await import("./browser-check/lib/server.mjs");
  const { url, close } = await startStaticServer(root);
  const browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const outDir = path.join(root, "icons/splash");
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(outDir)) if (f.endsWith(".png")) unlinkSync(path.join(outDir, f));
  const mark = readFileSync(path.join(root, "index.html"), "utf8").match(/<symbol id="boxlogMark"[^>]*>([\s\S]*?)<\/symbol>/)[1];
  let n = 0;
  try {
    for (const style of STYLES) for (const theme of THEMES) {
      const c = await sample(browser, url, style, theme);
      for (const s of SIZES) for (const landscape of [false, true]) {
        const file = splashFile(style, theme, s, landscape);
        const svg = draw(c, s, landscape, mark, style);
        const [w, h] = landscape ? [s.h, s.w] : [s.w, s.h];
        const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: s.r });
        await page.setContent(`<style>html,body{margin:0}svg{display:block}</style>${svg}`);
        writeFileSync(path.join(root, file), squeeze(await page.screenshot({ type: "png" })));
        await page.close();
        n++;
      }
    }
  } finally { await browser.close(); await close(); }
  console.log(`wrote ${n} launch images to icons/splash/`);
}

/** The first screen's colors for one style and theme, read from the app at noon (sky's neutral sky). */
async function sample(browser, url, style, theme) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, colorScheme: theme });
  const page = await ctx.newPage();
  await page.addInitScript({ content: `try{localStorage.setItem("haimunia-demo:style","${style}");localStorage.setItem("haimunia-demo:theme","${theme}")}catch(e){}` });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.fulfill({ status: 204, body: "" }));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
  const c = await page.evaluate(() => {
    document.documentElement.setAttribute("data-phase", "noon");
    const probe = (v) => { const s = document.createElement("span"); s.style.cssText = `position:absolute;color:${v}`; document.body.appendChild(s); const out = getComputedStyle(s).color; s.remove(); return out; };
    const body = getComputedStyle(document.body);
    const grads = (img) => [...img.matchAll(/(rgba?\([^)]*\)|color\([^)]*\))/g)].map((m) => m[1]);
    const intro = document.querySelector("#content > .scene-page > .home-intro");
    const ih = intro ? getComputedStyle(intro) : null;
    const tab = document.querySelector(".tabbar");
    const css = getComputedStyle(document.documentElement);
    return {
      bg: body.backgroundColor,
      bgTop: grads(body.backgroundImage)[0] || body.backgroundColor,
      heroSolid: ih && ih.backgroundColor !== "rgba(0, 0, 0, 0)" ? ih.backgroundColor : null,
      heroSky: ih ? grads(ih.backgroundImage).slice(-2) : [],
      heroH: intro ? intro.getBoundingClientRect().height : 0,
      bar: tab ? getComputedStyle(tab, "::before").backgroundColor : body.backgroundColor,
      barLine: probe("var(--color-border)"),
      tile: probe("var(--color-accent-fill)"),
      band: probe("var(--color-accent-soft)"),
      hot: css.getPropertyValue("--post-hot").trim() ? probe("var(--post-hot)") : null,
    };
  });
  await ctx.close();
  return c;
}

/** One launch image as SVG, in pt (the page renders it at the device's pixel ratio). */
function draw(c, s, landscape, mark, style) {
  const [W, H] = landscape ? [s.h, s.w] : [s.w, s.h];
  const top = landscape ? 0 : s.top;
  const bottom = landscape ? (s.bottom ? 21 : 0) : s.bottom;
  const parts = [];
  parts.push(`<defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="${H}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.bgTop}"/><stop offset="${Math.min(1, 300 / H)}" stop-color="${c.bg}"/></linearGradient>`);
  const heroH = Math.round(top + (c.heroH || 164) - 44);
  if (c.heroSky.length === 2) parts.push(`<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.heroSky[0]}"/><stop offset="1" stop-color="${c.heroSky[1]}"/></linearGradient><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="${1 - 16 / heroH}" stop-color="${c.bg}" stop-opacity="0"/><stop offset="1" stop-color="${c.bg}"/></linearGradient>`);
  if (c.hot) parts.push(`<pattern id="tape" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="12" height="24" fill="${c.hot}"/><rect x="12" width="12" height="24" fill="${c.heroSolid || c.bar}"/></pattern>`);
  parts.push(`<symbol id="m" viewBox="0 0 64 64">${mark.replace('class="bl-mark__tile"', `fill="${c.tile}"`).replace('class="bl-mark__band"', `fill="${c.band}"`)}</symbol></defs>`);
  parts.push(`<rect width="${W}" height="${H}" fill="url(#pg)"/>`);
  if (!landscape) {
    if (style === "poster" && c.heroSolid) {
      parts.push(`<rect width="${W}" height="${heroH}" fill="${c.heroSolid}"/>`);
      if (c.hot) parts.push(`<rect y="${heroH - 12}" width="${W}" height="12" fill="url(#tape)"/>`);
    } else if (c.heroSky.length === 2) {
      parts.push(`<rect width="${W}" height="${heroH}" fill="url(#sky)"/><rect width="${W}" height="${heroH}" fill="url(#fade)"/>`);
    }
  }
  // The tab bar: one geometry in every style (WP-C, I-16), its color per style and theme.
  const barH = 64, inset = 8;
  const y = H - bottom - 4 - barH;
  parts.push(`<rect x="${inset}" y="${y}" width="${W - 2 * inset}" height="${barH}" rx="28" fill="${c.bar}" stroke="${c.barLine}" stroke-width="1"/>`);
  parts.push(`<use href="#m" x="${(W - 44) / 2}" y="${(H - 44) / 2}" width="44" height="44"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

/** Re-encodes Chromium's PNG: RGB without the opaque alpha, the best filter per row, deflate level 9. Same pixels. */
function squeeze(buf) {
  let p = 8, w = 0, h = 0, type = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString("latin1", p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (kind === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12] !== 0) return buf; }
    if (kind === "IDAT") idat.push(data);
    p += 12 + len;
  }
  const bpp = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!bpp) return buf;
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp;
  const px = Buffer.alloc(h * w * 3);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      const pr = () => { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
      line[i] = (line[i] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? pr() : 0)) & 255;
    }
    for (let x = 0; x < w; x++) line.copy(px, (y * w + x) * 3, x * bpp, x * bpp + 3);
    prev = line;
  }
  const out = Buffer.alloc(h * (w * 3 + 1)), s3 = w * 3;
  for (let y = 0; y < h; y++) {
    const cur = px.subarray(y * s3, (y + 1) * s3), up = y ? px.subarray((y - 1) * s3, y * s3) : Buffer.alloc(s3);
    let best = null, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const row = Buffer.alloc(s3 + 1); row[0] = f; let sum = 0;
      for (let i = 0; i < s3; i++) {
        const a = i >= 3 ? cur[i - 3] : 0, b = up[i], c = i >= 3 ? up[i - 3] : 0;
        let pv = 0;
        if (f === 1) pv = a; else if (f === 2) pv = b; else if (f === 3) pv = (a + b) >> 1;
        else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); pv = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        const v = (cur[i] - pv) & 255; row[i + 1] = v; sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = row; }
    }
    best.copy(out, y * (s3 + 1));
  }
  const chunk = (kind, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(kind, 4, "latin1"); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(kind, "latin1"), data])) >>> 0, 0); return Buffer.concat([head, data, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([buf.subarray(0, 8), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(out, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
