// BL-07 (club Q-79): a member never sees "no circle yet" while their circles load. Home showed the create/join card
// whenever state.circles.list was empty, including before the session or the list had loaded, so every member
// opened the app to "עוד אין לכם מעגל" (or the signed-out pitch) and then their circles. Now Home knows three things:
// the list (this session's load), no circle (this session's load, empty), and "not yet", where it shows the last
// list this device saw, or keeps the card's place empty. The Circle tab and Me wait for the session check too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createCirclesMock, membership, club, ME, CIRCLE_A } from "./helpers/circles.mjs";

const HINT_KEY = "haimunia-demo:homeCirclesHint";
const NO_CIRCLE_TEXT = /עוד אין לכם מעגל|מעגל הוא זוג או כמה חברים|יחד זה קל יותר/;
// BL-102 (S4): Home's circle place is the week strip (list, hint, pending) or, with no circle,
// the "next" card that invites to one (none).

// Holds a query on one table (or getSession) until release() is called. release.asked() says whether it was reached
// (the circle list is asked for only after the session check has answered).
function hold(mock, what) {
  let release, asked = false;
  const gate = new Promise((r) => { release = r; });
  if (what === "session") {
    const real = mock.client.auth.getSession;
    mock.client.auth.getSession = async (...a) => { asked = true; await gate; return real(...a); };
  } else {
    const realFrom = mock.client.from.bind(mock.client);
    mock.client.from = (table) => {
      const q = realFrom(table);
      if (table !== what) return q;
      asked = true;
      const then = q.then.bind(q);
      q.then = (ok, bad) => gate.then(() => then(ok, bad));
      return q;
    };
  }
  const out = () => release();
  out.asked = () => asked;
  return out;
}
async function home(window) {
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!window.document.querySelector("[data-home-circles]"), 4000);
}
const cardOf = (window) => window.document.querySelector("[data-home-circles]");
function noDoors(window, why) {
  const card = cardOf(window);
  assert.notEqual(card.getAttribute("data-home-circles"), "none", why);
  assert.doesNotMatch(card.textContent, NO_CIRCLE_TEXT, why);
  for (const b of card.querySelectorAll('[data-community-action="c-create-open"], [data-community-action="c-join-open"]')) assert.ok(b.disabled, `${why}: no live create/join`);
}

test("BL-07: while the circle list loads, Home keeps the card's place and never says 'no circle'", async () => {
  const mock = createCirclesMock();
  const release = hold(mock, "circle_members");
  const window = await bootCommunity(mock, { syncEnabled: false });
  await home(window);
  await waitFor(() => release.asked(), 2000);
  assert.equal(cardOf(window).getAttribute("data-home-circles"), "pending");
  assert.equal(cardOf(window).getAttribute("aria-busy"), "true");
  noDoors(window, "before the list");
  release();
  await waitFor(() => cardOf(window).getAttribute("data-home-circles") === "list", 3000);
  assert.equal(cardOf(window).getAttribute("data-community-action"), "c-open-circle", "the strip opens the circle");
  assert.equal(cardOf(window).getAttribute("data-id"), CIRCLE_A);
  const hint = JSON.parse(window.localStorage.getItem(HINT_KEY));
  assert.equal(hint.u, ME);
  assert.deepEqual(hint.list.map((c) => c.id), [CIRCLE_A]);
  assert.deepEqual(Object.keys(hint.list[0]).sort(), ["emoji", "id", "name", "role", "type"], "names and emoji only");
});

test("BL-07: on the next open, the last list this device saw shows until the real one arrives", async () => {
  const mock = createCirclesMock({ circles: [membership({ name: "הצוות של הבוקר" })] });
  const release = hold(mock, "circle_members");
  const hint = JSON.stringify({ u: ME, list: [{ id: CIRCLE_A, name: "הצוות של הבוקר", emoji: "💪", type: "friends", role: "member" }] });
  const window = await bootCommunity(mock, { syncEnabled: false, localStorage: { [HINT_KEY]: hint } });
  await home(window);
  assert.equal(cardOf(window).getAttribute("data-home-circles"), "hint");
  assert.match(cardOf(window).textContent, /הצוות של הבוקר/);
  noDoors(window, "a hinted list");
  assert.equal(cardOf(window).getAttribute("data-action"), "switch-tab", "a hinted strip only opens the Circle tab");
  release();
  await waitFor(() => cardOf(window).getAttribute("data-home-circles") === "list", 3000);
});

test("BL-07: before the session check answers, Home, Circle and Me show no sign-up pitch", async () => {
  const mock = createCirclesMock();
  const release = hold(mock, "session");
  const window = await bootCommunity(mock, { syncEnabled: false });
  await home(window);
  assert.equal(cardOf(window).getAttribute("data-home-circles"), "pending");
  noDoors(window, "session unknown");
  window.document.getElementById("tabCommunityBtn").click();
  await waitFor(() => !!window.document.querySelector("[data-gate-pending]"), 2000);
  assert.doesNotMatch(window.document.body.textContent, /יש לי קישור הזמנה|יש לי קוד|הצטרפות למעגל/);
  release();
  await waitFor(() => !window.document.querySelector("[data-gate-pending]"), 3000);
});

test("BL-07 / BL-150: once the device KNOWS there is no circle (signed out, or a member in none), Home has no circle card and no circle words", async () => {
  const content = (w) => w.document.getElementById("content").textContent;
  // Signed out: once the session check says so.
  let mock = createCirclesMock({ signedIn: false });
  let window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!window.document.querySelector("[data-home-week]") && !cardOf(window), 3000);
  assert.doesNotMatch(content(window), /מעגל/);
  assert.equal(window.document.querySelector('[data-home-week]').dataset.tab, "calendar", "the week opens the log, not the circles");
  assert.ok(window.document.getElementById("tabCommunityBtn").hidden, "no מעגלים tab");
  // Signed in, the list loaded and empty, even with an old hint on the device.
  mock = createCirclesMock({ circles: [] });
  const stale = JSON.stringify({ u: ME, list: [{ id: CIRCLE_A, name: "ישן", emoji: "🙂", type: "friends", role: "member" }] });
  window = await bootCommunity(mock, { syncEnabled: false, localStorage: { [HINT_KEY]: stale } });
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => JSON.parse(window.localStorage.getItem(HINT_KEY)).list.length === 0 && !cardOf(window), 3000);
  assert.doesNotMatch(content(window), /מעגל/);
  assert.equal(window.document.querySelector('[data-community-action="c-create-open"]'), null, "no create button on Home");
  assert.ok(window.document.getElementById("tabCommunityBtn").hidden, "the stale hint does not keep the tab");
});

test("BL-07: the hint is one member's: another account's is ignored", async () => {
  const mock = createCirclesMock();
  const release = hold(mock, "circle_members");
  const other = JSON.stringify({ u: "99999999-9999-4999-8999-999999999999", list: [{ id: "x", name: "של מישהו אחר", emoji: "🙂", type: "friends", role: "member" }] });
  const window = await bootCommunity(mock, { syncEnabled: false, localStorage: { [HINT_KEY]: other } });
  await home(window);
  await waitFor(() => release.asked(), 2000);
  assert.equal(cardOf(window).getAttribute("data-home-circles"), "pending");
  assert.doesNotMatch(cardOf(window).textContent, /של מישהו אחר/);
  release();
  await waitFor(() => cardOf(window).getAttribute("data-home-circles") === "list", 3000);
  assert.equal(JSON.parse(window.localStorage.getItem(HINT_KEY)).u, ME, "this member's list replaces it");
});

test("BL-07: sign-out removes the hint (cloud.js sign-out path)", () => {
  // The reset that sign-out runs is in cloud.js, next to resetCirclesState().
  return import("node:fs").then(({ readFileSync }) => {
    const src = readFileSync(new URL("../cloud.js", import.meta.url), "utf8");
    assert.match(src, /resetCirclesState\(\); clearHomeCirclesHint\(\);/);
  });
});
