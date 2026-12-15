// BL-22: one in-app date sheet replaces every native date input.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootApp } from "./helpers/boot.mjs";

const root = new URL("..", import.meta.url).pathname;
const isoAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const key = (w, el, k) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true }));

test("no native date input is left anywhere in the app", () => {
  for (const f of ["index.html", "app.js", "cloud.js", ...fs.readdirSync(root + "src", { recursive: true }).filter((p) => p.endsWith(".js")).map((p) => "src/" + p)]) {
    assert.doesNotMatch(fs.readFileSync(root + f, "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/<!--[\s\S]*?-->/g, ""), /type=["']date["']|type:\s*["']date["']/, f);
  }
});

test("the log date: chips pick in one tap and close, the grid has Sunday first, future off, logged days dotted", async () => {
  const w = await bootApp();
  await w.addMovement("Date sheet squat", "Squat");
  w.applyFieldValue("step", "weight", 60); w.applyFieldValue("step", "reps", 5); w.applyFieldValue("step", "sets", 1);
  await w.saveSet(); w.closeCelebration();
  if (!w.document.getElementById("logDateInput")) w.switchAppTab("add");
  const field = w.document.getElementById("logDateInput");
  assert.equal(field.tagName, "BUTTON");
  assert.equal(field.getAttribute("aria-haspopup"), "dialog");
  assert.match(field.getAttribute("aria-label"), /תאריך רישום הסט: היום/);

  field.click();
  const sheet = w.document.querySelector("#dateSheetOverlay [role=dialog]");
  assert.ok(sheet, "the sheet opens");
  assert.equal(sheet.getAttribute("aria-modal"), "true");
  const chips = [...sheet.querySelectorAll(".date-chip")];
  assert.equal(chips.length, 7, "היום, אתמול, שלשום and 4 weekdays");
  assert.deepEqual(chips.slice(0, 3).map((c) => c.querySelector(".date-chip__top").textContent), ["היום", "אתמול", "שלשום"]);
  assert.equal(chips[0].getAttribute("aria-pressed"), "true", "today is the current value");
  assert.equal(w.document.activeElement, chips[0], "focus lands on the current chip");

  chips[1].click();
  assert.equal(w.document.getElementById("dateSheetOverlay"), null, "one tap closes the sheet");
  const after = w.document.getElementById("logDateInput");
  assert.equal(after.value, isoAgo(1));
  assert.match(after.textContent, /אתמול/);
  assert.equal(w.document.activeElement, after, "focus goes back to the field");

  after.click();
  w.document.querySelector("[data-ds-other]").click();
  const days = [...w.document.querySelectorAll(".date-grid__days > *")];
  const pads = days.filter((d) => d.classList.contains("date-grid__pad")).length;
  const now = new Date(); now.setDate(now.getDate() - 1);
  assert.equal(pads, new Date(now.getFullYear(), now.getMonth(), 1).getDay(), "Sunday first: the 1st sits under its weekday");
  const today = w.document.querySelector(`.date-grid__day[data-ds-pick="${isoAgo(0)}"]`);
  assert.equal(today.getAttribute("aria-current"), "date");
  assert.ok(today.classList.contains("has-dot"), "today holds the saved set");
  assert.match(today.getAttribute("aria-label"), /יש אימון/);
  assert.equal(w.document.querySelector('[data-ds-nav="1"]').disabled, true, "no month after this one");
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  if (tomorrow.getMonth() === new Date().getMonth()) {
    assert.equal(w.document.querySelector(`.date-grid__day[data-ds-pick="${isoAgo(-1)}"]`).disabled, true, "the future is off");
  }
  // Keyboard: one tab stop in the grid, on the current value; the right arrow (RTL) is the day before.
  const stop = w.document.querySelectorAll('.date-grid__day[tabindex="0"]');
  assert.equal(stop.length, 1);
  assert.equal(stop[0].dataset.dsPick, isoAgo(1));
  key(w, stop[0], "ArrowRight");
  assert.equal(w.document.activeElement.dataset.dsPick, isoAgo(2));
  key(w, w.document.activeElement, "Escape");
  assert.equal(w.document.getElementById("dateSheetOverlay"), null, "Escape closes");
  assert.equal(w.document.getElementById("logDateInput").value, isoAgo(1), "Escape changes nothing");

  // Previous month, a day picked from the grid.
  w.document.getElementById("logDateInput").click();
  w.document.querySelector("[data-ds-other]").click();
  w.document.querySelector('[data-ds-nav="-1"]').click();
  const p = new Date(); p.setDate(1); p.setMonth(p.getMonth() - 1);
  const firstPrev = `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, "0")}-01`;
  w.document.querySelector(`.date-grid__day[data-ds-pick="${firstPrev}"]`).click();
  assert.equal(w.document.getElementById("dateSheetOverlay"), null);
  assert.equal(w.document.getElementById("logDateInput").value, firstPrev);
});

test("the box-start date uses the same sheet, opens far back and can be cleared", async () => {
  const w = await bootApp();
  w.closeWelcomeModal();
  w.openWelcomeModal(true);
  const field = w.document.getElementById("welcomeBoxStartInput");
  assert.ok(field.hasAttribute("data-date-field"));
  field.click();
  assert.ok(w.document.querySelector("#dateSheetOverlay .date-sheet__clear"), "an optional date offers ללא תאריך");
  w.document.querySelector("[data-ds-other]").click();
  w.document.querySelector('[data-ds-nav="-12"]').click();
  const y = new Date().getFullYear() - 1;
  assert.match(w.document.querySelector(".date-grid__month").textContent, new RegExp(String(y)));
  const day = w.document.querySelector(".date-grid__day:not([disabled])");
  day.click();
  assert.equal(field.value, day.dataset.dsPick);
  w.saveWelcomeForm("רונית");
  w.openWelcomeModal(true);
  assert.equal(w.document.getElementById("welcomeBoxStartInput").value, day.dataset.dsPick, "the date was saved");
  w.document.getElementById("welcomeBoxStartInput").click();
  w.document.querySelector(".date-sheet__clear").click();
  assert.equal(w.document.getElementById("welcomeBoxStartInput").value, "");
  assert.match(w.document.getElementById("welcomeBoxStartInput").textContent, /לא נבחר תאריך/);
});
