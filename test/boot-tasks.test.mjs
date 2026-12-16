// BL-135: a cold start of Home is short tasks (Lighthouse Total Blocking Time), and the head's
// files are fetched in parallel. These guard the three things that made it so.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const html = read("index.html");
const app = read("app.js");
const ui = read("src/community/circles-ui.js");

test("every head stylesheet and theme-init.js is preloaded before the meta CSP (the preload scanner stops there)", () => {
  const csp = html.indexOf('http-equiv="Content-Security-Policy"');
  assert.ok(csp > 0, "index.html has a meta CSP");
  const head = html.slice(0, html.indexOf("</head>"));
  const sheets = [...head.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(sheets.length >= 3, "the head links its stylesheets");
  for (const [href, as] of [...sheets.map((h) => [h, "style"]), ["./theme-init.js", "script"]]) {
    const at = html.indexOf(`<link rel="preload" href="${href}" as="${as}"`);
    assert.ok(at > 0 && at < csp, `${href} is preloaded as ${as} before the meta CSP`);
  }
  assert.ok(html.indexOf('<script src="./frame-guard.js">') < csp, "frame-guard.js still runs first");
});

test("init() yields before its own work, before the first render, and after it", () => {
  const body = app.slice(app.indexOf("async function init() {"), app.indexOf("// The height of everything docked"));
  assert.match(body, /^async function init\(\) \{\s*(\/\/[^\n]*\n\s*)*await bootYield\(\);\s*loadThemePref\(\);/);
  assert.match(body, /await bootYield\(\);\s*\n\s*document\.getElementById\("loading"\)\.style\.display = "none";/);
  assert.match(body, /\n  render\(\);\n(\s*\/\/[^\n]*\n)*\s*const swSupported = "serviceWorker" in navigator;\s*await bootYield\(\);\s*\n\s*maybeShowIOSInstallBanner\(\);/);
  assert.match(body, /await bootYield\(\);\s*\n\s*if \(swSupported\) \{/);
  assert.match(app, /function bootYield\(\) \{[\s\S]*?scheduler\.yield[\s\S]*?setTimeout\(r, 0\)/);
});

test("Home's date says what toLocaleDateString('he-IL') says, for every day of a year", () => {
  const weekdays = JSON.parse(/const WEEKDAYS = (\[[^\]]+\]);/.exec(ui)[1]);
  const months = JSON.parse(/const MONTH_NAMES = (\[[^\]]+\]);/.exec(app)[1]);
  assert.match(ui, /const date = typeof MONTH_NAMES !== "undefined" \? `יום \$\{WEEKDAYS\[now\.getDay\(\)\]\}, \$\{now\.getDate\(\)\} ב\$\{MONTH_NAMES\[now\.getMonth\(\)\]\}`/);
  for (let i = 0; i < 366; i++) {
    const d = new Date(2028, 0, 1 + i);
    assert.equal(`יום ${weekdays[d.getDay()]}, ${d.getDate()} ב${months[d.getMonth()]}`, d.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" }));
  }
});

test("an empty week is counted without the Jerusalem date", () => {
  assert.match(ui, /const done = days\.length \? CirclesCore\.daysThisWeek\(days, CirclesCore\.jerusalemDay\(new Date\(\)\)\) : 0;/);
});
