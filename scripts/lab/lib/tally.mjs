// BL-40: the counts the report and the job summary give. Pure, so test/lab-boxlog.test.mjs can feed it.
// runs: { PASS, FAIL, OPEN, SKIP }. personas: one per persona x browser: green when every run of it passed, skip
// when every run was skipped, red otherwise (a FAIL or an OPEN run is red).
export function tally(runs) {
  const out = { runs: { PASS: 0, FAIL: 0, OPEN: 0, SKIP: 0 }, personas: { green: 0, red: 0, skip: 0 } };
  for (const r of runs) out.runs[r.status] = (out.runs[r.status] || 0) + 1;
  const groups = new Map();
  for (const r of runs) { const k = r.persona + "|" + r.device; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  for (const rs of groups.values()) {
    if (rs.every((r) => r.status === "SKIP")) out.personas.skip += 1;
    else if (rs.every((r) => r.status === "PASS")) out.personas.green += 1;
    else out.personas.red += 1;
  }
  return out;
}
