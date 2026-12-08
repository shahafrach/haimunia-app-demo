// BL-08 (app standard §1): every dependency is pinned to one exact version, in every package.json the repo has
// (the root's dev tools, scripts/browser-check, scripts/lab, scripts/e2e, and any added later). A range ("^1.2.3",
// "~1.2.3", "1.x", "*", "latest", ">=1") lets a fresh install pick a version no test ran against; the root carried
// three until BL-08. Where a package-lock.json sits beside the package.json, its root entry must declare the same pins
// and lock exactly those versions, so `npm ci` installs what the tests ran. Actions in workflows are pinned by SHA
// (test/workflow-action-pinning.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"];
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SKIP = new Set(["node_modules", ".git", "artifacts", "test-results", "vendor"]);

function packageFiles(dir = root, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) packageFiles(p, out);
    else if (e.name === "package.json") out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(root, p);

test("BL-08: every dependency in every package.json is an exact version", () => {
  const files = packageFiles();
  for (const must of ["package.json", "scripts/browser-check/package.json", "scripts/lab/package.json", "scripts/e2e/package.json"]) {
    assert.ok(files.map(rel).includes(must), `${must} is found and checked`);
  }
  const ranges = [];
  for (const f of files) {
    const pkg = JSON.parse(readFileSync(f, "utf8"));
    for (const s of SECTIONS) for (const [name, v] of Object.entries(pkg[s] || {})) if (!EXACT.test(v)) ranges.push(`${rel(f)} ${s}.${name}: "${v}"`);
  }
  assert.deepEqual(ranges, [], "pin these to one version:\n" + ranges.join("\n"));
});

test("BL-08: each lockfile declares the same pins and locks exactly those versions", () => {
  const drift = [];
  let locks = 0;
  for (const f of packageFiles()) {
    const lockPath = path.join(path.dirname(f), "package-lock.json");
    if (!existsSync(lockPath)) continue;
    locks++;
    const pkg = JSON.parse(readFileSync(f, "utf8"));
    const lock = JSON.parse(readFileSync(lockPath, "utf8"));
    const top = (lock.packages && lock.packages[""]) || {};
    for (const s of SECTIONS) {
      for (const [name, v] of Object.entries(pkg[s] || {})) {
        if ((top[s] || {})[name] !== v) drift.push(`${rel(lockPath)}: ${s}.${name} is "${(top[s] || {})[name]}", package.json says "${v}"`);
        const locked = lock.packages[`node_modules/${name}`];
        if (!locked || locked.version !== v) drift.push(`${rel(lockPath)}: ${name} locked at ${locked && locked.version}, pinned ${v}`);
      }
    }
  }
  assert.ok(locks >= 3, `checked ${locks} lockfiles`);
  assert.deepEqual(drift, [], "run npm install in that folder:\n" + drift.join("\n"));
});

test("BL-08: the guard refuses every range shape and accepts exact versions", () => {
  for (const bad of ["^2.118.0", "~6.2.6", "1.x", "*", "latest", ">=1.0.0", "1.2", "1.2.3 - 2.0.0", "1.2.3 || 2.0.0", "npm:jsdom@31.0.1", "git+https://x/y.git"]) assert.equal(EXACT.test(bad), false, bad);
  for (const good of ["2.118.0", "10.16.0", "1.0.0-rc.1"]) assert.equal(EXACT.test(good), true, good);
});
