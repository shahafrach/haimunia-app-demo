// BL-09: one observer for "a layer opened or closed". BL-01 (the last sheet
// closing returns an installed app to offset 0) and BL-02 (the page behind an
// open sheet is inert) each watched every class change under <body> with an
// observer of its own. They are one now; this keeps them one.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

test("app.js watches <body> for layers with exactly one observer", () => {
  const onBody = app.match(/new MutationObserver\([^)]*\)\s*\.observe\(document\.body/g) || [];
  assert.equal(onBody.length, 1, onBody.join(" | "));
  assert.match(onBody[0], /onLayersChanged/);
});

test("that observer keeps both jobs: the inert marks and, installed, the last-sheet reset", () => {
  const start = app.indexOf("function onLayersChanged()");
  assert.ok(start > -1);
  const body = app.slice(start, app.indexOf("\n}", start));
  assert.match(body, /syncLayerInert\(\)/, "BL-02: marks brought up to date on every change");
  assert.match(body, /WATCH_LAST_SHEET/, "BL-01: only on an installed app");
  assert.match(body, /requestAnimationFrame\(lookSheetsClosed\)/, "BL-01: once a frame at most");
  const look = app.slice(app.indexOf("function lookSheetsClosed()"), app.indexOf("function onLayersChanged()"));
  assert.match(look, /\.modal-overlay\.open, \[data-cloud-dialog\]/, "the circles' sheets count as sheets");
  assert.match(look, /resetLayoutViewport\(\)/);
  assert.ok(!/watchSheetsClosing\(\)\s*\{/.test(app), "the second observer is gone");
});
