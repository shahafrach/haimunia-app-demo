// Audit L13 (2026-11), updated for S4 (BL-100): the install splash and the
// first-paint browser chrome carry the brand's page color, read here from tokens.css
// so the two cannot drift. The theme follows the system by default; a manifest holds
// one color, and the splash is paper (the light theme is S4's hero).
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { scopeFor, evaluate, toHex } from "./helpers/tokens.mjs";

const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("the manifest and the first-paint theme-color match the brand's page color", () => {
  const scope = scopeFor();
  const light = toHex(evaluate("var(--color-bg)", scope, "light"));
  const dark = toHex(evaluate("var(--color-bg)", scope, "dark"));
  const theme = JSON.parse(read("src/theme.js").match(/DEFAULTS = Object\.freeze\((\{[^}]*\})\)/)[1].replace(/(\w+):/g, '"$1":'));
  assert.equal(theme.theme, "auto", "the theme follows the system by default");
  assert.ok(!("palette" in theme), "no palette default: the palettes are retired");
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(manifest.background_color.toLowerCase(), light.toLowerCase(), "splash background is paper");
  assert.equal(manifest.theme_color.toLowerCase(), light.toLowerCase(), "splash theme colour is paper");
  const html = read("index.html");
  assert.match(html, new RegExp(`theme-color" content="${light}" media="\\(prefers-color-scheme: light\\)"`, "i"));
  assert.match(html, new RegExp(`theme-color" content="${dark}" media="\\(prefers-color-scheme: dark\\)"`, "i"));
});

// BL-100: the app icon is the S4 mark (a tile with a soft band) on cobalt, rendered from
// assets/app-icon.svg by scripts/render-icons.mjs, at every size the app links.
test("the icons are the S4 mark, at the sizes the manifest and index.html name", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const root = new URL("../", import.meta.url);
  const svg = readFileSync(new URL("assets/app-icon.svg", root), "utf8");
  assert.match(svg, /<title>BOX-LOG<\/title>/);
  assert.match(svg, /fill="#2D46C2"/, "cobalt ground");
  assert.doesNotMatch(svg, /#FF5410|#0B0A09/, "no Iron Ledger color left in the icon");
  assert.doesNotMatch(svg, /M19 24l5\.5 5\.5L34 18/, "the old checkmark icon is gone");
  const png = (f) => { const b = readFileSync(new URL(f, root)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));
  for (const i of manifest.icons) {
    const [w, h] = png(i.src);
    assert.equal(`${w}x${h}`, i.sizes, `${i.src} is ${i.sizes}`);
  }
  assert.ok(manifest.icons.some((i) => i.purpose === "maskable"), "a maskable icon");
  const html = readFileSync(new URL("index.html", root), "utf8");
  assert.match(html, /<link rel="apple-touch-icon" href="\.\/apple-touch-icon\.png" \/>/);
  assert.deepEqual(png("apple-touch-icon.png"), [180, 180]);
  assert.match(html, /<link rel="icon" href="\.\/assets\/app-icon\.svg" type="image\/svg\+xml" \/>/);
  const sw = readFileSync(new URL("sw.js", root), "utf8");
  for (const f of ["./apple-touch-icon.png", "./assets/app-icon.svg", "./icon-192.png", "./icon-512.png", "./icon-192-maskable.png", "./icon-512-maskable.png"]) {
    assert.ok(sw.includes(`"${f}"`), `${f} is precached`);
    assert.ok(existsSync(new URL(f.slice(2), root)), `${f} exists`);
  }
});

// BL-134 (audit A-05, WCAG 2.2 1.3.4): the installed app turns with the phone.
// scripts/browser-check/a11y-axe-scan.mjs measures every main screen at 844x390.
test("the manifest does not lock the orientation", () => {
  const m = JSON.parse(fs.readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.ok(!("orientation" in m) || m.orientation === "any", `orientation is ${m.orientation}`);
});
