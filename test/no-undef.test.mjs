// Q-85: no undefined name in the repo's own Node scripts (scripts/**/*.mjs, the lab included) or the Edge Functions'
// shared .mjs helpers. The same guard as haimunia-club Q-84, which found a deleted message still used in four places
// and freezing sign-in. Page globals named inside page.evaluate are listed in scripts/page-globals.mjs, and each
// must still be declared in a script this app's index.html loads. A disable comment that silences nothing is an
// error (eslint.config.mjs). The Edge Functions' .ts files are not covered: no deno check runs in CI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { PAGE_GLOBALS } from "../scripts/page-globals.mjs";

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
