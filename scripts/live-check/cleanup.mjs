// The workflow's own cleanup, run whatever happened before it (BL-142):
//
//   node cleanup.mjs --target live            delete this run's member again (artifacts/member.json), idempotent
//   node cleanup.mjs --target live --sweep    delete every test member older than an hour (a run that died early)
//
// Both go through the live-check Edge Function, which refuses anyone who is not a flagged test member. Exit 1 when
// something could not be deleted or something is left, so the workflow fails and the issue opens.
import { callFunction, hasCredential, readMember } from "./lib/target.mjs";

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; };
const TARGET = arg("--target", "live");
const SWEEP = process.argv.includes("--sweep");
const MINUTES = Number(arg("--older-than-minutes", "60"));

if (!hasCredential()) {
  console.log("no credential (no OIDC token in this job, no LIVE_CHECK_TOKEN): no member was made, nothing to clean.");
  process.exit(0);
}

let bad = 0;
const report = (r) => {
  const left = r.leftovers ? Object.keys(r.leftovers) : [];
  const ok = !!r.already_gone || (!!r.deleted && r.clean === true);
  if (!ok) bad++;
  console.log(`${ok ? "clean" : "NOT CLEAN"}  ${r.user_id}  ${r.already_gone ? "already gone" : "deleted via " + r.via}${r.error ? " (" + r.error + ")" : ""}${left.length ? "  left: " + JSON.stringify(r.leftovers) : ""}`);
};

try {
  if (SWEEP) {
    const out = await callFunction(TARGET, { action: "sweep", older_than_minutes: MINUTES });
    console.log(`sweep: ${out.swept} test member(s) older than ${MINUTES} minutes`);
    for (const r of out.results || []) report(r);
  } else {
    const m = readMember();
    if (!m || !m.user_id) console.log("no member file: this run made no member.");
    else report(await callFunction(TARGET, { action: "delete", user_id: m.user_id }));
  }
} catch (e) {
  console.log("cleanup could not run: " + String((e && e.message) || e).slice(0, 300));
  bad++;
}
process.exit(bad ? 1 : 0);
