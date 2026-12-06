// Q-85: no-undef over the repo's own Node scripts (scripts/**/*.mjs, the lab included) and the Edge Functions' shared
// .mjs helpers, inside npm test (test/no-undef.test.mjs). Same guard as haimunia-club Q-84. Callbacks the scripts hand
// to a browser page (page.evaluate) name the page's globals; those lines keep their "// eslint-disable-line no-undef",
// and a disable that no longer silences anything is an error, so none can linger. Dev only.
import globals from "globals";
import { PAGE_GLOBALS } from "./scripts/page-globals.mjs";

const page = Object.fromEntries(PAGE_GLOBALS.map((n) => [n, "readonly"]));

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
  // Deno runtime for the Edge Functions' shared helpers.
  { files: ["supabase/functions/**/*.mjs"], languageOptions: { globals: { Deno: "readonly", ...globals.browser } } },
];
