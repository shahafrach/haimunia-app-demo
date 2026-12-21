// One GitHub issue for the live check (BL-142): "Live check failed".
//
//   node issue.mjs fail   open it, or add a comment to the open one: the failed step, its error, the screenshot
//                         (in the run's artifact), and the end of the log
//   node issue.mjs pass   close the open one with a comment, if there is one
//
// The owner gets GitHub's own notification for a new issue or comment, so no e-mail or phone number is needed.
// Env: GITHUB_TOKEN (the workflow's token, issues: write), GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL,
// ARTIFACT_URL (optional, from actions/upload-artifact).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OUT_DIR } from "./lib/target.mjs";

export const ISSUE_TITLE = "Live check failed";

/** The issue (or comment) text. Pure, for the tests. */
export function failureBody({ results, log, runUrl, artifactUrl }) {
  const steps = (results && results.steps) || [];
  const failed = steps.filter((s) => s.status === "FAIL");
  const lines = [`The daily live check of ${results && results.site ? results.site : "the live site"} failed.`, "", `Run: ${runUrl}`];
  if (!failed.length) lines.push("", "No step result was written: the run failed before or outside the check (setup, install or cleanup). See the run log.");
  for (const f of failed) {
    lines.push("", `**Step ${f.n}: ${f.id}** - ${f.title}`);
    if (f.error) lines.push("", "Error: `" + String(f.error).replace(/`/g, "'") + "`");
    for (const c of (f.checks || []).filter((c) => !c.ok)) lines.push(`- failed: ${c.message}${c.detail ? " (" + c.detail + ")" : ""}`);
    if (f.shots && f.shots.length) lines.push(`- screenshot: ${f.shots.join(", ")} in the run's artifact${artifactUrl ? " " + artifactUrl : ""}`);
  }
  const tail = String(log || "").split("\n").filter(Boolean).slice(-40).join("\n");
  if (tail) lines.push("", "<details><summary>Log, last 40 lines</summary>", "", "```", tail.replace(/```/g, "'''"), "```", "", "</details>");
  lines.push("", "The next green run closes this issue. docs/ops/LIVE_CHECK.md says what each step checks.");
  return lines.join("\n");
}

async function gh(method, url, body) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.status === 204 ? null : res.json();
}

async function openIssue(repo) {
  const list = await gh("GET", `/repos/${repo}/issues?state=open&per_page=100`);
  return (list || []).find((i) => !i.pull_request && i.title === ISSUE_TITLE) || null;
}

async function main() {
  const mode = process.argv[2];
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo || !process.env.GITHUB_TOKEN || !["fail", "pass"].includes(mode)) {
    console.error("usage: GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/repo node issue.mjs fail|pass");
    process.exit(2);
  }
  const runUrl = `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
  const existing = await openIssue(repo);
  if (mode === "pass") {
    if (!existing) { console.log("no open issue"); return; }
    await gh("POST", `/repos/${repo}/issues/${existing.number}/comments`, { body: `The live check passed again: ${runUrl}` });
    await gh("PATCH", `/repos/${repo}/issues/${existing.number}`, { state: "closed", state_reason: "completed" });
    console.log(`closed #${existing.number}`);
    return;
  }
  let results = null, log = "";
  try { results = JSON.parse(fs.readFileSync(path.join(OUT_DIR, "results.json"), "utf8")); } catch (e) { /* none written */ }
  try { log = fs.readFileSync(path.join(OUT_DIR, "run.log"), "utf8"); } catch (e) { /* none written */ }
  const body = failureBody({ results, log, runUrl, artifactUrl: process.env.ARTIFACT_URL || "" });
  if (existing) {
    await gh("POST", `/repos/${repo}/issues/${existing.number}/comments`, { body });
    console.log(`commented on #${existing.number}`);
  } else {
    const made = await gh("POST", `/repos/${repo}/issues`, { title: ISSUE_TITLE, body });
    console.log(`opened #${made.number}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
