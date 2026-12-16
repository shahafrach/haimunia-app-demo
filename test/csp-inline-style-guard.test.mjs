// BL-25: strict CSP for styles. style-src has no 'unsafe-inline' in the header CSP (_headers) or
// in the <meta> CSPs, so a style attribute in markup, a <style> block or a setAttribute("style")
// would be dropped by the browser without a word. Everything styles through classes: the CSS is in
// app.css (the app), legal.css (privacy and terms) and not-found.css (404). JS may still set
// el.style.x or a custom property through CSSOM, which CSP allows.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = dir + "/" + e.name;
    if (e.isDirectory()) walk(p, out); else if (p.endsWith(".js")) out.push(p);
  }
  return out;
}
const HTML = ["index.html", "privacy.html", "terms.html", "404.html"];
const JS = ["app.js", "cloud.js", "theme-init.js", "frame-guard.js", ...walk("src")];
const appCss = read("app.css");

const lineOf = (text, i) => text.slice(0, i).split("\n").length;

test("no style attribute, <style> block or setAttribute('style') in the app's markup and scripts", () => {
  const found = [];
  for (const f of [...HTML, ...JS]) {
    const text = read(f);
    for (const re of [/\sstyle\s*=/g, /<style[\s>]/gi, /setAttribute\(\s*["'`]style["'`]/g]) {
      for (const m of text.matchAll(re)) found.push(`${f}:${lineOf(text, m.index)}: ${m[0].trim()}`);
    }
  }
  assert.deepEqual(found, [], "inline style found (move it to a class in app.css):\n" + found.join("\n"));
});

test("style-src has no 'unsafe-inline' in the header CSP or any <meta> CSP", () => {
  const policies = [["_headers", (read("_headers").match(/Content-Security-Policy:\s*(.+)$/m) || [])[1]]];
  for (const f of ["index.html", "privacy.html", "terms.html"]) {
    policies.push([f, (read(f).match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1]]);
  }
  for (const [f, csp] of policies) {
    assert.ok(csp, f + " has a CSP");
    const style = csp.replace(/\s+/g, " ").split(";").map((d) => d.trim()).find((d) => d.startsWith("style-src "));
    assert.equal(style, "style-src 'self'", f + ": style-src");
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|unsafe-hashes/, f + ": no unsafe-* anywhere in the policy");
  }
});

test("the stylesheets are linked and precached", () => {
  const sw = read("sw.js");
  const required = sw.slice(sw.indexOf("const REQUIRED_ASSETS"), sw.indexOf("const OPTIONAL_ASSETS"));
  assert.match(read("index.html"), /<link rel="stylesheet" href="\.\/app\.css" \/>/);
  assert.match(required, /"\.\/app\.css"/, "app.css is a REQUIRED asset: the app has no other styles");
  for (const f of ["privacy.html", "terms.html"]) assert.match(read(f), /<link rel="stylesheet" href="\.\/legal\.css" \/>/, f);
  assert.match(sw, /"\.\/legal\.css"/, "legal.css is precached with the legal pages");
  assert.match(read("404.html"), /<link rel="stylesheet" href="\/not-found\.css">/);
});

test("every u-* class the markup and scripts use is defined in app.css", () => {
  const missing = new Set();
  for (const f of ["index.html", ...JS]) {
    for (const m of read(f).matchAll(/(?<![\w-])u-[a-z0-9][a-z0-9_-]*[a-z0-9_]/g)) {
      if (m[0] === "u-bg") continue; // bgClass()'s own prefix in safe-helpers.js; its outputs are checked below
      if (!new RegExp(`\\.${m[0]}[:{\\s.]`).test(appCss)) missing.add(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual([...missing], [], "u-* class with no rule in app.css");
});

test("every colour a data table hands to bgClass() has its u-bg-* class, and every plate its size class", () => {
  const constants = read("src/constants.js");
  const cats = constants.slice(constants.indexOf("const CATEGORY_COLORS"), constants.indexOf("};", constants.indexOf("const CATEGORY_COLORS")));
  const palette = (read("cloud.js").match(/const AVATAR_PALETTE = \[([^\]]+)\]/) || [])[1] || "";
  const tints = ((read("src/community/circles-ui.js").match(/const C4_TINTS = \[([^\]]+)\]/) || [])[1] || "").match(/"([a-z]+)"/g) || [];
  const heads = [...walk("src"), "cloud.js"].flatMap((f) => [...read(f).matchAll(/sectionHead\("var\(--color-([a-z0-9-]+)\)"/g)].map((m) => m[1]));
  const names = new Set([
    ...[...(cats + palette).matchAll(/var\(--color-([a-z0-9-]+)\)/g)].map((m) => m[1]),
    ...tints.map((t) => "tint-" + t.replace(/"/g, "")),
    ...heads,
  ]);
  assert.ok(names.size >= 12, "found the colour tables");
  for (const n of names) assert.match(appCss, new RegExp(`\\.u-bg-${n}:not\\(#_\\):not\\(#_\\)\\{ background:var\\(--color-${n}\\); \\}`), "u-bg-" + n);
  const plates = [...constants.matchAll(/\{ kg: [\d.]+, id: "([\w-]+)" \}/g)].map((m) => m[1]);
  assert.equal(plates.length, 7, "PLATE_DEFS ids");
  for (const id of plates) assert.match(appCss, new RegExp(`\\.plate--${id}:not\\(#_\\):not\\(#_\\)\\{ width:\\d+px; height:\\d+px; background:var\\(--plate-`), "plate--" + id);
});

test("bgClass() turns only a colour token into a class", () => {
  const ctx = {};
  new Function("window", "globalThis", read("src/shared/safe-helpers.js"))(ctx, ctx);
  const { bgClass } = ctx.BoxLogSafe;
  assert.equal(bgClass("var(--color-info)"), "u-bg-info");
  assert.equal(bgClass("var(--color-tint-sky)"), "u-bg-tint-sky");
  for (const bad of ["red", "#fff", "var(--color-info);color:red", "url(x)", "", null, undefined, "var(--Color-X)"]) {
    assert.equal(bgClass(bad), "", String(bad));
  }
});
