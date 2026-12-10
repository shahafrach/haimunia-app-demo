// Audit L3 (2026-11): a PR post printed its date as the raw ISO day
// ("2026-11-02") while every other post card says "2.11.2026". The row now
// goes through cloud.js's shortHebDate, the one read-only date label.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";

test("the PR post says when as a relative day, never a full date (BL-107b)", () => {
  const src = fs.readFileSync(new URL("../src/community/posts.js", import.meta.url), "utf8");
  assert.ok(!src.includes('["תאריך"'), "no date row in a table");
  assert.match(src, /const ago = day \? relativeDay\(day\) : ""/, "the record card's day goes through relativeDay");
});
