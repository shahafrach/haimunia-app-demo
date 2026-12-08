// BL-41: the lab's staleness alert. The verdict on a fixture of lab.yml's runs, and the whole script run as the
// workflow runs it, against a local stand-in for the GitHub API and a local webhook: the alert has to ARRIVE.
// Club lesson: a check that never sends is worse than none.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verdict, message, main, MAX_AGE_HOURS } from "../scripts/lab/stale.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = JSON.parse(fs.readFileSync(path.join(root, "test/fixtures/lab-runs.json"), "utf8"));
const SCRIPT = path.join(root, "scripts/lab/stale.mjs");
// The newest run that counts in the fixture: 5003, the nightly of 2026-12-07, a failure that finished at 00:58Z.
const LAST = Date.parse("2026-12-07T00:58:00Z");
const at = (hours) => new Date(LAST + hours * 3600000);

test("verdict: the newest completed run on main counts; cancelled, skipped and other branches do not", () => {
  const v = verdict(FIXTURE.workflow_runs, at(3));
  assert.equal(v.stale, false);
  assert.equal(v.last.id, 5003, "a failed run still ran the lab; the cancelled 5004 and the branch's 5005 are not it");
  assert.equal(v.ageHours, 3);
});

test("verdict: 26 hours is the limit", () => {
  assert.equal(MAX_AGE_HOURS, 26);
  assert.equal(verdict(FIXTURE.workflow_runs, at(26)).stale, false);
  assert.equal(verdict(FIXTURE.workflow_runs, at(26.2)).stale, true);
  assert.equal(verdict(FIXTURE.workflow_runs, at(40)).ageHours, 40);
});

test("verdict: no completed run at all is stale; an unreadable answer is 'could not check'", () => {
  assert.deepEqual(verdict([], at(1)), { stale: true, ageHours: null, last: null });
  assert.ok(verdict(undefined, at(1)).error);
  assert.match(message(verdict([], at(1)), "o/r"), /no completed run/);
  assert.match(message({ error: "the API answered 403" }, "o/r"), /could not check lab\.yml \(the API answered 403\)/);
});

// A local GitHub API (serves the fixture, or a status) and a local webhook (records what it is sent).
async function world({ apiStatus = 200, hookStatus = 200 } = {}) {
  const got = { api: [], hook: [] };
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      if (req.url.startsWith("/hook")) {
        got.hook.push({ method: req.method, type: req.headers["content-type"], body });
        res.writeHead(hookStatus); return res.end("ok");
      }
      got.api.push({ url: req.url, auth: req.headers.authorization });
      res.writeHead(apiStatus, { "Content-Type": "application/json" });
      res.end(apiStatus === 200 ? JSON.stringify(FIXTURE) : "{}");
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { got, base, close: () => new Promise((r) => srv.close(r)) };
}
function runScript(env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (c) => { out += c; }); p.stderr.on("data", (c) => { out += c; });
    p.on("close", (code) => resolve({ code, out }));
  });
}
const envFor = (w, now, extra = {}) => ({ GITHUB_API_URL: w.base, GITHUB_REPOSITORY: "o/r", GITHUB_TOKEN: "t0ken", ALERT_WEBHOOK_URL: `${w.base}/hook`, LAB_STALE_NOW: now.toISOString(), ...extra });

test("stale: the script, run as the workflow runs it, POSTs the alert and the webhook receives it", async () => {
  const w = await world();
  try {
    const r = await runScript(envFor(w, at(30)));
    assert.equal(r.code, 1, r.out);
    assert.equal(w.got.api.length, 1, "the API was asked once");
    assert.match(w.got.api[0].url, /^\/repos\/o\/r\/actions\/workflows\/lab\.yml\/runs\?branch=main&status=completed/);
    assert.equal(w.got.api[0].auth, "Bearer t0ken");
    assert.equal(w.got.hook.length, 1, "the webhook received exactly one alert: " + r.out);
    assert.equal(w.got.hook[0].method, "POST");
    assert.equal(w.got.hook[0].type, "application/json");
    const text = JSON.parse(w.got.hook[0].body).text;
    assert.match(text, /^Lab has not completed a run in 30 hours \(limit 26\)\. Last: schedule run 5003, failure, finished 2026-12-07T00:58:00\.000Z\./);
    assert.match(r.out, /webhook answered 200/);
  } finally { await w.close(); }
});

test("fresh: nothing is sent", async () => {
  const w = await world();
  try {
    const r = await runScript(envFor(w, at(5)));
    assert.equal(r.code, 0, r.out);
    assert.equal(w.got.hook.length, 0);
    assert.match(r.out, /within 26 h\. Nothing sent\./);
  } finally { await w.close(); }
});

test("could not check (the API refuses): alerted too, and red", async () => {
  const w = await world({ apiStatus: 403 });
  try {
    const r = await runScript(envFor(w, at(1)));
    assert.equal(r.code, 2, r.out);
    assert.equal(w.got.hook.length, 1);
    assert.match(JSON.parse(w.got.hook[0].body).text, /could not check lab\.yml \(the API answered 403\)/);
  } finally { await w.close(); }
});

test("an alert that cannot be delivered is red: the webhook refuses, or there is none", async () => {
  const w = await world({ hookStatus: 500 });
  try {
    const r = await runScript(envFor(w, at(30)));
    assert.equal(r.code, 3, r.out);
    assert.equal(w.got.hook.length, 1, "it was tried");
    const none = await runScript(envFor(w, at(30), { ALERT_WEBHOOK_URL: "" }));
    assert.equal(none.code, 3, none.out);
    assert.match(none.out, /ALERT_WEBHOOK_URL is not set: this red run is the alert/);
    assert.equal(w.got.hook.length, 1, "nothing more was sent");
  } finally { await w.close(); }
});

test("main() with no token says 'could not check' without calling the API", async () => {
  const calls = [];
  const code = await main({ env: { GITHUB_REPOSITORY: "o/r", ALERT_WEBHOOK_URL: "http://hook" }, fetchImpl: async (u, o) => { calls.push([u, o && o.method]); return { ok: true, status: 200 }; }, now: at(1), log: () => {} });
  assert.equal(code, 2);
  assert.deepEqual(calls, [["http://hook", "POST"]]);
});

test("lab-stale.yml: hourly, on demand, read-only token, the webhook secret, the script", () => {
  const y = fs.readFileSync(path.join(root, ".github/workflows/lab-stale.yml"), "utf8");
  assert.match(y, /^ {2}schedule:\n(?: {4}#.*\n)* {4}- cron: "41 \* \* \* \*"$/m);
  assert.match(y, /^ {2}workflow_dispatch: \{\}$/m);
  assert.doesNotMatch(y, /^ {2}(push|pull_request):/m);
  assert.match(y, /^permissions:\n {2}contents: read\n {2}actions: read$/m);
  assert.doesNotMatch(y, /write/);
  assert.match(y, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(y, /ALERT_WEBHOOK_URL: \$\{\{ secrets\.ALERT_WEBHOOK_URL \}\}/);
  assert.match(y, /run: node scripts\/lab\/stale\.mjs$/m);
  assert.match(y, /timeout-minutes: 5/);
  assert.doesNotMatch(y, /LAB_STALE_NOW/, "the test's clock is never set in the workflow");
});
