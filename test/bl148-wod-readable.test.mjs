// BL-148. The owner, from his iPhone (2026-12-21): "Like this you can't follow what the
// workout was." A logged WOD showed the word "אימון" as its title, its movements as one
// English run-on line, "סבבים (AMRAP)" with no time, "5 סבבים + 0 חזרות", a scaled weight
// with no movement, and a day row "20 @ 5+0 ק״ג · מותאם (Scaled)".
// A WOD now reads like the gym whiteboard: the name (or format and time), a big result with
// Rx/Scaled, then one movement per line, Hebrew first, with its weight. Every WOD type.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp, answerWodRx } from "./helpers/boot.mjs";

const TODAY = new Date().toLocaleDateString("en-CA");
const OWNER_DESC = "30 KB Swings (American) @ 20kg, 20 KB Clean @ 16kg, 18 Bike (Calories)";

async function logged(w, wod, entry) {
  if (wod) await w.dbAddCustomWod(wod);
  const e = { id: "e-" + Math.random().toString(36).slice(2), wodId: wod ? wod.id : "fran", date: TODAY, ts: Date.now(), updatedAt: Date.now(), isPR: false, ...entry };
  await w.dbPutWodEntry(e);
  await w.reloadFromDb();
  return e;
}
function openSheet(w, id) {
  w.openWodSheet(id);
  return w.document.getElementById("wodSheetOverlay");
}
function moves(sheet) {
  return [...sheet.querySelectorAll("[data-wod-move]")].map((li) => [...li.querySelectorAll(".wod-move__reps, .wod-move__name > bdi, small, .wod-move__kg > .num")]
    .map((el) => el.textContent.trim()).filter(Boolean).join(" "));
}

test("the owner's WOD: format as the title, a clean result, each movement on its own line", async () => {
  const w = await bootApp();
  const wod = { id: "customwod-owner", name: "אימון", category: "Custom", scoreType: "amrap", desc: OWNER_DESC };
  await w.dbAddCustomWod(wod);
  await w.reloadFromDb();
  const e = await logged(w, null, { wodId: wod.id, scoreType: "amrap", rounds: 5, reps: 0, rx: false, scaledWeight: 20 });
  const sheet = openSheet(w, e.id);
  assert.equal(sheet.querySelector("#wodSheetTitle").textContent.trim(), "AMRAP", "a generic name gives way to the format");
  const result = sheet.querySelector('[data-wod-field="result"]').textContent;
  assert.match(result, /5 סבבים/);
  assert.doesNotMatch(result, /0 חזרות|\+/, "no zero reps");
  assert.match(result, /Scaled/);
  const m = moves(sheet);
  assert.equal(m.length, 3, "three movements, three lines");
  assert.match(m[0], /^30 קטלבל סווינג אמריקאי KB Swings \(American\) 20 ק״ג$/);
  assert.match(m[1], /^20 קלין בקטלבל KB Clean 16 ק״ג$/);
  assert.match(m[2], /^18 אופניים \(קלוריות\) Bike \(Calories\)$/);
  // The older single scaled weight, two weighted movements: it is not pinned on either.
  assert.match(sheet.querySelector('[data-wod-field="scaled"]').textContent, /משקל מותאם: 20 ק״ג/);
  assert.equal(w.wodRowText(e), "AMRAP · 5 סבבים · Scaled", "the day and Home rows");
  assert.match(w.renderDayEntriesListHtml([], [e]), /wod-row-line/);
  assert.match(w.renderHomeToday(), /AMRAP<\/bdi><\/b> · /);
  const share = w.communityShareCandidateFor("wod_entry", e.id);
  assert.equal(share.title, "AMRAP");
  assert.equal(share.resultText, "5 סבבים · Scaled", "the share text reads the same way");
});

test("a custom AMRAP saved without its length asks for it once, and the title gains the time", async () => {
  const w = await bootApp();
  await w.addCustomWod("אימון", "amrap", OWNER_DESC);
  const wod = w.allWods().find((x) => x.name === "אימון");
  w.document.getElementById("tabWodBtn").click();
  const field = w.document.querySelector('[data-wod-amrap-minutes] .stepper-val');
  assert.ok(field, "the form asks how long the AMRAP was");
  assert.equal(field.value, "12", "with a smart default");
  w.applyFieldValue("wod-step", "wodRounds", 5);
  answerWodRx(w, false);
  w.applyFieldValue("wod-scaled-step", "0", 16);
  await w.saveWod();
  assert.equal(wod.timeCapSeconds, 720);
  assert.equal(w.wodTitle(wod), "AMRAP 12 דק׳");
  const saved = (await w.dbLoadWodEntries()).find((x) => x.wodId === wod.id);
  assert.deepEqual(saved.scaledWeights, [16, 16, 0], "one scaled weight per weighted movement");
  const sheet = openSheet(w, saved.id);
  const m = moves(sheet);
  assert.match(m[0], /16 ק״ג\s*Rx 20$/, "the scaled weight on its movement, the Rx weight under it");
  assert.equal(sheet.querySelector('[data-wod-field="scaled"]'), null, "no loose scaled weight");
});

test("benchmarks: For Time with a scheme, AMRAP with its minutes, a chipper, rounds", async () => {
  const w = await bootApp();
  const fran = await logged(w, null, { wodId: "fran", scoreType: "time", timeSeconds: 245, rx: true });
  let sheet = openSheet(w, fran.id);
  assert.equal(sheet.querySelector("#wodSheetTitle").textContent.trim(), "Fran");
  assert.equal(sheet.querySelector('[data-wod-field="format"]').textContent, "For Time · 21-15-9");
  assert.match(sheet.querySelector('[data-wod-field="result"]').textContent, /4:05\s*Rx/);
  assert.deepEqual(moves(sheet), ["תראסטרים Thrusters", "מתח Pull-ups"]);
  w.closeWodSheet();
  const cindy = await logged(w, null, { wodId: "cindy", scoreType: "amrap", rounds: 18, reps: 7, rx: "plus" });
  sheet = openSheet(w, cindy.id);
  assert.equal(sheet.querySelector('[data-wod-field="format"]').textContent, "AMRAP 20 דק׳");
  assert.match(sheet.querySelector('[data-wod-field="result"]').textContent, /18 סבבים \+ 7 חזרות\s*Rx\+/);
  assert.equal(moves(sheet).length, 3);
  w.closeWodSheet();
  const murph = await logged(w, null, { wodId: "murph", scoreType: "time", timeSeconds: 3000, rx: true });
  sheet = openSheet(w, murph.id);
  assert.match(sheet.querySelector('[data-wod-field="format"]').textContent, /צ'יפר/);
  assert.equal(moves(sheet).length, 5);
  w.closeWodSheet();
  const helen = await logged(w, null, { wodId: "helen", scoreType: "time", timeSeconds: 600, rx: true });
  sheet = openSheet(w, helen.id);
  assert.equal(sheet.querySelector('[data-wod-field="format"]').textContent, "For Time · 3 סבבים");
  assert.match(moves(sheet)[1], /^21 קטלבל סווינג KB swings$/);
  // Every library WOD reads back as a list.
  for (const wod of w.allWods()) assert.ok(w.wodPlan(wod).moves.length > 0, `${wod.id} has movements`);
});

test("EMOM, Tabata and Load custom WODs, and nothing at zero", async () => {
  const w = await bootApp();
  const emom = { id: "customwod-emom", name: "EMOM של שישי", category: "Custom", scoreType: "emom", desc: "",
    emomMinutes: 12, emomMovements: ["Burpees", "Rest", "Power Clean"], emomMovementTypes: ["reps", "rest", "reps"], emomTargetReps: [10, 0, 5], emomTargetDurations: [0, 0, 0], emomTargetWeights: [0, 0, 60] };
  const e1 = await logged(w, emom, { scoreType: "emom", emomReps: [10, 5], rx: true });
  let sheet = openSheet(w, e1.id);
  assert.equal(sheet.querySelector('[data-wod-field="format"]').textContent, "EMOM 12 דק׳ · תחנה בכל דקה, לפי הסדר");
  assert.deepEqual(moves(sheet), ["10 ברפי Burpees", "מנוחה", "5 פאואר קלין Power Clean 60 ק״ג"]);
  assert.match(sheet.querySelector('[data-wod-field="result"]').textContent, /10 · 5 חזרות/);
  w.closeWodSheet();
  const tabata = { id: "customwod-tabata", name: "wod", category: "Custom", scoreType: "amrap", desc: "Tabata 4: 20 Air Squat" };
  const e2 = await logged(w, tabata, { scoreType: "amrap", rounds: 0, reps: 120, rx: true });
  sheet = openSheet(w, e2.id);
  assert.equal(sheet.querySelector("#wodSheetTitle").textContent.trim(), "Tabata 4 דק׳");
  assert.match(sheet.querySelector('[data-wod-field="format"]').textContent, /20 שנ׳ עבודה/);
  assert.equal(sheet.querySelector('[data-wod-field="result"]').textContent.replace(/\s+/g, " ").trim(), "120 חזרות Rx", "no 0 rounds");
  w.closeWodSheet();
  const load = { id: "customwod-load", name: "1RM Clean", category: "Custom", scoreType: "load", desc: "1 Clean" };
  const e3 = await logged(w, load, { scoreType: "load", weight: 100, rx: true });
  assert.equal(w.wodRowText(e3), "1RM Clean · 100 ק״ג · Rx");
  sheet = openSheet(w, e3.id);
  assert.equal(sheet.querySelector('[data-wod-field="partner"]'), null, "no empty partner");
  assert.equal(sheet.querySelector('[data-wod-field="notes"]'), null, "no empty notes");
  assert.equal(w.wodScoreText({ scoreType: "time", timeSeconds: 0 }), "", "no 0:00");
});

test("the builder: the name is optional, an AMRAP has minutes, a For Time has rounds", async () => {
  const w = await bootApp();
  w.openWodBuilder();
  w.document.querySelector("[data-action='builder-set-format'][data-format='amrap']").click();
  assert.equal(w.document.querySelector('.stepper-val[data-action="builder-time-cap"]').value, "12");
  w.createWodFromBuilder();
  const amrap = w.allWods().find((x) => x.autoName);
  assert.ok(amrap, "saved without a name");
  assert.equal(w.wodTitle(amrap), "AMRAP 12 דק׳");
  w.openWodBuilder();
  w.document.getElementById("wodBuilderName").value = "Three rounds";
  w.document.querySelector("[data-action='builder-set-format'][data-format='time']").click();
  w.applyFieldValue("builder-rounds", "rounds", 3);
  w.createWodFromBuilder();
  const ft = w.allWods().find((x) => x.name === "Three rounds");
  assert.equal(ft.rounds, 3);
  assert.deepEqual(w.wodMetaParts(ft, w.wodPlan(ft)), ["For Time", "3 סבבים"]);
  const clean = w.sanitizeCustomWod({ ...ft, autoName: true });
  assert.equal(clean.rounds, 3);
  assert.equal(clean.autoName, true);
  const entry = w.sanitizeWodEntry({ id: "x", wodId: ft.id, date: TODAY, scoreType: "time", timeSeconds: 60, rx: false, scaledWeights: [16, "a", 2000] });
  assert.deepEqual(entry.scaledWeights, [16, 0, 1000], "clamped like every weight");
});
