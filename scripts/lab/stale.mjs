#!/usr/bin/env node
// BL-41: the lab's own staleness alert. lab.yml runs nightly; if it stops running (the schedule disabled after 60
// quiet days, a broken workflow file, Actions down), nothing it would have caught is caught, and nothing says so.
// .github/workflows/lab-stale.yml runs this hourly: it reads lab.yml's runs on main through the GitHub API and, when
// the newest COMPLETED one finished more than 26 hours ago (the nightly schedule plus two hours), posts to
// ALERT_WEBHOOK_URL ({"text": ...}, as scheduled-job-alert and lab.yml do).
//
// Club lesson: a check that never sends is worse than none. So:
//   * "could not check" (no token, the API refused, an answer it cannot read) alerts too, and is red;
//   * a webhook that refuses or cannot be reached is red, and says so;
//   * with no ALERT_WEBHOOK_URL the run is red and prints the message: the red run is the alert.
// It alerts on every hourly run while the lab is stale, as scheduled-job-alert does while a job is unhealthy.
//
// Exit codes: 0 the lab ran recently (nothing sent); 1 stale (alert sent); 2 could not check (alert sent);
// 3 the alert could not be delivered (no webhook, or it refused).
//
// "Completed" means finished with a result: success or failure. A cancelled or skipped run did not run the lab.
// A red lab run is lab.yml's own alert; this one is only about the lab not running at all.

import { pathToFileURL } from "node:url";

export const MAX_AGE_HOURS = 26;
export const WORKFLOW = "lab.yml";
export const BRANCH = "main";

/**
 * runs: the API's workflow_runs. now: a Date. Returns { stale, ageHours, last } or { error }.
 * The newest run on `branch` with status "completed" and a conclusion of success or failure counts.
 */
export function verdict(runs, now, { maxAgeHours = MAX_AGE_HOURS, branch = BRANCH } = {}) {
  if (!Array.isArray(runs)) return { error: "the API's answer has no workflow_runs list" };
  const done = runs
    .filter((r) => r && r.head_branch === branch && r.status === "completed" && (r.conclusion === "success" || r.conclusion === "failure"))
    .map((r) => ({ ...r, at: Date.parse(r.updated_at || r.run_started_at || "") }))
    .filter((r) => Number.isFinite(r.at))
    .sort((a, b) => b.at - a.at);
  if (!done.length) return { stale: true, ageHours: null, last: null };
  const last = done[0];
  const ageHours = Math.round(((now.getTime() - last.at) / 3600000) * 10) / 10;
  return { stale: ageHours > maxAgeHours, ageHours, last: { id: last.id, event: last.event, conclusion: last.conclusion, at: new Date(last.at).toISOString(), url: last.html_url || "" } };
}

/** The alert's text for a verdict. */
export function message(v, repo) {
  const where = `https://github.com/${repo}/actions/workflows/${WORKFLOW}`;
  if (v.error) return `Lab staleness check could not check ${WORKFLOW} (${v.error}). The lab may not be running. ${where}`;
  if (!v.last) return `Lab has no completed run of ${WORKFLOW} on ${BRANCH} at all. ${where}`;
  return `Lab has not completed a run in ${v.ageHours} hours (limit ${MAX_AGE_HOURS}). Last: ${v.last.event} run ${v.last.id}, ${v.last.conclusion}, finished ${v.last.at}. ${where}`;
}

/** One check. Everything it touches comes in: env, fetch, now. Returns the exit code. */
export async function main({ env = process.env, fetchImpl = fetch, now = new Date(), log = console.log } = {}) {
  const repo = env.GITHUB_REPOSITORY || "";
  const apiBase = (env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
  let v;
  try {
    if (!repo) throw new Error("GITHUB_REPOSITORY is not set");
    if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN is not set");
    const url = `${apiBase}/repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=${BRANCH}&status=completed&per_page=30`;
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "lab-stale-check" } });
    if (!res.ok) throw new Error(`the API answered ${res.status}`);
    const body = await res.json();
    v = verdict(body && body.workflow_runs, now);
  } catch (e) {
    v = { error: String((e && e.message) || e).slice(0, 200) };
  }
  if (!v.error && !v.stale) {
    log(`lab.yml last completed ${v.ageHours} h ago (run ${v.last.id}, ${v.last.event}, ${v.last.conclusion}): within ${MAX_AGE_HOURS} h. Nothing sent.`);
    return 0;
  }
  const text = message(v, repo || "?");
  log(text);
  const code = v.error ? 2 : 1;
  if (!env.ALERT_WEBHOOK_URL) { log("ALERT_WEBHOOK_URL is not set: this red run is the alert."); return 3; }
  try {
    const r = await fetchImpl(env.ALERT_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    log(`webhook answered ${r.status}`);
    if (!r.ok) return 3;
  } catch (e) {
    log(`webhook failed: ${String((e && e.message) || e).slice(0, 200)}`);
    return 3;
  }
  return code;
}

// Run as a script (not when a test imports it). LAB_STALE_NOW (ISO time) fixes "now" for a test's fixture.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const now = process.env.LAB_STALE_NOW ? new Date(process.env.LAB_STALE_NOW) : new Date();
  process.exit(await main({ now }));
}
