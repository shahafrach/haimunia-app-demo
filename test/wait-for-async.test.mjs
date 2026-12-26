import test from "node:test";
import assert from "node:assert/strict";
import { waitFor } from "./helpers/boot.mjs";

test("waitFor polls an async check until it resolves truthy", async () => {
  let n = 0;
  const got = await waitFor(async () => (++n >= 3 ? "ready" : false), 2000);
  assert.equal(got, "ready");
  assert.equal(n, 3);
});

test("waitFor times out on an async check that never holds", async () => {
  await assert.rejects(waitFor(async () => false, 40), /timed out/);
});

test("waitFor rejects when an async check throws", async () => {
  await assert.rejects(waitFor(async () => { throw new Error("boom"); }, 2000), /boom/);
});
