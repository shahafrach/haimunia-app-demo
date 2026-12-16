#!/usr/bin/env node
// Q-71: run every persona on one browser (node run.mjs webkit | chromium), at text 100% and 200%, light and dark.
// BL-40: the BOX-LOG personas (K to S, personas-boxlog.mjs) run beside the club's (A to J) against the same stack.
// Which to run: letters ("AH"), "club", "boxlog", or several joined by commas ("boxlog,A"). None: all of them.
// Writes artifacts/<browser>/results.json and the screenshots; merge.mjs makes the one report. Exit 0 even when
// personas fail: the report job decides the workflow's colour, after every browser has run.
import fs from "node:fs";
import path from "node:path";
import { chromium, webkit } from "playwright";
import { ARTIFACTS_DIR, BOXLOG_DIR, BOXLOG_PORT, CHROMIUM_PATH, CLUB_DIR, CLUB_PORT, OLD_DIR, OLD_PORT, PASSKEYS, assertLocalOnly } from "./lib/env.mjs";
import { serveApp } from "./lib/server.mjs";
import { seed } from "./lib/stack.mjs";
import { Run } from "./lib/run.mjs";
import { DEVICES, SHOT_STYLE_REFUSAL } from "./lib/device.mjs";
import { PERSONAS as CLUB_PERSONAS } from "./personas.mjs";
import { PERSONAS as BOXLOG_PERSONAS } from "./personas-boxlog.mjs";
import { selectPersonas } from "./lib/select.mjs";

const deviceKey = process.argv[2];
if (!DEVICES[deviceKey]) { console.error("usage: node run.mjs webkit|chromium [persona letters | club | boxlog, comma-separated]"); process.exit(2); }
const ALL = [...CLUB_PERSONAS.map((p) => ({ app: "club", ...p })), ...BOXLOG_PERSONAS.map((p) => ({ ...p, app: "boxlog" }))];
const chosen = selectPersonas(ALL, process.argv[3] || "");
const needClub = chosen.some((p) => p.app === "club");
const needBoxlog = chosen.some((p) => p.app === "boxlog");
assertLocalOnly([...(needClub ? ["club", "old"] : []), ...(needBoxlog ? ["boxlog"] : [])]);

// lab.yml runs the club and BOX-LOG as separate jobs (LAB_OUT=webkit-boxlog...), each with its own folder.
const outDir = path.join(ARTIFACTS_DIR, process.env.LAB_OUT || deviceKey);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const club = needClub ? await serveApp(CLUB_DIR, CLUB_PORT, { kind: "club" }) : null;
const old = needClub ? await serveApp(OLD_DIR, OLD_PORT, { kind: "old" }) : null;
const boxlog = needBoxlog ? await serveApp(BOXLOG_DIR, BOXLOG_PORT, { kind: "boxlog" }) : null;
const S = needClub ? await seed() : null;
const versionOf = (dir) => (fs.readFileSync(path.join(dir, "app.js"), "utf8").match(/const APP_VERSION = "([^"]+)"/) || [])[1] || "?";
const version = needClub ? versionOf(CLUB_DIR) : null;
const boxlogVersion = needBoxlog ? versionOf(BOXLOG_DIR) : null;
console.log(`Lab: ${DEVICES[deviceKey].label}.${club ? ` Club app ${version} at ${club.url}, old app at ${old.url}.` : ""}${boxlog ? ` BOX-LOG ${boxlogVersion} at ${boxlog.url}.` : ""} Local stack only. Passkeys on the stack: ${PASSKEYS ? "on" : "OFF"}.`);

const launchOpts = DEVICES[deviceKey].browser === "chromium" && CHROMIUM_PATH ? { executablePath: CHROMIUM_PATH } : {};
const browser = await (DEVICES[deviceKey].browser === "webkit" ? webkit : chromium).launch(launchOpts);
// Probe (WebKit): a page with the app's strict style-src and no app code at all, screenshotted the way
// run.screen does. The refusals it logs are Playwright's own screenshot <style>; device.mjs discounts them.
if (DEVICES[deviceKey].browser === "webkit") {
  // Port 4199 is served by the route only (port 9, tried first, is on WebKit's blocked-port list). The probe is a
  // note: it never fails the lab.
  const pctx = await browser.newContext();
  try {
    const ppage = await pctx.newPage();
    const seen = [];
    ppage.on("console", (m) => { if (m.type() === "error") seen.push(m.text()); });
    await ppage.route("http://localhost:4199/probe", (r) => r.fulfill({ contentType: "text/html", body: `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'"></head><body><p>probe</p><input></body></html>` }));
    await ppage.goto("http://localhost:4199/probe", { timeout: 15000 });
    const before = seen.length;
    await ppage.screenshot({ animations: "disabled", caret: "hide" });
    await ppage.waitForTimeout(1500);
    const refused = seen.slice(before).filter((t) => SHOT_STYLE_REFUSAL.test(t)).length;
    console.log(`NOTE probe: a screenshot of a page with no app code logged ${refused} style refusal(s) (${seen.length - before} console errors in all); before it: ${before}.`);
  } catch (e) {
    console.log(`NOTE probe: could not run (${String((e && e.message) || e).split("\n")[0].slice(0, 160)}).`);
  }
  await pctx.close();
}
const COMBOS = [{ text: 100, theme: "light" }, { text: 100, theme: "dark" }, { text: 200, theme: "light" }, { text: 200, theme: "dark" }];
const results = [];
for (const p of chosen) {
  // LAB_COMBO=100-light (a working session's shortcut): one text size and theme only. lab.yml never sets it.
  const combos = COMBOS.filter((c) => !p.combos || p.combos(c)).filter((c) => !process.env.LAB_COMBO || process.env.LAB_COMBO === `${c.text}-${c.theme}`);
  for (const [i, combo] of combos.entries()) {
    const run = new Run({ persona: p.key, title: p.title, device: deviceKey, text: combo.text, theme: combo.theme, outDir, app: p.app });
    console.log(`\n=== ${run.id}: ${p.title}`);
    let expect = {};
    try {
      expect = (await p.fn({ run, browser, deviceKey, combo, club, old, boxlog, S, uiCheck: i === 0 })) || {};
    } catch (e) {
      run.steps.push({ name: "the run itself", ok: false, error: String(e.message || e).split("\n")[0].slice(0, 400), checks: [], seconds: 0 });
      console.log(`FAIL  [${run.id}] the run stopped: ${String(e.message || e).split("\n")[0]}`);
    }
    for (const c of run.ctxs) { try { await c.ctx.close(); } catch (e) { /* already closed */ } }
    results.push(run.finish(expect));
  }
}
await browser.close();
for (const srv of [club, old, boxlog]) if (srv) await srv.close();
fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ device: deviceKey, label: DEVICES[deviceKey].label, clubVersion: version, boxlogVersion, passkeys: PASSKEYS, runs: results }, null, 2));
const by = (st) => results.filter((r) => r.status === st).length;
console.log(`\n${DEVICES[deviceKey].label}: ${results.length} runs: ${by("PASS")} passed, ${by("FAIL")} failed, ${by("OPEN")} open (a queue row owns every failure), ${by("SKIP")} skipped (needs an unmerged row).`);
