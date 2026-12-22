// N4 (night 1, research-daily.md P2-1..P2-8 and research-market.md): daily-use friction on Home's card,
// the WOD flow, the iOS install hint and supersets; Screen Wake Lock through a session; "last time" for a WOD.
import "./helpers/pin-now.mjs";
import { test } from "node:test";
import assert from "node:assert";
import { bootCommunity, waitFor, click } from "./helpers/circles.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const $ = (w, s) => w.document.querySelector(s);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const isOpen = (w) => $(w, "#momentOverlay").classList.contains("open");
const est = (w) => Math.round(w * (1 + 5 / 30) * 10) / 10;

async function boot(sets, opts) {
  const window = await bootCommunity(createMockSupabase(), Object.assign({ syncEnabled: false }, opts || {}));
  let i = 0;
  for (const [w, ago, reps] of sets) {
    const r = reps || 5;
    await window.dbPut({ id: "seed-" + i, ts: Date.now() - (ago + 1) * 86400000 - i, updatedAt: Date.now(), exerciseId: "back-squat", type: "reps", weight: w, reps: r, sets: 1, isPR: false, est1RM: Math.round(w * (1 + r / 30) * 10) / 10, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(ago) });
    i++;
  }
  await window.dbPut({ id: "seed-dl", ts: Date.now() - 43200000, updatedAt: Date.now(), exerciseId: "deadlift", type: "reps", weight: 120, reps: 5, sets: 1, isPR: false, est1RM: 140, durationSeconds: 0, groupId: null, blockLabel: "", date: daysAgo(1) });
  await window.reloadFromDb();
  window.document.getElementById("tabHomeBtn").click();
  await waitFor(() => !!$(window, "[data-home-composer]"), 4000);
  return window;
}
function openSquat(window) {
  if (!$(window, '[data-action="home-ex"][data-id="back-squat"]')) {
    const b = window.document.createElement("button");
    b.dataset.action = "home-ex"; b.dataset.id = "back-squat";
    window.document.getElementById("content").appendChild(b);
  }
  click(window, '[data-action="home-ex"][data-id="back-squat"]');
}
async function saveSquat(window, kg) {
  openSquat(window);
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  if (kg != null) { $(window, '[data-home-num="w"]').value = String(kg); }
  const n0 = window.entriesFor("back-squat").length;
  click(window, '[data-action="home-save"]');
  await waitFor(() => window.entriesFor("back-squat").length > n0, 4000);
}
async function leaveCard(window) {
  click(window, '[data-home-composer="num"] [data-action="home-back"]');
  await new Promise((r) => setTimeout(r, 120));
}

// ---- P2-1: the full record sheet only for a record that matters ----
test("a steady record stays in the card and the toast; the toast opens the sheet", async () => {
  const window = await boot([[90, 21], [95, 14], [100, 7]]);
  await saveSquat(window, 102.5);
  assert.match($(window, "#appToastBar").textContent, /שיא חדש/);
  await leaveCard(window);
  assert.equal(isOpen(window), false, "no sheet for 100 -> 102.5 x5");
  click(window, '[data-action="toast-open-moment"]');
  await waitFor(() => isOpen(window), 3000);
  assert.match($(window, "#momentTitle").textContent, /שיא אישי חדש/);
});

test("the first set over a round 10 kg opens the sheet, once a day", async () => {
  const window = await boot([[90, 21], [95, 14], [97.5, 7]]);
  await saveSquat(window, 100);
  await leaveCard(window);
  await waitFor(() => isOpen(window), 3000);
  assert.equal(window.localStorage.getItem("haimunia-demo:recordSheetDay"), daysAgo(0));
  click(window, '[data-action="close-moment"]');
  // A second record that matters on the same day stays in the toast.
  await saveSquat(window, 110);
  await leaveCard(window);
  assert.equal(isOpen(window), false, "one sheet a day");
});

test("a new heaviest single opens the sheet; the lift's first record opens it too", async () => {
  const window = await boot([[100, 21, 1], [101, 14, 1], [90, 7, 5]]);
  assert.equal(window.eval("recordSheetDue({ id: 'x', exerciseId: 'back-squat', date: '" + daysAgo(0) + "', weight: 102.5, reps: 1 })"), true, "heaviest single");
  assert.equal(window.eval("recordSheetDue({ id: 'x', exerciseId: 'back-squat', date: '" + daysAgo(0) + "', weight: 92.5, reps: 5 })"), false, "a steady 5");
  assert.equal(window.eval("recordSheetDue({ id: 'x', exerciseId: 'deadlift', date: '" + daysAgo(0) + "', weight: 122.5, reps: 5 })"), true, "first record of the lift");
});

// ---- P2-2: fixing a set fixes the next one ----
test("a fix to the card's last set moves the card's numbers to the fixed set", async () => {
  const window = await boot([[100, 7]]);
  await saveSquat(window, 105);
  assert.equal($(window, '[data-home-num="w"]').value, "105");
  click(window, '[data-home-set-row]');
  await waitFor(() => !!$(window, '#editSheetOverlay [data-edit-num="w"]'), 3000);
  $(window, '#editSheetOverlay [data-edit-num="w"]').value = "140";
  click(window, '#editSheetOverlay [data-action="save-edit-sheet"]');
  await waitFor(() => !$(window, "#editSheetOverlay"), 3000);
  assert.equal(window.entriesFor("back-squat").find((e) => e.date === daysAgo(0)).weight, 140);
  assert.equal($(window, '[data-home-num="w"]').value, "140", "the next save logs the fixed weight");
});

// ---- P2-3: the toast is a line in the card while the card is up ----
test("a save from Home's card shows its toast inside the card, above שמירה", async () => {
  const window = await boot([[100, 7]]);
  await saveSquat(window, 100);
  const bar = $(window, "#appToastBar");
  assert.ok(bar && bar.closest('[data-home-composer="num"]'), "in the card");
  assert.equal(bar.nextElementSibling.dataset.action, "home-save");
  assert.equal($(window, "#appToastDock").innerHTML, "", "not floating");
  await leaveCard(window);
  assert.ok($(window, "#appToastDock #appToastBar"), "leaving the card, it floats again");
});

// ---- P2-5 and P2-6: a WOD from Home returns to Home; the partner is asked once ----
test("a partner WOD from Home: the name in the builder, one line on the form, the save back on Home", async () => {
  const window = await boot([[100, 7]]);
  click(window, '[data-action="home-mode"][data-v="wod"]');
  click(window, "[data-home-wod-today]");
  click(window, '[data-action="builder-set-format"][data-format="amrap"]');
  assert.equal($(window, "#wodBuilderPartner"), null);
  click(window, '[data-action="builder-partner"]');
  const name = $(window, "#wodBuilderPartner");
  assert.ok(name, "the chip opens the name field in place");
  assert.equal(window.document.activeElement, name, "focused, no extra tap");
  name.value = "דנה";
  click(window, '[data-action="create-wod"]');
  await waitFor(() => !!$(window, ".wod-partner summary"), 3000);
  assert.match($(window, ".wod-partner summary").textContent, /עם.*דנה/);
  assert.doesNotMatch($(window, "#content").textContent, /עם פרטנר\?/, "not asked again");
  assert.ok($(window, "#tabHomeBtn").classList.contains("active"), "the tab bar stays on היום");
  assert.ok($(window, '[data-action="wod-home-back"]'), "the way back is to היום");
  click(window, '[data-action="set-rx"][data-rx="1"]');
  await window.saveWod();
  await waitFor(() => window.haimuniaActiveTab === "home", 3000);
  const pw = window.allWods().find((w) => w.partner);
  assert.equal(window.wodEntriesFor(pw.id)[0].partnerTag, "דנה");
  assert.ok($(window, "#tabHomeBtn").classList.contains("active"));
});

test("a WOD from the library stays in יומן after its save", async () => {
  const window = await boot([[100, 7]]);
  window.switchAppTab("wod");
  click(window, '[data-action="select-benchmark"][data-id="fran"]');
  click(window, '[data-action="set-rx"][data-rx="1"]');
  await window.saveWod();
  assert.equal(window.haimuniaActiveTab, "wod");
});

// ---- market: "last time" for a WOD ----
test("a WOD name used before shows its last result in the builder, and one tap logs on it", async () => {
  const window = await boot([[100, 7]]);
  window.switchAppTab("wod");
  click(window, '[data-action="select-benchmark"][data-id="fran"]');
  click(window, '[data-action="set-rx"][data-rx="1"]');
  await window.saveWod();
  const result = window.wodScoreText(window.wodEntriesFor("fran")[0]);
  window.eval("openWodBuilder('')");
  const inp = $(window, "#wodBuilderName");
  inp.value = "fran";
  inp.dispatchEvent(new window.Event("input", { bubbles: true }));
  const last = $(window, "#wodBuilderNameLast");
  assert.equal(last.style.display, "block");
  assert.match(last.textContent, /בפעם הקודמת/);
  assert.ok(last.textContent.includes(result), "the last result");
  click(window, '[data-action="builder-use-wod"]');
  await waitFor(() => !!$(window, "[data-wod-last]"), 3000);
  assert.ok($(window, "[data-wod-last]").textContent.includes(result), "and on the form, before logging");
});

// ---- P2-7: the iOS install hint ----
test("the iOS hint sits in the flow on Home, shows on one day, 14 days later, then never", async () => {
  const window = await boot([[100, 7]]);
  Object.defineProperty(window.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15", configurable: true });
  Object.defineProperty(window.navigator, "standalone", { value: false, configurable: true });
  await window.dbSetSetting("haimunia-demo:firstOpenDate", "2026-01-01");
  await window.loadFirstOpenDate();
  const el = $(window, "#iosInstallBanner");
  assert.ok(el.parentElement.id === "main" && !$(window, "#bottomNavWrap").contains(el), "in the page, not the fixed dock");
  window.eval("maybeShowIOSInstallBanner()");
  assert.equal(el.style.display, "block");
  window.switchAppTab("wod");
  assert.equal(el.style.display, "none", "never on the WOD form or the full log");
  window.switchAppTab("home");
  click(window, '[data-action="dismiss-ios-install-hint"]');
  window.eval("maybeShowIOSInstallBanner()");
  assert.equal(el.style.display, "none", "gone for the day");
  const seen = JSON.parse(window.localStorage.getItem("haimunia-demo:iosHint"));
  seen.d = [daysAgo(13)]; delete seen.x;
  window.localStorage.setItem("haimunia-demo:iosHint", JSON.stringify(seen));
  window.eval("maybeShowIOSInstallBanner()");
  assert.equal(el.style.display, "none", "not before 14 days");
  window.localStorage.setItem("haimunia-demo:iosHint", JSON.stringify({ d: [daysAgo(14)] }));
  window.eval("maybeShowIOSInstallBanner()");
  assert.equal(el.style.display, "block", "again after 14 days");
  window.localStorage.setItem("haimunia-demo:iosHint", JSON.stringify({ d: [daysAgo(40), daysAgo(20)] }));
  window.eval("maybeShowIOSInstallBanner()");
  assert.equal(el.style.display, "none", "never after two showings");
  Object.defineProperty(window.navigator, "standalone", { value: true, configurable: true });
  window.localStorage.removeItem("haimunia-demo:iosHint");
  window.eval("maybeShowIOSInstallBanner()");
  assert.equal(el.style.display, "none", "never in the installed app");
});

// ---- P2-8: a superset from Home's card ----
test("+ סופרסט on the card: the full log in superset mode on this lift, the second lift's picker open", async () => {
  const window = await boot([[100, 7]]);
  openSquat(window);
  await waitFor(() => !!$(window, '[data-home-composer="num"]'), 2000);
  click(window, '[data-action="home-superset"]');
  assert.equal(window.haimuniaActiveTab, "add");
  assert.ok($(window, '[data-action="toggle-ladder-mode"][aria-pressed="true"]'), "superset mode on");
  assert.ok($(window, "#pickerOverlay").classList.contains("open"), "the second lift's picker");
  click(window, '#pickerOverlay [data-id="deadlift"]');
  await waitFor(() => !!$(window, '[data-action="ladder-switch-exercise"][data-id="deadlift"]'), 2000);
  assert.ok($(window, '[data-action="ladder-switch-exercise"][data-id="back-squat"]'), "paired with the card's lift");
});

// ---- market: Screen Wake Lock through a session ----
test("the screen stays on from the first saved set, and lets go when the app is hidden", async () => {
  const window = await boot([[100, 7]]);
  const calls = { req: 0, rel: 0 };
  Object.defineProperty(window.navigator, "wakeLock", { configurable: true, value: { request: async (t) => { calls.req++; assert.equal(t, "screen"); return { release: async () => { calls.rel++; } }; } } });
  assert.equal(calls.req, 0, "nothing before a set");
  await saveSquat(window, 100);
  await waitFor(() => calls.req === 1, 2000);
  click(window, '[data-action="home-save"]');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls.req, 1, "one lock for the session");
  Object.defineProperty(window.document, "visibilityState", { value: "hidden", configurable: true });
  window.document.dispatchEvent(new window.Event("visibilitychange"));
  await waitFor(() => calls.rel === 1, 2000);
});

test("no Wake Lock in the browser: a save works the same", async () => {
  const window = await boot([[100, 7]]);
  Object.defineProperty(window.navigator, "wakeLock", { configurable: true, value: undefined });
  await saveSquat(window, 100);
  assert.ok(window.entriesFor("back-squat").some((e) => e.date === daysAgo(0)));
});
