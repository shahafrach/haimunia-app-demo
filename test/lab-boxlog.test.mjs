// BL-40: the lab's BOX-LOG half, without a browser or a stack. What a run counts as (PASS, FAIL, OPEN, SKIP), which
// personas a run takes, the config the served copy gets, and the workflow that runs it beside the club's.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { selectPersonas } from "../scripts/lab/lib/select.mjs";
import { tally } from "../scripts/lab/lib/tally.mjs";
import { openRowsOf, passkeyShipped } from "../scripts/lab/lib/open.mjs";
import { OPEN_ROWS } from "../scripts/lab/open-rows.mjs";
import { configOverride } from "../scripts/lab/lib/server.mjs";
import { APP_CONFIG, BOXLOG_ORIGIN, BOXLOG_PORT, CLUB_PORT, OLD_PORT, PROD_ORIGIN, FAKE_ORIGIN } from "../scripts/lab/lib/env.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LAB = path.join(root, "scripts/lab");

const ALL = [
  ..."ABCDEFGHIJ".split("").map((key) => ({ key, app: "club" })),
  ..."KLMNOPQRS".split("").map((key) => ({ key, app: "boxlog" })),
];

test("selectPersonas: none, letters, club, boxlog, and tokens that add up", () => {
  assert.equal(selectPersonas(ALL, "").length, 19);
  assert.deepEqual(selectPersonas(ALL, "AH").map((p) => p.key), ["A", "H"]);
  assert.deepEqual(selectPersonas(ALL, "club").map((p) => p.key).join(""), "ABCDEFGHIJ");
  assert.deepEqual(selectPersonas(ALL, "boxlog").map((p) => p.key).join(""), "KLMNOPQRS");
  assert.deepEqual(selectPersonas(ALL, "boxlog,A").map((p) => p.key).join(""), "AKLMNOPQRS");
  // "club" and "boxlog" are words, not letters: "club" must not pick C, L, U or B.
  assert.ok(!selectPersonas(ALL, "club").some((p) => p.app === "boxlog"));
});

const screen = (over = {}) => ({ ok: false, axe: [], small: [], sideways: false, tabbarBad: false, error: null, ...over });
const run = (over = {}) => ({ steps: [{ ok: true }], console: [], forbidden: [], unexpectedProbes: [], screens: [], ...over });

test("openRowsOf: a run is OPEN only when an open row owns every failure", () => {
  const rows = { tabbar: "BL-01", axe: "BL-21", small: "BL-21", sideways: "BL-21" };
  assert.deepEqual(openRowsOf(run({ screens: [screen({ axe: [{ id: "x" }] }), screen({ tabbarBad: true })] }), rows), ["BL-01", "BL-21"]);
  // BL-01 has merged: in the shipped list, a tab bar off the bottom is a FAIL.
  assert.equal(openRowsOf(run({ screens: [screen({ tabbarBad: true })] })), null);
  assert.deepEqual(openRowsOf(run({ screens: [screen({ small: ["a 22x22"] })] }), rows), ["BL-21"]);
  // BL-21 has merged too: in the shipped list, an axe violation, a small control or sideways scroll is a FAIL.
  for (const s of [{ axe: [{ id: "x" }] }, { small: ["a 22x22"] }, { sideways: true }]) assert.equal(openRowsOf(run({ screens: [screen(s)] })), null);
  // Anything else is a FAIL: a failed step, a console error, a request off the machine, a probe, a screen error.
  assert.equal(openRowsOf(run({ steps: [{ ok: false, skipped: false }], screens: [screen({ axe: [{}] })] })), null);
  assert.equal(openRowsOf(run({ console: ["boom"], screens: [screen({ axe: [{}] })] })), null);
  assert.equal(openRowsOf(run({ forbidden: ["GET https://x"], screens: [screen({ axe: [{}] })] })), null);
  assert.equal(openRowsOf(run({ unexpectedProbes: [{}], screens: [screen({ axe: [{}] })] })), null);
  assert.equal(openRowsOf(run({ screens: [screen({ error: "axe did not load" })] })), null);
  // Nothing failed: not OPEN either (the caller only asks for a failed run).
  assert.equal(openRowsOf(run()), null);
  // A console line is OPEN only when a row owns it (WebKit's interactive-widget warning: BL-01).
  const iw = [[/Viewport argument key "interactive-widget" not recognized/, "BL-01"]];
  assert.deepEqual(openRowsOf(run({ console: ['Viewport argument key "interactive-widget" not recognized and ignored. @ localhost:4175/'], screens: [screen({ axe: [{}] })] }), { axe: "BL-21" }, iw), ["BL-01", "BL-21"]);
  assert.equal(openRowsOf(run({ console: ["Failed to load resource: 409 (Conflict) @ x/rest/v1/analytics_events"] })), null);
  // Once a row merges and its line is deleted, the same failure is a FAIL.
  assert.equal(openRowsOf(run({ screens: [screen({ tabbarBad: true })] }), { axe: "BL-21" }), null);
});

test("open-rows.mjs names only BOX-LOG queue rows, for the four screen checks", () => {
  for (const [k, row] of Object.entries(OPEN_ROWS)) {
    assert.ok(["tabbar", "axe", "small", "sideways"].includes(k), k);
    assert.match(row, /^BL-\d{2}$/);
  }
});

test("tally: persona x browser is green, red (a FAIL or an OPEN run) or skipped", () => {
  const r = (persona, device, status) => ({ persona, device, status });
  const t = tally([r("K", "webkit", "PASS"), r("K", "webkit", "PASS"), r("L", "webkit", "PASS"), r("L", "webkit", "OPEN"),
    r("M", "chromium", "FAIL"), r("N", "chromium", "SKIP"), r("N", "chromium", "SKIP")]);
  assert.deepEqual(t.personas, { green: 1, red: 2, skip: 1 });
  assert.deepEqual(t.runs, { PASS: 3, FAIL: 1, OPEN: 1, SKIP: 2 });
});

test("passkeyShipped: N is SKIP (BL-11) until BOX-LOG's client asks for a passkey", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-pk-"));
  fs.mkdirSync(path.join(dir, "src/community"), { recursive: true });
  fs.writeFileSync(path.join(dir, "app.js"), "const x = 1;\n");
  fs.writeFileSync(path.join(dir, "src/community/auth.js"), "client.auth.signInWithPassword({});\n");
  assert.equal(passkeyShipped(dir), false);
  fs.writeFileSync(path.join(dir, "src/community/passkey.js"), "await navigator.credentials.get({ publicKey });\n");
  assert.equal(passkeyShipped(dir), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("BOX-LOG is served from its own port with a local-only copy of cloud-config.js, CAPTCHA on with the test key (BL-139)", () => {
  assert.equal(BOXLOG_PORT, 4175);
  assert.ok(![CLUB_PORT, OLD_PORT].includes(BOXLOG_PORT));
  assert.equal(PROD_ORIGIN[BOXLOG_ORIGIN], "https://box-log.pages.dev");
  assert.equal(APP_CONFIG.boxlog[1], "cloud-config.js");
  const shipped = fs.readFileSync(path.join(root, "cloud-config.js"), "utf8");
  const out = configOverride(root, { kind: "boxlog", direct: false });
  const sandbox = { window: {} };
  vm.runInNewContext(out, sandbox);
  const cfg = sandbox.window.HAIMUNIA_CONFIG;
  assert.equal(cfg.supabaseUrl, FAKE_ORIGIN);
  assert.equal(cfg.captchaSiteKey, "1x00000000000000000000BB", "Cloudflare's always-pass test key, never the shipped one");
  assert.equal(cfg.captchaProvider, "turnstile");
  const shippedKey = (shipped.match(/supabasePublishableKey:\s*"([^"]+)"/) || [])[1];
  assert.ok(shippedKey && !out.includes(shippedKey), "the production key is not in the served config");
  assert.ok(!/[a-z0-9]{20}\.supabase\.co/.test(out), "no production project address in the served config");
  assert.equal(cfg.brand.appName, "BOX-LOG", "the rest of the config is as shipped");
});

test("the BOX-LOG personas: K to U, N waits for BL-11, S is the cross-circle read, O is text 200% only", () => {
  const src = fs.readFileSync(path.join(LAB, "personas-boxlog.mjs"), "utf8");
  const keys = [...src.matchAll(/\{ key: "([A-Z])", title: "BOX-LOG: /g)].map((m) => m[1]);
  assert.deepEqual(keys, "KLMNOPQRSTU".split(""));
  assert.match(src, /run\.skipAll\("BL-11"/);
  // BL-11 merged: N has steps (enrol in Me, then a second phone signs in with the moved passkey), not a placeholder.
  assert.doesNotMatch(src, /this persona needs its steps/);
  assert.match(src, /data-passkey-enroll="ready"/);
  assert.match(src, /importCredentials\(two\.authenticator, creds\)/);
  assert.match(src, /key: "O"[^\n]*combos: \(c\) => c\.text === 200/);
  for (const k of keys) assert.match(src, new RegExp(`export async function ${k}\\(E\\)`));
  // Club and BOX-LOG persona letters do not collide.
  const club = [...fs.readFileSync(path.join(LAB, "personas.mjs"), "utf8").matchAll(/\{ key: "([A-Z])"/g)].map((m) => m[1]);
  assert.deepEqual(club.filter((k) => keys.includes(k)), []);
});

test("lab.yml runs BOX-LOG at main (a PR at its head) as its own jobs beside the club's, and the report merges both", () => {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/lab.yml"), "utf8");
  assert.match(yml, /^ {8}browser: \[webkit, chromium\]\n {8}app: \[club, boxlog\]$/m);
  // BL-62: main, unless a run by hand names another ref (workflow_dispatch input boxlog_ref, default main).
  // N5: a pull_request run serves the PR's own head, so the branch's personas judge the branch's app.
  assert.match(yml, /LAB_BOXLOG_REF: \$\{\{ inputs\.boxlog_ref \|\| github\.event\.pull_request\.head\.sha \|\| 'main' \}\}/);
  assert.match(yml, /boxlog_ref:\n {8}description: [^\n]*\n {8}required: false\n {8}default: main/);
  assert.match(yml, /LAB_BOXLOG_DIR: \$\{\{ github\.workspace \}\}\/_apps\/box-log/);
  assert.match(yml, /if: matrix\.app == 'boxlog'\n {8}with:\n {10}ref: \$\{\{ env\.LAB_BOXLOG_REF \}\}\n {10}path: _apps\/box-log/);
  assert.match(yml, /run: node run\.mjs \$\{\{ matrix\.browser \}\} \$\{\{ matrix\.app \}\}/);
  assert.match(yml, /LAB_OUT: \$\{\{ matrix\.browser \}\}-\$\{\{ matrix\.app \}\}/);
  assert.match(yml, /name: lab-\$\{\{ matrix\.browser \}\}-\$\{\{ matrix\.app \}\}/);
  assert.match(yml, /pattern: lab-\*\n/);
  assert.doesNotMatch(yml, /LAB_COMBO/, "the shortcut for a working session is never set in CI");
});

test("BOX-LOG screens: sideways scroll at 320, 375 and 390 px, and the tab bar after resize, keyboard close, resume", () => {
  const src = fs.readFileSync(path.join(LAB, "lib/run.mjs"), "utf8");
  assert.match(src, /export const NARROW_WIDTHS = \[320, 375, 390\];/);
  assert.match(src, /async screen\(page, name, \{ scope, tabbar = this\.app === "boxlog" \} = \{\}\)/);
  assert.match(src, /rec\.narrow = await sidewaysAtWidths\(page, NARROW_WIDTHS\);/);
  assert.match(src, /rec\.tabbar = await tabbarAfterResize\(page, \{ shortView: this\.app === "boxlog" \}\);/);
  // The three moments, in order: resize, keyboard close (focusout), resume (visibilitychange and pageshow).
  const fn = src.slice(src.indexOf("export async function tabbarAfterResize"));
  const at = ["full.height - 100", "full.height - 300", "focusout", "visibilitychange", "pageshow"].map((s) => fn.indexOf(s));
  assert.ok(at.every((i) => i > 0) && at.every((i, k) => k === 0 || i > at[k - 1]), at.join(","));
  // BL-126: then, BOX-LOG only, the iOS 26 short web view: the visible bottom 59 px above innerHeight.
  assert.ok(fn.indexOf("if (shortView)") > at[at.length - 1] && /innerHeight - 59/.test(fn));
});

test("lab.yml: the persona jobs pull the stack's images two at a time, and retry once only on the registry's rate limit", () => {
  const wf = fs.readFileSync(path.join(LAB, "..", "..", ".github", "workflows", "lab.yml"), "utf8");
  assert.match(wf, /max-parallel: 2/);
  const step = wf.slice(wf.indexOf("start the local stack"), wf.indexOf("serve the Edge Functions"));
  assert.match(step, /grep -q "Rate exceeded"/, "the retry is gated on that text alone");
  assert.match(step, /sleep 60/);
  assert.equal((step.match(/supabase --workdir "\$LAB" start\b/g) || []).length, 2, "one start, one retry, inside start_stack");
  assert.doesNotMatch(step.replace(/start_stack\(\) \{[\s\S]*?\n {10}\}/, ""), /supabase --workdir "\$LAB" start\b/, "every other start goes through start_stack");
});
