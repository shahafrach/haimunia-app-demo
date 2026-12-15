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
  for (const asset of ['"./manifest.json"', '"./vendor/supabase.js"', '"./assets/fonts/rubik-hebrew-wght.woff2"', '"./assets/fonts/rubik-latin-wght.woff2"', '"./assets/fonts/assistant-hebrew-wght.woff2"', '"./assets/fonts/assistant-latin-wght.woff2"']) {
    assert.ok(optionalBlock.includes(asset), `${asset} must still be precached, just as optional`);
  }
});

test("the Iron Ledger photos, drawings and fonts are gone and not precached (BL-100)", () => {
  assert.ok(!fs.existsSync(new URL("../assets/photos/", import.meta.url)) || fs.readdirSync(new URL("../assets/photos/", import.meta.url)).length === 0, "assets/photos is gone");
  assert.ok(!fs.existsSync(new URL("../src/art.js", import.meta.url)), "src/art.js is gone");
  assert.ok(!/assets\/photos\/|src\/art\.js|karantina|plex-hebrew|gveret-levin|assets\/scenes\//.test(sw), "sw.js precaches nothing retired");
  assert.ok(!/src\/art\.js/.test(html), "index.html loads no src/art.js");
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
  assert.ok(wanted.includes("./tokens.css") && wanted.some((w) => /rubik-hebrew/.test(w)) && wanted.some((w) => /rubik-latin/.test(w)) && wanted.some((w) => /assistant-hebrew/.test(w)) && wanted.some((w) => /assistant-latin/.test(w)));
  // Every font file on disk is loaded by tokens.css: nothing shipped and unused, nothing retired left behind.
  const onDisk = fs.readdirSync(new URL("../assets/fonts/", import.meta.url)).filter((f) => f.endsWith(".woff2")).map((f) => "./assets/fonts/" + f);
  for (const f of onDisk) assert.ok(wanted.includes(f), `${f} is in assets/fonts but no @font-face loads it`);
  for (const w of new Set(wanted)) {
    if (/^\.\/(vendor|cloud-config)/.test(w) && !all.includes(w)) continue;
    assert.ok(all.includes(w), `${w} is loaded by the app and missing from the sw.js precache`);
  }
});

// BL-124: a first visitor used to download every core file twice, once for the page and once
// more for the worker's install, because install fetched with cache: "reload". "no-cache" still
// asks the server each time (an update gets fresh files) but lets an unchanged file come back
// as a 304 against the copy the page just loaded.
test("install revalidates (no-cache) instead of re-downloading (reload)", () => {
  const installHandler = sw.slice(sw.indexOf('self.addEventListener("install"'), sw.indexOf('self.addEventListener("activate"'));
  assert.doesNotMatch(installHandler, /cache:\s*"reload"/);
  assert.equal((installHandler.match(/cache:\s*"no-cache"/g) || []).length, 2, "required and optional both revalidate");
});

// BL-124: the invite QR library loads on demand, not at boot, and stays precached for offline.
test("vendor/qrcode.js is not loaded at boot but is an optional precache asset", () => {
  const optionalBlock = sw.slice(sw.indexOf("const OPTIONAL_ASSETS"), sw.indexOf("const ASSETS ="));
  assert.ok(!/<script[^>]+vendor\/qrcode\.js/.test(html), "index.html does not load qrcode.js");
  assert.ok(optionalBlock.includes('"./vendor/qrcode.js"'));
  const sheets = fs.readFileSync(new URL("../src/community/circles-sheets.js", import.meta.url), "utf8");
  assert.match(sheets, /s\.src = "\.\/vendor\/qrcode\.js"/, "circles-sheets.js loads it when a QR is drawn");
});
