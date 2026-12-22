#!/usr/bin/env node
// BL-143: the service worker serves the whole app offline, in a real Chromium with the real sw.js.
//
// After one online visit (the worker installed and in control), the context goes offline and:
//   1. every file sw.js precaches (each screen's script, every font, icon and illustration, the
//      manifest, the legal pages and their stylesheet) answers from the cache;
//   2. a cold start (a new tab, as an app opened in airplane mode) opens to Home with the local
//      log and the "אין חיבור" pill, and so does a shortcut URL (?tab=add);
//   3. every tab of the app renders, with no page error;
//   4. privacy.html and terms.html open, styled, with their fonts;
//   5. lie-fi (tech P1-3): online, but every request stalls 20 s. A cold start still shows the app
//      within a few seconds, from the cached shell (it took 20.7 s with no timeout).
// The backend is the in-page mock (lib/mockCloud.mjs) with no member signed in; nothing reaches a
// real project.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import path from "node:path";
import { startStaticServer } from "./lib/server.mjs";
import { projectRoot } from "./lib/target.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";
import { dismissWelcomeModal } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}
// The precache list, as sw.js declares it.
const swSrc = readFileSync(path.join(projectRoot, "sw.js"), "utf8");
const listOf = (name) => [...(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(swSrc) || ["", ""])[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const ASSETS = [...listOf("REQUIRED_ASSETS"), ...listOf("OPTIONAL_ASSETS")];
check("sw.js lists its precache files", ASSETS.length > 40, String(ASSETS.length));
for (const kind of [/\.woff2$/, /assets\/ill\/.+\.svg$/, /icon-.+\.png$/, /privacy\.html$/, /terms\.html$/, /legal\.css$/, /src\/offline\.js$/]) {
  check(`the precache list holds ${kind.source}`, ASSETS.some((a) => kind.test(a)));
}

let stallMs = 0;
const { url, close } = await startStaticServer(projectRoot, { delay: () => stallMs });
console.log(`Target: ${url} (local static server, real service worker, mocked backend)`);
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await installMockCloud(page);
  await page.goto(url, { waitUntil: "load" });
  await dismissWelcomeModal(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller.state === "activated", null, { timeout: 30000 });
  // The install precaches; wait until the cache holds the whole list.
  await page.waitForFunction(async (n) => { const k = (await caches.keys()).find((x) => x.startsWith("haimunia-demo-v")); return !!k && (await (await caches.open(k)).keys()).length >= n; }, ASSETS.length, { timeout: 30000 });
  await page.evaluate(async () => {
    await window.dbPut({ id: "sw-set", ts: Date.now(), updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: 77.5, reps: 5, sets: 1, date: window.localISODate(new Date()), isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "" });
    await window.reloadFromDb();
  });

  await ctx.setOffline(true);
  // 1. Every precached file, from the cache.
  const misses = await page.evaluate(async (list) => {
    const out = [];
    for (const a of list) {
      try { const r = await fetch(a); if (!r.ok) out.push(a + " " + r.status); else await r.arrayBuffer(); } catch (e) { out.push(a + " " + e.message); }
    }
    return out;
  }, ASSETS);
  check(`offline: all ${ASSETS.length} precached files answer from the cache`, misses.length === 0, misses.join(", "));

  // 2. A cold start in airplane mode.
  for (const path of ["", "?tab=add"]) {
    const cold = await ctx.newPage();
    cold.on("pageerror", (e) => pageErrors.push(e.message));
    await installMockCloud(cold);
    await cold.goto(url + path, { waitUntil: "load" });
    const ok = await cold.waitForSelector("#app", { state: "visible", timeout: 15000 }).then(() => true, () => false);
    check(`offline cold start${path ? " (" + path + ")" : ""}: the app opens`, ok);
    await dismissWelcomeModal(cold).catch(() => {});
    await cold.waitForTimeout(600);
    const st = await cold.evaluate(() => ({ tab: typeof tab !== "undefined" ? tab : "", n: typeof entries !== "undefined" ? entries.length : -1 })); // eslint-disable-line no-undef
    if (!path) check("offline cold start: Home, with the local log", st.tab === "home" && st.n >= 1 && /77\.5/.test(await cold.locator("#content").innerText()), JSON.stringify(st));
    else check("offline cold start (?tab=add): the shortcut opens, with the local log", st.n >= 1, JSON.stringify(st));
    await cold.waitForFunction(() => { const el = document.getElementById("netPill"); return el && !el.hidden; }, null, { timeout: 6000 }).catch(() => {});
    check(`offline cold start${path ? " (" + path + ")" : ""}: the pill says אין חיבור`, /אין חיבור/.test(await cold.evaluate(() => (document.getElementById("netPill") || {}).textContent || "")));
    const fonts = await cold.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family); });
    check(`offline cold start${path ? " (" + path + ")" : ""}: the app's fonts load`, fonts.some((f) => /Rubik|Assistant/.test(f)), fonts.join(","));
    if (!path) {
      // 3. Every tab renders.
      const tabs = await cold.evaluate(() => (typeof VALID_TABS !== "undefined" ? VALID_TABS : [])); // eslint-disable-line no-undef
      const empty = [];
      for (const t of tabs) {
        await cold.evaluate((x) => window.switchAppTab(x), t);
        await cold.waitForTimeout(250);
        const txt = (await cold.locator("#content").innerText()).trim();
        if (txt.length < 10) empty.push(t);
      }
      check(`offline: every tab renders (${tabs.join(", ")})`, tabs.length >= 6 && empty.length === 0, empty.join(","));
      // Illustrations: the module and its drawings load from the cache.
      const ill = await cold.evaluate(async () => { try { const r = await fetch("./assets/ill/barbell.svg"); return r.ok && /<svg/.test(await r.text()); } catch (e) { return false; } });
      check("offline: an illustration loads", ill);
    }
    await cold.close();
  }

  // 4. The legal pages.
  for (const pg of ["privacy.html", "terms.html"]) {
    const legal = await ctx.newPage();
    const resp = await legal.goto(url + pg, { waitUntil: "load" }).catch((e) => ({ status: () => 0, err: e.message }));
    const st = await legal.evaluate(() => ({ text: document.body.innerText.length, styled: [...document.styleSheets].some((s) => /legal\.css/.test(s.href || "")) })).catch(() => ({ text: 0, styled: false }));
    check(`offline: ${pg} opens, styled`, resp && resp.status() === 200 && st.text > 200 && st.styled, JSON.stringify(st));
    await legal.close();
  }
  check("offline: no page error anywhere", pageErrors.length === 0, pageErrors.join(" | "));
  await ctx.setOffline(false);

  // 5. Lie-fi: online, every request to the origin stalls 20 s.
  stallMs = 20000;
  const slow = await ctx.newPage();
  await installMockCloud(slow);
  const t0 = Date.now();
  slow.goto(url, { waitUntil: "commit", timeout: 60000 }).catch(() => {});
  const shown = await slow.waitForSelector("#app", { state: "visible", timeout: 30000 }).then(() => true, () => false);
  const ms = Date.now() - t0;
  console.log(`lie-fi cold start: #app visible after ${ms} ms`);
  check("lie-fi: the app opens from the cached shell within 6 s, not after the 20 s stall", shown && ms < 6000, `${ms} ms`);
  await dismissWelcomeModal(slow).catch(() => {});
  check("lie-fi: Home shows the local log", /77\.5/.test(await slow.locator("#content").innerText().catch(() => "")));
  stallMs = 0;
  await slow.close();
  await ctx.close();
} catch (e) {
  check("scenario ran", false, e && e.message);
} finally {
  await browser.close();
  await close();
}
console.log(failed ? "\noffline-sw: FAILED" : "\noffline-sw: all checks passed");
process.exit(failed ? 1 : 0);
