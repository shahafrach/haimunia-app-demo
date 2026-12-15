// BL-15 (202612080002): every body the app POSTs to analytics_events must name only columns the table has after
// every migration, or PostgREST refuses the whole row before any SQL runs (400, PGRST204). The lab on PR 243 caught
// exactly that: the app before BL-15 still sent user_id while a first draft of the migration had dropped it.
//
// The columns are read from the migrations themselves (create table, then every add or drop column), and the bodies
// are the real ones: src/analytics.js (sent, held then released, queued offline) and cloud.js's outbox handler
// (a row queued by the app before BL-15, user_id and all).
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootCommunity, waitFor } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const migDir = path.join(root, "supabase", "migrations");
const analyticsSrc = fs.readFileSync(path.join(root, "src", "analytics.js"), "utf8");

/** analytics_events' columns after every migration, in filename order. */
function tableColumns() {
  const cols = new Set();
  for (const f of fs.readdirSync(migDir).filter((n) => n.endsWith(".sql")).sort()) {
    const sql = fs.readFileSync(path.join(migDir, f), "utf8").replace(/--[^\n]*/g, "");
    const created = sql.match(/create table public\.analytics_events \(([\s\S]*?)\n\);/);
    if (created) {
      cols.clear();
      for (const line of created[1].split("\n")) {
        const m = line.trim().match(/^([a-z_][a-z0-9_]*)\s+(uuid|text|jsonb|smallint|integer|timestamptz|boolean|bigint)\b/);
        if (m) cols.add(m[1]);
      }
    }
    for (const m of sql.matchAll(/alter table public\.analytics_events\s+drop column (?:if exists )?([a-z_][a-z0-9_]*)/g)) cols.delete(m[1]);
    for (const m of sql.matchAll(/alter table public\.analytics_events\s+add column (?:if not exists )?([a-z_][a-z0-9_]*)/g)) cols.add(m[1]);
  }
  return cols;
}

const COLUMNS = tableColumns();

function assertFits(body, where) {
  const extra = Object.keys(body).filter((k) => !COLUMNS.has(k));
  assert.deepEqual(extra, [], `${where}: every key is a column of analytics_events (${[...COLUMNS].join(", ")})`);
  assert.equal("user_id" in body, false, `${where}: no user_id (BL-15)`);
}

test("the table's columns, as the migrations leave them", () => {
  for (const c of ["id", "event_name", "props", "schema_version", "created_at"]) assert.ok(COLUMNS.has(c), c);
  assert.ok(!COLUMNS.has("club_id"), "club_id went in 202610250003");
  // BL-15 kept user_id one release, always null (analytics_events_forget_user). BL-15b (202612150003) drops the
  // column and the trigger, so every body below must fit without it.
  assert.ok(!COLUMNS.has("user_id"), "user_id went in 202612150003 (BL-15b)");
  const mig = fs.readFileSync(path.join(migDir, "202612150003_bl15b_drop_analytics_user_id.sql"), "utf8");
  assert.match(mig, /drop trigger if exists analytics_events_forget_user on public\.analytics_events;/);
  assert.match(mig, /drop function if exists public\.analytics_events_forget_user\(\);/);
});

function analyticsWith(getUserId, onLine = true) {
  const sent = [];
  const queued = [];
  const win = { navigator: { onLine }, console: { warn() {}, log() {} } };
  const api = new Function("window", "navigator", "TextEncoder", "crypto", analyticsSrc + "\nreturn window.HaimuniaAnalytics;")(win, win.navigator, TextEncoder, globalThis.crypto);
  const client = { from: (t) => ({ insert: (row) => { sent.push({ table: t, row: JSON.parse(JSON.stringify(row)) }); return Promise.resolve({ error: null }); } }) };
  api.configure({ client, getUserId, attachToBus: false, queueRow: (row) => { queued.push(JSON.parse(JSON.stringify(row))); return true; } });
  return { api, sent, queued };
}

test("src/analytics.js: a sent row, a held-then-released row and a queued offline row all fit the table", async () => {
  const live = analyticsWith(() => "u1");
  assert.equal(await live.api.track("app_opened", { display_mode: "browser", platform: "other" }), true);
  assert.equal(live.sent.length, 1);
  assert.equal(live.sent[0].table, "analytics_events");
  assertFits(live.sent[0].row, "sent");

  let known;
  const held = analyticsWith(() => known);
  await held.api.track("app_opened", {});
  known = null; // a session with no profile row
  held.api.release();
  await waitFor(() => held.sent.length === 1, 1000);
  assertFits(held.sent[0].row, "released");

  const off = analyticsWith(() => "u1", false);
  await off.api.track("app_opened", {});
  assert.equal(off.queued.length, 1);
  assertFits(off.queued[0], "queued offline");
});

test("cloud.js outbox: a row queued by the app before BL-15 (with user_id) is sent without it", async () => {
  const mock = createMockSupabase({
    profiles: [{ id: "u1", handle: "dana", display_name: "דנה", recovery_verified_at: "2026-09-01T00:00:00Z" }],
    invite_redemptions: [{ user_id: "u1", invite_id: "inv-1", role: "member", redeemed_at: "2026-09-01T00:00:00Z" }],
    analytics_events: [],
  });
  mock.setUser({ id: "u1", is_anonymous: false });
  const bodies = [];
  const from = mock.client.from.bind(mock.client);
  mock.client.from = (t) => {
    const q = from(t);
    if (t !== "analytics_events") return q;
    const insert = q.insert.bind(q);
    q.insert = (row) => { bodies.push(JSON.parse(JSON.stringify(row))); return insert(row); };
    return q;
  };
  const window = await bootCommunity(mock, { syncEnabled: false });
  await waitFor(() => bodies.length >= 1, 4000); // app_opened, from the app itself
  await window.HaimuniaOutbox.enqueue("analytics_event",
    { row: { id: "0b1d0000-0000-4000-8000-000000000001", event_name: "attendance_recorded", props: {}, schema_version: 1, user_id: "u1" } },
    { userId: "u1", silent: true });
  await window.HaimuniaOutbox.flush({ userId: "u1" });
  await waitFor(() => bodies.some((b) => b.event_name === "attendance_recorded"), 4000);
  for (const b of bodies) assertFits(b, `outbox/app body ${b.event_name}`);
});
