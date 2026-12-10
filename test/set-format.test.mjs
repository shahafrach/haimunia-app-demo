// BL-107: one set formatter for every surface (S4 "62.5 ק״ג · 3×5"), and a guard that no screen
// builds a set string by hand again. Every caller of the old entrySummary(), formatLiftedSet(),
// entrySummaryFromParts() and momentSet() now goes through setText().
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootApp } from "./helpers/boot.mjs";

const appJs = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("setText: weight first, then sets × reps; bodyweight and holds in the same shape", async () => {
  const window = await bootApp();
  assert.equal(window.setText({ weight: 62.5, reps: 5, sets: 3 }), "62.5 ק״ג · 3×5");
  assert.equal(window.setText({ weight: 0, reps: 10, sets: 3 }), "3×10 חזרות");
  assert.equal(window.setText({ weight: 100, reps: 1 }), "100 ק״ג · 1×1", "no sets means one");
  assert.match(window.setText({ type: "duration", durationSeconds: 60, sets: 2, weight: 0 }), /^2×/);
  assert.match(window.setText({ type: "duration", durationSeconds: 30, sets: 1, weight: 20 }), / · 20 ק״ג$/);
});

test("the old formatters are gone and nothing builds a set string by hand", () => {
  const src = code(appJs);
  for (const gone of ["function entrySummary(", "function formatLiftedSet(", "function entrySummaryFromParts(", "function momentSet(w, r) { return w > 0"]) {
    assert.ok(!src.includes(gone), `${gone} is gone`);
  }
  assert.doesNotMatch(src, /ק״ג × \$\{/, "no hand-built \"60 ק״ג × 5\"");
  assert.doesNotMatch(src, /\}×\$\{[^}]*\} @ /, "no hand-built \"3×5 @ 60\"");
  assert.doesNotMatch(src, /\$\{esc\(String\(\w+\.sets \|\| 1\)\)\}×/, "no hand-built \"3×5 · 60\" chips");
});

test("the delete question and its undo keep the name and the set apart (bidi isolates)", async () => {
  const window = await bootApp();
  await window.addMovement("Bench Press", "Press");
  window.applyFieldValue("step", "weight", 55);
  window.applyFieldValue("step", "reps", 5);
  window.applyFieldValue("step", "sets", 3);
  await window.saveSet();
  window.closeCelebration();
  const id = (await window.dbLoadAll()).find((e) => e.weight === 55).id;
  window.askDeleteEntry(id);
  const text = window.document.getElementById("appConfirmOverlay").textContent;
  assert.match(text, /Bench Press/);
  assert.match(text, /55 ק״ג · 3×5/);
  assert.ok(!/@/.test(text), "no \"@\" form");
});
