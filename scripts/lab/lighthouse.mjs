#!/usr/bin/env node
// Q-71 (4): Lighthouse, mobile, on the served club build. Lighthouse drives its own Chrome and cannot route
// requests, so this serves the club app in "direct" mode: its config points at the local stack itself (never
// production; assertLocalOnly first). Uses the Chromium Playwright installed. Target: 90 or more.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { ARTIFACTS_DIR, CLUB_DIR, LAB_DIR, assertLocalOnly } from "./lib/env.mjs";
import { serveApp } from "./lib/server.mjs";

assertLocalOnly();
const PORT = 4175;
const served = await serveApp(CLUB_DIR, PORT, { kind: "club", direct: true });
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
const out = path.join(ARTIFACTS_DIR, "lighthouse.json");
let scores = null, error = null;
try {
  execFileSync(path.join(LAB_DIR, "node_modules/.bin/lighthouse"), [
    served.url, "--quiet", "--output=json", `--output-path=${out}`, "--form-factor=mobile", "--max-wait-for-load=45000",
    "--only-categories=performance,accessibility,best-practices,seo",
    `--chrome-path=${chromium.executablePath()}`, "--chrome-flags=--headless=new --no-sandbox --disable-gpu",
  ], { stdio: "inherit", timeout: 480000 });
  const lhr = JSON.parse(fs.readFileSync(out, "utf8"));
  scores = Object.fromEntries(Object.entries(lhr.categories).map(([k, v]) => [k, Math.round((v.score || 0) * 100)]));
  const failing = Object.values(lhr.audits).filter((a) => a.score !== null && a.score < 0.9 && a.scoreDisplayMode !== "informative" && a.scoreDisplayMode !== "notApplicable")
    .map((a) => ({ id: a.id, title: a.title, score: a.score, value: a.displayValue || "" })).slice(0, 25);
  fs.writeFileSync(path.join(ARTIFACTS_DIR, "lighthouse-summary.json"), JSON.stringify({ url: served.url, scores, failing }, null, 2));
} catch (e) {
  error = String(e.message || e).slice(0, 400);
  fs.writeFileSync(path.join(ARTIFACTS_DIR, "lighthouse-summary.json"), JSON.stringify({ url: served.url, scores: null, error }, null, 2));
}
await served.close();
console.log("Lighthouse (mobile):", scores ? JSON.stringify(scores) : "did not run: " + error);
