// Q-85: no undefined name in the repo's own Node scripts (scripts/**/*.mjs, the lab included) or the Edge Functions'
// shared .mjs helpers. The same guard as haimunia-club Q-84, which found a deleted message still used in four places
// and freezing sign-in. Page globals named inside page.evaluate are listed in scripts/page-globals.mjs, and each
// must still be declared in a script this app's index.html loads. A disable comment that silences nothing is an
// error (eslint.config.mjs). The Edge Functions' .ts files are not covered: no deno check runs in CI.
// BL-05 (club Q-84): the same rule over the app itself, every script index.html loads plus sw.js and src/**/*.js. It
// found openPrivacySettings() called from cloud.js with no definition anywhere, and saveProfile reading a `handle`
// that does not exist. The names the page scripts share are derived from their own top-level declarations and
// window.X assignments in index.html load order (scripts/shared-globals.mjs), so a new helper is shared the moment it
// exists and a deleted one leaves its callers undefined. Inline disables are ignored in app scripts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { PAGE_GLOBALS } from "../scripts/page-globals.mjs";
import { sharedNames, topLevelNames, pageScripts } from "../scripts/shared-globals.mjs";
import { APP_SCRIPTS } from "../eslint.config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the repo's scripts and the Edge Functions' shared helpers have no undefined name", async () => {
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintFiles(["scripts/**/*.mjs", "supabase/functions/**/*.mjs"]);
  assert.ok(results.length >= 100, `linted ${results.length} files`);
  const errors = results.flatMap((r) => r.messages.filter((m) => m.severity === 2).map((m) => `${path.relative(root, r.filePath)}:${m.line} ${m.message}`));
  assert.deepEqual(errors, [], errors.join("\n"));
});

test("each page global the checks use is still declared in a script the app loads", () => {
  const html = readFileSync(path.join(root, "index.html"), "utf8");
  const files = [...html.matchAll(/<script\b[^>]*\bsrc="\.\/([^"]+\.js)"/g)].map((m) => m[1]).filter((f) => !f.startsWith("vendor/"));
  assert.ok(files.includes("app.js") && files.includes("cloud.js"), files.join(" "));
  const src = files.map((f) => readFileSync(path.join(root, f), "utf8")).join("\n");
  // cloud.js is a top-level script indented two spaces throughout, so a declaration may be indented.
  const missing = PAGE_GLOBALS.filter((n) => ![`^\\s*(?:async\\s+)?function\\s+${n}\\b`, `^\\s*(?:const|let|var)\\s+${n}\\b`, `\\b(?:window|global)\\.${n}\\s*=`].some((p) => new RegExp(p, "m").test(src)));
  assert.deepEqual(missing, [], "listed but no longer declared in the app: " + missing.join(", "));
});

test("the guard catches an undefined name in a script", async () => {
  const eslint = new ESLint({ cwd: root });
  const [r] = await eslint.lintText("export const x = () => NOT_DEFINED_ANYWHERE;\n", { filePath: path.join(root, "scripts/x.mjs") });
  assert.ok(r.messages.some((m) => m.ruleId === "no-undef" && /NOT_DEFINED_ANYWHERE/.test(m.message)), JSON.stringify(r.messages));
});

test("BL-05: every app script (index.html's, sw.js, src/**/*.js) has no undefined name", async () => {
  const html = readFileSync(path.join(root, "index.html"), "utf8");
  const loaded = [...html.matchAll(/<script\b[^>]*\bsrc="\.\/([^"]+\.js)"/g)].map((m) => m[1]).filter((f) => !f.startsWith("vendor/"));
  assert.ok(loaded.length >= 30 && loaded.includes("app.js") && loaded.includes("cloud.js"), loaded.join(" "));
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintFiles(APP_SCRIPTS);
  const linted = new Set(results.map((r) => path.relative(root, r.filePath)));
  assert.deepEqual([...loaded, "sw.js", "theme-init.js", "frame-guard.js"].filter((f) => !linted.has(f)), [], "loaded but not linted");
  const errors = results.flatMap((r) => r.messages.filter((m) => m.severity === 2).map((m) => `${path.relative(root, r.filePath)}:${m.line} ${m.message}`));
  assert.deepEqual(errors, [], errors.join("\n"));
});

test("BL-05: the shared names come from the scripts themselves, in load order", () => {
  const names = sharedNames();
  assert.deepEqual(pageScripts().slice(0, 2), ["frame-guard.js", "theme-init.js"], "index.html order");
  assert.ok(!pageScripts().includes("sw.js"), "the service worker is not a page script");
  // A top-level helper in one file (BL-03's, in auth.js) is shared with no list to update.
  for (const n of ["withStepLimit", "isStepTimeout", "SIGNIN_TIMEOUT_TEXT", "state", "client", "esc"]) assert.ok(names[n], n);
  assert.deepEqual(names.withStepLimit, ["src/community/auth.js"]);
  // Published by an IIFE on the global object, directly or through an alias.
  for (const [n, f] of [["CirclesCore", "src/community/circles-core.js"], ["BoxLogTheme", "src/theme.js"], ["brandName", "src/shared/safe-helpers.js"], ["renderHomeApp", "src/community/circles-ui.js"]]) assert.ok((names[n] || []).includes(f), `${n} from ${f}`);
  // A local inside a function is not shared.
  assert.ok(topLevelNames("cloud.js").includes("state") && !topLevelNames("cloud.js").includes("form"));
});

test("BL-05: the guard catches a deleted shared name in app code, and an inline disable cannot mute it", async () => {
  const eslint = new ESLint({ cwd: root });
  const [r] = await eslint.lintText('function f(e) { return e ? NET_FAIL_GONE : ""; } // eslint-disable-line no-undef\nf();\n', { filePath: path.join(root, "src/community/auth.js") });
  assert.ok(r.messages.some((m) => m.ruleId === "no-undef" && /NET_FAIL_GONE/.test(m.message)), JSON.stringify(r.messages));
  // A name only a function declares locally is not a top-level declaration.
  // The service worker gets none of the page's names.
  const [w] = await eslint.lintText("state.user;\n", { filePath: path.join(root, "sw.js") });
  assert.ok(w.messages.some((m) => m.ruleId === "no-undef" && /'state'/.test(m.message)), JSON.stringify(w.messages));
});

test("BL-05: the deploy does not publish the lint config or the dev dependencies", async () => {
  const mw = await import(new URL("../functions/_middleware.js", import.meta.url).href);
  for (const p of ["/eslint.config.mjs", "/node_modules/eslint/package.json", "/NODE_MODULES/x.js", "/%6eode_modules/x.js"]) {
    const res = await mw.onRequest({ request: new Request("https://box-log.pages.dev" + p), next: async () => new Response("asset") });
    assert.equal(res.status, 404, p);
  }
});
