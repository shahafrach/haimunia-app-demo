// BL-143. One private_records table shared by two devices, with the server's own rules, for the
// offline conflict tests (test/bl143-offline-sync.test.mjs) and the two-device browser check
// (scripts/browser-check/offline-two-devices.mjs).
//
// test/helpers/mockSupabase.mjs keeps one in-memory table per mock and merges an upsert
// blindly, which is right for the tests that read what a single device sent and wrong for a
// conflict: the answer to "two phones edited the same set offline" lives in three BEFORE
// UPDATE triggers. They are mirrored here, line for line, from:
//   202612090001_bl63_delete_wins.sql            private_records_delete_wins (d)
//   202609160001_a_stale_write_never_wins.sql    private_records_reject_stale_write (r)
//   202608260001_community_foundation.sql        private_records_touch (t): updated_at = now()
// and the table defaults: created_at = now() on insert, updated_at as sent on insert.
// supabase/tests hold the pgTAP proof of the real triggers; this is their stand-in for clients.

// pr_payload_mod_ms(): updatedAt, else ts, else null (unknown, never zero).
export function payloadModMs(p) {
  const pick = (v) => (/^[0-9]{1,17}$/.test(String(v ?? "")) ? Number(v) : null);
  const ms = pick(p && p.updatedAt) ?? pick(p && p.ts);
  return ms === 0 ? null : ms;
}

export function createPrivateRecordsServer(opts = {}) {
  const rows = [];
  // now() of the server: one clock for every device, strictly increasing so two writes in one
  // millisecond still order.
  let last = 0;
  const clock = opts.now || (() => Date.now());
  function now() { last = Math.max(clock(), last + 1); return new Date(last).toISOString(); }
  const ms = (iso) => (iso == null ? null : Date.parse(iso));

  // The three triggers, in name order. Returns the row to store, or null to skip the update.
  function beforeUpdate(oldRow, newRow) {
    // d: delete wins (BL-63).
    if (oldRow.deleted_at != null && newRow.deleted_at == null) {
      if (newRow.updated_at == null || ms(newRow.updated_at) <= ms(oldRow.deleted_at) || newRow.updated_at === oldRow.updated_at) return null;
    }
    // r: a stale write never wins.
    const vNew = payloadModMs(newRow.payload), vOld = payloadModMs(oldRow.payload);
    if (oldRow.deleted_at != null && newRow.deleted_at == null && vNew != null && vNew <= ms(oldRow.deleted_at)) return null;
    if (newRow.deleted_at != null && oldRow.deleted_at == null && vOld != null && ms(newRow.deleted_at) < vOld) return null;
    if (newRow.deleted_at == null && oldRow.deleted_at == null && vNew != null && vOld != null && vNew < vOld) return null;
    // t: touch.
    return { ...newRow, updated_at: now() };
  }

  const key = (r) => `${r.user_id}|${r.record_type}|${r.record_id}`;
  // INSERT ... ON CONFLICT (user_id, record_type, record_id) DO UPDATE SET <every sent column>.
  function upsert(list) {
    for (const p of Array.isArray(list) ? list : [list]) {
      const at = rows.findIndex((r) => key(r) === key(p));
      if (at < 0) {
        const t = now();
        rows.push({ payload: {}, deleted_at: null, ...p, created_at: t, updated_at: p.updated_at || t });
        continue;
      }
      const next = beforeUpdate(rows[at], { ...rows[at], ...p });
      if (next) rows[at] = next;
    }
    return { data: null, error: null };
  }
  // select ... where user_id = me [and (updated_at > W or created_at > W)] / [and updated_at > W]
  // order by <col> asc limit n
  function select(userId, q = {}) {
    let out = rows.filter((r) => r.user_id === userId);
    for (const f of q.filters || []) {
      if (f.op === "gt") out = out.filter((r) => ms(r[f.col]) > ms(f.val));
      if (f.op === "or") out = out.filter((r) => f.any.some((g) => ms(r[g.col]) > ms(g.val)));
    }
    const col = q.order || "updated_at";
    out = out.slice().sort((a, b) => ms(a[col]) - ms(b[col]));
    if (q.limit != null) out = out.slice(0, q.limit);
    return { data: out.map((r) => ({ ...r, payload: JSON.parse(JSON.stringify(r.payload)) })), error: null };
  }
  return { rows, upsert, select, now };
}

// Parses the PostgREST logic tree supabase-js sends for .or(): "updated_at.gt.X,created_at.gt.Y".
export function parseOr(text) {
  return String(text || "").split(",").map((part) => {
    const m = /^([a-z_]+)\.gt\.(.+)$/.exec(part.trim());
    return m ? { col: m[1], val: m[2].replace(/^"|"$/g, "") } : null;
  }).filter(Boolean);
}

// Points client.from("private_records") of a mock client (jsdom) at the shared server. online()
// false answers like supabase-js does when fetch throws: { error: { message: "TypeError: Failed to fetch" } }.
export function attachServer(client, server, { userId, online = () => true }) {
  const from = client.from.bind(client);
  client.from = (table) => {
    if (table !== "private_records") return from(table);
    return builder((op) => {
      if (!online()) return { data: null, error: { message: "TypeError: Failed to fetch", code: "" } };
      if (op.mode === "upsert") return server.upsert(op.payload);
      return server.select(userId(), op);
    });
  };
  return client;
}

// The thenable shape of a postgrest builder, just the calls cloud.js makes on private_records.
export function builder(run) {
  const op = { mode: "select", filters: [] };
  const api = {
    select() { return api; },
    order(col) { op.order = col; return api; },
    limit(n) { op.limit = n; return api; },
    gt(col, val) { op.filters.push({ op: "gt", col, val }); return api; },
    or(text) { op.filters.push({ op: "or", any: parseOr(text) }); return api; },
    eq() { return api; },
    upsert(payload) { op.mode = "upsert"; op.payload = payload; return api; },
    then(ok, bad) { return Promise.resolve().then(() => run(op)).then(ok, bad); },
  };
  return api;
}
