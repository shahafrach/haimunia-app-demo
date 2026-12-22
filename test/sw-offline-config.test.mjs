// Audit H1 (2026-11): offline, sw.js answered a failed cloud-config.js fetch
// with an empty config, so the Circle tab told a signed-in member to "create a
// Supabase project". The worker now keeps the last good copy in its own cache
// and serves it when the network fails. This boots the real sw.js in a vm with
// a fake ServiceWorkerGlobalScope and drives its fetch handler.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const ORIGIN = "https://box-log.pages.dev";

function boot(fetchImpl) {
  const stores = new Map();
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async put(key, res) { m.set(String(key), res); },
        async match(key) { return m.get(String(key)) || undefined; },
        async addAll() {}, async keys() { return []; }, async delete() { return true; },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(n) { return stores.delete(n); },
    async match() { return undefined; },
  };
  const listeners = {};
  const self = {
    location: new URL(ORIGIN + "/sw.js"),
    addEventListener(type, fn) { listeners[type] = fn; },
    registration: {}, clients: { claim: async () => {} }, skipWaiting: async () => {},
  };
  const ctx = vm.createContext({ self, caches, fetch: fetchImpl, Response, Request, URL, console, setTimeout, clearTimeout, Promise });
  vm.runInContext(source, ctx);
  async function get(path) {
    let responded = null;
    const waits = [];
    listeners.fetch({
      request: { url: ORIGIN + path, mode: "no-cors", method: "GET", headers: new Headers() },
      respondWith(p) { responded = Promise.resolve(p); },
      waitUntil(p) { waits.push(p); },
      preloadResponse: Promise.resolve(undefined),
    });
    assert.ok(responded, "the worker must answer cloud-config.js itself");
    const res = await responded;
    await Promise.all(waits);
    return res;
  }
  return { get };
}

const GOOD = 'window.HAIMUNIA_CONFIG={supabaseUrl:"https://x.supabase.co"};';

test("offline after one good load: the last good cloud-config.js is served, not an empty one", async () => {
  let online = true;
  const sw = boot(async () => {
    if (!online) throw new TypeError("Failed to fetch");
    return new Response(GOOD, { status: 200, headers: { "Content-Type": "application/javascript" } });
  });
  assert.equal(await (await sw.get("/cloud-config.js")).text(), GOOD);
  online = false;
  assert.equal(await (await sw.get("/cloud-config.js")).text(), GOOD);
});

test("offline with nothing cached: still an empty config, so the app boots", async () => {
  const sw = boot(async () => { throw new TypeError("Failed to fetch"); });
  assert.equal(await (await sw.get("/cloud-config.js")).text(), "window.HAIMUNIA_CONFIG={};");
});

test("online, the network answer wins over the cached copy (never served stale)", async () => {
  let body = GOOD;
  const sw = boot(async () => new Response(body, { status: 200 }));
  await sw.get("/cloud-config.js");
  body = 'window.HAIMUNIA_CONFIG={supabaseUrl:"https://y.supabase.co"};';
  assert.equal(await (await sw.get("/cloud-config.js")).text(), body);
});

test("an error page is not cached as the config", async () => {
  let mode = "error";
  const sw = boot(async () => {
    if (mode === "error") return new Response("oops", { status: 500 });
    throw new TypeError("Failed to fetch");
  });
  await sw.get("/cloud-config.js");
  mode = "offline";
  assert.equal(await (await sw.get("/cloud-config.js")).text(), "window.HAIMUNIA_CONFIG={};");
});

test("the config cache survives app updates: activate only deletes haimunia-demo-v* caches", () => {
  assert.match(source, /const CONFIG_CACHE = "haimunia-demo-config";/);
  assert.match(source, /k\.startsWith\("haimunia-demo-v"\) && k !== CACHE/);
});

// BL-134 (audit A-11). The legal pages are precached as ./privacy.html and
// ./terms.html, but Cloudflare Pages redirects those names to /privacy and
// /terms, so the cached copy is a redirected response and the page is also
// asked for by its short name. Offline, both names get the page itself.
test("offline, the privacy page opens by either name, not the app shell", async () => {
  const stores = new Map();
  const PAGE = "<h1>מדיניות פרטיות</h1>";
  const redirectedPage = () => { const r = new Response(PAGE, { status: 200, headers: { "Content-Type": "text/html" } }); Object.defineProperty(r, "redirected", { value: true }); return r; };
  const cacheMap = new Map([[ORIGIN + "/privacy.html", redirectedPage], [ORIGIN + "/index.html", () => new Response("<app>", { status: 200 })]]);
  const caches = {
    async open() {
      return { async match(key) { const k = typeof key === "string" ? new URL(key, ORIGIN + "/").href : key.url; const f = cacheMap.get(k); return f ? f() : undefined; }, async put() {} };
    },
    async keys() { return []; }, async delete() { return true; }, async match() { return undefined; },
  };
  const listeners = {};
  const self = { location: new URL(ORIGIN + "/sw.js"), addEventListener(t, fn) { listeners[t] = fn; }, registration: {}, clients: { claim: async () => {} }, skipWaiting: async () => {} };
  vm.runInContext(source, vm.createContext({ self, caches, fetch: async () => { throw new TypeError("Failed to fetch"); }, Response, Request, URL, console, setTimeout, clearTimeout, Promise }));
  for (const path of ["/privacy", "/privacy.html"]) {
    let responded = null;
    listeners.fetch({ request: { url: ORIGIN + path, mode: "navigate", method: "GET", headers: new Headers() }, respondWith(p) { responded = Promise.resolve(p); }, waitUntil() {}, preloadResponse: Promise.resolve(undefined) });
    const res = await responded;
    assert.equal(res.redirected, false, `${path}: a navigation cannot take a redirected response`);
    assert.equal(await res.text(), PAGE, `${path}: the privacy page, not the app shell`);
  }
});

// Tech P1-3 (lie-fi): navigation and cloud-config.js were network-first with no timeout, so on a
// network that stalls (gym Wi-Fi) the installed app showed a blank screen for as long as it stalled
// (20.7 s measured). Now a network that has not answered within a short wait yields to the cache.
// The timer here fires at once and records its delay, so the test is fast and still checks the wait.
function bootStalled({ network }) {
  const delays = [];
  const fakeTimeout = (fn, ms, ...a) => { delays.push(ms); return setTimeout(fn, 20, ...a); };
  const cacheMap = new Map([[ORIGIN + "/index.html", () => new Response("<cached shell>", { status: 200 })], [ORIGIN + "/cloud-config.js", () => new Response(GOOD, { status: 200 })]]);
  const caches = {
    async open() {
      return { async match(key) { const k = typeof key === "string" ? new URL(key, ORIGIN + "/").href : key.url; const f = cacheMap.get(k); return f ? f() : undefined; }, async put() {} };
    },
    async keys() { return []; }, async delete() { return true; }, async match() { return undefined; },
  };
  const listeners = {};
  const self = { location: new URL(ORIGIN + "/sw.js"), addEventListener(t, fn) { listeners[t] = fn; }, registration: {}, clients: { claim: async () => {} }, skipWaiting: async () => {} };
  vm.runInContext(source, vm.createContext({ self, caches, fetch: network, Response, Request, URL, console, setTimeout: fakeTimeout, clearTimeout() {}, Promise }));
  async function get(path, mode) {
    let responded = null;
    listeners.fetch({ request: { url: ORIGIN + path, mode, method: "GET", headers: new Headers() }, respondWith(p) { responded = Promise.resolve(p); }, waitUntil() {}, preloadResponse: Promise.resolve(undefined) });
    const res = await Promise.race([responded, new Promise((r) => setTimeout(r, 2000, null))]);
    assert.ok(res, `${path}: the worker answered while the network still stalled`);
    return res;
  }
  return { get, delays };
}
const stall = () => new Promise(() => {});

test("lie-fi: a stalled navigation gets the cached shell after a short wait (2 to 3 s)", async () => {
  const sw = bootStalled({ network: stall });
  assert.equal(await (await sw.get("/", "navigate")).text(), "<cached shell>");
  assert.ok(sw.delays.some((ms) => ms >= 2000 && ms <= 3000), `waits ${sw.delays}`);
});

test("lie-fi: a stalled cloud-config.js gets the last good copy", async () => {
  const sw = bootStalled({ network: stall });
  assert.equal(await (await sw.get("/cloud-config.js", "no-cors")).text(), GOOD);
});

test("lie-fi: a network that answers still wins over the cache (navigation stays network-first)", async () => {
  const sw = bootStalled({ network: async () => new Response("<fresh shell>", { status: 200 }) });
  assert.equal(await (await sw.get("/", "navigate")).text(), "<fresh shell>");
});
