// Q-78: the lab's Lighthouse rule (scripts/lab/lib/verdict.mjs), and merge.mjs applying it to the summary and the exit
// code. Until Q-76: performance under 90 warns, under 80 fails; the other categories fail under 90; no result fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lighthouseVerdict, PERF_FAIL_BELOW, TARGET, scoreClass } from "../scripts/lab/lib/verdict.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const all = (perf, other = 100) => ({ scores: { performance: perf, accessibility: other, "best-practices": other, seo: other } });

test("the thresholds: target 90, performance fails only under 80 until Q-76", () => {
  assert.equal(TARGET, 90);
  assert.equal(PERF_FAIL_BELOW, 80);
});

test("performance: 90+ is clean, 80-89 warns, under 80 fails", () => {
  assert.deepEqual(lighthouseVerdict(all(93)), { fail: [], warn: [] });
  assert.deepEqual(lighthouseVerdict(all(90)), { fail: [], warn: [] });
  for (const p of [89, 87, 80]) {
    const v = lighthouseVerdict(all(p));
    assert.equal(v.fail.length, 0, `${p} does not fail`);
    assert.equal(v.warn.length, 1, `${p} warns`);
    assert.match(v.warn[0], new RegExp(`performance ${p}`));
  }
  for (const p of [79, 50]) {
    const v = lighthouseVerdict(all(p));
    assert.equal(v.fail.length, 1, `${p} fails`);
    assert.equal(v.warn.length, 0);
    assert.match(v.fail[0], /regression/);
  }
});

test("accessibility, best practices and SEO still fail under 90", () => {
  for (const k of ["accessibility", "best-practices", "seo"]) {
    const lh = all(95);
    lh.scores[k] = 89;
    const v = lighthouseVerdict(lh);
    assert.equal(v.fail.length, 1, k);
    assert.match(v.fail[0], new RegExp(`${k} 89`));
  }
  assert.deepEqual(lighthouseVerdict(all(95, 90)), { fail: [], warn: [] });
});

test("the report's score cell follows the verdict, not a literal 90", () => {
  assert.equal(scoreClass("performance", 93), "ok");
  assert.equal(scoreClass("performance", 87), "warn");
  assert.equal(scoreClass("performance", 79), "bad");
  assert.equal(scoreClass("seo", 89), "bad");
  assert.equal(scoreClass("accessibility", 100), "ok");
});

test("no result fails", () => {
  assert.equal(lighthouseVerdict(null).fail.length, 1);
  assert.match(lighthouseVerdict({ scores: null, error: "timeout" }).fail[0], /did not run: timeout/);
});

// merge.mjs end to end on fixtures: one passing run, and Lighthouse at 87 / 79 / with SEO 85.
function merge(lh) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-verdict-"));
  fs.mkdirSync(path.join(dir, "chromium"));
  fs.writeFileSync(path.join(dir, "chromium", "results.json"), JSON.stringify({ label: "x", runs: [{ id: "A-chromium-100-light", persona: "A", title: "t", device: "chromium", status: "PASS", steps: [], screens: [] }] }));
  fs.writeFileSync(path.join(dir, "lighthouse-summary.json"), JSON.stringify({ runs: [lh.scores], median: lh.scores, failing: [], ...lh }));
  let code = 0, out = "";
  try { out = execFileSync(process.execPath, [path.join(root, "scripts/lab/merge.mjs")], { env: { ...process.env, LAB_ARTIFACTS: dir }, encoding: "utf8" }); }
  catch (e) { code = e.status; out = String(e.stdout || ""); }
  fs.rmSync(dir, { recursive: true, force: true });
  // merge.mjs prints the job summary it writes, so the printed text is the summary.
  return { code, out, md: out };
}

test("merge.mjs: performance 87 is a warning, the lab passes and says so", () => {
  const r = merge(all(87));
  assert.equal(r.code, 0);
  assert.match(r.md, /# Haimunia lab: passed/);
  assert.match(r.md, /## Warnings \(not failures\)[\s\S]*performance 87/);
  assert.match(r.out, /::warning title=Lighthouse::performance 87/);
});

test("merge.mjs: performance 79 fails the lab", () => {
  const r = merge(all(79));
  assert.equal(r.code, 1);
  assert.match(r.md, /# Haimunia lab: FAILED[\s\S]*\*\*Lighthouse \(mobile\)\*\*[\s\S]*performance 79/);
});

test("merge.mjs: SEO 85 fails the lab even with performance fine", () => {
  const r = merge({ scores: { performance: 95, accessibility: 100, "best-practices": 100, seo: 85 } });
  assert.equal(r.code, 1);
  assert.match(r.md, /seo 85/);
});
