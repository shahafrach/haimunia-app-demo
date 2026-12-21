// BL-148. The owner, from his iPhone (2026-12-21): "Like this you can't follow what the
// workout was." A logged WOD showed the word "אימון" as its title, its movements as one
// English run-on line, "סבבים (AMRAP)" with no time, "5 סבבים + 0 חזרות", a scaled weight
// with no movement, and a day row "20 @ 5+0 ק״ג · מותאם (Scaled)".
// A WOD now reads like the gym whiteboard: the name (or format and time), a big result with
// Rx/Scaled, then one movement per line, Hebrew first, with its weight. Every WOD type.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp, bootCommunity, answerWodRx, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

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
  // BL-149: the older single scaled weight, two weighted movements: each row already shows a weight,
  // so no trailing "משקל מותאם" line repeats one of them.
  assert.equal(sheet.querySelector('[data-wod-field="scaled"]'), null, "no repeated scaled weight under per-movement weights");
  assert.equal(w.wodRowText(e), "AMRAP · 5 סבבים · Scaled", "the day and Home rows");
  assert.match(w.renderDayEntriesListHtml([], [e]), /wod-row-line/);
  assert.match(w.renderHomeToday(), /AMRAP<\/bdi><\/b> · /);
  const share = w.communityShareCandidateFor("wod_entry", e.id);
  assert.equal(share.title, "AMRAP");
  assert.equal(share.resultText, "5 סבבים · Scaled", "the share text reads the same way");
});

test("BL-149: an old WOD with one scaled weight and no weight on any movement keeps its scaled line", async () => {
  const w = await bootApp();
  const wod = { id: "customwod-bare", name: "אימון", category: "Custom", scoreType: "amrap", desc: "20 Burpees, 18 Bike (Calories)" };
  await w.dbAddCustomWod(wod);
  await w.reloadFromDb();
  const e = await logged(w, null, { wodId: wod.id, scoreType: "amrap", rounds: 5, reps: 0, rx: false, scaledWeight: 20 });
  const sheet = openSheet(w, e.id);
  assert.ok(!moves(sheet).some((m) => /ק״ג/.test(m)), "no movement shows a weight");
  assert.match(sheet.querySelector('[data-wod-field="scaled"]').textContent, /משקל מותאם: 20 ק״ג/);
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
  assert.match(m[1], /16 ק״ג$/, "no Rx hint where the scaled weight equals Rx");
  assert.equal(sheet.querySelector('[data-wod-field="scaled"]'), null, "no loose scaled weight");
});

test("benchmarks: For Time with a scheme, AMRAP with its minutes, a chipper, rounds", async () => {
  const w = await bootApp();
  const fran = await logged(w, null, { wodId: "fran", scoreType: "time", timeSeconds: 245, rx: true });
  let sheet = openSheet(w, fran.id);
  assert.equal(sheet.querySelector("#wodSheetTitle").textContent.trim(), "Fran");
  assert.equal(sheet.querySelector('[data-wod-field="format"]').textContent, "For Time · 21-15-9 · Rx: תראסטר 43/29 ק״ג", "the benchmark's Rx loads");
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
  assert.equal(sheet.querySelector('[data-wod-field="format"]').textContent, "For Time · 3 סבבים · Rx: קטלבל 24/16 ק״ג");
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

// ---- Daily use (WP-DAILY-2): the class WOD from the whiteboard, fast, and right a month later ----

test("WOD של היום from Home: 5 taps and 2 typed fields to a saved AMRAP 12 with its movements", async () => {
  const w = await bootCommunity(createMockSupabase(), { syncEnabled: false });
  let taps = 0;
  const tap = (sel) => { taps++; w.document.querySelector(sel).click(); };
  w.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!w.document.querySelector("[data-home-composer]"), 4000);
  tap('[data-action="home-mode"][data-v="wod"]');
  taps--; // the segment is where Home's WOD card lives, not part of the path when it is the last one used
  tap("[data-home-wod-today]");
  tap("[data-action='builder-set-format'][data-format='amrap']");
  const board = w.document.getElementById("wodBuilderBoard");
  board.value = "30 KB Swings 24kg\n20 Burpees\n10 Thrusters 40kg"; // typed field 1
  tap("[data-action='create-wod']");
  await waitFor(() => w.haimuniaActiveTab === "wod" && !!w.document.querySelector("[data-field='wodRounds']"), 3000, 5, "straight to the result");
  w.applyFieldValue("wod-step", "wodRounds", 6); // typed field 2
  tap('[data-action="set-rx"][data-rx="1"]');
  await w.saveWod(); taps++;
  assert.ok(taps <= 6, `${taps} taps`);
  const wod = w.allWods().find((x) => x.autoName);
  assert.equal(w.wodTitle(wod), "AMRAP 12 דק׳");
  assert.deepEqual(w.wodPlan(wod).moves.map((m) => [m.reps, m.he, m.kg]), [["30", "קטלבל סווינג", 24], ["20", "ברפי", 0], ["10", "תראסטר", 40]]);
  const e = (await w.dbLoadWodEntries())[0];
  assert.equal(w.wodRowText(e), "AMRAP 12 דק׳ · 6 סבבים · Rx");
});

test("a rep scheme round-trips, and the same AMRAP 12 built twice is two WODs with no false record", async () => {
  const w = await bootApp();
  w.openWodBuilder();
  w.document.querySelector("[data-action='builder-set-format'][data-format='time']").click();
  w.document.getElementById("wodBuilderBoard").value = "Thrusters 43kg\nPull-ups";
  w.document.getElementById("wodBuilderScheme").value = "21-15-9";
  w.createWodFromBuilder();
  const ft = w.allWods().find((x) => x.autoName);
  assert.equal(ft.scheme, "21-15-9");
  assert.equal(ft.desc, "21-15-9 Thrusters 43kg, Pull-ups", "and in the description");
  assert.deepEqual(w.wodPlan(ft).moves.map((m) => [m.he, m.kg]), [["תראסטר", 43], ["מתח", 0]]);
  assert.equal(w.sanitizeCustomWod(ft).scheme, "21-15-9", "kept through a reload");
  assert.match(w.wodMetaParts(ft, w.wodPlan(ft)).join(" · "), /21-15-9/);
  for (const rounds of [5, 6]) {
    w.openWodBuilder();
    w.document.querySelector("[data-action='builder-set-format'][data-format='amrap']").click();
    w.createWodFromBuilder();
    w.applyFieldValue("wod-step", "wodRounds", rounds);
    answerWodRx(w, true);
    await w.saveWod();
  }
  const amraps = w.allWods().filter((x) => x.autoName && x.scoreType === "amrap");
  assert.equal(amraps.length, 2, "two dated WODs");
  assert.notEqual(amraps[0].name, amraps[1].name);
  const saved = await w.dbLoadWodEntries();
  assert.equal(saved.filter((x) => x.isPR).length, 0, "the second is not a record against a different workout");
});

test("EMOM reads as rounds done, Rx gets a note too, and the results list shows Scaled with its load", async () => {
  const w = await bootApp();
  await w.addCustomWod("EMOM 10", "emom", "", { emomMinutes: 10, emomMovements: ["Burpees", "Power Clean"], emomMovementTypes: ["reps", "reps"], emomTargetReps: [10, 5], emomTargetDurations: [0, 0], emomTargetWeights: [0, 60] });
  w.document.getElementById("tabWodBtn").click();
  answerWodRx(w, true);
  w.render();
  assert.ok(w.document.querySelector("[data-wod-emom-score]"), "rounds done is the score");
  const note = w.document.getElementById("wodNotesInput");
  assert.ok(note, "a note for an Rx WOD");
  note.value = "ברפי ברצף"; note.dispatchEvent(new w.Event("input", { bubbles: true }));
  await w.saveWod();
  let e = (await w.dbLoadWodEntries())[0];
  assert.equal(e.emomRounds, 10);
  assert.equal(e.notes, "ברפי ברצף");
  assert.equal(w.wodScoreText(e), "כל 10 הסבבים");
  assert.equal(w.wodScoreText({ ...e, emomRounds: 8, weight: 40 }), "8 מתוך 10 סבבים · 40 ק״ג");
  const fran = { id: "e-fran", wodId: "fran", date: TODAY, ts: 1, scoreType: "time", timeSeconds: 338, rx: false, scaledWeight: 30 };
  await w.dbPutWodEntry(fran); await w.reloadFromDb();
  assert.equal(w.formatWodBest("fran"), "5:38 · Scaled", "the all-time best says it was Scaled");
  assert.equal(w.formatWodBest(e.wodId), "כל 10 הסבבים", "an EMOM's line is its result, not a dash");
  assert.equal(w.sanitizeWodEntry({ ...e, emomRounds: 8, weight: 40 }).emomRounds, 8);
});

test("builder search finds Thrusters in English plural and in Hebrew; a circle partner makes a day together", async () => {
  const w = await bootApp();
  w.openWodBuilder();
  for (const q of ["Thrusters", "תראסטר", "pull ups"]) {
    w.renderWodBuilderMovements(q);
    assert.ok(w.document.getElementById("wodBuilderMovements").textContent.match(/Thruster|Pull-Ups/), `"${q}" finds it`);
  }
  const e = w.sanitizeWodEntry({ id: "p1", wodId: "fran", date: TODAY, scoreType: "time", timeSeconds: 300, rx: true, partnerTag: "דנה", partnerUserId: "u-dana" });
  assert.equal(e.partnerUserId, "u-dana");
  await w.dbPutWodEntry({ ...e, ts: 1 }); await w.reloadFromDb();
  assert.deepEqual(w.communityWodPartnerDays(TODAY.slice(0, 7)), { [TODAY]: ["u-dana"] });
});
