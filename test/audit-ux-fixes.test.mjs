// Batch of UX findings from an independent review, fixed together since
// each is small and self-contained: a missing section heading, sub-44px
// tab touch targets, onboarding never mentioning the Community tab, a
// silent empty-WOD-name failure, a destructive action with no visual
// weight of its own, no safety net before an irreversible data wipe, an
// EMOM station silently losing its position on uncheck/recheck, and a
// weekly-challenge key format that could be typed wrong with no warning.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootApp } from "./helpers/boot.mjs";
import { cloudSource } from "./helpers/community-src.mjs";

const indexHtml = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8") + "\n" + fs.readFileSync(new URL("../app.css", import.meta.url), "utf8"); // BL-25: the app CSS is app.css
// The community layer, not one file of it: cloud.js is being split into
// src/community/*.js, and what this test asserts is a property of the layer.
// Every pattern below is unchanged.
const cloudJs = cloudSource();

test("bodyweight gets its own section label, matching measurements", async () => {
  const window = await bootApp();
  window.document.getElementById("tabHistoryBtn").click();
  const area = window.document.getElementById("bodyweightArea");
  const label = [...area.querySelectorAll(".section-label")].find((el) => el.textContent === "משקל גוף");
  assert.ok(label, "bodyweight should have its own .section-label, not read as just another tracked exercise");
});

test("the main tab bar and community sub-tab bar meet the 44px touch-target baseline (--hit-min)", () => {
  assert.match(fs.readFileSync(new URL("../tokens.css", import.meta.url), "utf8"), /--hit-min:44px/);
  assert.match(indexHtml, /\.tabbtn\s*\{[^}]*min-height:(44|5\d)px/);
  assert.match(indexHtml, /\.subtabbtn\s*\{[^}]*min-height:44px/);
});

// BL-150 (owner, 2026-12-21): solo first. A new member is in no circle and has two tabs, so the tour
// names those two and no circle (it used to name a third tab, מעגלים, and the invite link).
test("onboarding names the two tabs a new member has, and no circle", () => {
  const start = indexHtml.indexOf('id="onboardingOverlay"');
  const end = indexHtml.indexOf("close-onboarding");
  const block = indexHtml.slice(start, end);
  assert.match(block, /שתי לשוניות/);
  assert.doesNotMatch(block, /מעגל/);
});

// BL-148 (owner, 2026-12-21): the name is optional; a WOD without one is titled by its format and
// time. Submitting is still never silent: with no format the format hint says what is missing.
test("submitting the WOD builder with an empty name is never silent: no format asks for one, a format saves", async () => {
  const window = await bootApp();
  window.document.getElementById("tabWodBtn").click();
  window.openWodBuilder("");
  window.document.getElementById("wodBuilderName").value = "";
  const before = window.allWods().length;
  window.createWodFromBuilder();
  const hint = window.document.getElementById("wodBuilderFormatHint");
  assert.match(hint.textContent, /יש לבחור פורמט/, "the missing format is named");
  assert.equal(window.allWods().length, before, "nothing saved yet");
  window.document.querySelector("[data-action='builder-set-format'][data-format='amrap']").click();
  window.createWodFromBuilder();
  const wod = window.allWods().find((w) => w.autoName);
  assert.ok(wod, "saved without a name");
  assert.equal(window.wodTitle(wod), "AMRAP 12 דק׳");
});

test("the destructive clear-all-data trigger has its own red-bordered styling, not the plain footer link style", async () => {
  // COMM-323 moved this from a hand-rolled inline style to the shared
  // .chip-btn.danger modifier (COMM-346) - same visual weight requirement,
  // now checked against the real rendered button instead of a source regex
  // tied to the old inline-style implementation.
  const window = await bootApp();
  window.openSettings();
  const btn = window.document.querySelector('[data-action="ask-clear"]');
  assert.ok(btn, "the clear-all-data trigger must exist in Settings");
  assert.ok(btn.classList.contains("danger"), "must carry the shared destructive-action modifier, not the plain footer link style");
});

test("clearing all data auto-downloads a backup first, same safety net import already gets", async () => {
  const window = await bootApp();
  // COMM-360: saveSet() now refuses to save until a movement is explicitly
  // chosen (nothing is pre-selected on a fresh load) - pick one first, same
  // as a real user would via the picker.
  window.document.getElementById("tabAddBtn").click();
  window.document.querySelector('[data-action="open-picker"]').click();
  window.document.querySelector('[data-action="pick-movement"]').click();
  await window.saveSet(); // logs one entry using the default weight/reps/sets
  let calledWith = null;
  window.downloadBackup = (payload) => { calledWith = payload; return true; };
  await window.clearAllData();
  assert.ok(calledWith, "downloadBackup must be called before the wipe");
  assert.ok(Array.isArray(calledWith.entries) && calledWith.entries.length >= 1, "the auto-backup must actually contain the data about to be deleted, not an empty shell");
});

test("unchecking then rechecking an EMOM station restores its original rotation position instead of moving it to the end", async () => {
  const window = await bootApp();
  window.document.getElementById("tabWodBtn").click();
  window.openWodBuilder("");
  window.document.querySelector('[data-action="builder-set-format"][data-format="emom"]').click();
  const names = ["Air Squat", "Push-Ups", "Sit-Ups"];
  for (const n of names) window.document.querySelector(`[data-action="toggle-builder-movement"][data-name="${n}"]`)?.click();
  // Uncheck and recheck the middle station.
  window.document.querySelector('[data-action="toggle-builder-movement"][data-name="Push-Ups"]').click();
  window.document.querySelector('[data-action="toggle-builder-movement"][data-name="Push-Ups"]').click();
  assert.deepEqual(window.activeBuilderMovementNames(), names, "the rotation order must be unchanged after an uncheck/recheck cycle");
});

