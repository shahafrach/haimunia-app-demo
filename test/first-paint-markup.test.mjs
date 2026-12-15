// BL-30: the first run's welcome sheet is in index.html as it looks after
// openWelcomeModal(), so it paints before the scripts (theme-init.js sets
// data-first-run). Its markup and app.js are twins; this keeps them equal.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const lit = (re) => { const m = app.match(re); assert.ok(m, String(re)); return JSON.parse(`"${m[1]}"`); };

test("the emoji buttons in the markup are app.js's WELCOME_EMOJIS, in order, the default pressed", () => {
  const list = JSON.parse(app.match(/const WELCOME_EMOJIS = (\[[^\]]+\]);/)[1]);
  const sheet = html.match(/id="welcomeEmojis"[^>]*>([\s\S]*?)<\/div>/)[1];
  const buttons = [...sheet.matchAll(/data-emoji="([^"]+)" aria-pressed="(true|false)"/g)];
  assert.deepEqual(buttons.map((b) => b[1]), list);
  const def = app.match(/let welcomeEmoji = "([^"]+)";/)[1];
  assert.deepEqual(buttons.filter((b) => b[2] === "true").map((b) => b[1]), [def]);
});

test("the title, the save label and the skip label in the markup are the first-run texts app.js sets", () => {
  const title = lit(/welcomeEditing \? "עריכת פרופיל" : "([^"]+)"/);
  const save = lit(/welcomeEditing \? "שמירה" : "([^"]+)"/);
  const skip = lit(/skipBtn\.textContent = welcomeEditing \? "ביטול" : "([^"]+)"/);
  assert.ok(html.includes(`<h2 id="welcomeTitle" class="scene-page__title">${title}</h2>`));
  assert.ok(html.includes(`<span id="welcomeSaveLabel">${save}</span>`));
  assert.ok(html.includes(`welcome-skip">${skip}</button>`));
});

test("theme-init.js and app.js agree on the database name and the two attributes", () => {
  const init = fs.readFileSync(path.join(root, "theme-init.js"), "utf8");
  const db = fs.readFileSync(path.join(root, "src/db.js"), "utf8").match(/DB_NAME = "([^"]+)"/)[1];
  assert.ok(init.includes(`d.name === "${db}"`));
  assert.match(app, /function finishBootFirstRun\(\) \{\s*const root = document\.documentElement;\s*root\.setAttribute\("data-boot", "done"\);\s*root\.removeAttribute\("data-first-run"\);/);
  assert.ok(init.includes(`root.getAttribute("data-boot") !== "done"`));
});
