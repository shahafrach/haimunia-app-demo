#!/usr/bin/env node
// Q-71 (4): Lighthouse, mobile, on the served club build. Lighthouse cannot route requests, so the club app is
// served in "direct" mode: its config points at the local stack itself (never production; assertLocalOnly first).
// Q-75 (4): Lighthouse drives Playwright's own Chromium through its debugging port (its own Chrome launcher hung on
// the runner with no output), with a hard limit so a hang reports instead of eating the job. Target: 90 or more.
import fs from "node:fs";
import path from "node:path";
import lighthouse from "lighthouse";
import { chromium } from "playwright";
import { ARTIFACTS_DIR, CLUB_DIR, assertLocalOnly } from "./lib/env.mjs";
import { serveApp } from "./lib/server.mjs";

assertLocalOnly();
const PORT = 4175, DEBUG_PORT = 9333, LIMIT_MS = 5 * 60 * 1000;
const served = await serveApp(CLUB_DIR, PORT, { kind: "club", direct: true });
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
const browser = await chromium.launch({ args: [`--remote-debugging-port=${DEBUG_PORT}`], ...(process.env.LAB_CHROMIUM ? { executablePath: process.env.LAB_CHROMIUM } : {}) });
let scores = null, error = null, failing = [];
try {
  const run = lighthouse(served.url, { port: DEBUG_PORT, output: "json", logLevel: "error", formFactor: "mobile", maxWaitForLoad: 45000,
    onlyCategories: ["performance", "accessibility", "best-practices", "seo"] });
  const result = await Promise.race([run, new Promise((_, no) => setTimeout(() => no(new Error(`no result in ${LIMIT_MS / 60000} minutes`)), LIMIT_MS))]);
  const lhr = result.lhr;
  fs.writeFileSync(path.join(ARTIFACTS_DIR, "lighthouse.json"), JSON.stringify(lhr));
  scores = Object.fromEntries(Object.entries(lhr.categories).map(([k, v]) => [k, Math.round((v.score || 0) * 100)]));
  failing = Object.values(lhr.audits).filter((a) => a.score !== null && a.score < 0.9 && a.scoreDisplayMode !== "informative" && a.scoreDisplayMode !== "notApplicable")
    .map((a) => ({ id: a.id, title: a.title, score: a.score, value: a.displayValue || "" })).slice(0, 25);
} catch (e) {
  error = String((e && e.message) || e).slice(0, 400);
}
fs.writeFileSync(path.join(ARTIFACTS_DIR, "lighthouse-summary.json"), JSON.stringify({ url: served.url, scores, failing, error }, null, 2));
console.log("Lighthouse (mobile):", scores ? JSON.stringify(scores) : "did not run: " + error);
for (const a of failing) console.log(`  under 90: ${a.title} ${a.value}`);
await browser.close().catch(() => {});
await served.close();
process.exit(0);
