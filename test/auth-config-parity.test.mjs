// BL-139: the local stack (supabase/config.toml: e2e, lab, local runs) must run with production's auth config,
// which set-auth-config.yml applies to the project. On 2026-12-11 production got CAPTCHA and the local stack did
// not, so a passkey request without a token passed every suite and failed every member's Face ID sign-in. This
// test reads both files and fails when one setting moves without the other.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const toml = read("supabase/config.toml");
const setAuth = read(".github/workflows/set-auth-config.yml");
const labYml = read(".github/workflows/lab.yml");

/** The flat key = value pairs of config.toml, keyed "table.key" (enough for this file: no inline tables). */
function parseToml(src) {
  const out = {};
  let table = "";
  for (const raw of src.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const t = /^\[([^\]]+)\]$/.exec(line);
    if (t) { table = t[1]; continue; }
    const kv = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^".*"$/.test(v)) v = v.slice(1, -1);
    else if (v === "true" || v === "false") v = v === "true";
    else if (/^-?\d+$/.test(v)) v = Number(v);
    out[table + "." + kv[1]] = v;
  }
  return out;
}
const local = parseToml(toml);

/** Every JSON body set-auth-config.yml PATCHes to the project, merged. */
function productionPatch() {
  const merged = {};
  for (const m of setAuth.matchAll(/(?:-d|--data-raw) '(\{[^']*\})'/g)) Object.assign(merged, JSON.parse(m[1]));
  return merged;
}
const prod = productionPatch();

test("set-auth-config.yml's PATCH bodies are read (the parity below has something to compare)", () => {
  for (const k of ["jwt_exp", "external_anonymous_users_enabled", "mailer_autoconfirm", "password_min_length", "passkey_enabled"]) {
    assert.ok(k in prod, `${k} is in a PATCH body of set-auth-config.yml`);
  }
});

test("token lifetime, sign-up, password and two-step settings match production", () => {
  assert.equal(local["auth.jwt_expiry"], prod.jwt_exp, "access token lifetime");
  assert.equal(local["auth.enable_anonymous_sign_ins"], prod.external_anonymous_users_enabled, "anonymous sign-ins");
  assert.equal(local["auth.email.enable_confirmations"], !prod.mailer_autoconfirm, "email confirmation (production: autoconfirm)");
  assert.equal(local["auth.minimum_password_length"], prod.password_min_length, "minimum password length");
  assert.equal(local["auth.password_requirements"], prod.password_required_characters, "password character rule");
  assert.equal(local["auth.mfa.totp.enroll_enabled"], prod.mfa_totp_enroll_enabled, "TOTP enrol");
  assert.equal(local["auth.mfa.totp.verify_enabled"], prod.mfa_totp_verify_enabled, "TOTP verify");
});

test("CAPTCHA is on locally, with the provider production is verified to use, and only Cloudflare's test secret", () => {
  // set-auth-config.yml reads CAPTCHA back and fails unless it is on and Turnstile (it is set in the dashboard).
  assert.match(setAuth, /if\(!g\.captcha\)bad\.push/, "the workflow still fails when production's CAPTCHA is off");
  const provider = /captcha_provider!=="([a-z]+)"/.exec(setAuth);
  assert.ok(provider, "the workflow names the provider it requires");
  assert.equal(local["auth.captcha.enabled"], true, "[auth.captcha] enabled = true in config.toml");
  assert.equal(local["auth.captcha.provider"], provider[1]);
  // Cloudflare's documented always-pass test secret: it accepts only the dummy token, never a real one.
  assert.equal(local["auth.captcha.secret"], "1x0000000000000000000000000000000AA");
});

test("the anonymous sign-in limit is production's normal one", async () => {
  const { NORMAL_LIMIT } = await import("../scripts/auth-launch-limit.mjs");
  assert.equal(local["auth.rate_limit.anonymous_users"], NORMAL_LIMIT);
});

test("passkeys: production turns them on, and the lab's BOX-LOG stack does too", () => {
  assert.equal(prod.passkey_enabled, true);
  assert.match(labYml, /\[auth\.passkey\]\s*\n\s*enabled = true/);
  // The lab keeps [auth.captcha] for BOX-LOG (only the club app's stack drops it).
  assert.match(labYml, /if \[ "\$\{\{ matrix\.app \}\}" != "boxlog" \]; then drop_table auth\.captcha; fi/);
});

test("e2e and the lab serve BOX-LOG with Cloudflare's test site key, and their stand-in hands out the test token", async () => {
  const e2e = await import("../scripts/e2e/lib/config.mjs");
  const lab = await import("../scripts/lab/lib/env.mjs");
  for (const m of [e2e, lab]) {
    assert.match(m.TURNSTILE_TEST_SITEKEY, /^1x0{20}(AA|BB)$/, "an always-pass test site key");
    assert.match(m.TURNSTILE_STUB, /XXXX\.DUMMY\.TOKEN\.XXXX/);
    assert.ok(m.TURNSTILE_SCRIPT_RE.test("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"));
  }
  assert.match(read("scripts/e2e/lib/server.mjs"), /cfg\.captchaSiteKey = TURNSTILE_TEST_SITEKEY;/);
  assert.match(read("scripts/lab/lib/server.mjs"), /cfg\.captchaSiteKey = TURNSTILE_TEST_SITEKEY;/);
});
