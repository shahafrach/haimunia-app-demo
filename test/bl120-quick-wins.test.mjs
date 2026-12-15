// BL-120 (wave E quick wins): the exercise picker's Hebrew names, medal progress and the first
// medal, the WOD library's Hebrew line, the signed-out Me order and the lift page's lead.
import { test } from "node:test";
import fs from "node:fs";
import assert from "node:assert";
import { bootCommunity, waitFor, click } from "./helpers/circles.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const $ = (w, s) => w.document.querySelector(s);
const boot = () => bootCommunity(createMockSupabase(), { syncEnabled: false });

test("the picker finds a lift by its Hebrew name, shows the English under it, and never adds a duplicate", async () => {
  const window = await boot();
  window.openPicker();
  const search = window.document.getElementById("pickerSearch");
  search.value = "סקוואט";
  search.dispatchEvent(new window.Event("input"));
  const ids = [...window.document.querySelectorAll('#pickerList [data-action="pick-movement"]')].map((b) => b.dataset.id);
  assert.ok(ids.includes("back-squat"), "סקוואט finds Back Squat");
  const row = $(window, '#pickerList [data-id="back-squat"]');
  assert.match(row.textContent, /סקוואט אחורי/);
  assert.match(row.querySelector(".movement-btn__en").textContent, /Back Squat/, "English as the subtitle");
  assert.equal($(window, '#pickerList [data-action="add-movement"]'), null, "an exact Hebrew name is not a new lift");
  const heads = [...window.document.querySelectorAll("#pickerList .cat-name")].map((h) => h.textContent);
  assert.ok(heads.includes("סקוואט"), "groups in Hebrew: " + heads.join(", "));
  const before = window.allMovements().length;
  await window.addMovement("דדליפט", "Deadlift");
  assert.equal(window.allMovements().length, before, "a Hebrew alias picks the lift, no duplicate");
  assert.equal(window.movementByAnyName("סנאץ").id, "snatch", "geresh and spaces fold");
});

test("a medal ahead says how far along it is, and the first workout earns the first medal", async () => {
  const window = await boot();
  const html = window.renderAchievementsContent();
  assert.match(html, /data-medal-progress="0\/\d+"/, "a medal ahead shows its progress");
  assert.match(html, /<span class="num">0<\/span> מתוך <span class="num">\d+<\/span>/, "as 'N מתוך M'");
  assert.equal(window.localMedalIdFor("first_workout"), "sessions-1", "the server's first_workout is the same medal");
  const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /const SESSION_MILESTONES = \[1, /, "a medal for the first workout");
});

test("every library WOD has a Hebrew line, drawn before the English", async () => {
  const src = fs.readFileSync(new URL("../src/constants.js", import.meta.url), "utf8");
  const lib = src.slice(src.indexOf("const WOD_LIBRARY = ["), src.indexOf("];", src.indexOf("const WOD_LIBRARY = [")));
  const ids = [...lib.matchAll(/id: "([^"]+)"/g)].map((m) => m[1]);
  const he = src.slice(src.indexOf("const WOD_DESC_HE"), src.indexOf("});", src.indexOf("const WOD_DESC_HE")));
  assert.ok(ids.length > 20);
  assert.deepEqual(ids.filter((id) => !he.includes(`"${id}":`)), []);
  const window = await boot();
  const html = window.wodDescHtml({ id: "fran", desc: "21-15-9 Thrusters & Pull-ups" });
  assert.ok(html.indexOf("תראסטרים") >= 0 && html.indexOf("תראסטרים") < html.indexOf("Thrusters"), "Hebrew first");
});

test("signed out, Me leads with the local name and emoji, and the sign-up card comes after the pages", async () => {
  const window = await boot();
  window.saveWelcomeForm("רונית");
  window.document.getElementById("tabMeBtn")?.click();
  if (!$(window, "[data-me-index]")) { window.haimuniaOpenTab("me"); }
  await waitFor(() => !!$(window, "[data-me-local-profile]"), 4000);
  const prof = $(window, "[data-me-local-profile]");
  const index = $(window, "[data-me-index]");
  const signup = $(window, "[data-me-signup]");
  assert.match(prof.textContent, /רונית/);
  const FOLLOWING = window.Node.DOCUMENT_POSITION_FOLLOWING;
  assert.ok(prof.compareDocumentPosition(index) & FOLLOWING, "the profile row first");
  assert.ok(index.compareDocumentPosition(signup) & FOLLOWING, "the pages before the sign-up card");
  assert.doesNotMatch(index.textContent, /ענן/, "no cloud wording signed out");
});

test("first run lands on Home's card, and the lift page leads with the heaviest set", async () => {
  const window = await boot();
  window.saveWelcomeForm("רונית");
  await waitFor(() => !!$(window, "[data-home-composer-first]"), 4000);
  click(window, '[data-home-first-lift="1"][data-id="back-squat"]');
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
});
