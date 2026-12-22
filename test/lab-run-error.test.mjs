// N5 (P3-12): a lab step that throws keeps the element Playwright waited for. The report used to keep the error's
// first two lines, "locator.click: Timeout 15000ms exceeded." and "Call log:", so 29 red lab runs in two days named
// no element at all, and a flake could not be told from a real failure without the run's artifacts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stepError } from "../scripts/lab/lib/step-error.mjs";

test("a click timeout in a lab step is reported with the locator it waited for", () => {
  const error = stepError(new Error("locator.click: Timeout 15000ms exceeded.\nCall log:\n  - waiting for locator('#editSheetOverlay [data-action=\\'save-edit-sheet\\']').first()\n    - locator resolved to <button>…</button>\n"));
  assert.match(error, /^locator\.click: Timeout 15000ms exceeded\. \| - waiting for locator\('#editSheetOverlay/);
  assert.ok(!/Call log:/.test(error), error);
});

test("a one-line error is kept as it is", () => {
  assert.equal(stepError(new Error("page.goto: net::ERR_CONNECTION_REFUSED")), "page.goto: net::ERR_CONNECTION_REFUSED");
});
