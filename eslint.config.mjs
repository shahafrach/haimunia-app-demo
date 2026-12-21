// BL-05 adds the app's own scripts below (APP_SCRIPTS, shared names derived in scripts/shared-globals.mjs). Q-85: no-undef over the repo's own Node scripts (scripts/**/*.mjs, the lab included) and the Edge Functions' shared
// .mjs helpers, inside npm test (test/no-undef.test.mjs). Same guard as haimunia-club Q-84. Callbacks the scripts hand
// to a browser page (page.evaluate) name the page's globals; those lines keep their "// eslint-disable-line no-undef",
// and a disable that no longer silences anything is an error, so none can linger. Dev only.
import globals from "globals";
import { PAGE_GLOBALS } from "./scripts/page-globals.mjs";
import { sharedGlobals } from "./scripts/shared-globals.mjs";

const page = Object.fromEntries(PAGE_GLOBALS.map((n) => [n, "readonly"]));
// BL-05: the app's own scripts. The page scripts share one global scope; the names they share are derived from their
// top-level declarations and window.X assignments (scripts/shared-globals.mjs), not listed by hand.
const shared = sharedGlobals();
export const APP_SCRIPTS = ["app.js", "cloud.js", "cloud-config.js", "sw.js", "theme-init.js", "frame-guard.js", "src/**/*.js"];

export default [
  { ignores: ["**/node_modules/**", "**/artifacts/**", "**/test-results/**"] },
  {
    files: ["scripts/**/*.mjs", "supabase/functions/**/*.mjs", "eslint.config.mjs"],
    linterOptions: { reportUnusedDisableDirectives: "error" },
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node } },
    rules: { "no-undef": "error" },
  },
  // Scripts that drive a browser hand callbacks to the page (page.evaluate): the browser's globals are in scope there.
  { files: ["scripts/browser-check/**/*.mjs", "scripts/e2e/**/*.mjs", "scripts/live-check/**/*.mjs", "scripts/visual-qa/**/*.mjs", "scripts/lab/**/*.mjs", "scripts/owner-guide/**/*.mjs"], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  // ...and this app's own page globals (scripts/page-globals.mjs, each checked to still exist in the app).
  { files: ["scripts/browser-check/**/*.mjs", "scripts/e2e/**/*.mjs", "scripts/live-check/**/*.mjs"], languageOptions: { globals: { ...globals.node, ...globals.browser, ...page } } },
  // noInlineConfig: a "// eslint-disable" comment in the app cannot silence this guard.
  { files: APP_SCRIPTS, ignores: ["sw.js"], linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "off" }, languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: { ...globals.browser, ...shared } }, rules: { "no-undef": "error" } },
  // The service worker runs in its own scope: its globals only, none of the page's.
  { files: ["sw.js"], linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "off" }, languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: { ...globals.serviceworker } }, rules: { "no-undef": "error" } },
  // Shared with the Node tests: "typeof module !== 'undefined' && module.exports = api".
  { files: ["src/progress.js", "src/share-cards.js", "src/records.js"], languageOptions: { globals: { module: "readonly" } } },
  // Deno runtime for the Edge Functions' shared helpers.
  { files: ["supabase/functions/**/*.mjs"], languageOptions: { globals: { Deno: "readonly", ...globals.browser } } },
];
