// BL-116 (Shahaf on 5.2.0, iPhone): a circle with only me in it is an invite; Me is a short index
// of pages with one primary action each; one destructive style on the backup page; the off switch
// draws its knob without ::after; "רק אני כאן"; no percent-of-target toggle; "מה משתפים".
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { createCirclesMock, bootCommunity, bootCircle, waitFor, click, membership, CIRCLE_A, CODE } from "./helpers/circles.mjs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

async function bootMe(mock) {
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.document.getElementById("tabHomeBtn").click();
  click(window, "#meAvatarBtn");
  await waitFor(() => !!window.document.querySelector("#communityProfile"), 4000);
  return window;
}
const PRIMARY = ".primary-btn, .save-btn, .chip-btn.primary, .s4-btn--primary";

test("alone in a circle: the screen is the invite (code, QR, שליחת הזמנה, copy second), nothing together", async () => {
  const mock = createCirclesMock({ alone: true, circles: [membership({ benchmark_enabled: true })] });
  const window = await bootCircle(mock);
  const card = () => window.document.querySelector('#content [data-circle-alone="1"]');
  await waitFor(() => card() && card().dataset.inviteReady === "1", 4000);
  assert.equal(mock.callsTo("create_circle_invite_with_code").length, 1, "the code is made once, on the first visit");
  assert.equal(card().querySelector("[data-invite-code]").textContent, "BX4M-9TQ2");
  if (typeof window.qrcode === "function") assert.ok(card().querySelector("[data-invite-qr]"), "the QR");
  const buttons = [...card().querySelectorAll("button")];
  assert.equal(buttons[0].dataset.communityAction, "c-invite-share", "שליחת הזמנה first");
  assert.ok(buttons[0].classList.contains("primary-btn"));
  assert.equal(buttons[1].dataset.communityAction, "c-invite-copy", "the copy second, quiet");
  assert.ok(!buttons[1].classList.contains("primary-btn"));
  const content = window.document.getElementById("content");
  assert.ok(!content.querySelector('[data-stat="together"]'), "no together stat");
  assert.ok(!content.querySelector('[data-community-action="sh-week-card"]'), "no week to share");
  assert.ok(!content.querySelector("[data-circle-challenge]"), "no challenge");
  assert.match(content.querySelector(".c4-sub").textContent, /רק אני כאן/, "not \"1 חבר\"");
  // The share goes through the phone's share sheet with the code; the gear reuses the same code.
  const shared = [];
  window.navigator.share = async (d) => { shared.push(d); };
  click(window, '#content [data-circle-alone="1"] [data-community-action="c-invite-share"]');
  await waitFor(() => shared.length === 1, 4000);
  assert.equal(new URL(shared[0].url).hash, "#j=" + CODE);
  click(window, '[data-community-action="c-gear-open"]');
  await waitFor(() => !!window.document.querySelector('[data-cloud-dialog="circleSheet"] [data-invite-ready="1"]'), 4000);
  assert.equal(mock.callsTo("create_circle_invite_with_code").length, 1, "the gear shows the same code");
});

test("with a friend in the circle, the shared week, the stats and the challenge are back", async () => {
  const mock = createCirclesMock({ circles: [membership()] });
  const window = await bootCircle(mock);
  await waitFor(() => !!window.document.querySelector('#content [data-circle-week="ours"]'), 4000);
  assert.ok(!window.document.querySelector('#content [data-circle-alone]'));
  assert.equal(mock.callsTo("create_circle_invite_with_code").length, 0, "no invite is made unasked");
  assert.match(window.document.querySelector("#content .c4-sub").textContent, /2 חברים/);
});

test("the gear: שליחת הזמנה is the one primary, no raw link field, the new-code control is a row", async () => {
  const mock = createCirclesMock({ circles: [membership()] });
  const window = await bootCircle(mock);
  click(window, '[data-community-action="c-gear-open"]');
  const sheet = () => window.document.querySelector('[data-cloud-dialog="circleSheet"]');
  await waitFor(() => !!sheet().querySelector('[data-invite-ready="1"]'), 4000);
  const card = sheet().querySelector('[data-invite-ready="1"]');
  assert.equal(card.querySelectorAll(PRIMARY).length, 1);
  assert.equal(card.querySelector(PRIMARY).dataset.communityAction, "c-invite-share");
  assert.ok(!sheet().querySelector("#circleInviteLink"), "no URL field");
  assert.ok(card.querySelector(".c4-more--row summary svg"), "a row with a chevron");
  assert.equal(sheet().querySelector("[data-target-value]").textContent, "—", "no target set: a dash, not the default");
  assert.ok(sheet().querySelector(".modal-sheet").classList.contains("c4-sheet"), "the sheet's height rule (status bar, tab bar)");
});

test("Me is an index of six pages; a row opens its page, אני goes back; one primary per page", async () => {
  const mock = createCirclesMock({ circles: [membership()] });
  const window = await bootMe(mock);
  const doc = window.document;
  const rows = [...doc.querySelectorAll('[data-me-index] [data-action="me-open-page"]')];
  assert.deepEqual(rows.map((r) => r.querySelector("b").textContent), ["פרופיל", "כניסה ושמירה", "התראות", "תצוגה", "גיבוי", "אודות"]);
  const pages = [...doc.querySelectorAll("[data-me-page]")];
  assert.ok(pages.every((p) => p.hidden), "the index shows, every page is closed");
  for (const p of pages) {
    const n = p.querySelectorAll(PRIMARY).length;
    assert.ok(n <= 1, `page ${p.dataset.mePage}: ${n} primary actions`);
  }
  click(window, '[data-action="me-open-page"][data-page="backup"]');
  assert.equal(doc.querySelector("[data-me-index]").hidden, true);
  assert.equal(doc.querySelector('[data-me-page="backup"]').hidden, false);
  assert.ok(doc.querySelector('[data-me-page="backup"] #meData') && doc.querySelector('[data-me-page="backup"] #meClear'), "one backup page: the file and the delete");
  click(window, '[data-me-page="backup"] [data-action="me-close-page"]');
  assert.equal(doc.querySelector("[data-me-index]").hidden, false);
  assert.ok(doc.querySelector('#circleShareSettings').closest('[data-me-page="profile"]'), "what is shared lives in פרופיל");
});

test("one destructive style: every delete is the red outline (.s4-danger)", async () => {
  const mock = createCirclesMock({ circles: [membership()] });
  const window = await bootMe(mock);
  const doc = window.document;
  const deletes = [...doc.querySelectorAll('#meAppGroups button')].filter((b) => !b.classList.contains("s4-row") && /מחיקת|מחיקה/.test(b.textContent));
  assert.ok(deletes.length >= 2);
  for (const b of deletes) assert.ok(b.classList.contains("s4-danger"), `"${b.textContent.trim()}" is ${b.className}`);
  assert.ok(!doc.querySelector("#meAppGroups .s4-btn--danger, #meAppGroups .chip-btn.danger"));
});

test("what is shared: plural heading, no percent-of-target toggle, and it is never sent", async () => {
  const mock = createCirclesMock({ circles: [membership()] });
  const window = await bootMe(mock);
  const box = window.document.getElementById("circleShareSettings");
  assert.equal(box.querySelector("h2").textContent, "מה משתפים");
  assert.ok(!box.querySelector('[data-share-setting="share_percent"]'));
  assert.ok(!/ההתקדמות ביעד|באחוזים מהיעד/.test(box.textContent));
  assert.ok(!window.CirclesCore.SHARE_KEYS.includes("share_percent"));
});

test("the switch draws its knob on the control itself, in both states (no ::after, BL-110)", () => {
  const pseudo = html.match(/input\.s4-switch::after, \.me-s4 input\[type="checkbox"\]::after\{[^}]*\}/g) || [];
  assert.deepEqual(pseudo, ['input.s4-switch::after, .me-s4 input[type="checkbox"]::after{ content:none; }'], "no pseudo-element knob, and no checkbox tick drawn on a switch");
  const off = html.match(/input\.s4-switch, \.me-s4 input\[type="checkbox"\]\{[^}]*\}/)[0];
  const on = html.match(/input\.s4-switch:checked, \.me-s4 input\[type="checkbox"\]:checked\{[^}]*\}/)[0];
  assert.match(off, /radial-gradient\(circle at calc\(100% - 16px\) 50%, var\(--color-surface\)[^)]*\), var\(--color-line\)/, "off: knob at the start side (right, RTL) on the line colour");
  assert.match(on, /radial-gradient\(circle at 16px 50%, var\(--color-surface\)[^)]*\), var\(--color-accent-fill\)/, "on: knob at the end side on the accent");
});

test("the header avatar's emoji sits in its own span in the emoji fonts (BL-111)", async () => {
  const mock = createCirclesMock({ circles: [membership()] });
  const window = await bootMe(mock);
  const face = window.document.querySelector("#meAvatarBtn .header-avatar__face");
  assert.ok(face && face.textContent.length > 0);
  assert.match(html, /\.header-avatar__face\{[^}]*font-family:"Apple Color Emoji"[^}]*font-weight:400/);
});
