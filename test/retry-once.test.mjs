// BL-04 (port of club Q-82): one retry, about 1.5 s later, when the server did not answer. The rule lives in one
// function, installRetryOnce (cloud.js), which wraps client.rpc and client.functions.invoke. Two kinds of test:
//   1. The real function against the REAL vendored supabase-js, with fetch stubbed: the status codes are read from
//      the library's own result shapes (FunctionsHttpError.context.status, the PostgREST result's status, 0 on a
//      dropped network), so a library change that moved them would fail here.
//   2. The real app (jsdom, the mock client): the busy state holds through the retry, a 503 then a success goes
//      on, and a 503 twice shows the screen's message.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { bootCommunity, waitFor, waitForCommunityGate } from "./helpers/boot.mjs";
import { createMockSupabase } from "./helpers/mockSupabase.mjs";

const cloudSrc = fs.readFileSync(new URL("../cloud.js", import.meta.url), "utf8");
const supabaseSrc = fs.readFileSync(new URL("../vendor/supabase.js", import.meta.url), "utf8");

function extractInstall() {
  const start = cloudSrc.indexOf("  function installRetryOnce(c) {");
  assert.ok(start > 0, "installRetryOnce is in cloud.js");
  const end = cloudSrc.indexOf("\n  }\n", start);
  return cloudSrc.slice(start, end + 4);
}
// A real supabase-js client whose fetch answers from a script: a number is an HTTP status (200 answers {ok:true}),
// "net" is a dropped connection.
function realClient(script, win = { NET_RETRY_MS: 20 }) {
  const supabase = new Function(supabaseSrc + "\n;return supabase;")();
  const seen = [];
  const fetchStub = async (url) => {
    seen.push(String(url));
    const s = script.length ? script.shift() : 200;
    if (s === "net") throw new TypeError("Failed to fetch");
    return new Response(s === 200 ? JSON.stringify({ ok: true }) : JSON.stringify({ message: "x" }), { status: s, headers: { "content-type": "application/json" } });
  };
  const client = supabase.createClient("https://x.supabase.co", "sb_publishable_test", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetchStub } });
  const install = new Function("window", "navigator", extractInstall() + "\nreturn installRetryOnce;")(win, { onLine: true });
  install(client);
  return { client, seen, win };
}

test("BL-04: the pause is about 1.5 s, and tests can shorten it", () => {
  assert.match(extractInstall(), /: 1500\);/);
  assert.match(cloudSrc, /if \(client\) installRetryOnce\(client\);/);
});

test("BL-04: an Edge Function: 503 then 200 succeeds, after one pause", async () => {
  const { client, seen } = realClient([503, 200], { NET_RETRY_MS: 60 });
  const t0 = Date.now();
  const r = await client.functions.invoke("recover-password", { body: {} });
  assert.equal(r.error, null);
  assert.deepEqual(r.data, { ok: true });
  assert.equal(seen.length, 2);
  assert.ok(Date.now() - t0 >= 55, "it waited before the second try");
});

test("BL-04: an Edge Function: 503 twice gives the 503 back (one retry, not more)", async () => {
  const { client, seen } = realClient([503, 503, 200]);
  const r = await client.functions.invoke("issue-recovery-code", { body: {} });
  assert.equal(r.error && r.error.name, "FunctionsHttpError");
  assert.equal(r.error.context.status, 503);
  assert.equal(seen.length, 2);
});

test("BL-04: an Edge Function is never sent again after 502, 504 or a lost answer (it may have spent the code)", async () => {
  for (const first of [502, 504, "net"]) {
    const { client, seen } = realClient([first, 200]);
    const r = await client.functions.invoke("recover-password", { body: {} });
    assert.ok(r.error, String(first));
    assert.equal(seen.length, 1, `${first}: sent once`);
  }
});

test("BL-04: an answer is never retried: 400, 404, 429, 500", async () => {
  for (const st of [400, 404, 429, 500]) {
    const f = realClient([st, 200]);
    await f.client.functions.invoke("issue-recovery-code", { body: {} });
    assert.equal(f.seen.length, 1, `invoke ${st}`);
    const r = realClient([st, 200]);
    await r.client.rpc("circle_feed", {});
    assert.equal(r.seen.length, 1, `rpc ${st}`);
  }
});

test("BL-04: rpc: 503 then 200 succeeds for any call (a 503 means it did not run)", async () => {
  for (const name of ["create_circle", "redeem_invite_code", "circle_feed"]) {
    const { client, seen } = realClient([503, 200]);
    const r = await client.rpc(name, {});
    assert.equal(r.error, null, name);
    assert.equal(r.status, 200);
    assert.equal(seen.length, 2, name);
  }
});

test("BL-04: rpc: a lost answer or a 502/504 is retried only for calls safe to send twice", async () => {
  for (const first of ["net", 502, 504]) {
    const safe = realClient([first, 200]);
    const r1 = await safe.client.rpc("join_circle", { p_token: "x" });
    assert.equal(r1.error, null, `join_circle after ${first}`);
    assert.equal(safe.seen.length, 2);
    const keyed = realClient([first, 200]);
    await keyed.client.rpc("post_create", { p_idempotency_key: "k1" });
    assert.equal(keyed.seen.length, 2, `a keyed write after ${first}`);
    for (const name of ["redeem_invite_code", "create_circle", "create_circle_invite", "create_founder_invite", "bug_report_submit"]) {
      const once = realClient([first, 200]);
      const r = await once.client.rpc(name, {});
      assert.ok(r.error, `${name} after ${first} reports the failure`);
      assert.equal(once.seen.length, 1, `${name} after ${first} is not sent again`);
    }
  }
});

test("BL-04: rpc: 503 twice gives the error back after two tries", async () => {
  const { client, seen } = realClient([503, 503, 200]);
  const r = await client.rpc("circle_week", {});
  assert.equal(r.status, 503);
  assert.ok(r.error);
  assert.equal(seen.length, 2);
});

// ---- The screens ---------------------------------------------------------------------------------------------
const http503 = () => ({ data: null, error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code", context: { status: 503 } } });

async function toRecoveryCode(window) {
  const d = window.document;
  const submit = (id) => d.getElementById(id).dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  const set = (sel, v) => { d.querySelector(sel).value = v; };
  d.getElementById("tabCommunityBtn").click();
  await waitForCommunityGate(window);
  d.querySelector('[data-community-action="start-signup"]').click();
  await waitFor(() => !!d.getElementById("communityInviteCode"), 3000);
  set('#communityInviteCode input[name="code"]', "CLUBCODE");
  submit("communityInviteCode");
  await waitFor(() => !!d.getElementById("communityCredentials"), 3000);
  set('#communityCredentials input[name="username"]', "dana");
  for (const n of ["password", "passwordConfirm"]) set(`#communityCredentials input[name="${n}"]`, "CorrectHorse9");
  submit("communityCredentials");
}

test("BL-04 screen: issue-recovery-code 503 then a code: 'יוצרים קוד שחזור…' stays through the pause, then the code shows", async () => {
  const mock = createMockSupabase();
  let n = 0;
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.NET_RETRY_MS = 400;
  mock.onFunction("issue-recovery-code", () => (n++ === 0 ? http503() : { data: { recovery_code: "ABCD-EFGH-JKLM-NPQR" }, error: null }));
  await toRecoveryCode(window);
  await waitFor(() => n === 1, 3000);
  await new Promise((r) => setTimeout(r, 150));
  assert.match(window.document.getElementById("content").textContent, /יוצרים קוד שחזור/, "busy through the pause");
  await waitFor(() => !!window.document.querySelector("[data-recovery-code]"), 3000);
  assert.equal(n, 2);
});

test("BL-04 screen: issue-recovery-code 503 twice: the screen's message and its 'ניסיון חוזר'", async () => {
  const mock = createMockSupabase();
  let n = 0;
  mock.onFunction("issue-recovery-code", () => { n++; return http503(); });
  const window = await bootCommunity(mock, { syncEnabled: false });
  window.NET_RETRY_MS = 20;
  await toRecoveryCode(window);
  await waitFor(() => !!window.document.querySelector("[data-recovery-error]"), 3000);
  assert.equal(n, 2, "one retry, not more");
  assert.match(window.document.getElementById("content").textContent, /לא הצלחנו ליצור קוד שחזור/);
  assert.ok(window.document.querySelector('[data-community-action="recovery-retry"]'));
});
