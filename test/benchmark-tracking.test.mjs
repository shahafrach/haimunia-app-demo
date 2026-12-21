// Benchmark tracking on the progress screen, behind club_features.benchmarks.
//
// WHAT THIS IS. Eight named workouts (Fran, Grace, Helen, Diane, Cindy, Murph,
// Isabel, Karen), each with every attempt, the best result, a chart, and a reminder once an attempt goes
// stale. It stores nothing: an attempt is the wod_entry or strength_entry the
// app has always written, which is what makes "it syncs like other records"
// true rather than something this branch had to build.
//
// THE THREE THINGS THIS FILE IS FOR:
//
//  1. THE BEST, PER SCORE TYPE. A benchmark's best is the LOWEST number for a
//     time and the HIGHEST for everything else, and an EMOM has no comparable
//     score at all. Get the direction wrong for one type and the app tells a
//     member their slowest Fran is their record - in a section whose entire
//     purpose is that number.
//  2. THE KEY OFF. Off is where every club starts (202609190002 seeds the row
//     disabled) and where every member who never signed into the community
//     layer stays. That state must be exactly the progress screen that
//     shipped before - not a half-rendered section, not an empty heading.
//  3. NO SECOND STORE. private_records' record_type is a check constraint
//     (202608260001) and this branch adds no migration, so an attempt that
//     did not go out as one of the existing types would not sync at all.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp, answerWodRx, waitFor } from "./helpers/boot.mjs";

// The eight, in the order the section renders them. Spelled out rather than
// read off app.js: this list is the product decision, and a test that derives
// it from the source cannot notice the source changing.
const THE_EIGHT = ["fran", "grace", "helen", "diane", "cindy", "murph", "isabel", "karen"];

function turnKeyOn(window) {
  // The benchmarks section has no admin switch any more (the club_features
  // table went with the staff); it is always on, so this only repaints.
  window.render();
}
function openProgress(window) {
  window.document.getElementById("tabHistoryBtn").click();
}
const area = (window) => window.document.getElementById("benchmarkArea");
const rows = (window) => [...window.document.querySelectorAll('[data-action="toggle-benchmark"]')];
const rowFor = (window, id) => rows(window).find((b) => b.dataset.id === id);
const attemptRows = (window) => [...window.document.querySelectorAll("[data-benchmark-attempt]")];
function daysAgo(window, n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return window.localISODate(d);
}
// Seeds an attempt the way a previous session would have left one: straight
// into the store the app reads, then back through reloadFromDb()'s real
// sanitizers. Going through saveWod() instead would tie every test below to
// today's date, and dates are half of what this feature is about.
async function seedWod(window, wodId, date, score, rx = true) {
  const w = window.wodById(wodId);
  const entry = {
    id: window.uid("wod"), wodId, date, scoreType: w.scoreType, rx,
    ts: new Date(`${date}T09:00:00`).getTime(),
  };
  if (w.scoreType === "time") entry.timeSeconds = score;
  else { entry.rounds = score.rounds; entry.reps = score.reps; }
  await window.dbPutWodEntry(entry);
  await window.reloadFromDb();
  return entry.id;
}
async function seedLift(window, name, date, weight, reps) {
  let movement = window.allMovements().find((m) => m.name === name);
  if (!movement) {
    await window.addMovement(name, "Squat");
    movement = window.allMovements().find((m) => m.name === name);
  }
  await window.dbPut({
    id: window.uid("set"), exerciseId: movement.id, date, type: "reps",
    weight, reps, sets: 1, ts: new Date(`${date}T09:00:00`).getTime(),
  });
  await window.reloadFromDb();
  return movement;
}

// ===========================================================================
// 1. The best result, per score type
// ===========================================================================

test("a time benchmark's best is the FASTEST attempt, not the biggest number", async () => {
  const window = await bootApp();
  const attempts = [
    { id: "a", date: "2026-01-01", value: 320 }, // 5:20
    { id: "b", date: "2026-03-01", value: 245 }, // 4:05
    { id: "c", date: "2026-06-01", value: 402 }, // 6:42
  ];
  const best = window.benchmarkBest(attempts, "time");
  assert.equal(best.id, "b", "4:05 is the Fran to be proud of; 6:42 is the one to beat");
  assert.equal(best.value, 245);
  // The same rule the WOD tab already applies, read off the one function both
  // use - so this can never become "lowest here, highest there".
  assert.equal(window.scoreLowerIsBetter("time"), true);
});

test("an AMRAP's best is the most work, with rounds outranking reps", async () => {
  const window = await bootApp();
  // scoreValue()'s encoding: rounds * 1000 + reps. 4 rounds + 30 reps is a
  // bigger raw rep count than 5 rounds + 0, and still the smaller score.
  const attempts = [
    { id: "a", date: "2026-01-01", value: 4 * 1000 + 30 },
    { id: "b", date: "2026-02-01", value: 5 * 1000 + 0 },
    { id: "c", date: "2026-03-01", value: 4 * 1000 + 31 },
  ];
  assert.equal(window.benchmarkBest(attempts, "amrap").id, "b", "a completed round beats a part-finished one");
  assert.equal(window.scoreLowerIsBetter("amrap"), false);
  // And within the same round count, reps decide.
  assert.equal(window.benchmarkBest(attempts.filter((a) => a.id !== "b"), "amrap").id, "c");
});

test("a load benchmark's best is the heaviest", async () => {
  const window = await bootApp();
  const attempts = [
    { id: "a", date: "2026-01-01", value: 100 },
    { id: "b", date: "2026-02-01", value: 122.5 },
    { id: "c", date: "2026-03-01", value: 117.5 },
  ];
  assert.equal(window.benchmarkBest(attempts, "load").id, "b");
  assert.equal(window.scoreLowerIsBetter("load"), false);
});

test("an EMOM has no single comparable score, so it has no best at all", async () => {
  const window = await bootApp();
  // scoreValue() returns 0 for every EMOM entry by construction - "10 of A, 8
  // of B" does not reduce to one number. Returning 0 here instead of null
  // would put a fake record on the screen with a real date next to it.
  assert.equal(window.benchmarkBest([{ id: "a", date: "2026-01-01", value: 0 }], "emom"), null);
});

test("nothing to compare is null, not zero, and junk values never win", async () => {
  const window = await bootApp();
  assert.equal(window.benchmarkBest([], "time"), null, "no attempts is no best");
  assert.equal(window.benchmarkBest(undefined, "load"), null);
  // A row whose score did not survive sanitising must not become the record
  // by being NaN/undefined in a comparison that quietly answers false.
  const mixed = [{ id: "a", date: "2026-01-01", value: NaN }, { id: "b", date: "2026-02-01", value: 90 }];
  assert.equal(window.benchmarkBest(mixed, "load").id, "b");
});

test("a matched result is not a new best - the earlier attempt keeps it", async () => {
  const window = await bootApp();
  const attempts = [
    { id: "first", date: "2026-01-01", value: 300 },
    { id: "again", date: "2026-05-01", value: 300 },
  ];
  assert.equal(window.benchmarkBest(attempts, "time").id, "first",
    "equalling your Fran is not beating it, which is the same call saveWod() makes");
  assert.equal(window.benchmarkBest(attempts, "load").id, "first");
});

// ===========================================================================
// 2. The screen
// ===========================================================================

test("a new member sees no list of untried benchmarks; one tried benchmark is its only row (BL-115)", async () => {
  // Reversed by BL-115 (5.2.0 review, item 12): eight "טרם נוסה" rows were the first thing a new
  // member met under שיאים. The named WODs live in the library (יומן › WOD), where they are logged.
  const window = await bootApp();
  turnKeyOn(window);
  openProgress(window);
  assert.equal(rows(window).length, 0, "no untried rows");
  assert.equal(area(window).firstElementChild, null, "and no empty heading");
  for (const id of THE_EIGHT) assert.ok(window.wodById(id), `${id} is still a real WOD_LIBRARY entry`);
  await seedWod(window, "fran", daysAgo(window, 3), 300, true);
  openProgress(window);
  assert.deepEqual(rows(window).map((b) => b.dataset.id), ["wod:fran"]);
});

test("an attempt shows up with its best, its history and a chart", async () => {
  const window = await bootApp();
  await seedWod(window, "fran", daysAgo(window, 30), 320);
  await seedWod(window, "fran", daysAgo(window, 10), 245);
  turnKeyOn(window);
  openProgress(window);

  const row = rowFor(window, "wod:fran");
  assert.match(row.textContent, /4:05/, "the headline is the fastest attempt, formatted as a clock");
  assert.equal(row.getAttribute("aria-expanded"), "false");

  row.click();
  const card = area(window).querySelector(".chart-card");
  assert.ok(card, "tapping opens the detail card");
  assert.equal(rowFor(window, "wod:fran").getAttribute("aria-expanded"), "true");
  // [role='img'], not svg[role='img'], since the compact state landed: this
  // benchmark has two attempts, and renderChart() no longer draws a 174px
  // plot for fewer than three points - it draws the same points as a compact
  // readout instead (a real-phone report, see renderCompactChart in app.js).
  // What this line is actually about is unchanged and is what it still
  // asserts: this screen renders THE shared chart component, with the
  // accessible summary that component owns, rather than a second one of its
  // own. scripts/browser-check/training-log-polish.mjs measures the heights
  // on both sides of the threshold; test/chart-accessible-name.test.mjs pins
  // which markup each side emits.
  const chart = card.querySelector("[role='img']");
  assert.ok(chart, "the existing chart component, not a new one");
  assert.match(chart.getAttribute("aria-label"), /גרף התקדמות/,
    "including the summary it exposes to assistive tech");
  // Every attempt, not just the record.
  assert.equal(attemptRows(window).length, 2, "every attempt over time, not only the record");
  assert.match(card.textContent, /5:20/, "the slower attempt is still the member's own history");
  assert.match(card.textContent, /4:05/);
  assert.match(card.textContent, /שיא/, "and the record row is marked as such");
});

test("a logged lift is not a benchmark row - it already has its card in the exercises list above", async () => {
  const window = await bootApp();
  const mov = await seedLift(window, "Test Bench Squat", daysAgo(window, 20), 100, 5);
  turnKeyOn(window);
  openProgress(window);

  assert.ok(window.bestEst1RM(mov.id) > 0, "the lift has an estimated 1RM to show");
  assert.ok(rows(window).every((b) => b.dataset.id.startsWith("wod:")), "no lift rows (BL-115: and no untried benchmark rows)");
  assert.equal(area(window).textContent.includes("Test Bench Squat"), false, "the lift's name is not in the section");
  assert.equal(window.benchmarkItems().some((i) => i.kind !== "wod"), false);
});

test("Rx and scaled are not one line - the chart and the best come from one bucket, the list shows both", async () => {
  const window = await bootApp();
  await seedWod(window, "fran", daysAgo(window, 200), 380, true);        // 6:20 Rx
  await seedWod(window, "fran", daysAgo(window, 20), 305, false);        // 5:05 scaled
  turnKeyOn(window);
  openProgress(window);

  const row = rowFor(window, "wod:fran");
  // WP-DAILY-3: the row shows the best of each effort, each on its own tagged line, so a scaled 5:05 is
  // never read as a faster Fran (the defect the 2026-09-11 hunt fixed in bestWodScore()).
  const lines = [...row.querySelectorAll(".rec-bench")].map((l) => l.textContent.replace(/\s+/g, " "));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Rx 6:20/, "the prescribed best first");
  assert.match(lines[1], /^מותאם 5:05/, "the scaled best on its own line, tagged");

  row.click();
  const card = area(window).querySelector(".chart-card");
  assert.equal(attemptRows(window).length, 2, "both attempts are still the member's own history");
  assert.match(card.textContent, /מותאם/, "with the scaled one tagged as such");
  assert.match(card.textContent, /הגרף והשיא מציגים את הניסיונות במלא \(Rx\) בלבד/,
    "and the card says which bucket the picture is of, rather than leaving a member to count dots");
});

// ===========================================================================
// 3. The retest reminder
// ===========================================================================

test("a benchmark goes stale after 90 days, and says so in the app", async () => {
  const window = await bootApp();
  await seedWod(window, "grace", daysAgo(window, 91), 180);
  turnKeyOn(window);
  openProgress(window);

  const row = rowFor(window, "wod:grace");
  assert.ok(row.querySelector("[data-benchmark-retest]"), "91 days is past the quarter");
  assert.match(area(window).textContent, /לא נבדק/, "and the section says so at the top, not only on the row");
  assert.match(area(window).textContent, /Grace/, "naming which one");
  row.click();
  assert.match(area(window).querySelector(".chart-card").textContent, /עברו 91 יום/,
    "the card says how long it has been, not just that it is long");
});

test("exactly 90 days is not yet stale - the reminder is 'older than', not 'at'", async () => {
  const window = await bootApp();
  await seedWod(window, "helen", daysAgo(window, 90), 600);
  turnKeyOn(window);
  openProgress(window);
  assert.equal(rowFor(window, "wod:helen").querySelector("[data-benchmark-retest]"), null);
  assert.equal(area(window).querySelectorAll("[data-benchmark-retest]").length, 0);
});

test("a retest resets the clock even when it is slower than the record", async () => {
  const window = await bootApp();
  await seedWod(window, "isabel", daysAgo(window, 200), 150);
  await seedWod(window, "isabel", daysAgo(window, 4), 190);
  turnKeyOn(window);
  openProgress(window);

  const row = rowFor(window, "wod:isabel");
  assert.equal(row.querySelector("[data-benchmark-retest]"), null,
    "the question is when you last tested it, not when you last beat it");
  assert.match(row.textContent, /2:30/, "and the record is still the 2:30, not the recent 3:10");
});

test("the reminder is in the app and nowhere else - it never becomes a push", async () => {
  const window = await bootApp();
  await seedWod(window, "karen", daysAgo(window, 400), 540);
  turnKeyOn(window);
  openProgress(window);
  assert.ok(area(window).querySelector("[data-benchmark-retest]"), "the reminder is on the screen");
  // The push path is the community layer's (notif_push_pending, gated on
  // club_features.push_notifications). app.js must not reach into it, and a
  // later change that wants to has to change this line to do it.
  const source = [window.renderBenchmarkArea, window.benchmarkSectionHtml, window.renderBenchmarkRow, window.renderBenchmarkCard]
    .map((f) => f.toString()).join("\n");
  assert.equal(/showNotification|pushManager|notif_push|queueNotification/.test(source), false,
    "nothing in this section talks to the notification or push surface");
});

// ===========================================================================
// 4. Offline
// ===========================================================================

test("the section works offline, with no session and no network", async () => {
  const window = await bootApp();
  await seedWod(window, "diane", daysAgo(window, 7), 210);
  openProgress(window);

  // cloud.js is not loaded in this window at all, so if the section renders,
  // it rendered off the disk.
  window.render();
  assert.equal(rows(window).length, 1, "a member who signed in once keeps the section in a basement gym (BL-115: the tried one)");
  assert.match(rowFor(window, "wod:diane").textContent, /3:30/, "with their own results, which were always local");
});

// ===========================================================================
// 5. No second store
// ===========================================================================

test("a benchmark attempt is an ordinary wod_entry, queued through the path every other record uses", async () => {
  const window = await bootApp();
  await window.dbClearSyncOutbox();
  turnKeyOn(window);

  // Logged the way a member logs it: through the WOD tab, at Fran, the same
  // form and the same save this app has always had.
  window.document.getElementById("tabWodBtn").click();
  /* BL-115: the WOD library is the tab's first view */ (typeof d !== "undefined" ? d : window.document).querySelector('[data-action="wod-library"]')?.click();
  window.document.querySelector('[data-action="select-benchmark"][data-id="fran"]').click();
  window.applyFieldValue("wod-step", "wodMinutes", 4);
  window.applyFieldValue("wod-step", "wodSeconds", 5);
  answerWodRx(window, true);
  await window.saveWod();
  await waitFor(() => window.wodEntriesFor("fran").length === 1, 3000);

  const queued = await window.dbLoadSyncOutbox();
  const fran = queued.filter((r) => r.recordType === "wod_entry" && r.payload && r.payload.wodId === "fran");
  assert.equal(fran.length, 1, "the attempt went out as a wod_entry");
  assert.equal(fran[0].id, `wod_entry:${fran[0].recordId}`, "under the id private_records keys it by");

  // THE POINT. private_records.record_type is a check constraint
  // (202608260001) over eight names, and this branch adds no migration - so a
  // 'benchmark_attempt' row would be rejected by Postgres and the attempt
  // would never sync at all. Nothing here may invent a record type.
  const ALLOWED = ["movement", "custom_wod", "strength_entry", "wod_entry", "bodyweight", "measure_type", "measurement", "session_note", "setting"];
  for (const row of queued) {
    assert.ok(ALLOWED.includes(row.recordType),
      `${row.recordType} is not a record_type private_records accepts - adding one needs a migration`);
  }

  // And it is on the progress screen straight away, off the same row.
  openProgress(window);
  assert.match(rowFor(window, "wod:fran").textContent, /4:05/);
});

test("the section writes nothing - opening and browsing it queues no records at all", async () => {
  const window = await bootApp();
  await seedWod(window, "cindy", daysAgo(window, 120), { rounds: 18, reps: 12 });
  await window.dbClearSyncOutbox();
  turnKeyOn(window);
  openProgress(window);

  for (const row of rows(window)) row.click();
  assert.deepEqual(await window.dbLoadSyncOutbox(), [],
    "this is a read over records that already exist; a surface that derives a number must not persist it");
  // Wave 5.8: WP-DAILY-3's row shows the best per effort, in BL-148's whiteboard words.
  assert.match(rowFor(window, "wod:cindy").textContent, /18 סבבים \+ 12 חזרות/, "an AMRAP prints as rounds and reps");
});

test("benchmarks sit below the member's exercises, the order haimunia-app shows", async () => {
  const window = await bootApp();
  await seedLift(window, "Test Bench Order", daysAgo(window, 3), 80, 5);
  await seedWod(window, "grace", daysAgo(window, 4), 200, true); // BL-115: a tried benchmark, so the section shows
  turnKeyOn(window);
  openProgress(window);
  const doc = window.document;
  const exercises = doc.getElementById("historyListArea");
  const bench = area(window);
  assert.ok(bench.firstElementChild, "the section rendered");
  assert.ok(exercises.children.length > 0, "and so did the exercises");
  const FOLLOWING = window.Node.DOCUMENT_POSITION_FOLLOWING;
  assert.ok(exercises.compareDocumentPosition(bench) & FOLLOWING,
    "benchmarks come after the all-time records list, not before it");
  const heading = [...doc.querySelectorAll("h2.section-label")].find((h) => h.textContent.includes("שיאים כלל-זמנים"));
  assert.ok(heading.compareDocumentPosition(bench) & FOLLOWING, "and after its heading and search box");
  assert.ok(bench.compareDocumentPosition(doc.getElementById("bodyweightArea")) & FOLLOWING,
    "and still above bodyweight and measurements");
});
