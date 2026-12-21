#!/usr/bin/env node
// BL-02 (port of club Q-54 + its hotfix #59): while a sheet or dialog is open, the page behind it is inert (no tap,
// no focus, not read), without locking the screen; a confirm on top of a sheet stays tappable; closing the last
// layer removes every inert. 375x812.
//   1. Every body-level sheet in index.html, opened: #appShell and #bottomNavWrap are inert, the sheet is not, a tap
//      on the tab bar does nothing. Closed: nothing carries the mark, the tab bar takes the tap.
//   2. Settings opened for real (menu -> הגדרות), then the app confirm on top (it renders inside #content, in
//      #appShell): the confirm's buttons take the tap (the club's hotfix #59), the page around it in #content does
//      not. Cancel, then close Settings: no inert left, the tab bar works.
//   3. A circles-style sheet rendered inside #content, and a confirm on top of it: both tappable, #content's other
//      children and the header inert, #appShell itself not.
//   4. Keyboard: the menu opened from its button and closed with Escape gives focus back to that button.
//   5. App chrome over a sheet (review of PR 217, update-flow scenario 3): the update banner and the toast dock are
//      never marked, so the banner takes the tap while a sheet is open; the tab bar beside the dock still is inert.
// Every request off 127.0.0.1 is answered here with 204.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { dismissWelcomeModal, waitMeVisible } from "./lib/actions.mjs";

let failed = false;
function check(label, ok, detail = "") { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`); if (!ok) failed = true; }
const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local, Chromium)`);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, locale: "he-IL" });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !/frame-ancestors/.test(m.text())) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.fulfill({ status: 204, body: "" }));
await page.goto(target.url, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#app", { state: "visible", timeout: 15000 });
await dismissWelcomeModal(page);
await page.evaluate(() => document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open")));
await page.waitForTimeout(300);

const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const state = () => page.evaluate(() => ({
  shell: document.getElementById("appShell").hasAttribute("inert"),
  // The bars: the tab bar sits inside an inert element (#bottomNavWrap's children are marked, not the wrap itself,
  // because the toast dock inside it stays live).
  wrap: !!document.getElementById("bottomTabBar").closest("[inert]"),
  marks: document.querySelectorAll("[data-layer-inert]").length,
  activeTab: document.querySelector("#bottomTabBar .tabbtn.active")?.dataset.tab || null,
}));
// BL-150: with no circle the bar has היום and יומן; יומן (data-tab="calendar") is the tab tapped.
async function tapTab(t) {
  const b = await page.evaluate((tab) => { const r = document.querySelector(`#bottomTabBar [data-tab="${tab}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, t);
  await page.mouse.click(b.x, b.y);
  await page.waitForTimeout(200);
}

// 1. every body-level sheet
const ids = await page.$$eval("body > .modal-overlay[id]", (els) => els.map((e) => e.id));
const bad = [];
for (const id of ids) {
  await page.evaluate(() => window.switchAppTab("home"));
  await page.evaluate((i) => document.getElementById(i).classList.add("open"), id);
  await frame();
  const open = await state();
  const sheetInert = await page.evaluate((i) => document.getElementById(i).closest("[inert]") !== null && !document.getElementById(i).matches("#settingsOverlay[inert]:not([data-layer-inert])"), id);
  await tapTab("calendar");
  const afterTap = await state();
  await page.evaluate((i) => document.getElementById(i).classList.remove("open"), id);
  await frame();
  const closed = await state();
  if (!(open.shell && open.wrap) || afterTap.activeTab !== "home" || closed.marks !== 0 || closed.shell || closed.wrap || (sheetInert && id !== "settingsOverlay"))
    bad.push({ id, open, afterTap: afterTap.activeTab, closed });
}
check(`every body-level sheet (${ids.length}) makes the page and the bars inert, the tab bar ignores the tap, and closing removes every mark`, ids.length >= 10 && bad.length === 0, JSON.stringify(bad).slice(0, 400));
await tapTab("calendar");
check("after the sheets, the tab bar takes the tap", (await state()).activeTab === "calendar");

// 2. A sheet from Me for real (BL-107b: Settings is part of Me; the support sheet is the sheet), then the app confirm on top
await page.evaluate(() => window.switchAppTab("home"));
await page.locator('#meAvatarBtn:visible, .journal-head__av').first().click(); // BL-104: on יומן the big avatar in its header
await waitMeVisible(page, '#meHelp [data-action="open-support"]'); // BL-116: on Me's אודות page
await page.click('#meHelp [data-action="open-support"]');
await page.waitForSelector("#supportOverlay.open");
await frame();
const settingsOpen = await state();
const settingsLive = await page.evaluate(() => !document.getElementById("supportOverlay").hasAttribute("inert"));
// WP-D (I-24): Me is a sheet inside #content, so #appShell holds a layer and stays live; the bars and the header are inert.
check("Settings open (menu -> הגדרות): the page and the bars are inert, Settings is not", settingsOpen.wrap && settingsLive && await page.evaluate(() => !!document.getElementById("meAvatarBtn").closest("[inert]")), JSON.stringify(settingsOpen));
await page.evaluate(() => window.askAppConfirm({ title: "בדיקה", message: "בדיקה", action: "bl02-none" }));
await page.waitForSelector("#appConfirmOverlay");
await frame();
const conf = await page.evaluate(() => {
  const o = document.getElementById("appConfirmOverlay");
  const no = o.querySelector('[data-action="app-confirm-no"]').getBoundingClientRect();
  const at = document.elementFromPoint(no.left + no.width / 2, no.top + no.height / 2);
  return { confirmInert: !!o.closest("[inert]"), shell: document.getElementById("appShell").hasAttribute("inert"), header: !!document.getElementById("meAvatarBtn").closest("[inert]"), hit: !!at && !!at.closest('[data-action="app-confirm-no"]'), settingsLive: !document.getElementById("supportOverlay").closest("[inert]") };
});
check("a confirm on top of Settings (rendered inside #appShell) is not inert and takes the tap; its container is not inert", !conf.confirmInert && !conf.shell && conf.hit, JSON.stringify(conf));
check("with the confirm open, the page around it in #content is inert", conf.header, JSON.stringify(conf));
await page.click('#appConfirmOverlay [data-action="app-confirm-no"]');
await page.waitForTimeout(200);
check("the confirm's cancel closed it", await page.evaluate(() => !document.getElementById("appConfirmOverlay")));
const stillSettings = await state();
check("Settings still open after the confirm: the page and bars still inert", stillSettings.wrap, JSON.stringify(stillSettings));
await page.keyboard.press("Escape"); // the support sheet
await page.waitForTimeout(300);
// then Me: Escape goes back a page, then closes the sheet
for (let i = 0; i < 2 && await page.evaluate(() => !!document.getElementById("meSheet")); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(600); }
const afterSettings = await state();
check("Settings closed: no inert left (besides Settings' own closed state), the tab bar takes the tap", afterSettings.marks === 0 && !afterSettings.shell && !afterSettings.wrap, JSON.stringify(afterSettings));
await tapTab("calendar");
check("... and the tab switches", (await state()).activeTab === "calendar");

// 3. a sheet inside #content, and a confirm on top
await page.evaluate(() => window.switchAppTab("home"));
await page.evaluate(() => {
  window.bl02Taps = [];
  const c = document.getElementById("content");
  const mk = (key, label) => { const d = document.createElement("div"); d.className = "modal-overlay open"; d.dataset.cloudDialog = key; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", key);
    const b = document.createElement("button"); b.textContent = label; b.id = "bl02-" + key; b.addEventListener("click", () => window.bl02Taps.push(key)); d.appendChild(b); return d; };
  c.appendChild(mk("sheet", "בגיליון"));
});
await frame();
const inContent = await page.evaluate(() => ({ shell: document.getElementById("appShell").hasAttribute("inert"), wrap: !!document.getElementById("bottomTabBar").closest("[inert]"),
  otherContent: [...document.getElementById("content").children].filter((c) => !c.matches(".modal-overlay.open")).every((c) => c.hasAttribute("inert")),
  header: !!document.querySelector("#app .header, #app header")?.closest("[inert]") }));
check("a sheet inside #content: #appShell not inert, the bars and the rest of #content are", !inContent.shell && inContent.wrap && inContent.otherContent, JSON.stringify(inContent));
await page.evaluate(() => {
  const d = document.createElement("div"); d.className = "modal-overlay open"; d.dataset.cloudDialog = "confirm"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "confirm"); d.style.cssText = "";
  const b = document.createElement("button"); b.textContent = "אישור"; b.id = "bl02-confirm"; b.addEventListener("click", () => window.bl02Taps.push("confirm")); d.appendChild(b);
  document.getElementById("content").appendChild(d);
});
await frame();
const both = await page.evaluate(() => ({ sheet: !!document.getElementById("bl02-sheet").closest("[inert]"), confirm: !!document.getElementById("bl02-confirm").closest("[inert]") }));
check("a confirm on top of that sheet: neither is inert", !both.sheet && !both.confirm, JSON.stringify(both));
await page.click("#bl02-confirm");
check("the confirm's button takes the tap", (await page.evaluate(() => window.bl02Taps)).includes("confirm"));
await page.evaluate(() => document.querySelectorAll("[data-cloud-dialog]").forEach((d) => d.remove()));
await frame();
const cleared = await state();
check("both closed: no inert left", cleared.marks === 0 && !cleared.shell && !cleared.wrap, JSON.stringify(cleared));

// 4. keyboard focus back to the opener
// BL-101: Settings from the foot of Me (the menu this used was retired).
await page.evaluate(() => { window.switchAppTab("me"); window.openMePage("about"); });
await page.focus('#meHelp [data-action="open-support"]');
await page.keyboard.press("Enter");
await page.waitForSelector("#supportOverlay.open");
await page.waitForTimeout(150);
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
const back = await page.evaluate(() => document.activeElement?.getAttribute("data-action"));
check("keyboard: Settings closed with Escape gives focus back to its row", back === "open-support", String(back));
await page.evaluate(() => window.closeMe());
await page.waitForTimeout(500);

// 5. app chrome stays live over a sheet
await page.evaluate(() => { document.getElementById("updateBanner").style.display = "block"; window.openSupport(); });
await page.waitForSelector("#supportOverlay.open");
await frame();
const chrome = await page.evaluate(() => {
  const b = document.getElementById("updateBanner"), dock = document.getElementById("appToastDock");
  const r = b.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { banner: !!b.closest("[inert]"), bannerHit: !!hit && b.contains(hit), dock: !!(dock && dock.closest("[inert]")), dockThere: !!dock, bar: !!document.getElementById("bottomTabBar").closest("[inert]") };
});
check("a sheet open: the update banner is not inert and takes the tap", !chrome.banner && chrome.bannerHit, JSON.stringify(chrome));
check("a sheet open: the toast dock is not inert, the tab bar beside it is", chrome.dockThere && !chrome.dock && chrome.bar, JSON.stringify(chrome));
await page.evaluate(() => { window.closeSupport(); document.getElementById("updateBanner").style.display = "none"; });
await frame();
check("closed: no inert left", (await state()).marks === 0, JSON.stringify(await state()));

check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
await target.close();
if (failed) { console.log("\nFAILED"); process.exit(1); }
console.log("\nsheets-inert: all checks passed.");
