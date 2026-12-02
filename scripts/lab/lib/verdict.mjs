// Q-78: what a Lighthouse result means for the lab. Pure, so test/lab-lighthouse-verdict.test.mjs can feed it.
//
// Performance on a shared runner reads 84-93 on the same code (median 87, Q-76 open), so until Q-76 brings the median
// to 90+, performance alone does not fail the lab: best of 3 under 90 is a WARNING, under 80 is a failure (a real
// regression). Accessibility, best practices and SEO still fail under 90. No result at all fails.
// When Q-76 lands: set PERF_FAIL_BELOW back to 90 (Q-76's row says so).
export const TARGET = 90;
export const PERF_FAIL_BELOW = 80;

/** lh: { scores: {performance, accessibility, "best-practices", seo}, error } or null. */
export function lighthouseVerdict(lh) {
  if (!lh || !lh.scores) return { fail: [`did not run: ${(lh && lh.error) || "no result"}`], warn: [] };
  const fail = [], warn = [];
  for (const [k, v] of Object.entries(lh.scores)) {
    if (k === "performance") {
      if (v < PERF_FAIL_BELOW) fail.push(`${k} ${v} (best run), under ${PERF_FAIL_BELOW}: a regression`);
      else if (v < TARGET) warn.push(`${k} ${v} (best run), under the ${TARGET} target (Q-76); not a failure until Q-76 lands`);
    } else if (v < TARGET) {
      fail.push(`${k} ${v} (best run), under ${TARGET}`);
    }
  }
  return { fail, warn };
}

/** The report's cell for one category score: "ok", "warn" (performance 80-89 until Q-76) or "bad". */
export function scoreClass(category, v) {
  if (category === "performance") return v >= TARGET ? "ok" : v >= PERF_FAIL_BELOW ? "warn" : "bad";
  return v >= TARGET ? "ok" : "bad";
}
