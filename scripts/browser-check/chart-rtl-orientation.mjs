#!/usr/bin/env node
// The progress chart's time axis, asserted on painted pixels.
//
// BL-104 (S4, decided 2026-12-10, docs/circles/decisions.md): every chart draws time LEFT TO
// RIGHT, oldest at the left, so a gain rises; the words around it stay RTL and the chart says
// "משמאל לימין: מהישן לחדש". This reverses the 8afbc57 mirror described below, on purpose. The
// checks now hold the new direction with the same rigour: the ends, every step, the rise, the
// labels travelling with their points, and the sentence.
//
// THE BUG (8afbc57). renderChart() placed point i at `padX + i * step`:
// oldest at the left edge, newest at the right, inside a page that is
// `dir="rtl"` from <html> down. A Hebrew reader starts at the RIGHT, so
// they read the line newest-to-oldest, and a member whose lifts had been
// climbing for six weeks saw a line falling away in front of them. Every
// progress chart in the app meant the opposite of what its data said, for
// its entire audience. A design review caught it; not one persona did,
// which is the point — a chart that is upside down is not visibly broken,
// it is just wrong, and it is wrong about the single thing a member opens
// the history tab to find out.
//
// The fix mirrors x (`w - padX - i * step`), mirrors the date labels'
// rotation and anchor with it, and flips the wide-chart scroll box to
// dir="ltr" so it still opens on the newest end.
//
// WHY THIS FILE HAS TO EXIST. Nothing asserts any of it. There are two
// chart test files — test/wod-history-chart.test.mjs and
// test/chart-accessible-name.test.mjs — and neither looks at x at all; the
// second deliberately covers the aria-label, which is the one part of the
// chart that carries no direction. The commit message records the
// measurement that proved the fix ("oldest 01.09 sits at cx=276 and newest
// 07.09 at cx=24") and that measurement was taken by hand, once. Reverting
// the mirror today breaks no test in the repo.
//
// This is measured in Chromium rather than asserted on cx attributes,
// because cx is not where the point lands: the SVG is scaled by its
// viewBox against a percentage width, and the wide variant sits in a
// horizontally scrolling box with its own direction. Painted rects are the
// thing a member's eye actually receives.
//
// Usage:
//   node chart-rtl-orientation.mjs                 # local working tree
//   TARGET_URL=<url> node chart-rtl-orientation.mjs # a deployed site
import { chromium } from "playwright";
import { resolveTarget } from "./lib/target.mjs";
import { switchTab, dismissWelcomeModal, selectMovement, dismissCelebrationIfOpen, consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";
import { localISO } from "./lib/clock.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const target = await resolveTarget();
console.log(`Target: ${target.url}${target.local ? " (local static server)" : ""}`);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "he-IL" });
const errors = await consoleErrorCollector(page);

await installMockCloud(page);
await page.goto(target.url, { waitUntil: "networkidle" });
await page.waitForSelector("#app", { state: "visible" });
await dismissWelcomeModal(page);

const htmlDir = await page.evaluate(() => getComputedStyle(document.documentElement).direction);
check("the app really is RTL, which is the entire premise of this check", htmlDir === "rtl", htmlDir);

await selectMovement(page, "Strict");

// Four sessions on four consecutive days, strictly ascending. Ascending is
// load-bearing: on a flat series a mirrored chart and an un-mirrored one
// are the same picture, and every assertion below would hold either way.
// Logged through the real form, including #logDateInput, so this exercises
// the shipped path rather than a fixture pushed into IndexedDB.
const today = new Date();
const session = [];
for (let i = 3; i >= 0; i--) {
  const d = new Date(today);
  d.setDate(today.getDate() - i);
  session.push({ date: localISO(d), weight: 60 + (3 - i) * 5 });
}
for (const { date, weight } of session) {
  // BL-22: the date field is a button carrying its value; this is what the sheet does on a pick.
  await page.evaluate((v) => { const el = document.getElementById("logDateInput"); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }, date);
  await page.fill("[data-field='weight'].stepper-val", String(weight));
  await page.dispatchEvent("[data-field='weight'].stepper-val", "change");
  await page.fill("[data-field='reps'].stepper-val", "5");
  await page.dispatchEvent("[data-field='reps'].stepper-val", "change");
  await page.click("[data-action='save-set']");
  await page.waitForTimeout(300);
  await dismissCelebrationIfOpen(page);
}

// The history tab opens on a list of exercises; the chart belongs to one of
// them and appears once it is picked.
await switchTab(page, "tabHistoryBtn");
await page.waitForTimeout(300);
await page.click(`.li[data-action='select-history']:has-text("Strict Press")`);
await page.waitForTimeout(300);
// BL-107: the lift page's S4 chart (renderLiftChart), inside the hero card.
await page.waitForSelector("#historyListArea .lift-card svg.lift-chart circle", { timeout: 5000 });

// renderChart() emits its circles in data order — oldest first — so the
// first and last circles are the two ends of the series.
const plot = await page.evaluate(() => {
  const card = document.querySelector("#historyListArea .lift-card");
  // The card holds more than one <svg> — the trend arrow beside the "+5.8
  // ק"ג" headline is one too. The plot is the one with data points in it.
  const svg = [...card.querySelectorAll("svg")].find((s) => s.querySelector("circle"));
  if (!svg) return { n: 0, points: [], labels: [], note: "" };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const texts = [...svg.querySelectorAll("text")].filter((t) => !t.textContent.includes("שיא")); // PR labels are not date labels
  return {
    n: svg.querySelectorAll("circle").length,
    points: [...svg.querySelectorAll("circle")].map(box),
    labels: texts.map((t) => t.textContent),
    labelPoints: texts.map(box),
    note: (card.textContent || "").replace(/\s+/g, " ").trim(),
  };
});

check("the chart plotted all four sessions", plot.n === 4, String(plot.n));

if (plot.n === 4) {
  const oldest = plot.points[0];
  const newest = plot.points[plot.n - 1];

  // The fix, stated as the thing a reader experiences.
  check(
    "the OLDEST session is painted on the left and the NEWEST on the right",
    oldest.x < newest.x,
    `oldest x=${Math.round(oldest.x)}, newest x=${Math.round(newest.x)}`,
  );
  // Not just the two ends: every step of the series has to march leftwards,
  // or the middle of the chart still reads backwards.
  const marchesLeft = plot.points.every((p, i) => i === 0 || p.x > plot.points[i - 1].x);
  check("and every point in between marches rightwards, so the whole line reads left-to-right", marchesLeft, JSON.stringify(plot.points.map((p) => Math.round(p.x))));

  // The meaning: read the way this page is read, the improving series must
  // climb. Screen y grows downwards, so higher on screen is a smaller y.
  const climbsWhenReadRTL = plot.points.every((p, i) => i === 0 || p.y < plot.points[i - 1].y);
  check(
    "an improving series therefore RISES from left to right",
    climbsWhenReadRTL,
    JSON.stringify(plot.points.map((p) => Math.round(p.y))),
  );

  // The control, in the same spirit as the other geometry checks here: the
  // sample has to be capable of showing the bug. If the series were flat,
  // or a single point, "it rises right-to-left" would be true of the
  // un-mirrored chart too and this file would be proving nothing.
  const ySpread = Math.max(...plot.points.map((p) => p.y)) - Math.min(...plot.points.map((p) => p.y));
  check(
    "control: the sample actually has a direction to get wrong (the line is not flat)",
    ySpread > 10,
    `vertical spread ${Math.round(ySpread)}px — under ~10px this check could not tell a mirrored chart from an un-mirrored one`,
  );

  // Labels must travel with their points. Mirroring the plot and leaving
  // the dates behind produces a chart that is confidently mislabelled,
  // which is worse than the original bug.
  // BL-107: two dates, the first and the last, level under the line (S4: no rotated label per point).
  const labelsRun = plot.labels.length === 2 && plot.labelPoints[0].x < plot.labelPoints[1].x;
  check("the first date sits at the left end and the last at the right", labelsRun,
    `${JSON.stringify(plot.labels)} at x=${JSON.stringify(plot.labelPoints.map((p) => Math.round(p.x)))}`);
  const labelsNearEnds = plot.labelPoints.length === 2 && Math.abs(plot.labelPoints[0].x - plot.points[0].x) < 50 && Math.abs(plot.labelPoints[1].x - plot.points[plot.n - 1].x) < 50;
  check("and each date sits under the session it belongs to", labelsNearEnds);
  const level = plot.labelPoints.length === 2 && Math.abs(plot.labelPoints[0].y - plot.labelPoints[1].y) < 2;
  check("the dates are level, not rotated", level);

  // Direction is not self-evident from a line. The chart says which way it
  // runs, for the same reason the rest of the app says what a number is
  // built from.
  check("the chart states its own direction in words", plot.note.includes("משמאל לימין: מהישן לחדש"), plot.note.slice(0, 120));
}

check("no console errors", errors.length === 0, errors.join(" | "));

await browser.close();
await target.close();
console.log(failed ? "\nchart-rtl-orientation: FAILED" : "\nchart-rtl-orientation: all checks passed");
process.exit(failed ? 1 : 0);
