// Wave 5.8: iOS draws white status-bar glyphs in every theme (black-translucent, BL-144). On sky and calm in
// light the top of the screen is light, so app-styles.css lays a darker band under the clock; dark gets none.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("sky and calm draw the status-bar scrim on every screen, above sheets, never catching taps", () => {
  const css = read("app-styles.css");
  const rule = css.match(/:root:is\(\[data-style="sky"\], \[data-style="calm"\]\) body::after\{([^}]*)\}/);
  assert.ok(rule, "the band is drawn for sky and calm");
  assert.match(rule[1], /position:fixed; top:0/);
  assert.match(rule[1], /env\(safe-area-inset-top/);
  assert.match(rule[1], /pointer-events:none/);
  assert.match(rule[1], /var\(--statusbar-scrim\)/);
  assert.ok(Number(rule[1].match(/z-index:(\d+)/)[1]) > 60, "over the sheets (z-index 60)");
  assert.doesNotMatch(css, /data-style="poster"\][^{]*body::after/, "poster's top is dark already");
});

test("the scrim darkens in light and is transparent in dark", () => {
  const tokens = read("tokens.css");
  assert.match(tokens, /--statusbar-scrim:light-dark\(color-mix\(in srgb, var\(--p-black\) \d+%, transparent\), transparent\);/);
  assert.match(read("theme-init.js") + read("index.html"), /black-translucent/, "the glyphs stay white, so the band is what makes them readable");
});
