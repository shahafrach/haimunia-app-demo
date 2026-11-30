#!/usr/bin/env node
// Q-71: run every persona on one browser (node run.mjs webkit | chromium), at text 100% and 200%, light and dark.
// Writes artifacts/<browser>/results.json and the screenshots; merge.mjs makes the one report. Exit 0 even when
// personas fail: the report job decides the workflow's colour, after every browser has run.
import fs from "node:fs";
import path from "node:path";
import { chromium, webkit } from "playwright";
import { ARTIFACTS_DIR, CLUB_DIR, CLUB_PORT, OLD_DIR, OLD_PORT, PASSKEYS, assertLocalOnly } from "./lib/env.mjs";
import { serveApp } from "./lib/server.mjs";
import { seed } from "./lib/stack.mjs";
import { Run } from "./lib/run.mjs";
import { DEVICES } from "./lib/device.mjs";
import { PERSONAS } from "./personas.mjs";

const deviceKey = process.argv[2];
if (!DEVICES[deviceKey]) { console.error("usage: node run.mjs webkit|chromium [persona letters]"); process.exit(2); }
const only = (process.argv[3] || "").toUpperCase();
assertLocalOnly();

const outDir = path.join(ARTIFACTS_DIR, deviceKey);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const club = await serveApp(CLUB_DIR, CLUB_PORT, { kind: "club" });
const old = await serveApp(OLD_DIR, OLD_PORT, { kind: "old" });
const S = await seed();
const version = (fs.readFileSync(path.join(CLUB_DIR, "app.js"), "utf8").match(/const APP_VERSION = "([^"]+)"/) || [])[1] || "?";
console.log(`Lab: ${DEVICES[deviceKey].label}. Club app ${version} at ${club.url}, old app at ${old.url}. Local stack only. Passkeys on the stack: ${PASSKEYS ? "on" : "OFF"}.`);

const browser = await (DEVICES[deviceKey].browser === "webkit" ? webkit : chromium).launch();
const COMBOS = [{ text: 100, theme: "light" }, { text: 100, theme: "dark" }, { text: 200, theme: "light" }, { text: 200, theme: "dark" }];
const results = [];
for (const p of PERSONAS) {
  if (only && !only.includes(p.key)) continue;
  const combos = COMBOS.filter((c) => !p.combos || p.combos(c));
  for (const [i, combo] of combos.entries()) {
    const run = new Run({ persona: p.key, title: p.title, device: deviceKey, text: combo.text, theme: combo.theme, outDir });
    console.log(`\n=== ${run.id}: ${p.title}`);
    let expect = {};
    try {
      expect = (await p.fn({ run, browser, deviceKey, combo, club, old, S, uiCheck: i === 0 })) || {};
    } catch (e) {
      run.steps.push({ name: "the run itself", ok: false, error: String(e.message || e).split("\n")[0].slice(0, 400), checks: [], seconds: 0 });
      console.log(`FAIL  [${run.id}] the run stopped: ${String(e.message || e).split("\n")[0]}`);
    }
    for (const c of run.ctxs) { try { await c.ctx.close(); } catch (e) { /* already closed */ } }
    results.push(run.finish(expect));
  }
}
await browser.close();
await club.close();
await old.close();
fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ device: deviceKey, label: DEVICES[deviceKey].label, clubVersion: version, passkeys: PASSKEYS, runs: results }, null, 2));
const failed = results.filter((r) => r.status !== "PASS").length;
console.log(`\n${DEVICES[deviceKey].label}: ${results.length - failed} of ${results.length} runs passed.`);
