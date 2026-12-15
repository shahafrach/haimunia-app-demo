import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// BL-131: the app's "today" is the LOCAL day (todayISO, src/format.js). A browser check that seeds a
// date with toISOString().slice(0, 10) writes the UTC day, which is yesterday from 00:00 to 02:00 in
// Jerusalem: desktop-layout failed every night in that window. Checks seed with lib/clock.mjs
// (localISO, localDaysAgo) or, in the page, with the app's localISODate().
test("browser checks seed local days, never the UTC day of toISOString", () => {
  const dir = join(import.meta.dirname, "..", "scripts", "browser-check");
  const files = readdirSync(dir).filter((f) => f.endsWith(".mjs"));
  assert.ok(files.length > 10, "the checks are found");
  const utcDay = /toISOString\(\)\s*\.\s*(slice|substring|substr)\(\s*0\s*,\s*10\s*\)|toISOString\(\)\s*\.\s*split\(\s*["']T["']\s*\)/;
  const offenders = files.filter((f) => utcDay.test(readFileSync(join(dir, f), "utf8")));
  assert.deepEqual(offenders, [], "use localISO / localDaysAgo from lib/clock.mjs, or localISODate() in the page");
});
