// Serves the two app checkouts exactly as their sites would, with differences that exist only in what this
// server sends, never on disk:
//
//   /app-config.js  (club, old app) or /cloud-config.js (BOX-LOG, BL-40): the shipped config with the Supabase URL and key replaced (FAKE_ORIGIN, answered from the
//                   local stack by lib/device.mjs; or the local stack itself in "direct" mode, for Lighthouse,
//                   which cannot route) and the Turnstile site key emptied. The old app's newApp switch is as shipped.
//   /index.html     the Content-Security-Policy names the host the page is told to use instead of production's.
//   /sw.js          SW_VERSION can be raised while the server runs (persona G, the update banner).
//
// CAPTCHA IS OFF here, as in scripts/e2e: the local stack has no Turnstile secret, and the widget needs
// challenges.cloudflare.com. Production enforces it. The report says so.
import http from "node:http";
import zlib from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ANON_KEY, API_URL, FAKE_HOST, FAKE_ORIGIN, SHIPPED_HOST_RE, TURNSTILE_TEST_SITEKEY } from "./env.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
};

export const CONFIG_FILE = { club: "app-config.js", old: "app-config.js", boxlog: "cloud-config.js" };

export function configOverride(dir, { direct, kind }) {
  const source = fs.readFileSync(path.join(dir, CONFIG_FILE[kind] || "app-config.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox, { filename: "app-config.js" });
  const cfg = JSON.parse(JSON.stringify(sandbox.window.HAIMUNIA_CONFIG || {}));
  const url = direct ? API_URL.replace(/\/$/, "") : FAKE_ORIGIN;
  if (cfg.usage) { cfg.usage.url = url; cfg.usage.key = ANON_KEY; }
  if (cfg.cloud) { cfg.cloud.supabaseUrl = url; cfg.cloud.supabasePublishableKey = ANON_KEY; cfg.cloud.captchaSiteKey = ""; }
  // BOX-LOG's config is flat (cloud-config.js): the same three fields at the top level.
  // BL-139: with CAPTCHA on, Cloudflare's test site key (env.mjs); the club app stays without one.
  if (kind === "boxlog") { cfg.supabaseUrl = url; cfg.supabasePublishableKey = ANON_KEY; cfg.captchaProvider = "turnstile"; cfg.captchaSiteKey = TURNSTILE_TEST_SITEKEY; }
  // Q-81: the old app's newApp switch is served as shipped (on since 3.4.2), so the lab sees what members see.
  return "// Written by scripts/lab. Local stack only.\nwindow.HAIMUNIA_CONFIG = Object.freeze(" + JSON.stringify(cfg, null, 2) + ");\n";
}

/**
 * Serve `dir` on localhost:`port`. kind: "club" | "old" | "boxlog". direct: the page talks to the local stack itself.
 * Returns { url, origin, setSwVersion(v), close() }.
 */
export function serveApp(dir, port, { kind, direct = false } = {}) {
  const root = path.resolve(dir);
  const config = configOverride(root, { direct, kind });
  const hostInCsp = direct ? new URL(API_URL).host : FAKE_HOST;
  const schemeInCsp = direct ? new URL(API_URL).protocol : "https:";
  let swVersion = null;
  const server = http.createServer((req, res) => {
    try {
      let urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      if (urlPath === "/") urlPath = "/index.html";
      // Text is gzipped when the browser asks, as Cloudflare does for the live site; Lighthouse's performance score
      // should judge the app, not this test server.
      const send = (status, type, body) => {
        const gz = /gzip/.test(String(req.headers["accept-encoding"] || "")) && /^(text\/|application\/(javascript|json|manifest))|image\/svg/.test(type) && body.length > 1024;
        res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-cache", ...(gz ? { "Content-Encoding": "gzip", Vary: "Accept-Encoding" } : {}) });
        res.end(gz ? zlib.gzipSync(body) : body);
      };
      if (urlPath === "/" + (CONFIG_FILE[kind] || "app-config.js")) return send(200, MIME[".js"], config);
      const file = path.join(root, urlPath);
      if (!file.startsWith(root + path.sep)) return send(403, "text/plain", "forbidden");
      if (/^\/(\.git|\.github|node_modules|test|scripts|docs)(\/|$)/.test(urlPath)) return send(404, "text/plain", "not found");
      // BOX-LOG's functions/_middleware.js keeps these off the live site too.
      if (kind === "boxlog" && /^\/(supabase|functions|workers)(\/|$)/.test(urlPath)) return send(404, "text/plain", "not found");
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, "text/plain", "not found");
      let body = fs.readFileSync(file);
      if (urlPath === "/index.html" || urlPath.endsWith(".html")) {
        body = Buffer.from(body.toString("utf8").replace(/https:\/\/([a-z0-9]{20})\.supabase\.co/g, `${schemeInCsp}//${hostInCsp}`).replace(SHIPPED_HOST_RE, hostInCsp));
      }
      if (urlPath === "/sw.js" && swVersion) body = Buffer.from(body.toString("utf8").replace(/const SW_VERSION = "[^"]+";/, `const SW_VERSION = "${swVersion}";`));
      send(200, MIME[path.extname(file)] || "application/octet-stream", body);
    } catch (e) {
      res.writeHead(500); res.end("server error");
    }
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    // Every interface (dual stack): "localhost" may resolve to ::1 or 127.0.0.1.
    server.listen(port, () => {
      resolve({
        url: `http://localhost:${port}/`, origin: `http://localhost:${port}`,
        setSwVersion: (v) => { swVersion = v; },
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}
