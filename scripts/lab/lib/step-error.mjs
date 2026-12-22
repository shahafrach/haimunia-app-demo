// N5 (P3-12): what a failed lab step says. Playwright puts "Call log:" on line 2 and the locator it waited for on
// line 3; the report kept only the first two lines, so every click timeout read "Call log:" with no element named.
// Pure, so test/lab-run-error.test.mjs runs it without the lab's own dependencies.
export function stepError(e) {
  const lines = String((e && e.message) || e).split("\n").map((l) => l.trim()).filter((l) => l && l !== "Call log:");
  return lines.slice(0, 3).join(" | ").slice(0, 400);
}
