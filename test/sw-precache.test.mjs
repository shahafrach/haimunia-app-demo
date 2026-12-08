// Audit finding (DevOps): the service worker's install handler used to
// treat every precached asset the same way — a miss on any one of them,
// including app.js itself, was silently swallowed and install proceeded
// anyway. That's backwards for the app shell's own files: a missing
// app.js should fail install outright (the old service worker stays in
// control) rather than activate a broken shell. This locks in the split
// between required (strict) and optional (best-effort) precaching.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";

const sw = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("the app shell's own core files are required precache assets", () => {
  const requiredBlock = sw.slice(sw.indexOf("const REQUIRED_ASSETS"), sw.indexOf("const OPTIONAL_ASSETS"));
  for (const asset of ['"./"', '"./index.html"', '"./app.js"', '"./theme-init.js"']) {
    assert.ok(requiredBlock.includes(asset), `${asset} must be in REQUIRED_ASSETS`);
  }
});

// COMM-330: cloud.js (700KB) and its community-only src/* dependencies were
// previously required, so a failed fetch of any of them blocked the entire
// offline app shell — even though app.js already guards every cloud.js
// integration point defensively (typeof checks, try/catch around bus.emit).
// They must degrade gracefully instead: the offline training log installs
// fully even if the community layer can't be fetched.
test("cloud.js and its community-only src/* dependencies are optional, not required", () => {
  const requiredBlock = sw.slice(sw.indexOf("const REQUIRED_ASSETS"), sw.indexOf("const OPTIONAL_ASSETS"));
  const optionalBlock = sw.slice(sw.indexOf("const OPTIONAL_ASSETS"), sw.indexOf("const ASSETS ="));
  for (const asset of ['"./cloud.js"', '"./src/eventbus.js"', '"./src/analytics.js"']) {
    assert.ok(!requiredBlock.includes(asset), `${asset} must not be in REQUIRED_ASSETS`);
    assert.ok(optionalBlock.includes(asset), `${asset} must be in OPTIONAL_ASSETS`);
  }
});

test("required assets are cached with a strict Promise.all (a miss fails install), optional ones with Promise.allSettled", () => {
  const installHandler = sw.slice(sw.indexOf('self.addEventListener("install"'), sw.indexOf('self.addEventListener("activate"'));
  assert.match(installHandler, /await Promise\.all\(REQUIRED_ASSETS\.map/);
  assert.match(installHandler, /await Promise\.allSettled\(\s*\n\s*OPTIONAL_ASSETS\.map/);
  // Required must NOT be wrapped in a per-item .catch() the way optional
  // is — that's exactly what made a miss non-fatal before.
  const requiredLine = installHandler.slice(installHandler.indexOf("Promise.all(REQUIRED_ASSETS"), installHandler.indexOf("Promise.allSettled"));
  assert.doesNotMatch(requiredLine, /\.catch\(/);
});

// COMM-330: this used to require every src/*.js file index.html loads,
// which pulled the community-only modules (eventbus, analytics, realtime,
// image) into REQUIRED_ASSETS alongside the true core dependencies
// (constants, format, sanitize, db) app.js calls unconditionally. Split by
// which ones app.js actually cannot run without.
const CORE_SRC_SCRIPTS = ["./src/constants.js", "./src/format.js", "./src/sanitize.js", "./src/db.js"];

test("every core src/*.js file (constants, format, sanitize, db) is a required precache asset", () => {
  const requiredBlock = sw.slice(sw.indexOf("const REQUIRED_ASSETS"), sw.indexOf("const OPTIONAL_ASSETS"));
  const srcScripts = [...html.matchAll(/<script(?: defer)? src="(\.\/src\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcScripts.length > 0, "sanity check: index.html should load at least one ./src/*.js file to compare against");
  for (const src of CORE_SRC_SCRIPTS) {
    assert.ok(srcScripts.includes(src), `sanity check: index.html should still load ${src}`);
    assert.ok(requiredBlock.includes(`"${src}"`), `${src} is a core app.js dependency but missing from REQUIRED_ASSETS`);
  }
});

test("every src/*.js file index.html loads is precached, required or optional", () => {
  // A forgotten src/*.js file (in neither list) would silently break the
  // offline shell or the community layer with no install-time signal.
  const requiredBlock = sw.slice(sw.indexOf("const REQUIRED_ASSETS"), sw.indexOf("const OPTIONAL_ASSETS"));
  const optionalBlock = sw.slice(sw.indexOf("const OPTIONAL_ASSETS"), sw.indexOf("const ASSETS ="));
  const srcScripts = [...html.matchAll(/<script(?: defer)? src="(\.\/src\/[^"]+)"/g)].map((m) => m[1]);
  for (const src of srcScripts) {
    const inRequired = requiredBlock.includes(`"${src}"`);
    const inOptional = optionalBlock.includes(`"${src}"`);
    assert.ok(inRequired || inOptional, `${src} is loaded by index.html but missing from both REQUIRED_ASSETS and OPTIONAL_ASSETS`);
  }
});

test("optional assets still include every font and icon — nothing lost in the split", () => {
  const optionalBlock = sw.slice(sw.indexOf("const OPTIONAL_ASSETS"), sw.indexOf("const ASSETS ="));
  for (const asset of ['"./manifest.json"', '"./vendor/supabase.js"', '"./assets/fonts/karantina-hebrew-700.woff2"', '"./assets/fonts/plex-hebrew-hebrew-400.woff2"', '"./assets/fonts/plex-hebrew-latin-400.woff2"', '"./assets/fonts/gveret-levin-hebrew-400.woff2"']) {
    assert.ok(optionalBlock.includes(asset), `${asset} must still be precached, just as optional`);
  }
});

test("every treated photo is referenced by tokens.css and precached; the old scene photos are gone (BL-91)", () => {
  const all = [...sw.matchAll(/"(\.\/[^"]+)"/g)].map((m) => m[1]);
  const tokensCss = fs.readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
  const used = new Set([...tokensCss.matchAll(/url\("(\.\/assets\/photos\/[^"]+)"/g)].map((m) => m[1]));
  const onDisk = fs.readdirSync(new URL("../assets/photos/", import.meta.url)).filter((f) => f.endsWith(".webp")).map((f) => "./assets/photos/" + f);
  assert.ok(onDisk.length >= 8, "four photos, each in a dark and a light treatment");
  for (const f of onDisk) {
    assert.ok(used.has(f), `${f} is in assets/photos but tokens.css never uses it`);
    assert.ok(all.includes(f), `${f} is missing from the sw.js precache`);
    assert.ok(fs.statSync(new URL("../" + f.slice(2), import.meta.url)).size <= 60 * 1024, `${f} is over 60 KB`);
  }
  for (const u of used) assert.ok(onDisk.includes(u), `${u} is used by tokens.css but not on disk`);
  assert.ok(!fs.existsSync(new URL("../assets/scenes/", import.meta.url)) || fs.readdirSync(new URL("../assets/scenes/", import.meta.url)).length === 0, "assets/scenes is gone");
  assert.ok(!/assets\/scenes\//.test(sw), "sw.js precaches no old scene photo");
});

test("every stylesheet, font and script index.html loads is precached", () => {
  const all = [...sw.matchAll(/"(\.\/[^"]+)"/g)].map((m) => m[1]);
  const wanted = [
    ...[...html.matchAll(/<link rel="stylesheet" href="(\.\/[^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/<script(?: defer)? src="(\.\/[^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/url\("(\.\/assets\/fonts\/[^"]+)"/g)].map((m) => m[1]),
  ];
  const tokensCss = fs.readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
  wanted.push(...[...tokensCss.matchAll(/url\("(\.\/assets\/fonts\/[^"]+)"/g)].map((m) => m[1]));
  assert.ok(wanted.includes("./tokens.css") && wanted.some((w) => /plex-hebrew-hebrew/.test(w)) && wanted.some((w) => /plex-hebrew-latin/.test(w)) && wanted.some((w) => /karantina/.test(w)) && wanted.some((w) => /gveret-levin/.test(w)));
  // Every font file on disk is loaded by tokens.css: nothing shipped and unused, nothing retired left behind.
  const onDisk = fs.readdirSync(new URL("../assets/fonts/", import.meta.url)).filter((f) => f.endsWith(".woff2")).map((f) => "./assets/fonts/" + f);
  for (const f of onDisk) assert.ok(wanted.includes(f), `${f} is in assets/fonts but no @font-face loads it`);
  for (const w of new Set(wanted)) {
    if (/^\.\/(vendor|cloud-config)/.test(w) && !all.includes(w)) continue;
    assert.ok(all.includes(w), `${w} is loaded by the app and missing from the sw.js precache`);
  }
});
