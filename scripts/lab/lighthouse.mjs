#!/usr/bin/env node
// Q-71 (4): Lighthouse, mobile, on the served club build. Lighthouse cannot route requests, so the club app is
// served in "direct" mode: its config points at the local stack itself (never production; assertLocalOnly first).
// Q-75 (4): Lighthouse drives Playwright's own Chromium through its debugging port (its own Chrome launcher hung on
// the runner with no output), with a hard limit so a hang reports instead of eating the job. Target: 90 or more.
// Best of 3 (owner, 2026-11-30): a shared runner's performance score moved 83-94 with no app change, so Lighthouse
// runs 3 times and the best run is judged. The median of the 3 is reported beside it, so a slow trend still shows.
// What a score means (fail, warn) is lib/verdict.mjs: 90 for every category; until Q-76, performance 80-89 warns
// and only under 80 fails (Q-78).
import fs from "node:fs";
import path from "node:path";
import lighthouse from "lighthouse";
import { chromium } from "playwright";
import { ARTIFACTS_DIR, CLUB_DIR, assertLocalOnly } from "./lib/env.mjs";
import { serveApp } from "./lib/server.mjs";

assertLocalOnly(["club", "old"]); // BL-40: Lighthouse judges the club build only; the club job has no BOX-LOG checkout.
const PORT = 4175, DEBUG_PORT = 9333, LIMIT_MS = 5 * 60 * 1000;
const served = await serveApp(CLUB_DIR, PORT, { kind: "club", direct: true });
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
const browser = await chromium.launch({ args: [`--remote-debugging-port=${DEBUG_PORT}`], ...(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {}) });
const RUNS = 3;
let scores = null, median = null, error = null, failing = [];
const runs = [];
const one = async () => {
  const run = lighthouse(served.url, { port: DEBUG_PORT, output: "json", logLevel: "error", formFactor: "mobile", maxWaitForLoad: 45000,
    onlyCategories: ["performance", "accessibility", "best-practices", "seo"] });
  const result = await Promise.race([run, new Promise((_, no) => setTimeout(() => no(new Error(`no result in ${LIMIT_MS / 60000} minutes`)), LIMIT_MS))]);
  return result.lhr;
};
for (let i = 0; i < RUNS; i++) {
  try {
    const lhr = await one();
    runs.push({ lhr, scores: Object.fromEntries(Object.entries(lhr.categories).map(([k, v]) => [k, Math.round((v.score || 0) * 100)])) });
    console.log(`Lighthouse run ${i + 1}/${RUNS}:`, JSON.stringify(runs[runs.length - 1].scores));
  } catch (e) {
    error = String((e && e.message) || e).slice(0, 400);
    console.log(`Lighthouse run ${i + 1}/${RUNS} did not finish: ${error}`);
  }
}
if (runs.length) {
  error = null;
  const best = runs.reduce((a, b) => (b.scores.performance > a.scores.performance ? b : a));
  fs.writeFileSync(path.join(ARTIFACTS_DIR, "lighthouse.json"), JSON.stringify(best.lhr));
  // Every category's best and median across the runs; the audits listed are the best performance run's.
  const cats = Object.keys(best.scores);
  const med = (xs) => { const v = [...xs].sort((a, b) => a - b); return v[Math.floor((v.length - 1) / 2)]; };
  scores = Object.fromEntries(cats.map((k) => [k, Math.max(...runs.map((r) => r.scores[k]))]));
  median = Object.fromEntries(cats.map((k) => [k, med(runs.map((r) => r.scores[k]))]));
  failing = Object.values(best.lhr.audits).filter((a) => a.score !== null && a.score < 0.9 && a.scoreDisplayMode !== "informative" && a.scoreDisplayMode !== "notApplicable")
    .map((a) => ({ id: a.id, title: a.title, score: a.score, value: a.displayValue || "" })).slice(0, 25);
}
fs.writeFileSync(path.join(ARTIFACTS_DIR, "lighthouse-summary.json"), JSON.stringify({ url: served.url, runs: runs.map((r) => r.scores), scores, median, failing, error }, null, 2));
console.log(`Lighthouse (mobile), best of ${runs.length}:`, scores ? JSON.stringify(scores) + " median " + JSON.stringify(median) : "did not run: " + error);
for (const a of failing) console.log(`  under 90: ${a.title} ${a.value}`);
await browser.close().catch(() => {});
await served.close();
process.exit(0);
