// BL-144: what Add to Home Screen shows on an iPhone. The name, the icon at every size iOS asks for, and a launch
// image for every iPhone size and orientation in every style, light and dark, linked through media queries by
// src/install-head.js after the first paint (the first-load budget carries none of it). The images are rendered
// by scripts/render-splash.mjs; the icons by scripts/render-icons.mjs. Lab persona U checks the same in WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { SIZES, STYLES, THEMES, splashFile } from "../scripts/render-splash.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const png = (f) => { const b = fs.readFileSync(path.join(root, f)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: b[25], bytes: b.length }; };
const SRC = read("src/install-head.js");

test("install-head.js and render-splash.mjs list the same iPhone sizes", () => {
  const list = JSON.parse(SRC.match(/const SIZES = (\[\[[^;]*\]\]);/)[1]);
  assert.deepEqual(list, SIZES.map(({ w, h, r }) => [w, h, r]));
  assert.deepEqual(JSON.parse(SRC.match(/const STYLES = (\[[^\]]*\]);/)[1]), STYLES);
});

test("a launch image exists for every style, theme, size and orientation, at the phone's pixel size", () => {
  let total = 0;
  for (const style of STYLES) for (const theme of THEMES) for (const s of SIZES) for (const land of [false, true]) {
    const f = splashFile(style, theme, s, land);
    assert.ok(fs.existsSync(path.join(root, f)), `${f} is missing: run node scripts/render-splash.mjs`);
    const { w, h, bytes } = png(f);
    assert.deepEqual([w, h], land ? [s.h * s.r, s.w * s.r] : [s.w * s.r, s.h * s.r], f);
    assert.ok(bytes < 120000, `${f} is ${bytes} bytes`);
    total += bytes;
  }
  const files = fs.readdirSync(path.join(root, "icons/splash")).filter((f) => f.endsWith(".png"));
  assert.equal(files.length, STYLES.length * THEMES.length * SIZES.length * 2, "no stray launch image");
  assert.ok(total < 8e6, `launch images total ${total} bytes`);
});

function runHead({ style = "sky", theme = null, standalone = false } = {}) {
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { runScripts: "outside-only" });
  const { window } = dom;
  window.document.documentElement.setAttribute("data-style", style);
  if (theme) window.document.documentElement.setAttribute("data-theme", theme);
  window.matchMedia = (q) => ({ matches: standalone && /standalone/.test(q), media: q, addEventListener() {} });
  window.eval(SRC);
  return window;
}

test("before Add to Home Screen: the touch icons, and the launch images of the style on screen, light and dark", () => {
  const w = runHead({ style: "poster" });
  const links = [...w.document.head.querySelectorAll('link[rel="apple-touch-startup-image"]')];
  assert.equal(links.length, SIZES.length * 2 * 2);
  for (const l of links) {
    assert.match(l.getAttribute("href"), /^\.\/icons\/splash\/poster-(light|dark)-\d+x\d+\.png$/);
    assert.match(l.media, /^\(device-width: \d+px\) and \(device-height: \d+px\) and \(-webkit-device-pixel-ratio: [23]\) and \(orientation: (portrait|landscape)\) and \(prefers-color-scheme: (light|dark)\)$/);
    assert.ok(fs.existsSync(path.join(root, l.getAttribute("href"))), l.getAttribute("href"));
  }
  assert.equal(new Set(links.map((l) => l.media)).size, links.length, "one image per media query");
  const icons = [...w.document.head.querySelectorAll('link[rel="apple-touch-icon"]')];
  assert.deepEqual(icons.map((l) => l.getAttribute("sizes")), ["120x120", "152x152", "167x167", "180x180"]);
  for (const l of icons) { const n = Number(l.getAttribute("sizes").split("x")[0]); const p = png(l.getAttribute("href").slice(2)); assert.deepEqual([p.w, p.h], [n, n]); assert.equal(p.type, 2, "opaque: iOS draws a transparent icon on black"); }
});

test("a theme the member picked is the only one linked, and a new style rewrites the images", async () => {
  const w = runHead({ style: "calm", theme: "dark" });
  let links = [...w.document.head.querySelectorAll('link[rel="apple-touch-startup-image"]')];
  assert.equal(links.length, SIZES.length * 2);
  assert.ok(links.every((l) => /calm-dark-/.test(l.getAttribute("href")) && !/prefers-color-scheme/.test(l.media)));
  w.document.documentElement.setAttribute("data-style", "sky");
  await new Promise((r) => setTimeout(r, 0));
  links = [...w.document.head.querySelectorAll('link[rel="apple-touch-startup-image"]')];
  assert.equal(links.length, SIZES.length * 2);
  assert.ok(links.every((l) => /sky-dark-/.test(l.getAttribute("href"))));
});

test("inside the installed app nothing is written", () => {
  const w = runHead({ standalone: true });
  assert.equal(w.document.head.querySelectorAll("link").length, 0);
});

test("the Home Screen name is BOX-LOG in the manifest, the apple title and the page title", () => {
  const m = JSON.parse(read("manifest.json"));
  const html = read("index.html");
  assert.equal(m.name, "BOX-LOG");
  assert.equal(m.short_name, "BOX-LOG");
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="BOX-LOG">/);
  assert.match(html, /<title>BOX-LOG<\/title>/);
  assert.match(html, /<link rel="apple-touch-icon" href="\.\/apple-touch-icon\.png" \/>/, "a 180 px icon for a first load without JS");
});

test("the manifest has an icon at every size, a maskable pair and a monochrome pair with a clear ground", () => {
  const m = JSON.parse(read("manifest.json"));
  const by = (p) => m.icons.filter((i) => i.purpose === p).map((i) => i.sizes);
  for (const s of ["48x48", "72x72", "96x96", "128x128", "144x144", "192x192", "256x256", "384x384", "512x512", "1024x1024"]) assert.ok(by("any").includes(s), `any ${s}`);
  assert.deepEqual(by("maskable"), ["192x192", "512x512"]);
  assert.deepEqual(by("monochrome"), ["96x96", "512x512"]);
  for (const i of m.icons) { const p = png(i.src); assert.equal(`${p.w}x${p.h}`, i.sizes, i.src); }
  for (const i of m.icons.filter((x) => x.purpose === "monochrome")) assert.equal(png(i.src).type, 6, `${i.src} has alpha`);
});

test("the two layers load after the first paint, are precached, and the launch images are not", () => {
  const init = read("theme-init.js");
  assert.match(init, /addEventListener\("load"[^\n]*\["large-title", "install-head", "voiceover"\]/);
  const sw = read("sw.js");
  for (const f of ["./src/install-head.js", "./src/voiceover.js", "./icons/icon-mono-96.png"]) assert.ok(sw.includes(`"${f}"`), f);
  assert.doesNotMatch(sw, /icons\/splash/, "a launch image is read once, at Add to Home Screen");
  assert.match(sw, /badge: payload\.badge \|\| "\.\/icons\/icon-mono-96\.png"/, "the push badge is the monochrome icon");
  assert.doesNotMatch(read("index.html"), /apple-touch-startup-image/, "index.html stays within its first-load budget");
});
