// Clickjacking defense in depth (security hunt round 8). Cloudflare Pages sends
// frame-ancestors 'none' from _headers (a <meta> CSP cannot); this covers any host. A live PoC
// put an invisible iframe over confirm buttons and ran destructive actions for a signed-in member.
// A real tab or installed PWA always has top === self, so only a framed load is affected. Runs
// first in <head>, before paint. display:none is the load-bearing part: nothing is rendered or
// hit-testable. The top.location reassignment is best effort (Chromium blocks it cross-origin
// without a gesture). Its own file: script-src 'self' has no 'unsafe-inline'.
(function () {
  if (window.top === window.self) return;
  try {
    document.documentElement.style.display = "none";
  } catch (e) {}
  try {
    window.top.location = window.self.location.href;
  } catch (e) {}
})();
