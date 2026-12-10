// WCAG 2.2 AA for the one brand (S4, BL-100, cobalt) in both themes, computed from the token
// values tokens.css ships (test/helpers/tokens.mjs evaluates the token block: var(),
// light-dark(), color-mix()). Thresholds: 4.5:1 for text (1.4.3), 3:1 for UI parts and
// graphics (1.4.11).
//
// The pairs are brand/s4/ia.md's contrast table (coord-boxlog), every row, plus the app's own
// uses of the same tokens (tab bar, washes, filled controls). Expected ratios from that table
// are checked too, so a token that drifts from the approved design fails here even while it
// still passes AA.
import { test } from "node:test";
import assert from "node:assert";
import { scopeFor, evaluate, over, contrast, toHex, splitTop, parseRules, tokenBlock } from "./helpers/tokens.mjs";

const MODES = ["light", "dark"];
const TEXT = 4.5, UI = 3;

function resolver(mode) {
  const scope = scopeFor();
  const solid = (expr, backdrop) => {
    const c = evaluate(expr, scope, mode);
    return c[3] < 1 ? over(c, backdrop || evaluate("var(--color-bg)", scope, mode)) : c;
  };
  return { scope, solid, tok: (name, backdrop) => solid(`var(${name})`, backdrop) };
}

// brand/s4/ia.md, "Contrast": [fg, bg, min, cobalt light, cobalt dark]. The table's names map
// to tokens: bg --color-bg, bgTop --color-bg-top, surface --color-surface, surface2
// --color-surface-2, ink --color-text, ink2 --color-text-muted, control --color-line.
const S4_TABLE = [
  ["--color-text", "--color-bg", TEXT, 15.66, 16.06],
  ["--color-text", "--color-surface", TEXT, 17.47, 14.69],
  ["--color-text-muted", "--color-bg", TEXT, 6.75, 8.49],
  ["--color-text-muted", "--color-bg-top", TEXT, 5.98, 7.58],
  ["--color-text-muted", "--color-surface", TEXT, 7.52, 7.76],
  ["--color-text-muted", "--color-surface-2", TEXT, 6.29, 6.88],
  ["--color-on-accent", "--color-accent-fill", TEXT, 7.59, 7.54],
  ["--color-accent", "--color-surface", TEXT, 7.59, 7.04],
  ["--color-accent", "--color-bg", TEXT, 6.81, 7.69],
  ["--color-accent", "--color-bg-top", TEXT, 6.03, 6.87],
  ["--color-accent-soft-ink", "--color-accent-soft", TEXT, 8.31, 8.36],
  ["--tab-active", "--tab-active-bg", TEXT, 6.33, 5.75],
  ["--color-danger", "--color-surface", TEXT, 6.57, 7.69],
  ["--color-gain", "--color-surface", TEXT, 7.91, 10.58],
  ["--color-tint-sun-ink", "--color-tint-sun", TEXT, 6.45, 8.95],
  ["--color-tint-sky-ink", "--color-tint-sky", TEXT, 6.69, 8.44],
  ["--color-tint-sage-ink", "--color-tint-sage", TEXT, 6.56, 8.49],
  ["--color-tint-lilac-ink", "--color-tint-lilac", TEXT, 6.64, 8.33],
  ["--color-line", "--color-surface", UI, 3.87, 4.09],
  ["--color-line", "--color-bg", UI, 3.47, 4.47],
  ["--color-focus", "--color-bg", UI, 6.81, 7.69],
];

const SURFACES = ["--color-bg", "--color-bg-top", "--color-surface", "--color-surface-raised", "--color-surface-2", "--color-surface-sunken"];
const TEXTS = ["--color-text", "--color-text-muted", "--color-accent", "--color-pr", "--color-progress", "--color-danger", "--color-success", "--color-warning", "--color-info", "--color-violet"];

test("one brand: no palette is left in the token block (BL-90, BL-100)", () => {
  const rules = parseRules(tokenBlock());
  assert.ok(!rules.some((r) => /data-palette|data-accent/.test(r.selector)), "no [data-palette] or [data-accent] rule");
  assert.ok(!/--pal-/.test(tokenBlock()), "no --pal-* slot is left");
});

test("the Iron Ledger tokens are gone (BL-100)", () => {
  const block = tokenBlock();
  for (const gone of ["--color-plate", "--color-steel", "--color-board", "--color-on-photo", "--photo-", "--font-hand", "--p-hot-", "--p-iron-"]) {
    assert.ok(!block.includes(gone), `${gone} is still in the token block`);
  }
});

for (const mode of MODES) {
  const palette = "s4";
  test(`${palette} ${mode}: every pair in brand/s4/ia.md's table reaches its minimum and its approved ratio`, () => {
    const { tok } = resolver(mode);
    const failures = [];
    for (const [fg, bg, min, light, dark] of S4_TABLE) {
      const b = tok(bg);
      const r = contrast(tok(fg, b), b);
      const want = mode === "light" ? light : dark;
      if (r < min) failures.push(`${fg} on ${bg}: ${r.toFixed(2)} < ${min}`);
      if (Math.abs(r - want) > 0.02) failures.push(`${fg} on ${bg}: ${r.toFixed(2)}, ia.md says ${want}`);
    }
    assert.deepEqual(failures, []);
  });

  test(`${palette} ${mode}: text colors reach 4.5:1 on every surface`, () => {
    const { tok } = resolver(mode);
    const failures = [];
    for (const fg of TEXTS) for (const bg of SURFACES) {
      const bgc = tok(bg);
      const r = contrast(tok(fg, bgc), bgc);
      if (r < TEXT) failures.push(`${fg} on ${bg}: ${r.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });

  test(`${palette} ${mode}: text on washes and glass reaches 4.5:1`, () => {
    const { solid, tok } = resolver(mode);
    const failures = [];
    const washes = {
      "accent-soft": tok("--color-accent-soft"),
      "pr-soft": tok("--color-pr-soft"),
      "celebrate": tok("--color-celebrate"),
      "glass card over bg": solid("var(--color-glass-card)", tok("--color-bg")),
      "glass bar over bg": solid("var(--color-glass-bar)", tok("--color-bg")),
      "glass bar over bg-top": solid("var(--color-glass-bar)", tok("--color-bg-top")),
      "glass sheet over bg": solid("var(--color-glass-sheet)", tok("--color-bg")),
    };
    for (const [name, bgc] of Object.entries(washes)) {
      for (const fg of ["--color-text", "--color-text-muted", "--color-accent", "--color-accent-soft-ink"]) {
        const r = contrast(tok(fg, bgc), bgc);
        if (r < TEXT) failures.push(`${fg} on ${name}: ${r.toFixed(2)}`);
      }
    }
    assert.deepEqual(failures, []);
  });

  test(`${palette} ${mode}: tab labels read on the bar and on the active pill`, () => {
    const { solid, tok } = resolver(mode);
    const bar = tok("--bar-bg");
    for (const fg of ["--tab-inactive", "--tab-active"]) {
      const r = contrast(solid(`var(${fg})`, bar), bar);
      assert.ok(r >= TEXT, `${fg} on the bar: ${r.toFixed(2)}`);
    }
    const pill = tok("--tab-active-bg");
    assert.ok(contrast(tok("--tab-active", pill), pill) >= TEXT);
  });

  test(`${palette} ${mode}: filled controls carry readable labels`, () => {
    const { tok } = resolver(mode);
    const pairs = [
      ["--btn-primary-fg", "--btn-primary-bg"],
      ["--color-on-pr", "--color-pr-fill"],
      ["--btn-danger-fg", "--btn-danger-bg"],
      ["--color-on-danger", "--color-danger"],
    ];
    for (const [fg, bg] of pairs) {
      const r = contrast(tok(fg), tok(bg));
      assert.ok(r >= TEXT, `${fg} on ${bg}: ${r.toFixed(2)} < ${TEXT}`);
    }
  });

  test(`${palette} ${mode}: UI parts reach 3:1 against the page and the card`, () => {
    const { tok } = resolver(mode);
    const parts = ["--color-border-strong", "--btn-secondary-border", "--input-border", "--color-accent-fill", "--color-progress", "--color-pr", "--color-focus", "--chart-neutral", "--chart-line", "--chart-pr", "--ring-fill"];
    const failures = [];
    for (const p of parts) for (const bg of ["--color-bg", "--color-surface"]) {
      const bgc = tok(bg);
      const r = contrast(tok(p, bgc), bgc);
      if (r < UI) failures.push(`${p} on ${bg}: ${r.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });

  test(`${palette} ${mode}: buttons on nothing read on the page and the card`, () => {
    const { tok } = resolver(mode);
    const failures = [];
    for (const fg of ["--btn-secondary-fg", "--btn-ghost-fg"]) for (const bg of ["--color-bg", "--color-surface"]) {
      const b = tok(bg); const r = contrast(tok(fg, b), b);
      if (r < TEXT) failures.push(`${fg} on ${bg}: ${r.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });
}

test("every light-dark() token has its light half in the no-light-dark() fallback", () => {
  const rules = parseRules(tokenBlock());
  const main = rules.filter((r) => !r.at);
  const fb = rules.filter((r) => r.at && /^@supports not/.test(r.at));
  assert.ok(fb.length >= 2, "fallback block missing");
  const lightHalf = (v) => {
    const m = /^light-dark\(([\s\S]*)\)$/.exec(v.trim());
    return m ? splitTop(m[1], ",")[0].trim() : null;
  };
  let checked = 0;
  for (const r of main) {
    for (const [k, v] of Object.entries(r.decls)) {
      if (!v.includes("light-dark(")) continue;
      const sel = r.selector;
      const counterpart = fb.filter((f) => f.selector === sel || (sel.split(",").map((s) => s.trim()).includes(":root") && f.selector.split(",").map((s) => s.trim()).includes(":root")));
      const hit = counterpart.find((f) => k in f.decls);
      assert.ok(hit, `${sel} { ${k} } uses light-dark() but the fallback block does not set it`);
      const light = lightHalf(v);
      if (light && !/^color-mix/.test(light)) assert.equal(hit.decls[k].toUpperCase(), light.toUpperCase(), `${sel} ${k}: fallback differs from the light half`);
      checked++;
    }
  }
  assert.ok(checked >= 25, `only ${checked} light-dark tokens checked`);
});

test("the fallback block evaluates to the same colors as the light theme", () => {
  const normal = scopeFor();
  const fb = scopeFor({ fallback: true });
  for (const token of ["--color-bg", "--color-bg-top", "--color-surface", "--color-surface-2", "--color-text", "--color-text-muted", "--color-accent", "--color-accent-fill", "--color-accent-soft", "--color-pr", "--color-danger", "--color-success", "--color-surface-raised"]) {
    const a = toHex(evaluate(`var(${token})`, normal, "light"));
    const b = toHex(evaluate(`var(${token})`, fb, "light"));
    assert.equal(b, a, `s4 ${token}: fallback ${b} vs light ${a}`);
  }
});
