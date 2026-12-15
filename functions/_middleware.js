// THE DEPLOY PUBLISHES THE REPOSITORY, SO THE REPOSITORY IS THE WEBSITE.
//
// There is no build step - Cloudflare Pages serves the repo root as the site
// root. That is what keeps a buildless app simple, and it also means
// supabase/migrations/*.sql, docs/audit/*.md, test/*.mjs and every runbook in
// this repo are live URLs. Verified 2026-09-17: all 200.
//
// WHY THIS IS A FUNCTION AND NOT _redirects. It was _redirects first, for one
// commit, and that file CANNOT do this job: Pages matches a static asset
// before it consults _redirects, so a rule can never shadow a file that
// exists - which is precisely the case here, since every path being blocked
// is a real file. Measured rather than assumed, after the rules silently did
// nothing: /CHANGES.md still returned 200 with the rule in place. _redirects
// was deleted rather than left in as decoration, because a file that looks
// like protection and is not is worse than no file.
//
// Middleware runs BEFORE asset resolution, so it can.
//
// WHAT THIS IS AND IS NOT. This is disclosure control: it keeps the schema,
// the security audits, the deploy runbooks and the tests off the public web.
// It is NOT a secret store and must never be treated as one - anything that
// would be damaging to publish still does not belong in this repository at
// all, because the git history was public until 2026-09-17 and is readable
// by everyone with repository access now, whatever this file does. The join QR
// committed on 2026-09-16 is the case in point: removing it from the repo
// stopped it being served, and did nothing whatsoever about the code being
// valid.
//
// A prefix list, not an allow-list of app files. An allow-list is safer in
// principle and far more dangerous in practice here: miss one asset and the
// app breaks in production for everyone, with no build step to catch it. The
// blocked set is small, stable, and every entry is a directory nothing in
// index.html references.
const BLOCKED_PREFIXES = [
  "/docs/",
  "/design/",
  "/supabase/",
  "/test/",
  "/scripts/",
  // BL-05: dev dependencies (ESLint and the test tools), never part of the app. Not committed, but a Pages build that
  // installs package.json would put them in the published root.
  "/node_modules/",
  "/.github/",
  "/.githooks/",
  // Launch-readiness S11: agent definitions and local tool settings, and the
  // design mockups. Nothing in index.html references either.
  "/.claude/",
  "/mockups/",
  // Cloudflare Worker source and its wrangler.toml (the keep-alive heartbeat,
  // MONITORING.md §6). Nothing in there is secret - the only values are the
  // project URL and the publishable key, both already in cloud-config.js - but
  // the repository root is the website, so tooling that the app never fetches
  // does not get served. Same rule as /scripts/ and /test/.
  "/workers/",
  // Launch-readiness S11, second half: a stale root copy of the club photos.
  // The app loads no photos since BL-100 (the Iron Ledger photos left);
  // nothing references /photos/.
  "/photos/",
  // BL-120: the Pages Functions source itself. Nothing in index.html loads it.
  "/functions/",
];

// Exact top-level files. The npm manifest and its lockfile are tooling for
// the test suites - the app never fetches them, and they publish the dev
// dependency tree and script names. Exact paths, not a suffix rule: a .json
// suffix rule would take /manifest.json with it.
// BL-120: /.gitignore lists the repo's tooling, and /src/shared/package.json is
// the shared helpers' npm manifest. Neither is an app asset.
const BLOCKED_PATHS = new Set(["/package.json", "/package-lock.json", "/.gitignore",
  "/src/shared/package.json"]);

// Top-level notes and runbooks. Matched by extension rather than by name so a
// new one does not have to be remembered - which is how join-qr.png got
// published in the first place.
const BLOCKED_SUFFIXES = [".md", ".sql", ".mjs"];

// The pathname as the asset server will resolve it (audit L10, 2026-11). The
// WHATWG URL keeps "%64ocs" encoded, but the static server decodes it to
// "docs", so matching the raw string let /%64ocs/... past the list. Decode
// until stable (a double-encoded %2564 too), fold backslashes and repeated
// slashes. A malformed escape is null, and the caller blocks it.
function normalizePath(pathname) {
  let p = String(pathname);
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(p); i++) {
    try { p = decodeURIComponent(p); } catch (err) { return null; }
  }
  if (/%/.test(p) && /%(?![0-9a-f]{2})/i.test(p)) return null;
  return p.replace(/\\/g, "/").replace(/\/{2,}/g, "/").toLowerCase();
}

function isBlocked(pathname) {
  const p = normalizePath(pathname);
  if (p === null) return true;
  if (BLOCKED_PREFIXES.some((prefix) => p.startsWith(prefix))) return true;
  if (BLOCKED_PATHS.has(p)) return true;
  // BL-120: a Markdown file is never an app asset, at any depth (src/shared/README.md).
  if (p.endsWith(".md")) return true;
  // Only at the top level: /src/*.mjs is app code and must keep serving.
  if (p.lastIndexOf("/") === 0 && BLOCKED_SUFFIXES.some((s) => p.endsWith(s))) return true;
  return false;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (isBlocked(url.pathname)) {
    return new Response("Not found", {
      status: 404,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        // Not cached: this is a boundary, and a boundary cached at the edge
        // is a boundary that keeps answering after it changes. The stale
        // join-qr.png sat in Cloudflare's cache for four hours after it was
        // removed from the deploy, on an s-maxage of seven days.
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
      },
    });
  }
  return context.next();
}
