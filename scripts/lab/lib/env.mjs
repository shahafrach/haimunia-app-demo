// Q-71: where the lab runs, and the guards that keep it off production.
//
// The lab drives the club app (a checkout of shahafrach/haimunia-club), the old app (a checkout of
// haimuniya/haimunia-app) and BOX-LOG (this repository at main, BL-40) against a LOCAL Supabase stack started
// on the runner. It never reaches the production project or any live site:
//   * every backend address must be loopback (assertLocalOnly, before anything starts);
//   * the served copies of both apps get a config whose Supabase URL is FAKE_ORIGIN, a made-up host the
//     browser contexts answer from the local stack (lib/device.mjs); the files on disk are not touched;
//   * any other request that leaves the machine is aborted and recorded, and fails the run.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const LAB_DIR = path.resolve(here, "..");
export const REPO_ROOT = path.resolve(LAB_DIR, "../..");
export const ARTIFACTS_DIR = process.env.LAB_ARTIFACTS || path.join(LAB_DIR, "artifacts");
export const RUN_DIR = path.join(LAB_DIR, ".run");

// The two apps, checked out next to this repository by .github/workflows/lab.yml.
export const CLUB_DIR = path.resolve(process.env.LAB_CLUB_DIR || path.join(REPO_ROOT, "..", "haimunia-club"));
export const OLD_DIR = path.resolve(process.env.LAB_OLD_DIR || path.join(REPO_ROOT, "..", "haimunia-app"));

// BL-40: BOX-LOG is this repository. lab.yml checks main out next to it; run locally, the working tree is served.
export const BOXLOG_DIR = path.resolve(process.env.LAB_BOXLOG_DIR || REPO_ROOT);

// Fixed ports on "localhost": WebAuthn needs a domain for its relying party (an IP address is not one), and
// the local stack's [auth.webauthn] lists exactly these origins (lab.yml writes it).
export const CLUB_PORT = 4173;
export const OLD_PORT = 4174;
export const BOXLOG_PORT = 4175;
export const CLUB_ORIGIN = `http://localhost:${CLUB_PORT}`;
export const OLD_ORIGIN = `http://localhost:${OLD_PORT}`;
export const BOXLOG_ORIGIN = `http://localhost:${BOXLOG_PORT}`;
// What the backend is told the caller is: the production origins, so the Edge Functions' origin rules and
// training_log_usage's app column see what they would see live.
export const PROD_ORIGIN = { [CLUB_ORIGIN]: "https://haimunia.pages.dev", [OLD_ORIGIN]: "https://haimuniya.github.io", [BOXLOG_ORIGIN]: "https://box-log.pages.dev" };
// Chromium: Playwright's own download, or LAB_CHROMIUM_PATH (a machine where that download is blocked, e.g. /usr/bin/google-chrome).
export const CHROMIUM_PATH = process.env.LAB_CHROMIUM_PATH || "";

/** The config file each app ships, the one the lab serves rewritten. */
export const APP_CONFIG = { club: [CLUB_DIR, "app-config.js"], old: [OLD_DIR, "app-config.js"], boxlog: [BOXLOG_DIR, "cloud-config.js"] };

export const FAKE_HOST = "lab-local.supabase.co";
// BL-139: BOX-LOG runs with CAPTCHA on, as on production: Cloudflare's invisible always-pass test site key, a widget
// answered on this machine with Cloudflare's test token, and the stack's always-pass test secret (config.toml).
export const TURNSTILE_TEST_SITEKEY = "1x00000000000000000000BB";
export const TURNSTILE_SCRIPT_RE = /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/;
export const TURNSTILE_STUB = `window.turnstile = {
  render: function (el, o) { setTimeout(function () { if (o && o.callback) o.callback("XXXX.DUMMY.TOKEN.XXXX"); }, 0); return "lab-widget"; },
  execute: function () {}, reset: function () {}, remove: function () {},
};`;
export const FAKE_ORIGIN = "https://" + FAKE_HOST;
export const SHIPPED_HOST_RE = /[a-z0-9]{20}\.supabase\.co/g;

export const API_URL = process.env.LAB_API_URL || "http://127.0.0.1:54321";
export const DB_URL = process.env.LAB_DB_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
export const ANON_KEY = process.env.LAB_ANON_KEY || "";
export const PASSKEYS = process.env.LAB_PASSKEYS === "on";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Exit unless every address is this machine. Called before anything starts. apps: the apps this run serves. */
export function assertLocalOnly(apps = ["club", "old", "boxlog"]) {
  const problems = [];
  if (!ANON_KEY) problems.push("LAB_ANON_KEY is not set (supabase status -o env: ANON_KEY)");
  for (const [name, value] of [["LAB_API_URL", API_URL], ["LAB_DB_URL", DB_URL]]) {
    let host = "";
    try { host = new URL(value).hostname; } catch (e) { problems.push(`${name} is not a URL`); continue; }
    if (!LOOPBACK.has(host)) problems.push(`${name} points at ${host}, not at this machine`);
  }
  // The shipped key and project ref are production's: seeing either here means something is wired wrong.
  for (const file of apps.map((a) => path.join(...APP_CONFIG[a]))) {
    let shipped = "";
    try { shipped = fs.readFileSync(file, "utf8"); } catch (e) { problems.push(`missing ${file}`); continue; }
    for (const key of shipped.match(/sb_publishable_[A-Za-z0-9_-]+/g) || []) if (key === ANON_KEY) problems.push("LAB_ANON_KEY is the shipped production key");
    for (const ref of shipped.match(SHIPPED_HOST_RE) || []) if ([API_URL, DB_URL].some((v) => v.includes(ref.split(".")[0]))) problems.push("an address names the production project");
  }
  if (problems.length) {
    console.error("the lab refuses to start:\n - " + problems.join("\n - "));
    process.exit(2);
  }
}
