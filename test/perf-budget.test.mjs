// BL-32: the performance budget (standard §4). test/budget.json holds a byte limit for
// every file a cold start loads (read from index.html and tokens.css, so a new one
// cannot slip past), for the largest file loaded later, and for the first-load total.
// Sizes are raw bytes on disk, as committed: no build step, no minifier.
//
// The rules the file carries:
//  - a first-load file's limit never rises. A file that grows must be cut back, or the
//    bytes come out of another file first.
//  - the total rises only with a new entry in totalHistory that gives the new total,
//    the reason, and the owner's yes.
//  - the one exception: a vendored file (vendor/*) cannot be cut back, so its limit may
//    rise to the new upstream size with a vendorRaises entry giving the reason.
// When origin/main is reachable (local runs, a full clone), the last test holds those
// two rules against main's budget.json; a shallow CI clone skips that part and says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const budget = JSON.parse(fs.readFileSync(path.join(root, "test/budget.json"), "utf8"));
const size = (f) => fs.statSync(path.join(root, f)).size;
const rel = (u) => u.replace(/^\.\//, "");

function firstLoadFiles() {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const files = ["index.html"];
  for (const m of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)) files.push(rel(m[1]));
  for (const m of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) files.push(rel(m[1]));
  for (const css of files.filter((f) => f.endsWith(".css"))) {
    const text = fs.readFileSync(path.join(root, css), "utf8");
    for (const m of text.matchAll(/url\("?\.\/([^")]+\.woff2)"?\)/g)) files.push(path.posix.join(path.posix.dirname(css), m[1]));
  }
  return [...new Set(files)];
}

// Loaded after the start: scripts the service worker precaches that index.html does not
// load (they are added on demand, as vendor/qrcode.js is), and sw.js itself.
function lazyFiles() {
  const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
  const first = new Set(firstLoadFiles());
  const out = new Set(["sw.js"]);
  for (const m of sw.matchAll(/"\.\/([^"]+\.js)"/g)) if (!first.has(m[1])) out.add(m[1]);
  return [...out].filter((f) => fs.existsSync(path.join(root, f)));
}

test("every file a cold start loads has a limit in budget.json, and none is over it", () => {
  const over = [];
  for (const f of firstLoadFiles()) {
    const limit = budget.firstLoad[f];
    assert.ok(Number.isInteger(limit), `${f} loads at start and has no limit in test/budget.json`);
    if (size(f) > limit) over.push(`${f}: ${size(f)} bytes, limit ${limit}`);
  }
  assert.deepEqual(over, [], "over budget. Cut the file back: first-load limits never rise");
});

test("budget.json lists no file the start no longer loads", () => {
  const first = new Set(firstLoadFiles());
  assert.deepEqual(Object.keys(budget.firstLoad).filter((f) => !first.has(f)), []);
});

test("the first-load total is within its limit, and the limit is the last entry of totalHistory", () => {
  const total = firstLoadFiles().reduce((s, f) => s + size(f), 0);
  const last = budget.totalHistory[budget.totalHistory.length - 1];
  assert.equal(budget.total, last.total, "total must match the newest totalHistory entry");
  assert.ok(last.reason && last.ownerApproved === true, "every total needs a reason and the owner's yes");
  assert.ok(total <= budget.total, `first load is ${total} bytes, limit ${budget.total}`);
});

test("the largest file loaded later is within its limit", () => {
  const lazy = lazyFiles().map((f) => [f, size(f)]).sort((a, b) => b[1] - a[1]);
  assert.ok(lazy.length > 0);
  const [file, bytes] = lazy[0];
  assert.ok(bytes <= budget.largestLazy, `${file} is ${bytes} bytes, limit ${budget.largestLazy}`);
});

test("every vendorRaises entry names a vendor/ file, a reason, and a limit no lower than its start", () => {
  for (const r of budget.vendorRaises || []) {
    assert.ok(r.file.startsWith("vendor/") && r.reason && r.date, JSON.stringify(r));
    assert.ok(Number.isInteger(r.from) && Number.isInteger(r.limit) && r.limit > r.from, JSON.stringify(r));
  }
});

test("limits never rise against main (skipped when main is not in this clone)", (t) => {
  let mainText;
  try {
    mainText = execFileSync("git", ["show", "origin/main:test/budget.json"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString();
  } catch {
    t.skip("origin/main:test/budget.json is not reachable here");
    return;
  }
  const main = JSON.parse(mainText);
  // A vendor/* file may rise only through a vendorRaises entry that main does not have yet,
  // naming that file, main's limit and the new limit, with a reason.
  const mainRaises = new Set((main.vendorRaises || []).map((r) => JSON.stringify(r)));
  const sanctioned = (f, n) => f.startsWith("vendor/") && (budget.vendorRaises || []).some((r) =>
    !mainRaises.has(JSON.stringify(r)) && r.file === f && r.from === main.firstLoad[f] && r.limit === n && r.reason);
  const risen = Object.entries(budget.firstLoad).filter(([f, n]) => main.firstLoad[f] !== undefined && n > main.firstLoad[f] && !sanctioned(f, n));
  assert.deepEqual(risen, [], "a first-load limit rose; cut the file instead");
  assert.ok(budget.largestLazy <= main.largestLazy, "the largest-lazy limit rose");
  if (budget.total > main.total) {
    assert.ok(budget.totalHistory.length > main.totalHistory.length, "the total rose without a new totalHistory entry");
  }
});
