// The live-check Edge Function's guards, against the LOCAL stack only (pr-local in live-check.yml):
//   * no token, or a wrong one: 401
//   * a real member (no flag) cannot be inspected, given a session or deleted: 403
//   * the sweep deletes a fresh test member when asked to (older_than_minutes 0), and nothing is left
// Needs E2E_API_URL, E2E_DB_URL, E2E_SERVICE_KEY (the local stack's, loopback only) and LIVE_CHECK_TOKEN (made on the runner).
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { callFunction, functionUrl } from "./lib/target.mjs";

const DB_URL = process.env.E2E_DB_URL || "";
for (const v of [process.env.E2E_API_URL || "", DB_URL]) {
  if (!/^(https?|postgresql):\/\/[^/]*(127\.0\.0\.1|localhost)[:/]/.test(v)) { console.error("selftest-local runs against the local stack only"); process.exit(2); }
}
const psql = (q) => execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-tAc", q], { encoding: "utf8" }).trim();

let failed = 0;
const check = (ok, what, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? "  " + detail : ""}`); if (!ok) failed++; };
const status = async (headers, body) => (await fetch(functionUrl("local"), { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })).status;

check(await status({}, { action: "sweep" }) === 401, "no token: 401");
check(await status({ "x-live-check-token": "x".repeat(64) }, { action: "sweep" }) === 401, "a wrong token: 401");

// A member with the reserved e-mail but WITHOUT the flag, made through the local Auth admin API (a raw auth.users
// insert is not readable by GoTrue: its token columns would be NULL).
const SERVICE = process.env.E2E_SERVICE_KEY || "";
const authAdmin = async (method, p, body) => {
  const res = await fetch(process.env.E2E_API_URL.replace(/\/$/, "") + "/auth/v1/admin/users" + p, { method, headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`auth admin ${method}: HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
};
const realUser = await authAdmin("POST", "", { email: "zz_livecheck_abcdef@members.haimuniya.invalid", password: randomUUID(), email_confirm: true });
const real = realUser.id || (realUser.user && realUser.user.id);
psql(`update auth.users set created_at = now() - interval '2 hours' where id = '${real}'`);
try {
  for (const action of ["inspect", "session", "delete"]) {
    let msg = "";
    try { await callFunction("local", { action, user_id: real }); } catch (e) { msg = String(e.message); }
    check(/HTTP 403/.test(msg), `${action} refuses a member without the flag, even with the reserved e-mail`, msg.slice(0, 120));
  }
  const swept = await callFunction("local", { action: "sweep", older_than_minutes: 60 });
  check(!(swept.results || []).some((r) => r.user_id === real), "the sweep leaves that member alone");
  check(psql(`select count(*) from auth.users where id = '${real}'`) === "1", "and the member is still there");
} finally {
  await authAdmin("DELETE", "/" + real).catch(() => psql(`delete from auth.users where id = '${real}'`));
}

const made = await callFunction("local", { action: "create" });
check(/^zz_livecheck_[0-9a-f]{6}$/.test(made.username), "create makes a reserved username", made.username);
check(psql(`select (raw_app_meta_data->>'live_check') from auth.users where id = '${made.user_id}'`) === "true", "flagged by the service role");
const out = await callFunction("local", { action: "sweep", older_than_minutes: 0 });
const mine = (out.results || []).find((r) => r.user_id === made.user_id);
check(!!mine && mine.deleted && mine.clean, "the sweep deletes it, through " + (mine && mine.via), JSON.stringify(mine && mine.leftovers));
check(psql(`select count(*) from auth.users where id = '${made.user_id}'`) === "0", "no auth user is left");

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
