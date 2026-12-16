// BL-132: WCAG 2.2 AA for the three app styles (app-styles.css), in both themes, computed from the
// values the stylesheets ship: the token block of tokens.css under each style's own rules
// (:root[data-style="..."] and, for the sky, each [data-phase]). 4.5:1 for text (1.4.3), 3:1 for
// large text and UI parts (1.4.11).
//
// What each style puts on screen that the S4 table (test/design-contrast.test.mjs) does not cover:
//   sky     the header's ink on every stop of each phase's gradient (the sky is a gradient, so the
//           text must read on its lightest and darkest stop), in all four phases.
//   poster  light ink on the dark block, the blaze headline and name on it, the blaze button,
//           record and tab pill with their labels, the ink card edge and the inverted segments.
//   all     the S4 text colors on every surface, the filled controls and the bars, re-evaluated
//           under each style's overrides, so a style can never undo a pair the brand passes.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { scopeFor, evaluate, over, contrast, parseRules } from "./helpers/tokens.mjs";

const TEXT = 4.5, LARGE = 3, UI = 3;
const MODES = ["light", "dark"];
const STYLES = ["sky", "poster", "calm"];
const PHASES = ["morning", "noon", "evening", "night"];
const css = fs.readFileSync(new URL("../app-styles.css", import.meta.url), "utf8");
const rules = parseRules(css).filter((r) => !r.at);

/** The custom properties in effect on <html> for a style (and the sky's phase). */
function scope(style, phase) {
  const s = { ...scopeFor() };
  const own = (sel) => rules.filter((r) => r.selector === sel).forEach((r) => Object.assign(s, r.decls));
  own(":root");
  own(`:root[data-style="${style}"]`);
  if (phase) own(`:root[data-style="${style}"][data-phase="${phase}"]`);
  return s;
}
function resolver(style, mode, phase) {
  const sc = scope(style, phase);
  const solid = (expr, backdrop) => {
    const c = evaluate(expr, sc, mode);
    return c[3] < 1 ? over(c, backdrop || evaluate("var(--color-bg)", sc, mode)) : c;
  };
  return { tok: (name, backdrop) => solid(`var(${name})`, backdrop) };
}
const ratio = (r, fg, bg) => { const b = r.tok(bg); return contrast(r.tok(fg, b), b); };

test("every style and phase has its rule in app-styles.css", () => {
  for (const st of STYLES.filter((s) => s !== "calm")) assert.ok(rules.some((r) => r.selector === `:root[data-style="${st}"]`), st);
  for (const ph of PHASES) assert.ok(rules.some((r) => r.selector === `:root[data-style="sky"][data-phase="${ph}"]`), ph);
});

for (const mode of MODES) {
  for (const phase of PHASES) {
    test(`sky ${phase} ${mode}: the header's text reads on every stop of the sky`, () => {
      const r = resolver("sky", mode, phase);
      const bad = [];
      for (const fg of ["--sky-ink", "--sky-ink-2"]) for (const bg of ["--sky-a", "--sky-b"]) {
        const v = ratio(r, fg, bg);
        if (v < TEXT) bad.push(`${fg} on ${bg}: ${v.toFixed(2)}`);
      }
      assert.deepEqual(bad, []);
    });
  }

  test(`poster ${mode}: the block, the blaze and the printed stock`, () => {
    const r = resolver("poster", mode);
    const bad = [];
    const want = (fg, bg, min) => { const v = ratio(r, fg, bg); if (v < min) bad.push(`${fg} on ${bg}: ${v.toFixed(2)} < ${min}`); };
    want("--post-ink", "--post-block", TEXT);
    want("--post-ink-2", "--post-block", TEXT);
    want("--post-hot", "--post-block", LARGE);      // the headline's name and the done headline: large, heavy type
    want("--post-on-hot", "--post-hot", TEXT);
    want("--btn-primary-fg", "--btn-primary-bg", TEXT);
    want("--color-on-pr", "--color-pr-fill", TEXT);
    want("--tab-active", "--tab-active-bg", TEXT);
    want("--tab-inactive", "--bar-bg", TEXT);
    want("--color-bg", "--color-text", TEXT);       // a pressed segment: the page color on ink
    for (const bg of ["--color-bg", "--color-surface"]) {
      want("--card-border", bg, UI);
      want("--btn-primary-bg", bg, UI);
      want("--post-hot", bg, UI);
    }
    assert.deepEqual(bad, []);
  });

  for (const style of STYLES) {
    test(`${style} ${mode}: the S4 text colors, controls and bars still pass under the style`, () => {
      const r = resolver(style, mode, style === "sky" ? "noon" : undefined);
      const bad = [];
      const want = (fg, bg, min) => { const v = ratio(r, fg, bg); if (v < min) bad.push(`${fg} on ${bg}: ${v.toFixed(2)} < ${min}`); };
      for (const fg of ["--color-text", "--color-text-muted", "--color-accent", "--color-danger", "--color-success"]) {
        for (const bg of ["--color-bg", "--color-bg-top", "--color-surface", "--color-surface-2", "--card-bg"]) want(fg, bg, TEXT);
      }
      for (const [fg, bg] of [["--btn-primary-fg", "--btn-primary-bg"], ["--color-on-accent", "--color-accent-fill"], ["--color-on-pr", "--color-pr-fill"], ["--btn-danger-fg", "--btn-danger-bg"], ["--tab-active", "--tab-active-bg"], ["--tab-inactive", "--bar-bg"], ["--color-accent-soft-ink", "--color-accent-soft"]]) want(fg, bg, TEXT);
      for (const t of ["sun", "sky", "sage", "lilac"]) want(`--color-tint-${t}-ink`, `--color-tint-${t}`, TEXT);
      for (const p of ["--color-line", "--btn-secondary-border", "--input-border", "--color-focus"]) for (const bg of ["--color-bg", "--color-surface"]) want(p, bg, UI);
      assert.deepEqual(bad, []);
    });
  }
}
