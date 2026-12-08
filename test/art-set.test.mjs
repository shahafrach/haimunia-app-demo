// The Iron Ledger drawings (BL-92, src/art.js): the bar with 0 to N plates, the mark, the
// wordmark, the reactions in one hand, and the small drawings. Inline SVG in token classes only,
// decorative by default, named when asked, precached, and loaded by index.html. The older sets
// (BL-82's shoes and calendar, the checkmark logo) are gone.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/art.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const g = {};
new Function("window", src)(g);
const ART = g.BoxLogArt;
const SMALL = ["plate", "barbell", "kettlebell", "pair", "board", "rest"];

test("one set: the bar, the mark, the wordmark, the reactions and six small drawings", () => {
  assert.deepEqual(Object.keys(ART).sort(), ["bar", "barbell", "board", "kettlebell", "pair", "plate", "reaction", "rest", "symbol", "wordmark"]);
  for (const name of SMALL) {
    const plain = ART[name]();
    assert.match(plain, /^<svg class="art art--md art-/, name);
    assert.match(plain, /aria-hidden="true"/, name + " is decorative by default");
    const named = ART[name]({ label: "שם <x>", size: "lg" });
    assert.match(named, /role="img" aria-label="שם &lt;x&gt;"/, name + " escapes its label");
    assert.match(named, /art--lg/);
  }
});

test("the bar takes one plate a side per workout, up to the target; the rest are dashed slots", () => {
  const count = (s, re) => (s.match(re) || []).length;
  for (const [n, max] of [[0, 3], [1, 3], [3, 3], [2, 5], [7, 7]]) {
    const svg = ART.bar({ n, max, label: "x" });
    assert.equal(count(svg, /class="il-plate[" ]/g), n * 2, `${n} of ${max}: plates`);
    assert.equal(count(svg, /class="il-slot"/g), (max - n) * 2, `${n} of ${max}: slots`);
    assert.match(svg, new RegExp(`data-plates="${n}" data-slots="${max}"`));
  }
  assert.equal(count(ART.bar({ n: 9, max: 3 }), /class="il-plate[" ]/g), 6, "never more plates than the target");
  assert.match(ART.bar({ n: 2, max: 3, newIdx: 1 }), /il-plate il-plate--new/, "the plate that just landed is marked");
  assert.match(ART.bar({ n: 1, max: 3, label: "על המוט צלחת אחת" }), /role="img" aria-label="על המוט צלחת אחת"/);
  assert.notEqual(ART.bar({ n: 3, max: 3, bend: 10 }), ART.bar({ n: 3, max: 3 }), "the bar can bend (BL-97)");
});

test("the mark, the wordmark and the three reactions", () => {
  assert.match(ART.symbol({ label: "BOX-LOG" }), /class="il-mark__hot"/, "one plate in hot iron: today's workout");
  assert.equal((ART.symbol().match(/il-mark__cut/g) || []).length, 3, "three plates cut out of the tile");
  assert.match(ART.wordmark(), /aria-label="BOX-LOG"/);
  for (const k of ["chalk", "plate", "kettlebell"]) assert.match(ART.reaction(k), new RegExp(`il-react--${k}`));
  assert.doesNotMatch(ART.reaction("__proto__"), /<path/, "an unknown reaction draws nothing");
});

test("no color literal, no inline style and no hard-coded paint: every color comes from a token class", () => {
  const out = [...SMALL.map((n) => ART[n]()), ART.bar({ n: 2, max: 3 }), ART.symbol(), ART.wordmark(), ...["chalk", "plate", "kettlebell"].map((k) => ART.reaction(k))].join("");
  assert.doesNotMatch(out, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(|style=|fill="|stroke="|font-family=/i);
});

test("the sprite's mark is the same drawing, and the old checkmark logo is gone", () => {
  const sym = html.match(/<symbol id="boxlogMark"[^>]*>([\s\S]*?)<\/symbol>/);
  assert.ok(sym, "the sprite carries the mark");
  for (const cls of ["il-mark__tile", "il-mark__cut", "il-mark__hot", "il-mark__bar"]) assert.match(sym[1], new RegExp(cls));
  assert.doesNotMatch(sym[1], /M19 24l5\.5 5\.5L34 18/, "the old checkmark is gone");
  assert.match(html, /class="header-logo"[^>]*>[\s\S]*?il-mark[\s\S]*?il-wm/, "the header carries the mark and the wordmark");
  assert.doesNotMatch(html, /<use href="#boxlogMark"\/><\/svg>[^<]*<span aria-hidden="true">BOX-LOG/, "no plain-text logo");
  assert.doesNotMatch(html, /\.bb-(plate|slot|shaft|sleeve|collar)/, "the BL-70 bar classes are gone");
  assert.doesNotMatch(html, /\.art-(ink|shine|dot|fill)/, "the BL-82 drawing classes are gone");
});

test("index.html loads it and sw.js precaches it", () => {
  assert.match(html, /<script defer src="\.\/src\/art\.js"><\/script>/);
  assert.match(readFileSync(new URL("../sw.js", import.meta.url), "utf8"), /"\.\/src\/art\.js"/);
});
