// Medals in S4 (BL-106): calm tiles, not metal. An earned medal is a round
// mark on its group's member tint (token classes t-sun/t-sky/t-sage/t-lilac)
// with one line icon; a locked medal is an outlined well with a lock. No
// metallic gradients, no glow, no pictures, no inline colors. The medals live
// in the יומן segment ("medals" route), not in a separate sheet.
//
// ACHIEVEMENTS is a module-scope `const`, so this drives the real rendered
// segment the way the rest of the suite does.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootApp } from "./helpers/boot.mjs";

const indexHtml = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8") + "\n" + fs.readFileSync(new URL("../app.css", import.meta.url), "utf8"); // BL-25: the app CSS is app.css
const tokensCss = fs.readFileSync(new URL("../tokens.css", import.meta.url), "utf8");

function badgeByName(window, text) {
  return [...window.document.querySelectorAll(".medal-badge")].find((el) => el.querySelector(".medal-name")?.textContent.includes(text));
}

test("no metal is left: no tier gradients, no medal shield sprite, no metal tokens, no glow animation", () => {
  for (const gone of [/id="gradBronze"/, /id="medalShield"/, /id="medalCircle"/, /--bronze-mid/, /--gold-mid/, /--silver-mid/, /@keyframes medalGlow/]) {
    assert.doesNotMatch(indexHtml + tokensCss, gone, `${gone} should be gone`);
  }
  assert.ok(!fs.existsSync(new URL("../assets/medal-bronze.png", import.meta.url)), "the photographed plates stay gone");
});

test("each tint class reads its color from the token block", () => {
  for (const tint of ["sun", "sky", "sage", "lilac"]) {
    assert.match(indexHtml, new RegExp(`\\.medal-mark\\.t-${tint}\\{ background:var\\(--color-tint-${tint}\\); color:var\\(--color-tint-${tint}-ink\\); \\}`));
  }
});

test("medals open as the יומן segment, not as a dialog", async () => {
  const window = await bootApp();
  window.openAchievements();
  assert.ok(window.document.querySelector("#content .scene-page--medals"), "the medals page renders in #content");
  assert.equal(window.document.getElementById("achievementsOverlay"), null, "there is no medals sheet");
  assert.equal(window.document.querySelector(".modal-overlay.open:not(#welcomeOverlay)"), null, "no dialog opened");
  const on = window.document.querySelector('[data-action="switch-tab"][data-tab="medals"][aria-current="page"], [data-tab="medals"][aria-selected="true"]');
  assert.ok(on, "the מדליות segment is the current one");
});

test("a locked medal is a lock in an untinted mark; tier medals carry no tier art", async () => {
  const window = await bootApp();
  window.openAchievements();
  const bronze = badgeByName(window, "סקוואט: 3 שיאים");
  assert.ok(bronze, "the PR tiers are still listed");
  assert.ok(bronze.classList.contains("locked") && !bronze.classList.contains("earned"), "a fresh install has it locked");
  const mark = bronze.querySelector(".medal-mark");
  assert.ok(mark && mark.querySelector("svg"), "a mark with a line icon");
  assert.ok(![...mark.classList].some((c) => c.startsWith("t-")), "a locked mark is not tinted");
  assert.equal(bronze.querySelector("img, use, .medal-shape"), null, "no picture, no sprite, no shield");
});

test("no medal carries an inline color", async () => {
  const window = await bootApp();
  window.openAchievements();
  const badges = [...window.document.querySelectorAll(".medal-badge")];
  assert.ok(badges.length >= 1 && badges.length <= 3, `a fresh member sees the three closest medals, not a wall: ${badges.length}`);
  for (const el of badges) assert.equal(el.querySelector("[style]"), null);
  assert.match(window.document.querySelector("#content .scene-page--medals").textContent, /בהמשך הדרך/, "the rest is one quiet line");
  // BL-107: no metal tiers and no champion title in any medal's name.
  const names = badges.map((b) => b.querySelector(".medal-name").textContent);
  assert.deepEqual(names.filter((n) => /ברונזה|כסף|זהב|אלוף/.test(n)), []);
});

test("one calm list: earned medals first, then what is ahead; no next-medal bar (BL-107)", async () => {
  const window = await bootApp();
  window.openAchievements();
  const page = window.document.querySelector("#content .scene-page--medals");
  const heads = [...page.querySelectorAll("h2.day-h")].map((h) => h.textContent);
  assert.deepEqual(heads, ["הושגו", "בהמשך"]);
  assert.ok(!/המדליה הבאה/.test(page.textContent), "no next-medal bar");
  assert.equal(page.querySelectorAll(".ach-section").length, 0, "no sections by category");
});
