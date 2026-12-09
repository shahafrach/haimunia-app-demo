#!/usr/bin/env node
// BL-16 in a real Chromium: two tabs of the app, one origin, one IndexedDB.
// The lab (persona R, PR 216) saw POST /rest/v1/analytics_events answer 409
// in both tabs of a guest. test/analytics-two-tabs.test.mjs proves the logic
// in jsdom; this proves what jsdom cannot: that two real tabs share the
// outbox and the Web Locks manager, so only one of them drains the queue, and
// that a guest's anonymous session (no profile row) never stamps its id on a
// row, which the profiles foreign key would refuse.
//
// The backend is the in-page mock (lib/mockCloud.mjs), with the foreign key
// added in each tab; nothing here reaches a real project.
import { chromium } from "playwright";
import { resolveLocalOnlyTarget } from "./lib/target.mjs";
import { consoleErrorCollector } from "./lib/actions.mjs";
import { installMockCloud } from "./lib/mockCloud.mjs";

let failed = false;
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
}

const GUEST = { id: "99999999-9999-4999-8999-999999999999", is_anonymous: true };
const seed = () => ({ profiles: [], invite_redemptions: [], analytics_events: [], circle_members: [], notifications: [], notification_preferences: [] });

// BL-15 (202612080002): the app sends no user_id. The table keeps the column one
// release (always null) for apps before BL-15, and BL-15b drops it, after which
// PostgREST refuses any body that names it (PGRST204, 400). This mock refuses it now,
// so a user_id coming back into the app's rows fails here first.
// Before BL-15, a row stamped with an id that had no profile row met 23503 (409).
const FOREIGN_KEY = `(() => {
  window.__refused = [];
  const m = window.__mock;
  const from = m.client.from.bind(m.client);
  m.client.from = (table) => {
    const q = from(table);
    if (table !== "analytics_events") return q;
    const insert = q.insert.bind(q);
    q.insert = (row) => {
      if (row && Object.prototype.hasOwnProperty.call(row, "user_id")) {
        window.__refused.push(row.event_name);
        return { then: (ok) => Promise.resolve({ error: { code: "PGRST204", message: "Could not find the 'user_id' column of 'analytics_events'" } }).then(ok) };
      }
      return insert(row);
    };
    return q;
  };
})();`;

const target = await resolveLocalOnlyTarget();
console.log(`Target: ${target.url} (local static server, mocked backend — see lib/mockCloud.mjs)`);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

// The "server" both tabs send queued rows to: one list, in Node.
const sends = [];
await ctx.exposeFunction("__bl16Send", async (id) => { sends.push(id); await new Promise((r) => setTimeout(r, 40)); return true; });

async function openTab() {
  const page = await ctx.newPage();
  const errors = await consoleErrorCollector(page);
  await installMockCloud(page, seed(), { user: GUEST });
  await page.addInitScript({ content: FOREIGN_KEY });
  await page.goto(target.url, { waitUntil: "networkidle" });
  await page.waitForSelector("#app", { state: "visible", timeout: 10000 });
  return { page, errors };
}

try {
  const one = await openTab();
  const two = await openTab();
  await Promise.all([one, two].map(({ page }) => page.waitForFunction(() => window.__mock.db.analytics_events.some((r) => r.event_name === "app_opened"), null, { timeout: 8000 }).catch(() => {})));

  for (const [name, t] of [["tab 1", one], ["tab 2", two]]) {
    const s = await t.page.evaluate(() => ({
      refused: window.__refused.slice(),
      opened: window.__mock.db.analytics_events.filter((r) => r.event_name === "app_opened").map((r) => ({ has_user_id: Object.prototype.hasOwnProperty.call(r, "user_id"), id: r.id })),
      locks: !!(navigator.locks && navigator.locks.request),
    }));
    check(`${name}: the Web Locks API is there`, s.locks);
    check(`${name}: app_opened was written once, with no user_id (BL-15)`, s.opened.length === 1 && s.opened[0].has_user_id === false, JSON.stringify(s.opened));
    check(`${name}: the row carries a client id`, s.opened.length === 1 && /^[0-9a-f-]{36}$/.test(String(s.opened[0].id)), JSON.stringify(s.opened));
    check(`${name}: no insert was refused for carrying user_id`, s.refused.length === 0, JSON.stringify(s.refused));
  }

  // The shared queue: six silent rows put in by tab 1, then both tabs drain
  // at the same moment, as both do on the same "online" event.
  for (const { page } of [one, two]) {
    await page.evaluate(() => window.HaimuniaOutbox.registerHandler("bl16_probe", async (args) => { await window.__bl16Send(args.id); }));
  }
  const ids = await one.page.evaluate(async (uid) => {
    const out = [];
    for (let i = 0; i < 6; i++) {
      const id = "probe-" + i;
      await window.HaimuniaOutbox.enqueue("bl16_probe", { id }, { userId: uid, silent: true });
      out.push(id);
    }
    return out;
  }, GUEST.id);
  check("tab 2 sees the rows tab 1 queued (one IndexedDB)", (await two.page.evaluate(async () => (await window.HaimuniaOutbox.list()).filter((r) => r.action === "bl16_probe").length)) === 6);
  const results = await Promise.all([one, two].map(({ page }) => page.evaluate((uid) => window.HaimuniaOutbox.flush({ userId: uid }), GUEST.id)));
  check("each queued row was sent exactly once across both tabs", sends.length === ids.length && new Set(sends).size === ids.length, `${sends.length} sends: ${sends.join(",")}`);
  check("one tab drained, the other stepped aside", results.some((r) => r.stopped === "busy") && results.reduce((n, r) => n + r.sent, 0) === 6, JSON.stringify(results));
  check("the queue is empty in both tabs", (await Promise.all([one, two].map(({ page }) => page.evaluate(async () => (await window.HaimuniaOutbox.list()).filter((r) => r.action === "bl16_probe").length)))).every((n) => n === 0));

  const errs = [...one.errors, ...two.errors].filter((e) => /analytics_events|409|401/.test(e));
  check("no 409 or 401 in either tab's console", errs.length === 0, errs.join(" | "));
} finally {
  await ctx.close();
  await browser.close();
  target.close();
}

if (failed) { console.log("\nFAIL: analytics-two-tabs"); process.exit(1); }
console.log("\nPASS: analytics-two-tabs");
