#!/usr/bin/env node
// BL-132: the accessibility gate (a11y-axe-scan.mjs) for the "poster" style, in its own run so each style has
// run-all's full time limit.
process.env.A11Y_STYLE = "poster";
await import("./a11y-axe-scan.mjs");
