// BL-124: init() read about a dozen settings one IndexedDB transaction at a time before the
// first render. They are now read in one transaction (dbGetSettings) and each loader answers
// from that snapshot through bootSetting(), with the same defaults as before.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const db = readFileSync(new URL("../src/db.js", import.meta.url), "utf8");

test("every boot loader reads through bootSetting, and every key it reads is in the batch", () => {
  const keys = app.match(/const BOOT_SETTING_KEYS = \[([^\]]+)\]/)[1].split(",").map((k) => k.trim());
  const init = app.slice(app.indexOf("async function init() {"), app.indexOf("bootSettings = null;\n  // Bootstrap"));
  const loaders = [...init.matchAll(/await (load\w+)\(\);/g)].map((m) => m[1]).filter((n) => n !== "loadCachedClubWods");
  assert.ok(loaders.length >= 13, `the boot loaders (${loaders.length})`);
  for (const name of loaders) {
    const at = app.indexOf(`async function ${name}() {`);
    const body = app.slice(at, app.indexOf("\n}\n", at));
    assert.doesNotMatch(body, /dbGetSetting\(/, `${name} reads IndexedDB on its own`);
    const used = [...body.matchAll(/bootSetting\((\w+)\)/g)].map((m) => m[1]);
    assert.equal(used.length, 1, `${name} reads one setting`);
    assert.ok(keys.includes(used[0]), `${used[0]} (${name}) is in BOOT_SETTING_KEYS`);
  }
  assert.ok(init.indexOf("dbGetSettings(BOOT_SETTING_KEYS)") < init.indexOf("await loadUserName();"), "the batch comes first");
});

test("dbGetSettings is one readonly transaction with one get per key", () => {
  const body = db.slice(db.indexOf("async function dbGetSettings(keys)"), db.indexOf("async function dbSetSetting"));
  assert.equal((body.match(/db\.transaction\(/g) || []).length, 1);
  assert.match(body, /for \(const key of keys\)[\s\S]*store\.get\(key\)/);
});
