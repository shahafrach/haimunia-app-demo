// The illustration set (BL-82): four inline SVG drawings in token classes only, decorative by
// default, named when asked, precached, and loaded by index.html.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/art.js", import.meta.url), "utf8");
const g = {};
new Function("window", src)(g);
const ART = g.BoxLogArt;

test("four drawings, each an inline SVG, decorative unless named", () => {
  assert.deepEqual(Object.keys(ART).sort(), ["barbell", "calendar", "kettlebell", "shoes"]);
  for (const name of Object.keys(ART)) {
    const plain = ART[name]();
    assert.match(plain, /^<svg class="art art--md art-/, name);
    assert.match(plain, /aria-hidden="true"/, name + " is decorative by default");
    const named = ART[name]({ label: "שם <x>", size: "lg" });
    assert.match(named, /role="img" aria-label="שם &lt;x&gt;"/, name + " escapes its label");
    assert.match(named, /art--lg/);
  }
});

test("no color literal and no inline style: every color comes from a token class", () => {
  const out = Object.values(ART).map((f) => f()).join("");
  assert.doesNotMatch(out, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(|style=|fill="(?!none)|stroke="/i);
});

test("index.html loads it and sw.js precaches it", () => {
  assert.match(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /<script defer src="\.\/src\/art\.js"><\/script>/);
  assert.match(readFileSync(new URL("../sw.js", import.meta.url), "utf8"), /"\.\/src\/art\.js"/);
});
