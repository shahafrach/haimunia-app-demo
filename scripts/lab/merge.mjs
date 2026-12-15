#!/usr/bin/env node
// Q-71 (5): one HTML report from every browser's results and Lighthouse. Failures first, then a pass/fail table
// per persona x device, then every screen with its screenshot. Also summary.md (the job summary) and the exit
// code: a failing lab fails the workflow.
// BL-40: BOX-LOG runs can also be OPEN (red; every failure owned by an open queue row, open-rows.mjs) or SKIP (the
// persona needs an unmerged row). Both are counted and named with their row; neither fails the workflow. FAIL does.
import fs from "node:fs";
import path from "node:path";
import { ARTIFACTS_DIR } from "./lib/env.mjs";
import { lighthouseVerdict, scoreClass } from "./lib/verdict.mjs";
import { tally } from "./lib/tally.mjs";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const devices = fs.existsSync(ARTIFACTS_DIR) ? fs.readdirSync(ARTIFACTS_DIR).filter((d) => fs.existsSync(path.join(ARTIFACTS_DIR, d, "results.json"))) : [];
const all = devices.map((d) => JSON.parse(fs.readFileSync(path.join(ARTIFACTS_DIR, d, "results.json"), "utf8")));
// BL-40: one folder per job (webkit, webkit-boxlog...); a run's screenshots live in its own folder, and the columns
// are the browsers.
const runs = all.flatMap((r, i) => r.runs.map((x) => ({ ...x, label: r.label, dir: devices[i] })));
let lh = null;
try { lh = JSON.parse(fs.readFileSync(path.join(ARTIFACTS_DIR, "lighthouse-summary.json"), "utf8")); } catch (e) { /* not run */ }

const personas = [...new Map(runs.map((r) => [r.persona, r.title])).entries()];
const browsers = [...new Set(runs.map((r) => r.device))];
const failedRuns = runs.filter((r) => r.status === "FAIL");
const openRuns = runs.filter((r) => r.status === "OPEN");
const skipRuns = runs.filter((r) => r.status === "SKIP");
const T = tally(runs);
const screens = runs.flatMap((r) => r.screens.map((s) => ({ ...s, run: r })));
const badScreens = screens.filter((s) => !s.ok);
const steps = runs.flatMap((r) => r.steps);
const lhVerdict = lighthouseVerdict(lh);
const lhBad = lhVerdict.fail.length > 0;
const lhWarn = lhVerdict.warn.length > 0;
const anyFail = failedRuns.length > 0 || lhBad || runs.length === 0;

const axeCount = {};
for (const s of screens) for (const v of s.axe || []) axeCount[v.id] = (axeCount[v.id] || 0) + 1;
const why = (r) => [
  ...r.steps.filter((s) => !s.ok && !s.skipped).map((s) => `step "${s.name}": ${s.error || ""}${(s.checks || []).filter((c) => !c.ok).map((c) => ` ✗ ${c.what}${c.detail ? " (" + c.detail + ")" : ""}`).join("")}`),
  ...r.screens.filter((s) => !s.ok).map((s) => `screen ${s.name}:${(s.axe || []).length ? " axe " + s.axe.map((v) => `${v.id}×${v.nodes}`).join(", ") : ""}${s.sideways ? " sideways " + (s.sidewaysDetail || "") : ""}${(s.small || []).length ? " <44px " + s.small.join("; ") : ""}${s.tabbarBad ? " tab bar off the bottom (px; resize/keyboard/resume[/short view]) " + s.tabbar.off.join("/") : ""}${s.avatarBad ? " header avatar blank " + JSON.stringify(s.avatar) : ""}${s.error ? " " + s.error : ""}`),
  ...(r.console || []).map((c) => "console: " + c),
  ...(r.forbidden || []).map((c) => "left the machine (blocked): " + c),
  ...(r.unexpectedProbes || []).map((p) => `probe ${p.name} on ${p.screen}: ${p.message}`),
];

const cell = (p, d) => {
  const rs = runs.filter((r) => r.persona === p && r.device === d);
  if (!rs.length) return "<td>–</td>";
  const ok = rs.filter((r) => r.status === "PASS").length;
  const skip = rs.filter((r) => r.status === "SKIP");
  if (skip.length === rs.length) return `<td class="warn">SKIP ${esc(skip[0].openRows.join(", "))}</td>`;
  const open = [...new Set(rs.filter((r) => r.status === "OPEN").flatMap((r) => r.openRows))];
  return `<td class="${ok === rs.length ? "ok" : "bad"}">${ok}/${rs.length}${open.length ? ` <span class="muted">(open: ${esc(open.join(", "))})</span>` : ""}</td>`;
};
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Haimunia lab</title><style>
:root{--bg:#fff;--fg:#1a1a1a;--muted:#5c5c5c;--ok:#0a6b2f;--warn:#8a5300;--bad:#a3001b;--line:#ddd;--card:#f6f6f6}
@media (prefers-color-scheme: dark){:root{--bg:#121417;--fg:#eee;--muted:#aaa;--ok:#6fd398;--warn:#f2c46d;--bad:#ff8a9a;--line:#333;--card:#1c1f24}}
body{font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg);margin:0;padding:16px;max-width:1200px}
h1{font-size:22px} h2{font-size:18px;margin-top:28px} table{border-collapse:collapse;margin:8px 0} td,th{border:1px solid var(--line);padding:4px 10px;text-align:center}
.ok{color:var(--ok);font-weight:700} .warn{color:var(--warn);font-weight:700} .bad{color:var(--bad);font-weight:700} .muted{color:var(--muted)}
.run{background:var(--card);border-radius:10px;padding:10px 14px;margin:10px 0} .run li{margin:2px 0;overflow-wrap:anywhere}
.shots{display:flex;flex-wrap:wrap;gap:8px} .shots figure{margin:0;width:150px} .shots img{width:150px;border:2px solid var(--line);border-radius:6px} .shots figure.bad img{border-color:var(--bad)}
figcaption{font-size:12px;overflow-wrap:anywhere}
</style></head><body>
<h1>Haimunia lab — ${anyFail ? '<span class="bad">FAILED</span>' : '<span class="ok">PASSED</span>'}</h1>
<p class="muted">Club app ${esc((all.find((a) => a.clubVersion) || {}).clubVersion || "–")}, BOX-LOG ${esc((all.find((a) => a.boxlogVersion) || {}).boxlogVersion || "–")}, local Supabase stack only, CAPTCHA off. Passkeys on the stack: ${esc(all.map((a) => a.passkeys ? "on" : "off")[0] || "?")}. ${new Date().toISOString()}</p>
<p>${runs.length} runs (${T.runs.PASS} passed, ${failedRuns.length} failed, ${openRuns.length} open, ${skipRuns.length} skipped) · personas ${T.personas.green} green, ${T.personas.red} red, ${T.personas.skip} skipped · ${steps.length} steps (${steps.filter((s) => !s.ok && !s.skipped).length} failed, ${steps.filter((s) => s.skipped).length} not covered) · ${screens.length} screens checked (${badScreens.length} with problems)</p>
<h2>Lighthouse (mobile)</h2>
${lh && lh.scores ? "<table><tr>" + Object.keys(lh.scores).map((k) => `<th>${esc(k)}</th>`).join("") + "</tr><tr>" + Object.entries(lh.scores).map(([k, v]) => `<td class="${scoreClass(k, v)}">${v}</td>`).join("") + "</tr></table>" + (lh.failing && lh.failing.length ? "<details><summary>audits under 90</summary><ul>" + lh.failing.map((a) => `<li>${esc(a.title)} ${esc(a.value)}</li>`).join("") + "</ul></details>" : "") + (lhVerdict.warn.length ? `<p><strong>Warning, not a failure:</strong> ${lhVerdict.warn.map(esc).join("; ")}</p>` : "") : `<p class="bad">did not run: ${esc(lh && lh.error)}</p>`}
<h2>Persona × device</h2>
<table><tr><th>persona</th>${browsers.map((d) => `<th>${esc(d)}</th>`).join("")}</tr>
${personas.map(([p, t]) => `<tr><th style="text-align:left">${esc(p)} ${esc(t)}</th>${browsers.map((d) => cell(p, d)).join("")}</tr>`).join("\n")}</table>
${Object.keys(axeCount).length ? "<h2>axe rules violated (screens)</h2><table>" + Object.entries(axeCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><th style="text-align:left">${esc(k)}</th><td>${v}</td></tr>`).join("") + "</table>" : ""}
${openRuns.length || skipRuns.length ? `<h2>Open rows (red, not the workflow's failure)</h2><ul>${[...new Set(openRuns.concat(skipRuns).flatMap((r) => r.openRows))].sort().map((row) => `<li><b>${esc(row)}</b>: ${openRuns.concat(skipRuns).filter((r) => r.openRows.includes(row)).map((r) => esc(r.id)).join(", ")}</li>`).join("")}</ul>` : ""}
<h2>Failures first</h2>
${failedRuns.concat(openRuns).length ? failedRuns.concat(openRuns).map((r) => `<div class="run"><b class="bad">${esc(r.id)}${r.status === "OPEN" ? " (OPEN: " + esc(r.openRows.join(", ")) + ")" : ""}</b> <span class="muted">${esc(r.title)} · ${r.seconds}s</span><ul>${why(r).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
<div class="shots">${r.screens.map((s) => s.file ? `<figure class="${s.ok ? "" : "bad"}"><a href="${esc(r.dir + "/" + s.file)}"><img loading="lazy" src="${esc(r.dir + "/" + s.file)}" alt="${esc(s.name)}"></a><figcaption>${esc(s.name)}</figcaption></figure>` : "").join("")}</div></div>`).join("\n") : "<p class=ok>none</p>"}
<h2>Every run</h2>
${skipRuns.map((r) => `<div class="run"><b class="warn">${esc(r.id)} SKIP</b> <span class="muted">needs ${esc(r.skipped.row)}: ${esc(r.skipped.why)}</span></div>`).join("\n")}
${runs.filter((r) => r.status === "PASS").map((r) => `<div class="run"><b class="ok">${esc(r.id)}</b> <span class="muted">${esc(r.title)} · ${r.seconds}s · ${r.steps.filter((s) => s.skipped).map((s) => "not covered: " + s.name).join("; ")}</span>
<div class="shots">${r.screens.map((s) => s.file ? `<figure><a href="${esc(r.dir + "/" + s.file)}"><img loading="lazy" src="${esc(r.dir + "/" + s.file)}" alt="${esc(s.name)}"></a><figcaption>${esc(s.name)}</figcaption></figure>` : "").join("")}</div></div>`).join("\n")}
</body></html>`;
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.writeFileSync(path.join(ARTIFACTS_DIR, "report.html"), html);

const md = [
  `# Haimunia lab: ${anyFail ? "FAILED" : "passed"}`,
  "",
  `${runs.length} runs, ${T.runs.PASS} passed, ${failedRuns.length} failed, ${openRuns.length} open (red: an open queue row owns every failure), ${skipRuns.length} skipped (needs an unmerged row). Personas (persona x browser): ${T.personas.green} green, ${T.personas.red} red, ${T.personas.skip} skipped. ${steps.length} steps (${steps.filter((s) => !s.ok && !s.skipped).length} failed, ${steps.filter((s) => s.skipped).length} not covered). ${screens.length} screens checked, ${badScreens.length} with problems.`,
  "",
  lh && lh.scores ? `Lighthouse (mobile), best of ${(lh.runs || []).length || 1}: ` + Object.entries(lh.scores).map(([k, v]) => `${k} ${v}`).join(", ") +
    (lh.median ? `. Median: ` + Object.entries(lh.median).map(([k, v]) => `${k} ${v}`).join(", ") : "") +
    ((lh.runs || []).length > 1 ? `. Performance per run: ${lh.runs.map((r) => r.performance).join(", ")}` : "") : "Lighthouse: did not run",
  "",
  "| persona | " + browsers.join(" | ") + " |", "|---|" + browsers.map(() => "---").join("|") + "|",
  ...personas.map(([p, t]) => `| ${p} ${t} | ` + browsers.map((d) => { const rs = runs.filter((r) => r.persona === p && r.device === d); if (!rs.length) return "–"; if (rs.every((r) => r.status === "SKIP")) return `SKIP (${rs[0].openRows.join(", ")})`; const open = [...new Set(rs.filter((r) => r.status === "OPEN").flatMap((r) => r.openRows))]; return `${rs.filter((r) => r.status === "PASS").length}/${rs.length}${open.length ? ` (open: ${open.join(", ")})` : ""}`; }).join(" | ") + " |"),
  "",
  Object.keys(axeCount).length ? "axe rules: " + Object.entries(axeCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ×${v}`).join(", ") : "axe: no violations",
  "",
  "The full report with screenshots is the lab-report artifact (report.html).",
  "",
  "## Every failure, with its reasons",
  "",
  ...failedRuns.flatMap((r) => [`**${r.id}** (${r.title})`, ...why(r).map((w) => "- " + w.replace(/\|/g, "/").slice(0, 400)), ""]).slice(0, 900),
  ...(openRuns.length || skipRuns.length ? ["## Open rows (red, not the workflow's failure)", "",
    ...[...new Set(openRuns.concat(skipRuns).flatMap((r) => r.openRows))].sort().map((row) => `- **${row}**: ${openRuns.concat(skipRuns).filter((r) => r.openRows.includes(row)).map((r) => r.id).join(", ")}`),
    "", ...openRuns.slice(0, 40).flatMap((r) => [`**${r.id}** (OPEN: ${r.openRows.join(", ")})`, ...why(r).slice(0, 6).map((w) => "- " + w.replace(/\|/g, "/").slice(0, 300)), ""]),
    ...skipRuns.map((r) => `- ${r.id}: SKIP, needs ${r.skipped.row}: ${r.skipped.why}`), ""] : []),
  // Lighthouse fails the lab too (target 90, performance 80 until Q-76: lib/verdict.mjs); say so here, not only in the score line.
  ...(lhBad ? ["**Lighthouse (mobile)**", ...lhVerdict.fail.map((f) => "- " + f), ...(lh && lh.scores ? (lh.failing || []).slice(0, 6).map((a) => `- audit: ${a.title} ${a.value || ""}`.trim()) : []), ""] : []),
  // Q-78: a warning is not a failure: it is listed apart and the lab stays green.
  ...(lhWarn ? ["## Warnings (not failures)", "", "**Lighthouse (mobile)**", ...lhVerdict.warn.map((w) => "- " + w), ...(lh.failing || []).slice(0, 6).map((a) => `- audit: ${a.title} ${a.value || ""}`.trim()), ""] : []),
  ...(!runs.length ? ["**No persona results**: no browser wrote results.json.", ""] : []),
].join("\n");
fs.writeFileSync(path.join(ARTIFACTS_DIR, "summary.md"), md + "\n");
console.log(md);
// Q-78: a warning shows on the run page too (an annotation), and does not change the exit code.
for (const w of lhVerdict.warn) console.log(`::warning title=Lighthouse::${w}`);
process.exit(anyFail ? 1 : 0);
