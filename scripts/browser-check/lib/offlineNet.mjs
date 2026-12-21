// BL-143. The in-page mock backend (lib/mockCloud.mjs) answers without a network, so
// context.setOffline() alone would leave every sync "succeeding" offline. This makes the mock
// behave like the real client on a dead connection: while navigator.onLine is false, every
// table read or write, RPC and function call answers the way supabase-js does when fetch
// throws, { data: null, error: { message: "TypeError: Failed to fetch" } }.
//
// sharePrivateRecords() also points private_records at ONE table held in this Node process, with
// the server's triggers (test/helpers/privateRecordsServer.mjs), so two browser contexts are two
// devices of one account. Call both after installMockCloud() and before page.goto().
import { createPrivateRecordsServer } from "../../../test/helpers/privateRecordsServer.mjs";

export { createPrivateRecordsServer };

export async function installOfflineNet(page) {
  await page.addInitScript(() => {
    const fail = () => ({ data: null, error: { message: "TypeError: Failed to fetch", code: "" } });
    const offline = () => navigator.onLine === false;
    function deadBuilder() {
      const api = new Proxy({}, {
        get(_t, prop) {
          if (prop === "then") return (ok, bad) => Promise.resolve(fail()).then(ok, bad);
          if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve(fail());
          return () => api;
        },
      });
      return api;
    }
    function wrap(client) {
      if (!client || client.__offlineWrapped) return client;
      client.__offlineWrapped = true;
      const from = client.from.bind(client), rpc = client.rpc.bind(client);
      client.from = (t) => (offline() ? deadBuilder() : from(t));
      client.rpc = (n, a) => (offline() ? Promise.resolve(fail()) : rpc(n, a));
      if (client.functions && client.functions.invoke) {
        const inv = client.functions.invoke.bind(client.functions);
        client.functions.invoke = (n, o) => (offline() ? Promise.resolve(fail()) : inv(n, o));
      }
      return client;
    }
    const wait = () => { if (!window.__mock) return setTimeout(wait, 1); wrap(window.__mock.client); };
    wait();
    window.__offlineWrap = wrap;
  });
}

export async function sharePrivateRecords(page, server, userId) {
  await page.exposeFunction("__prServer", (op) => (op.mode === "upsert" ? server.upsert(op.payload) : server.select(userId, op)));
  await page.addInitScript(() => {
    function builder() {
      const op = { mode: "select", filters: [] };
      const api = {
        select() { return api; },
        order(col) { op.order = col; return api; },
        limit(n) { op.limit = n; return api; },
        gt(col, val) { op.filters.push({ op: "gt", col, val }); return api; },
        or(text) {
          op.filters.push({ op: "or", any: String(text).split(",").map((p) => { const m = /^([a-z_]+)\.gt\.(.+)$/.exec(p.trim()); return m && { col: m[1], val: m[2].replace(/^"|"$/g, "") }; }).filter(Boolean) });
          return api;
        },
        eq() { return api; },
        upsert(payload) { op.mode = "upsert"; op.payload = payload; return api; },
        then(ok, bad) { return window.__prServer(op).then(ok, bad); },
      };
      return api;
    }
    const wait = () => {
      if (!window.__mock) return setTimeout(wait, 1);
      const c = window.__mock.client;
      const from = c.from.bind(c);
      c.from = (t) => (t === "private_records" ? builder() : from(t));
    };
    wait();
  });
}
