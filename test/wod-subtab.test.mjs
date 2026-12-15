// BL-115 (5.2.0 review, item 10): the WOD tab has no second row of tabs. It opens on the library;
// "+ WOD חדש" and "התוצאות שלי" sit above it; a picked WOD, or my results, has one way back.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp } from "./helpers/boot.mjs";

test("the WOD tab opens on the library, with no sub-tab bar, and each view has one way back", async () => {
  const window = await bootApp();
  const d = window.document;
  d.getElementById("tabWodBtn").click();
  assert.equal(d.querySelector(".subtabbar"), null, "no nested tabs");
  assert.ok(d.querySelector('#wodContent [data-action="select-benchmark"]'), "the library is the first view");
  assert.ok(d.querySelector('.wod-top [data-action="open-wod-builder"]'), "+ WOD חדש above it");
  d.querySelector('[data-action="switch-wod-subtab"][data-subtab="history"]').click();
  assert.ok(d.querySelector('.wod-top [data-action="wod-library"]'), "my results: one way back");
  d.querySelector('[data-action="wod-library"]').click();
  d.querySelector('#wodContent [data-action="select-benchmark"]').click();
  assert.ok(d.querySelector('.wod-top [data-action="wod-library"]'), "a picked WOD: the same way back");
  d.querySelector('[data-action="wod-library"]').click();
  assert.ok(d.querySelector('#wodContent [data-action="select-benchmark"]'), "and back on the library");
});
