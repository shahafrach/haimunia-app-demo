// The one-source rule: a color literal may appear only inside the token block of
// tokens.css (between "tokens:start" and "tokens:end"), which index.html,
// privacy.html, terms.html and 404.html all link. Everything else says
// var(--color-...). That covers CSS (app.css and the page stylesheets), SVG attributes
// and strings built in JS. Canvas code reads tokens with getComputedStyle.
//
// Allowed outside the block: the two static <meta name="theme-color"> tags (the
// browser needs a value before any CSS exists; src/theme.js replaces them with
// the live token) and manifest.json (JSON, read before the page loads).
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { html, tokensCss, TOKEN_START, TOKEN_END, parseRules, tokenBlock } from "./helpers/tokens.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

const NAMED = "white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|gold|brown|navy|teal|cyan|magenta|maroon|olive|lime|aqua|fuchsia|coral|crimson|indigo|ivory|khaki|lavender|salmon|tan|violet|beige|bisque|plum|orchid|turquoise|tomato";
const HEX = /(?<![\w&#/-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/g;
const NAMED_IN_CSS = new RegExp(`(?:\\b(?:color|background(?:-color)?|border(?:-(?:top|bottom|left|right|inline|block)[a-z-]*)?(?:-color)?|outline(?:-color)?|fill|stroke|stop-color|caret-color|accent-color|text-decoration-color)\\s*[:=]\\s*["']?|\\bsolid\\s+)(?:${NAMED})\\b`, "gi");

function stripComments(text, kind) {
  const blank = (m) => m.replace(/[^\n]/g, "");
  let t = text.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (kind === "html") t = t.replace(/<!--[\s\S]*?-->/g, blank);
  if (kind === "js") t = t.split("\n").map((l) => l.replace(/(^|[^:"'`\\])\/\/.*$/, "$1")).join("\n");
  return t;
}

function offenders(file) {
  const rel = path.relative(root, file);
  let text = fs.readFileSync(file, "utf8");
  const kind = file.endsWith(".html") ? "html" : file.endsWith(".css") ? "css" : "js";
  if (rel === "tokens.css") {
    const a = text.indexOf(TOKEN_START), b = text.indexOf(TOKEN_END) + TOKEN_END.length;
    text = text.slice(0, a) + "\n".repeat(text.slice(a, b).split("\n").length - 1) + text.slice(b);
  }
  if (kind === "html") {
    text = text.split("\n").map((l) => (/<meta name="theme-color"/.test(l) ? "" : l)).join("\n");
  }
  const lines = stripComments(text, kind).split("\n");
  const found = [];
  lines.forEach((line, i) => {
    for (const re of [HEX, FUNC, NAMED_IN_CSS]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) found.push(`${rel}:${i + 1}: ${m[0]}`);
    }
  });
  return found;
}

const FILES = [
  path.join(root, "index.html"),
  path.join(root, "tokens.css"),
  // BL-25: the app stylesheet and the legal and 404 pages' rules left their inline <style> blocks.
  path.join(root, "app.css"),
  path.join(root, "app-styles.css"),
  path.join(root, "legal.css"),
  path.join(root, "not-found.css"),
  path.join(root, "privacy.html"),
  path.join(root, "terms.html"),
  path.join(root, "404.html"),
  path.join(root, "app.js"),
  path.join(root, "cloud.js"),
  path.join(root, "theme-init.js"),
  path.join(root, "sw.js"),
  path.join(root, "frame-guard.js"),
  ...walk(path.join(root, "src")).filter((f) => f.endsWith(".js") || f.endsWith(".css")),
  // BL-132: the illustrations carry classes only; app-styles.css colors them.
  ...walk(path.join(root, "assets/ill")).filter((f) => f.endsWith(".svg")),
];

test("no color literal outside the token block", () => {
  const all = FILES.flatMap(offenders);
  assert.deepEqual(all, [], `${all.length} color literal(s) outside the token layer:\n${all.slice(0, 40).join("\n")}`);
});

test("the token block itself is the single place literals live, and it is not empty", () => {
  const block = tokenBlock();
  // > 45, not > 60: BL-106 retired the ten medal metal hexes (--bronze/--silver/--gold, capstone ink).
  assert.ok((block.match(HEX) || []).length > 45, "expected the brand's hex values inside the token block");
  assert.equal(tokensCss.split(TOKEN_START).length, 2, "exactly one token block");
  assert.ok(html.includes('<link rel="stylesheet" href="./tokens.css" />'), "index.html links tokens.css");
  assert.ok(!html.includes(TOKEN_START), "no second token block inline");
});

test("the old per-theme color blocks are gone", () => {
  // BL-25: the app stylesheet is app.css now, not a <style> block in index.html.
  const css = fs.readFileSync(path.join(root, "app.css"), "utf8");
  assert.ok(css.length > 10000, "app.css holds the app stylesheet");
  assert.ok(!/prefers-color-scheme\s*:\s*dark/.test(css), "no @media (prefers-color-scheme: dark) outside the token layer");
  assert.ok(!/:root\[data-theme="dark"\]/.test(css), "no :root[data-theme=dark] color block outside the token layer");
  // tokens.css has no OS-dark block: every theme value is one light-dark() declaration. The one
  // it had held Iron Ledger's photo urls, which left with the photos in BL-100.
  assert.ok(!/@media\s*\(prefers-color-scheme\s*:\s*dark\)/.test(tokensCss), "no OS-dark block in tokens.css");
  const forced = tokensCss.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/g) || [];
  for (const b of forced) for (const [, k] of b.matchAll(/(--[\w-]+|color-scheme)\s*:\s*([^;]+);/g)) {
    assert.ok(k === "color-scheme", `:root[data-theme=dark] sets only color-scheme, found ${k}`);
  }
});

test("every var(--name) used anywhere resolves to a token or a locally declared property", () => {
  const defined = new Set();
  const decl = /(--[\w-]+)\s*:/g;
  const corpus = FILES.map((f) => fs.readFileSync(f, "utf8"));
  for (const text of corpus) { let m; while ((m = decl.exec(text))) defined.add(m[1]); }
  const missing = new Set();
  for (const text of corpus) {
    // a var() with a fallback is optional by design, so only the bare form must resolve
    const use = /var\(\s*(--[\w-]+)\s*\)/g; let m;
    while ((m = use.exec(text))) if (!defined.has(m[1])) missing.add(m[1]);
  }
  assert.deepEqual([...missing], [], "var() references with no definition");
});

test("one brand: semantic tokens that differ by theme are one light-dark() declaration each (BL-90)", () => {
  const rules = parseRules(tokenBlock());
  assert.ok(!rules.some((r) => /data-palette/.test(r.selector)), "the five old palettes are retired: no [data-palette] rule");
  const root = rules.find((r) => !r.at && r.selector === ":root" && "--color-bg" in r.decls);
  assert.ok(root, ":root carries the semantic colors");
  for (const k of ["--color-bg", "--color-surface", "--color-text", "--color-text-muted", "--color-accent", "--color-accent-fill", "--color-on-accent"]) {
    assert.match(root.decls[k], /^light-dark\(var\(--p-[\w-]+\), var\(--p-[\w-]+\)\)$/, `${k} reads two primitives through one light-dark()`);
  }
  // Nothing outside the block names a primitive: rules read --color-* and component tokens.
});
