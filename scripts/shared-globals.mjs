// BL-05: the names the app's page scripts share. index.html loads them as classic scripts, which share one global
// scope, so a top-level declaration in one is a name every other can use. The set is DERIVED from the scripts
// themselves, in index.html load order (as test/helpers/community-src.mjs reads it), never kept by hand: a helper
// added at the top level of one file is shared the moment it exists, and a deleted one stops being shared, so a use
// left behind is an undefined name that eslint.config.mjs (no-undef) reports. Two kinds of shared name:
//   - top-level declarations (function, const, let, var, class), from ESLint's own scope analysis;
//   - properties an IIFE publishes on the global object: window.X = ..., or through the aliases the scripts use for
//     it (global, globalThis, self, circlesRoot, sharingRoot).
// sw.js is not a page script: it runs in the service worker's own scope and shares nothing with the page.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Linter } from "eslint";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GLOBAL_ALIASES = ["window", "global", "globalThis", "self", "circlesRoot", "sharingRoot"];

/** The page's own scripts (vendor/ left out), in index.html load order. Repo-relative. */
export function pageScripts(root = ROOT) {
  const html = readFileSync(path.join(root, "index.html"), "utf8");
  return [...html.matchAll(/<script\b[^>]*\bsrc="\.\/([^"]+\.js)"/g)].map((m) => m[1]).filter((f) => !f.startsWith("vendor/"));
}

/** Names declared at the top level of one classic script. */
export function topLevelNames(file, root = ROOT) {
  const names = [];
  const collect = { rules: { top: { create: (ctx) => ({ "Program:exit": (n) => { for (const v of ctx.sourceCode.getScope(n).variables) if (v.defs.length) names.push(v.name); } }) } } };
  const msgs = new Linter().verify(readFileSync(path.join(root, file), "utf8"), [{ files: ["**/*.js"], languageOptions: { ecmaVersion: 2024, sourceType: "script" }, plugins: { collect }, rules: { "collect/top": "error" } }], { filename: file });
  const fatal = msgs.filter((m) => m.fatal);
  if (fatal.length) throw new Error(`${file}: ${fatal[0].message}`);
  return names;
}

/** Names one script publishes as a property of the global object. */
export function publishedNames(file, root = ROOT) {
  const src = readFileSync(path.join(root, file), "utf8");
  const re = new RegExp(`(?:^|[^\\w$.])(?:${GLOBAL_ALIASES.join("|")})\\)?\\.([A-Za-z_$][\\w$]*)\\s*=(?!=)`, "gm");
  return [...src.matchAll(re)].map((m) => m[1]);
}

/** Every shared name, with the files that declare it: { name: [file, ...] }. */
export function sharedNames(root = ROOT) {
  const out = {};
  for (const f of pageScripts(root)) for (const n of [...topLevelNames(f, root), ...publishedNames(f, root)]) (out[n] ||= new Set()).add(f);
  return Object.fromEntries(Object.entries(out).map(([n, s]) => [n, [...s]]));
}

/** The same set as ESLint globals: { name: "readonly" }. */
export function sharedGlobals(root = ROOT) {
  return Object.fromEntries(Object.keys(sharedNames(root)).map((n) => [n, "readonly"]));
}
