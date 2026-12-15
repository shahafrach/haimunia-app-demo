// A committed node_modules (or a symlink to one) breaks the Cloudflare Pages
// build: on 2026-12-15 a worker's local symlink scripts/browser-check/node_modules
// -> /home/claude/... reached main and every deploy failed until it was removed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

test("no node_modules path is tracked by git", () => {
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
  const bad = files.filter((f) => /(^|\/)node_modules(\/|$)/.test(f));
  assert.deepEqual(bad, [], `tracked node_modules paths: ${bad.join(", ")}`);
});

test("no tracked symlink points outside the repository", () => {
  const out = execFileSync("git", ["ls-files", "-s"], { encoding: "utf8" });
  const links = out.split("\n").filter((l) => l.startsWith("120000 ")).map((l) => l.split("\t")[1]);
  for (const path of links) {
    const target = execFileSync("git", ["cat-file", "-p", `HEAD:${path}`], { encoding: "utf8" }).trim();
    assert.ok(!target.startsWith("/") && !target.startsWith(".."), `${path} -> ${target}`);
  }
});
