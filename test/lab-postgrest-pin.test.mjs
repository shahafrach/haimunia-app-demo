// BL-64 (BL-136): the lab and e2e stacks pin a PostgREST that has the iat fix, and only a plain release.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pickTag, parseTag, PINNED } from "../scripts/lab/postgrest-pin.mjs";

test("takes the pinned tag when the registry has it", () => {
  assert.equal(pickTag(["v14.18", "v16.8", "v17.0"]), PINNED);
});
test("else the newest plain release at or above 14.18", () => {
  assert.equal(pickTag(["v12.2.12", "v14.1", "v14.17", "v14.18", "v14.20.1", "v14.20", "latest", "v15.0.0-rc1"]), "v14.20.1");
  assert.equal(pickTag(["v14.18"]), "v14.18");
});
test("picks nothing when every tag is older or not a release", () => {
  assert.equal(pickTag(["v12.2.12", "v14.17.9", "v14.1.8", "sha-abc"]), null);
  assert.equal(pickTag([]), null);
  assert.equal(parseTag("v15.0.0-rc1"), null);
});
test("both local-stack workflows run the pin before supabase start", () => {
  for (const f of ["lab.yml", "e2e.yml"]) {
    const y = readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), "utf8");
    const pin = y.indexOf("postgrest-pin.mjs"), start = y.search(/^\s+supabase (--workdir "\$LAB" )?start\b/m);
    assert.ok(pin > 0 && pin < start, `${f} pins PostgREST before the stack starts`);
  }
});
