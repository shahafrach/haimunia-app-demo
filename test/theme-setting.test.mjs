// The theme and transparency setting (one brand since BL-90, no palette): src/theme.js (the logic the app
// runs with) and theme-init.js (the tiny script that stamps the same choice
// before first paint). They must agree on keys, values and defaults.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { JSDOM } from "jsdom";
import { createRequire } from "node:module";

const root = new URL("../", import.meta.url);
const themeSrc = fs.readFileSync(new URL("src/theme.js", root), "utf8");
const initSrc = fs.readFileSync(new URL("theme-init.js", root), "utf8");

function page(stored = {}, { matches = false, supports = true } = {}) {
  const dom = new JSDOM("<!doctype html><html><head><meta name=\"theme-color\" content=\"x\" media=\"(prefers-color-scheme: light)\"><meta name=\"theme-color\" content=\"y\" media=\"(prefers-color-scheme: dark)\"></head><body></body></html>", { url: "https://example.test/", runScripts: "outside-only" });
  const w = dom.window;
  for (const [k, v] of Object.entries(stored)) w.localStorage.setItem("haimunia-demo:" + k, v);
  w.matchMedia = (q) => ({ matches: /prefers-color-scheme: dark/.test(q) ? matches : /reduced-transparency/.test(q) ? !!matches : false, addEventListener() {} });
  w.CSS = { supports: () => supports };
  return w;
}
const load = (w) => { w.eval(themeSrc); return w.BoxLogTheme; };

test("one brand: no palettes, and the three theme choices", () => {
  const T = load(page());
  assert.equal(T.PALETTES, undefined, "the palettes retired in BL-90");
  assert.deepEqual(T.THEMES.map((t) => t.id), ["light", "dark", "auto"]);
});

test("defaults: the theme follows the system, transparency off", () => {
  const T = load(page());
  assert.deepEqual({ ...T.DEFAULTS }, { theme: "auto", transparency: "off", style: "sky" });
  assert.deepEqual(T.read(page().localStorage), { theme: "auto", transparency: "off", style: "sky" });
});

test("normalizers reject anything outside the allowed values", () => {
  const T = load(page());
  assert.equal(T.normalizeTheme("dark"), "dark");
  assert.equal(T.normalizeTheme("sepia"), "auto");
  assert.equal(T.normalizeTheme("auto"), "auto");
  assert.equal(T.normalizeTransparency("on"), "on");
  assert.equal(T.normalizeTransparency("maybe"), "off");
});

test("write then read round-trips, and a bad stored value reads back as the default", () => {
  const w = page();
  const T = load(w);
  T.write("theme", "dark", w.localStorage);
  T.write("transparency", "on", w.localStorage);
  T.write("style", "poster", w.localStorage);
  assert.deepEqual(T.read(w.localStorage), { theme: "dark", transparency: "on", style: "poster" });
  w.localStorage.setItem("haimunia-demo:theme", "<script>");
  assert.equal(T.read(w.localStorage).theme, "auto");
  w.localStorage.setItem("haimunia-demo:style", "neon");
  assert.equal(T.read(w.localStorage).style, "sky", "an unknown style reads back as the default");
});

test("storage that throws never breaks the setting", () => {
  const T = load(page());
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.deepEqual(T.read(broken), { theme: "auto", transparency: "off", style: "sky" });
  assert.doesNotThrow(() => T.write("theme", "dark", broken));
  assert.deepEqual(T.read(null), { theme: "auto", transparency: "off", style: "sky" });
});

test("apply stamps data-transparency always, data-theme only when forced, and takes off a retired palette", () => {
  const w = page({ palette: "slate" });
  const T = load(w);
  const r = w.document.documentElement;
  r.setAttribute("data-palette", "slate");
  T.apply(w.document, { theme: "light", transparency: "on" });
  assert.equal(r.hasAttribute("data-palette"), false, "the retired palette attribute is taken off");
  assert.equal(w.localStorage.getItem("haimunia-demo:palette"), null, "and its stored choice is cleared");
  assert.equal(r.getAttribute("data-theme"), "light");
  assert.equal(r.getAttribute("data-transparency"), "on");
  T.apply(w.document, { theme: "auto", transparency: "off" });
  assert.equal(r.hasAttribute("data-theme"), false);
  assert.equal(r.getAttribute("data-transparency"), "off");
});

test("resolveTheme: forced themes win; auto asks the system; no light-dark() means light only", () => {
  const dark = load(page({}, { matches: true }));
  assert.equal(dark.resolveTheme("auto"), "dark");
  assert.equal(dark.resolveTheme("light"), "light");
  const light = load(page({}, { matches: false }));
  assert.equal(light.resolveTheme("auto"), "light");
  assert.equal(light.resolveTheme("dark"), "dark");
  const old = load(page({}, { matches: true, supports: false }));
  assert.equal(old.darkSupported(), false);
  assert.equal(old.resolveTheme("dark"), "light", "a browser without light-dark() has only the light theme");
  assert.equal(old.resolveTheme("auto"), "light");
});

test("reduced transparency and missing blur support are both reported", () => {
  assert.equal(load(page({}, { matches: true })).reducedTransparency(), true);
  assert.equal(load(page({}, { matches: false })).reducedTransparency(), false);
  assert.equal(load(page({}, { supports: false })).blurSupported(), false);
  assert.equal(load(page({}, { supports: true })).blurSupported(), true);
});

// ---- theme-init.js: the same choice, stamped before first paint ----------------
function boot(stored) {
  const w = page(stored);
  w.eval(initSrc);
  return w.document.documentElement;
}

test("theme-init.js: nothing stored means the system theme, transparency off, no palette", () => {
  const r = boot({});
  assert.equal(r.hasAttribute("data-palette"), false);
  assert.equal(r.hasAttribute("data-theme"), false, "no attribute: the system decides");
  assert.equal(r.getAttribute("data-transparency"), "off");
});

test("theme-init.js stamps the stored choice, and ignores values src/theme.js would reject", () => {
  const r = boot({ palette: "sand", theme: "dark", transparency: "on", textScale: "large" });
  assert.equal(r.hasAttribute("data-palette"), false, "an old stored palette is ignored");
  assert.equal(r.getAttribute("data-theme"), "dark");
  assert.equal(r.getAttribute("data-transparency"), "on");
  assert.equal(r.getAttribute("data-text-scale"), "large");
  const bad = boot({ theme: "sepia", transparency: "yes" });
  assert.equal(bad.hasAttribute("data-theme"), false, "a bad value falls back to the system");
  assert.equal(bad.getAttribute("data-transparency"), "off");
  assert.equal(boot({ theme: "auto" }).hasAttribute("data-theme"), false, "the stored word for the system leaves the attribute off");
});

// ---- BL-132: the style (sky, poster, calm) and the sky's phase ------------------------------------
test("three styles, sky by default, each with its Hebrew name", () => {
  const T = load(page());
  assert.deepEqual(T.STYLES.map((t) => [t.id, t.name]), [["sky", "שמיים חיים"], ["poster", "פוסטר"], ["calm", "רגוע"]]);
  assert.equal(T.normalizeStyle("calm"), "calm");
  assert.equal(T.normalizeStyle("<b>"), "sky");
});

test("apply stamps data-style and data-phase with the rest", () => {
  const w = page();
  const T = load(w);
  assert.deepEqual(T.apply(w.document, { theme: "dark", transparency: "off", style: "poster" }), { theme: "dark", transparency: "off", style: "poster" });
  const r = w.document.documentElement;
  assert.equal(r.getAttribute("data-style"), "poster");
  assert.equal(r.getAttribute("data-phase"), T.phaseFor(new Date().getHours()));
  T.apply(w.document, { theme: "auto", transparency: "off", style: "nope" });
  assert.equal(r.getAttribute("data-style"), "sky");
});

test("the sky's phase follows the clock: morning, noon, evening, night", () => {
  const T = load(page());
  const at = (h) => T.phaseFor(h);
  assert.deepEqual([0, 4, 5, 10, 11, 15, 16, 18, 19, 23].map(at), ["night", "night", "morning", "morning", "noon", "noon", "evening", "evening", "night", "night"]);
});

test("theme-init.js stamps the stored style before first paint, sky when none or unknown, and the same phase as src/theme.js", () => {
  const T = load(page());
  assert.equal(boot({}).getAttribute("data-style"), "sky");
  assert.equal(boot({ style: "poster" }).getAttribute("data-style"), "poster");
  assert.equal(boot({ style: "calm" }).getAttribute("data-style"), "calm");
  assert.equal(boot({ style: "neon" }).getAttribute("data-style"), "sky");
  assert.equal(boot({}).getAttribute("data-phase"), T.phaseFor(new Date().getHours()));
  // The cut points are written once in each file; the hours must be the same.
  const cuts = (src) => [...src.matchAll(/h >= (\d+) && h < (\d+)/g)].map((m) => m[1] + "-" + m[2]).join();
  assert.equal(cuts(initSrc), cuts(themeSrc));
  assert.ok(cuts(initSrc).length > 0);
});

test("theme-init.js and src/theme.js agree on the storage keys", () => {
  const T = load(page());
  for (const key of Object.values(T.KEYS)) assert.ok(initSrc.includes(key), `theme-init.js must read ${key}`);
  assert.ok(!/palette/.test(initSrc.replace(/\/\/.*$/gm, "")), "theme-init.js has no palette code");
});

test("the choice never leaves the device: no theme key is written to the cloud or analytics", () => {
  for (const f of ["cloud.js", "src/analytics.js", "src/outbox.js"]) {
    const src = fs.readFileSync(new URL(f, root), "utf8");
    assert.ok(!/haimunia-demo:(palette|theme|transparency|style)/.test(src), `${f} must not touch the appearance keys`);
  }
});

test("theme-init.js carries no color of its own", () => {
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(initSrc));
  void createRequire;
});
