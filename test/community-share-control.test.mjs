// Reported directly: "שיתוף תוצאה takes too much [room] here, it need to
// be shared by click from the calendar or progress, not from community
// area." The old "share result" section was a standing list of the 8
// most recent shareable results sitting at the top of the Community
// tab's feed - the place you open to see *other* people's posts, not to
// decide what of your own to publish. Removed it; sharing is now
// triggered from wherever a result actually lives (Calendar day view,
// a movement/WOD's Progress card), collapsed to a single icon by
// default (renderShareControl), only expanding into the
// photo/visibility controls when tapped.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { cloudSource } from "./helpers/community-src.mjs";

// The community layer, not one file of it: cloud.js is being split into
// src/community/*.js, and what this test asserts is a property of the layer.
// Every pattern below is unchanged.
const cloudJs = cloudSource();
const appJs = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");

test("the standing share-result list no longer exists in the Community feed tab", () => {
  assert.doesNotMatch(cloudJs, /שיתוף תוצאה/, "the dedicated community-tab share section should be gone");
  assert.doesNotMatch(cloudJs, /const sharing = candidates\.length/);
});

test("renderShareControl is one icon, only signed-in members in a circle see it, and it opens the circles for that day", () => {
  assert.match(cloudJs, /window\.renderShareControl = function \(type, id\) \{/);
  assert.match(cloudJs, /if \(!window\.isCommunitySignedIn \|\| !window\.isCommunitySignedIn\(\) \|\| !state\.circles\.list\.length\) return "";/);
  assert.match(cloudJs, /data-community-action="c-share-open" data-day=/);
  assert.doesNotMatch(cloudJs, /data-community-action="toggle-share"/, "the per-record publish menu is gone: logging is sharing");
});

test("the share control resolves a record to its training day by id, regardless of age (communityDayItemFor)", () => {
  assert.match(appJs, /function communityDayItemFor\(type, id\)/);
  assert.match(cloudJs, /window\.communityDayItemFor\(type, id\)/);
});

test("the edit sheet is save and delete only (BL-10R), and the WOD detail card keeps its share control", () => {
  // BL-10R: the share icon left the edit sheet (re-audit: a stray control); a set is shared from
  // the done screen's circle chips and the day's share sheet.
  // WP-DAILY-1: the edit sheet's body moved to src/set-entry.js (loaded after the first screen).
  const setEntryJs = fs.readFileSync(new URL("../src/set-entry.js", import.meta.url), "utf8");
  const start = setEntryJs.indexOf("function renderEditSheet()");
  assert.notEqual(start, -1, "renderEditSheet must exist");
  const end = setEntryJs.indexOf("\nfunction ", start + 10);
  assert.doesNotMatch(setEntryJs.slice(start, end), /renderShareControl/);
  // Both callers of the day list still share one definition.
  assert.match(appJs.slice(appJs.indexOf("function renderCalDetail()")), /renderDayEntriesListHtml\(/);
  assert.match(appJs.slice(appJs.indexOf("function renderLogTab()")), /renderDayEntriesListHtml\(dayEntries, \[\]\)/);

  const wodDetailStart = appJs.indexOf("function renderWodDetailCard(w)");
  const wodDetailEnd = appJs.indexOf("\nfunction ", wodDetailStart + 10);
  assert.match(appJs.slice(wodDetailStart, wodDetailEnd), /window\.renderShareControl\("wod_entry", e\.id\)/);
});

test("saving the circles for a day closes the sheet and re-reads the feeds", () => {
  const start = cloudJs.indexOf("async function applySharePick()");
  const end = cloudJs.indexOf("window.openCircleShareSheet", start);
  const body = cloudJs.slice(start, end);
  assert.match(body, /state\.circles\.sheet = null;/);
  assert.match(body, /delete state\.circles\.feed\[c\.id\]/);
});
