// BL-150 (solo first): BOX-LOG is a personal training log first. An account is backup and sync between
// the member's own devices; circles are an optional extra. A member in no circle has two tabs (היום,
// יומן), sees no circle words or circle controls anywhere, and reaches circles from one row in Me or
// from an invite link. The tab appears once the member is in a circle.
import "./helpers/pin-now.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCirclesMock, bootCommunity, waitFor, click, membership, TOKEN } from "./helpers/circles.mjs";

const $ = (w, s) => w.document.querySelector(s);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
async function seedLog(window) {
  let i = 0;
  for (const [weight, ago] of [[60, 9], [65, 3], [70, 0]]) {
    await window.dbPut({ id: "seed-" + i, ts: Date.now() - i * 1000 - 86400000 * ago, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight, reps: 5, sets: 1, isPR: false, est1RM: 0, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(ago) });
    i++;
  }
  await window.reloadFromDb();
}
const visibleTabs = (w) => [...w.document.querySelectorAll("#bottomTabBar .tabbtn")].filter((b) => !b.hidden).map((b) => b.id);
/** The text a member can see or hear under `root`: not inside [hidden], nor in a closed <details> body. */
function visibleText(root, skip) {
  let out = "";
  const walk = (n) => {
    if (n.nodeType === 3) { out += n.textContent; return; }
    if (n.nodeType !== 1) return;
    if (n.hidden || (skip && n.matches(skip))) return;
    if (n.tagName === "DETAILS" && !n.open) { const s = n.querySelector("summary"); if (s) walk(s); return; }
    for (const c of n.childNodes) walk(c);
    out += " ";
  };
  if (root) walk(root);
  return out;
}
const CIRCLE_CONTROLS = '[data-community-action="c-share-open"], [data-action="wod-sheet-share"], [data-action="share-achievement"], [data-community-action="ach-share-later"], [data-community-action="c-create-open"], [data-community-action="c-join-open"], [data-action="done-circle"], [data-community-action="c-founder-open"]';
function assertNoCircles(window, where, root, skip) {
  const t = visibleText(root, skip);
  assert.doesNotMatch(t, /מעגל/, `no circle words on ${where}: ${(t.match(/[^.]{0,40}מעגל[^.]{0,40}/) || [""])[0]}`);
  const ctl = [...root.querySelectorAll(CIRCLE_CONTROLS)].filter((el) => !el.closest("[hidden]"));
  assert.equal(ctl.length, 0, `no circle control on ${where}`);
}

test("a member in no circle has two tabs and no circle words in the יומן header or on Home", async () => {
  const mock = createCirclesMock({ circles: [] });
  const window = await bootCommunity(mock, { syncEnabled: true });
  await seedLog(window);
  window.switchAppTab("home");
  await waitFor(() => window.communityCircleIds && mock.callsTo && !!$(window, "[data-home-week]") && $(window, "#tabCommunityBtn") && $(window, "#tabCommunityBtn").hidden, 4000);
  assert.deepEqual(visibleTabs(window), ["tabHomeBtn", "tabJournalBtn"]);
  assertNoCircles(window, "Home", $(window, "#content"));
  window.switchAppTab("calendar");
  await waitFor(() => !!$(window, ".journal-head__sub"), 4000);
  const sub = $(window, ".journal-head__sub").textContent;
  assert.doesNotMatch(sub, /מעגל/);
  assert.match(sub, /מסונכרן|ביומן במכשיר הזה/, "the header says where the log is: synced, or on this device");
});

test("a member in a circle has three tabs, and the tab goes again when the last circle is left", async () => {
  const mock = createCirclesMock({ circles: [membership()] });
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.switchAppTab("home");
  await waitFor(() => visibleTabs(window).length === 3, 4000);
  assert.deepEqual(visibleTabs(window), ["tabHomeBtn", "tabJournalBtn", "tabCommunityBtn"]);
  mock.db.circle_members = [];
  await window.circlesReload();
  window.render();
  await waitFor(() => visibleTabs(window).length === 2, 4000);
});

test("an invite link opens the join flow while the מעגלים tab stays hidden", async () => {
  const mock = createCirclesMock({ circles: [], signedIn: false });
  mock.db.profiles = [];
  const window = await bootCommunity(mock, { url: "https://box.example/app/#invite=" + TOKEN, syncEnabled: false });
  await waitFor(() => $(window, "#content").textContent.includes("הוזמנת להצטרף למעגל"), 4000);
  assert.ok($(window, "#tabCommunityBtn").hidden, "the tab is hidden; the link still opens the join flow");
  assert.ok($(window, '[data-community-action="start-signup"]'));
});

test("Me's circles row opens create and join for a member in no circle", async () => {
  const mock = createCirclesMock({ circles: [] });
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.switchAppTab("me");
  await waitFor(() => !!$(window, "[data-me-circles]"), 4000);
  const row = $(window, "[data-me-circles]");
  assert.match(row.textContent, /מעגלים/);
  assert.match(row.textContent, /אימון עם חברים/);
  click(window, "[data-me-circles]");
  await waitFor(() => !!$(window, "#content #circleJoin") && !!$(window, '#content [data-community-action="c-create-open"]'), 4000);
});

test("signed out, Me offers backup and sync: sign-up goes straight to the account, with no circle step", async () => {
  const mock = createCirclesMock({ circles: [], signedIn: false });
  mock.db.profiles = [];
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.switchAppTab("me");
  await waitFor(() => !!$(window, "#meSheet [data-gate-solo]"), 4000);
  const me = $(window, "#meSheet");
  assert.match(visibleText(me), /גיבוי וסנכרון/);
  assertNoCircles(window, "Me signed out", me, "[data-me-circles]");
  click(window, '#meSheet [data-community-action="start-signup"]');
  await waitFor(() => !!$(window, "#meSheet #communityCredentials"), 4000);
  assert.equal($(window, "#circleJoin"), null, "no invite step");
  assertNoCircles(window, "the account step", $(window, "#meSheet"), "[data-me-circles]");
});

test("walk: a member in no circle sees no circle words or circle controls on any main screen", async () => {
  const mock = createCirclesMock({ circles: [] });
  const window = await bootCommunity(mock, { syncEnabled: true });
  await seedLog(window);
  for (const t of ["home", "add", "calendar", "history", "wod", "medals"]) {
    window.switchAppTab(t);
    await waitFor(() => !!$(window, "#content").firstElementChild, 4000);
    await new Promise((r) => setTimeout(r, 30));
    assertNoCircles(window, t, $(window, "#content"));
  }
  window.switchAppTab("me");
  await waitFor(() => !!$(window, "#meSheet [data-me-index]"), 4000);
  for (const pg of [...window.document.querySelectorAll("#meSheet [data-me-index] [data-page]")].map((b) => b.dataset.page)) {
    window.openMePage(pg);
    assertNoCircles(window, "Me › " + pg, $(window, "#meSheet"), "[data-me-circles]");
  }
});
