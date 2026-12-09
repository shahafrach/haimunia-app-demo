// Audit M6, M7 (2026-11): Me was reachable only from the circle avatar, the
// signed-out support sheet sent members to it anyway, appearance was set in
// two places, and the nav card showed the private log's name while Home showed
// the profile's. Now: Me is in the menu for everyone, Settings links to it,
// appearance lives once in Settings, and one name is shown. BL-101 (S4): the menu is gone; Me
// opens from the header avatar on every tab, for everyone.
import { test } from "node:test";
import assert from "node:assert";
import { bootApp } from "./helpers/boot.mjs";
import { createCirclesMock, bootCommunity, click, waitFor } from "./helpers/circles.mjs";

test("signed out: the header avatar opens Me, and the support sheet's sign-in button opens Me", async () => {
  const window = await bootApp();
  const avatar = window.document.getElementById("meAvatarBtn");
  assert.ok(avatar, "the avatar is in the header");
  avatar.click();
  assert.equal(window.haimuniaActiveTab, "me");
  assert.equal(window.document.querySelector("#bottomTabBar #tabMeBtn"), null, "and Me is not a bottom tab");
  window.switchAppTab("add");
  window.openSupport();
  const btn = window.document.querySelector('#supportBody [data-action="open-me"]');
  assert.ok(btn, "the signed-out support sheet offers a way in");
  assert.ok(!/במסך "אני"/.test(window.document.getElementById("supportBody").textContent), "and no longer names a screen without saying how to reach it");
  btn.click();
  assert.equal(window.document.getElementById("supportOverlay").classList.contains("open"), false);
  assert.equal(window.haimuniaActiveTab, "me");
});

test("Settings leads to Me, signed in or not", async () => {
  const window = await bootApp();
  window.openSettings();
  const row = window.document.querySelector('#settingsBody [data-action="open-me"]');
  assert.ok(row);
  assert.match(row.textContent, /כניסה או הרשמה/);
});

test("signed in: Me has no appearance controls of its own, only a link to Settings; one name everywhere", async () => {
  const mock = createCirclesMock();
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => /💪|א/.test(window.document.getElementById("meAvatarBtn").textContent) && window.communityProfileName() !== "", 4000);
  click(window, "#meAvatarBtn");
  await waitFor(() => !!window.document.getElementById("communityProfile"), 4000);
  const content = window.document.getElementById("content");
  assert.equal(content.querySelector("[data-appearance-root]"), null, "no second set of appearance controls in Me");
  assert.ok(content.querySelector('[data-action="open-settings"]'), "a link to where they are");
  assert.match(window.document.getElementById("meAvatarBtn").getAttribute("aria-label"), /אני/, "the avatar names the profile");
  assert.equal(window.document.querySelector("#settingsBody .who-name").textContent.trim(), "אני", "and so does Settings");
  assert.match(window.document.querySelector('#settingsBody [data-action="open-me"]').textContent, /החשבון והמעגלים שלי/);
});
