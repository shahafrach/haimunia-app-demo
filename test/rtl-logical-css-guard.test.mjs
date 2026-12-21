// BL-26: RTL logical CSS only (app standard §3). The app is Hebrew, right to left: a side is
// "start" or "end", never "left" or "right". This fails on a physical inline-axis property
// (margin-left, padding-right, left:, right:, border-left..., a top-left radius, text-align
// left/right, float/clear left/right) and on a four-value margin/padding/inset whose left and right
// differ, in every stylesheet and in CSS that JS writes. Top and bottom stay as they are: the
// block axis does not flip.
//
// ALLOWED lists the few places where the geometry is truly physical, each with its reason. An entry
// matches a declaration inside a rule whose selector contains `selector`.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const ALLOWED = [
  { file: "app.css", selector: "#notificationsBellBtn::after", decl: "left:50%",
    reason: "centres the 44px hit area: left:50% with translate(-50%,-50%) is symmetric, not a side" },
  { file: "app.css", selector: ".prband__rg", decl: "left:50%",
    reason: "centres the PR ring: left:50% with margin:-60px is symmetric, not a side" },
  { file: "app.css", selector: 'input[type="checkbox"]::after', decl: "border-right-width:2px",
    reason: "draws the tick: a rotated L made of the right and bottom borders; a tick never mirrors" },
];

const PHYSICAL = /(?<![\w-])(margin-left|margin-right|padding-left|padding-right|left|right|border-(?:left|right)(?:-[a-z]+)?|border-(?:top|bottom)-(?:left|right)-radius|scroll-(?:margin|padding)-(?:left|right))\s*:\s*[^;}"'`]*|(?<![\w-])(?:text-align|float|clear)\s*:\s*(?:left|right)\b/g;

function topTokens(v) {
  const out = []; let d = 0, cur = "";
  for (const ch of v.trim()) {
    if (ch === "(") d++;
    if (ch === ")") d--;
    if (/\s/.test(ch) && d === 0) { if (cur) out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** [selector, declaration] pairs of a stylesheet, comments stripped, at-rules walked into. */
function decls(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  (function walk(src) {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open < 0) break;
      const head = src.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < src.length && depth) { if (src[j] === "{") depth++; else if (src[j] === "}") depth--; j++; }
      const body = src.slice(open + 1, j - 1);
      if (head.startsWith("@") || body.includes("{")) walk(body);
      else for (const d of body.split(";")) if (d.includes(":")) out.push([head, d.trim().replace(/\s*:\s*/, ":")]);
      i = j;
    }
  })(text);
  return out;
}

function violations(file, css) {
  const found = [];
  for (const [sel, d] of decls(css)) {
    const bad = [];
    for (const m of d.matchAll(PHYSICAL)) bad.push(m[0].trim());
    const sh = /^(margin|padding|inset|scroll-margin|scroll-padding)\s*:(.*)$/.exec(d);
    if (sh) { const t = topTokens(sh[2].replace(/!important/, "")); if (t.length === 4 && t[1] !== t[3]) bad.push(d); }
    const r = /^border-radius\s*:(.*)$/.exec(d);
    if (r) {
      const t = topTokens(r[1].replace(/!important/, "").split("/")[0]);
      const sym = t.length === 1 || (t.length === 2 && t[0] === t[1]) || (t.length === 4 && t[0] === t[1] && t[2] === t[3]);
      if (!sym) bad.push(d);
    }
    for (const b of bad) {
      if (ALLOWED.some((a) => a.file === file && sel.includes(a.selector) && b.replace(/\s+/g, "") === a.decl)) continue;
      found.push(`${file}: ${sel} { ${b} }`);
    }
  }
  return found;
}

const SHEETS = ["app.css", "app-styles.css", "tokens.css", "legal.css", "not-found.css", "src/entry-menu.css"];

test("the stylesheets use logical inline-axis CSS only", () => {
  const all = SHEETS.flatMap((f) => violations(f, read(f)));
  assert.deepEqual(all, [], "physical left/right CSS; use margin-inline, padding-inline, inset-inline, text-align start/end:\n" + all.join("\n"));
});

test("no <style> block in index.html carries CSS that skips this guard", () => {
  assert.doesNotMatch(read("index.html"), /<style[\s>]/i);
});

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = dir + "/" + e.name;
    if (e.isDirectory()) walk(p, out); else if (p.endsWith(".js")) out.push(p);
  }
  return out;
}

test("CSS that JS writes is logical too", () => {
  const found = [];
  for (const f of ["app.js", "cloud.js", "theme-init.js", ...walk("src")]) {
    const text = read(f).split("\n").map((l) => l.replace(/(^|[^:"'`\\])\/\/.*$/, "$1")).join("\n");
    const res = [
      /\.style\.(left|right|marginLeft|marginRight|paddingLeft|paddingRight|borderLeft\w*|borderRight\w*|textAlign\s*=\s*["'`](?:left|right))\b/g,
      /setProperty\(\s*["'`](left|right|margin-left|margin-right|padding-left|padding-right|border-left[\w-]*|border-right[\w-]*|text-align)["'`]/g,
      /cssText\s*=\s*["'`][^"'`]*(?<![\w-])(left|right|margin-left|margin-right|padding-left|padding-right)\s*:/g,
    ];
    for (const re of res) for (const m of text.matchAll(re)) found.push(`${f}:${text.slice(0, m.index).split("\n").length}: ${m[0]}`);
  }
  assert.deepEqual(found, [], "physical CSS written from JS:\n" + found.join("\n"));
});

test("the guard catches what it is for (self-check)", () => {
  const bad = ".a{ margin-left:4px } .b{ text-align:right } .c{ padding:0 4px 0 8px } .d{ border-top-left-radius:0 } .e{ left:0; right:0 } @media (x){ .f{ float:left } }";
  assert.equal(violations("x.css", bad).length, 7);
  assert.deepEqual(violations("x.css", ".a{ margin-inline-start:4px; padding:0 4px; text-align:start; inset-inline:0; border-start-start-radius:0; top:0 }"), []);
});
