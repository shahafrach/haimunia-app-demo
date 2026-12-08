// BL-05 adds the app's own scripts below (APP_SCRIPTS). Q-85: no-undef over the repo's own Node scripts (scripts/**/*.mjs, the lab included) and the Edge Functions' shared
// .mjs helpers, inside npm test (test/no-undef.test.mjs). Same guard as haimunia-club Q-84. Callbacks the scripts hand
// to a browser page (page.evaluate) name the page's globals; those lines keep their "// eslint-disable-line no-undef",
// and a disable that no longer silences anything is an error, so none can linger. Dev only.
import globals from "globals";
import { PAGE_GLOBALS } from "./scripts/page-globals.mjs";
import { SHARED, PUBLISHED } from "./scripts/shared-globals.mjs";

const page = Object.fromEntries(PAGE_GLOBALS.map((n) => [n, "readonly"]));
const shared = Object.fromEntries([...Object.values(SHARED), ...Object.values(PUBLISHED)].flat().map((n) => [n, "readonly"]));
// BL-05: the app's own scripts. Classic scripts sharing one global scope; a name one takes from another is listed in
// scripts/shared-globals.mjs under the file that declares it (club Q-84).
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
  { files: ["scripts/browser-check/**/*.mjs", "scripts/e2e/**/*.mjs", "scripts/visual-qa/**/*.mjs", "scripts/lab/**/*.mjs", "scripts/owner-guide/**/*.mjs"], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  // ...and this app's own page globals (scripts/page-globals.mjs, each checked to still exist in the app).
  { files: ["scripts/browser-check/**/*.mjs", "scripts/e2e/**/*.mjs"], languageOptions: { globals: { ...globals.node, ...globals.browser, ...page } } },
  // noInlineConfig: a "// eslint-disable" comment in the app cannot silence this guard.
  { files: APP_SCRIPTS, linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "off" }, languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: { ...globals.browser, ...shared } }, rules: { "no-undef": "error" } },
  { files: ["sw.js"], languageOptions: { globals: { ...globals.serviceworker } } },
  // Shared with the Node tests: "typeof module !== 'undefined' && module.exports = api".
  { files: ["src/progress.js", "src/share-cards.js"], languageOptions: { globals: { module: "readonly" } } },
  // Deno runtime for the Edge Functions' shared helpers.
  { files: ["supabase/functions/**/*.mjs"], languageOptions: { globals: { Deno: "readonly", ...globals.browser } } },
];
