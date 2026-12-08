// Audit L13 (2026-11), updated for Iron Ledger (BL-90): the install splash and the
// first-paint browser chrome carry the brand's page color, read here from tokens.css
// so the two cannot drift. The theme follows the system by default; a manifest holds
// one color, and the splash is iron (the dark theme is the brand's hero).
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
  assert.equal(manifest.background_color.toLowerCase(), dark.toLowerCase(), "splash background is iron");
  assert.equal(manifest.theme_color.toLowerCase(), dark.toLowerCase(), "splash theme colour is iron");
  const html = read("index.html");
  assert.match(html, new RegExp(`theme-color" content="${light}" media="\\(prefers-color-scheme: light\\)"`, "i"));
  assert.match(html, new RegExp(`theme-color" content="${dark}" media="\\(prefers-color-scheme: dark\\)"`, "i"));
});
