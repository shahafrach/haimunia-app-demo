// Service worker for BOX-LOG.
// Version is the single source of truth for the cache name — bumping
// APP_VERSION in app.js is what ships an update. Don't edit SW_VERSION by
// hand: run `npm run sync-version` (see app.js) to copy it here.
const SW_VERSION = "5.10.0";
// "haimunia-demo-v..." — deliberately distinct from the production app's
// own "haimunia-v..." cache prefix. Both service workers were once scoped
// to one origin (a shared GitHub Pages host, before the move to Cloudflare Pages
// on 2026-09-16) and could be again, and the activate handler below
// deletes any Cache Storage entry that isn't the current CACHE name —
// with a shared prefix, this demo's own cleanup could delete the real
// app's cached assets (Cache Storage is origin-wide, not scoped per SW).
const CACHE = `haimunia-demo-v${SW_VERSION}`;
// The last good cloud-config.js, for offline boots. See the fetch handler.
const CONFIG_CACHE = "haimunia-demo-config";
const CONFIG_KEY = "./cloud-config.js";

// Required: the offline training log cannot render/run without these. A miss
// here fails the whole install (the old service worker — and its own cache —
// stays in control, per the Cache/Service Worker spec's normal failed-
// install behavior), rather than silently activating a shell that's missing
// its own HTML or JS. src/constants.js, format.js, sanitize.js and db.js are
// core dependencies app.js calls unconditionally (sanitizers, esc(), uid(),
// openDB()) — there's no guard around them, so they stay required. So is
// src/shared/safe-helpers.js (COMM-368): esc()/uid()/clean*() are DEFINED
// there now, and src/constants.js reads window.BoxLogSafe at its own top
// level, so a miss on it takes down the offline log outright.
const REQUIRED_ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./frame-guard.js",
  "./theme-init.js",
  "./tokens.css",
  "./app.css",
  "./app-styles.css",
  "./src/theme.js",
  "./src/progress.js",
  "./src/shared/safe-helpers.js",
  "./src/constants.js",
  "./src/format.js",
  "./src/sanitize.js",
  "./src/db.js",
  "./src/date-sheet.js",
  // Required, not optional: app.js calls applyDesktopLayout() on every
  // render. A miss would leave a staff laptop on the phone layout with
  // no signal that anything had gone wrong.
];
// Optional: everything the core offline training log tolerates being absent
// (a font falls back, an icon is missing, the Community tab shows its own
// loading/error state) — a miss degrades that one feature but never breaks
// install or the core app. cloud.js and its community-only src/* deps belong
// here: app.js already guards every cloud.js integration point defensively
// (e.g. `typeof renderCommunityApp === "function"`, and PR-created events
// wrap `bus.emit(...)` in a try/catch), so a failed fetch of any of these
// must not take down offline support for the training log too.
const OPTIONAL_ASSETS = [
  "./src/community/circles-core.js",
  "./src/community/sharing-core.js",
  "./src/community/achievements.js",
  "./src/community/notifications.js",
  "./src/community/reactions.js",
  "./src/community/privacy.js",
  "./src/community/posts.js",
  "./src/community/share-prompt.js",
  "./src/community/circles.js",
  "./src/community/circles-ui.js",
  "./src/community/circles-sheets.js",
  "./src/community/sharing.js",
  "./src/share-cards.js",
  "./src/community/auth.js",
  "./src/community/recovery.js",
  "./src/community/passkey.js",
  "./src/community/mfa.js",
  "./src/community/reminders.js",
  "./cloud.js",
  "./src/eventbus.js",
  "./src/analytics.js",
  "./src/dormancy.js",
  "./src/outbox.js",
  "./vendor/supabase.js",
  // WP-A: loaded on demand after the first render (app.js loadShell): sheets and navigation gestures.
  "./src/sheet.js",
  "./src/gestures.js",
  "./src/sheet.css",
  // WP-D (I-24): Me as a sheet, loaded with them.
  "./src/me-sheet.js",
  "./src/me-sheet.css",
  // BL-132: loaded on demand after the first render (app.js loadIllustrations), with its drawings.
  "./src/illustrations.js",
  // WP-B: loaded on demand after the first render (app.js loadHaptics).
  "./src/haptics.js",
  // WP-DAILY-1: loaded on demand after the first render (app.js loadSetEntry).
  "./src/set-entry.js",
  "./src/set-entry.css",
  "./assets/ill/barbell.svg",
  "./assets/ill/box.svg",
  "./assets/ill/dumbbell.svg",
  "./assets/ill/kettlebell.svg",
  "./assets/ill/pullup.svg",
  "./assets/ill/rings.svg",
  "./assets/ill/rope.svg",
  "./assets/ill/rower.svg",
  // WP-DAILY-3: records at a glance, the % helper, the second-device landing (app.js recs()).
  "./src/records.js",
  "./src/records.css",
  // I-21: the long-press menus, loaded on demand after the first screen (circles-ui.js loadEntryMenu).
  "./src/entry-menu.js",
  "./src/entry-menu.css",
  // Loaded on demand by the invite QR (circles-sheets.js loadQrLib), not at boot (BL-124).
  "./vendor/qrcode.js",
  // WP-C: the nav bar's large title, loaded after the first paint by theme-init.js; BL-144: the install head
  // (launch images and touch icons for Add to Home Screen) and the VoiceOver layer, the same way.
  "./src/large-title.js",
  "./src/offline.js",
  "./src/offline.css",
  "./src/install-head.js",
  "./src/voiceover.js",
  // Settings links to these two styled pages (app.js), not the raw .md
  // source files - precaching the .md files meant the actual legal pages
  // a member taps were never cached and silently fell back to the network
  // (or failed) offline.
  "./privacy.html",
  "./terms.html",
  "./legal.css",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-192-maskable.png",
  "./apple-touch-icon.png",
  "./assets/app-icon.svg",
  "./icon-512-maskable.png",
  // BL-144: the push badge (monochrome: Android draws a badge from its alpha only).
  "./icons/icon-mono-96.png",
  "./assets/fonts/rubik-hebrew-wght.woff2",
  "./assets/fonts/rubik-latin-wght.woff2",
  "./assets/fonts/assistant-hebrew-wght.woff2",
  "./assets/fonts/assistant-latin-wght.woff2",
];
const ASSETS = [...REQUIRED_ASSETS, ...OPTIONAL_ASSETS];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // addAll() is all-or-nothing across the whole list; doing required
      // assets as their own strict Promise.all() means a miss here is
      // exactly as fatal as it should be, without also failing on an
      // optional asset miss the way a single addAll() over everything would.
      //
      // BL-124: "no-cache", not "reload". Both go to the server every time, so a new worker
      // version still gets fresh files. "reload" ignored the HTTP cache and downloaded every
      // file the page had just loaded a second time; "no-cache" revalidates the copy the page
      // already has (ETag), so an unchanged file is a 304 with no body and a changed one is a
      // full 200, which is what an update needs.
      await Promise.all(REQUIRED_ASSETS.map((url) => cache.add(new Request(url, { cache: "no-cache" }))));
      await Promise.allSettled(
        OPTIONAL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "no-cache" }))
            .catch((err) => console.warn("[sw] precache miss:", url, err))
        )
      );
      // Tech P1-3: the config is cached at install too, so the first cold start on a stalled
      // network already has a last good copy to fall back to.
      await fetch(CONFIG_KEY, { cache: "no-store" })
        .then((res) => res.ok && !res.redirected && caches.open(CONFIG_CACHE).then((c) => c.put(CONFIG_KEY, res)))
        .catch(() => {});
    })
  );
  // No skipWaiting() here on purpose. The page shows an update banner and the
  // user decides when to swap; activating under a running page would leave the
  // old app.js talking to a new cache.
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Only ever delete this demo's OWN old cache versions — Cache
      // Storage is shared across the whole origin, not scoped per service
      // worker, so a bare "!== CACHE" here would also delete the real
      // production app's cache the first time both apps have run in the
      // same browser.
      await Promise.all(keys.filter((k) => k.startsWith("haimunia-demo-v") && k !== CACHE).map((k) => caches.delete(k)));
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable().catch(() => {});
      }
      await self.clients.claim();
    })()
  );
});

// The update banner in index.html triggers the swap explicitly.
//
// PUSH_SELF_TEST is the account-settings "send a test notification to this
// device" control. The worker draws the notification from its OWN
// registration - the same surface the push handler below uses, which is the
// point of testing it here rather than from the page - and then reports the
// receipt back to whoever asked.
//
// IT REPORTS; IT DOES NOT INSERT. A service worker has no Supabase client and
// deliberately cannot read cloud-config.js (see the push handler's own note
// on why importScripts there is not worth pulling the keys into this scope),
// so the analytics row goes through the page's existing writer -
// analyticsTrack(), the one writer of public.analytics_events - reached by
// posting back exactly as notificationclick already does. The id is echoed
// unchanged so a receipt cannot resolve a run other than its own.
self.addEventListener("message", (e) => {
  if (!e.data) return;
  if (e.data.type === "SKIP_WAITING") { self.skipWaiting(); return; }
  if (e.data.type === "PUSH_SELF_TEST") {
    const id = e.data.id;
    e.waitUntil(
      self.registration.showNotification("BOX-LOG", {
        body: "זו התראת בדיקה. ההתראות במכשיר הזה עובדות.",
        icon: "./icon-192.png",
        badge: "./icons/icon-mono-96.png", // BL-144: a badge is drawn from its alpha only
        // A tag, so a member who taps the button twice replaces the first
        // test notification instead of stacking two identical ones.
        tag: "haimunia-push-self-test",
        data: { deepLink: "./", selfTest: true },
      }).then(async () => {
        const allClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const c of allClients) c.postMessage({ type: "PUSH_SELF_TEST_RECEIVED", id: id });
      }).catch(() => { /* nothing arrived; the page's own timeout is the answer */ })
    );
  }
});

// COMM-229. Behind NOTIF_PUSH_ENABLED client-side (cloud.js); this handler
// itself has nothing to gate on — a push event only ever arrives if this
// device actually has a live subscription, which only exists once the
// flag was on when it was created. Actually sending a push is out of this
// ticket's scope (notif_push_send, a separate service-role job, not built
// here) — this is the receiving half, ready for when that exists.
self.addEventListener("push", (e) => {
  let payload = {};
  if (e.data) {
    // A malformed or plain-text payload still shows something rather than
    // throwing and dropping the notification silently.
    try { payload = e.data.json(); } catch (err) {
      try { payload = { body: e.data.text() }; } catch (err2) { payload = {}; }
    }
  }
  // A SERVICE WORKER CANNOT READ cloud-config.js. It runs in its own global
  // scope with no access to the page's window, so window.brandName() - which
  // every other display of the product name now goes through - is unreachable
  // here. importScripts("./cloud-config.js") would work and is not worth it:
  // it would pull the whole config, including the Supabase keys, into the
  // worker for one fallback string that is only ever used when the server
  // omits a title.
  //
  // So this one stays literal, and PER_CLUB_SETUP.md lists it with the other
  // static spots. Setting up a second club is a short, named list of files -
  // not a search through 21,000 lines.
  const title = payload.title || "BOX-LOG";
  const deepLink = payload.deep_link || payload.deepLink || "./";
  const options = {
    body: payload.body || "",
    icon: payload.icon || "./icon-192.png",
    badge: payload.badge || "./icons/icon-mono-96.png",
    tag: payload.tag || undefined,
    // Read back by notificationclick below — the deep link is the whole
    // reason this notification exists, so it travels with the
    // Notification object itself rather than needing a second payload.
    data: { deepLink: deepLink },
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const deepLink = (e.notification.data && e.notification.data.deepLink) || "./";
  e.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of allClients) {
        if ("focus" in c) {
          // The service worker never touches app state directly (the same
          // split SKIP_WAITING above uses) — it focuses the window and
          // hands the deep link to the page, which does the actual
          // navigation (app.js's own serviceWorker "message" listener,
          // wired to cloud.js's communityHandlePushDeepLink).
          c.postMessage({ type: "PUSH_NOTIFICATION_CLICK", deepLink: deepLink });
          return c.focus();
        }
      }
      // No window was open to focus: open one directly at the deep link,
      // via the same ?tab=/?notif= query-param convention the manifest
      // shortcuts already use (see the fetch handler's ignoreSearch
      // comment below) — app.js reads ?notif= at boot and hands it to the
      // community layer once its session is ready.
      if (self.clients.openWindow) {
        // A personal reminder or the weekly summary opens a core tab; everything else opens a circle.
        const own = /^\/tab\/(add|history)$/.exec(deepLink);
        return self.clients.openWindow(own ? "./index.html?tab=" + own[1] : "./index.html?tab=community&notif=" + encodeURIComponent(deepLink));
      }
    })()
  );
});

// Only app-shell files get written back to the cache, so a stray same-origin
// request can't grow the cache without bound.
// Security hunt (2026-09-11): this used to compare with url.pathname.endsWith("/"+rel),
// a suffix match - a same-origin request to /anything/app.js would also count
// as precached, not just the real ./app.js at the shell's own base path. No
// code path in this app currently builds a fetch() URL like that (checked),
// so it wasn't reachable, but the suffix match was strictly looser than the
// exact set of files install() actually cached, and cheap to tighten. Each
// asset is now resolved to its real absolute URL relative to this service
// worker's own location (works at any deploy base path, same as ASSETS'
// own "./"-relative entries already assumed) and compared for an exact
// pathname match instead.
// The first of the network's answer and NET_WAIT ms; null on a timeout or a network error. Once a
// request has timed out, the next 10 s do not wait again: the same cold start's config request
// goes straight to the cache instead of adding a second NET_WAIT.
const NET_WAIT = 2500;
let stalledAt = -1e5;
function withTimeout(p) {
  let t;
  const wait = Date.now() - stalledAt < 1e4 ? 0 : NET_WAIT;
  const timer = new Promise((r) => { t = setTimeout(() => { stalledAt = Date.now(); r(null); }, wait); });
  return Promise.race([p.catch(() => null), timer]).finally(() => clearTimeout(t));
}

function isPrecached(url) {
  return ASSETS.some((a) => new URL(a, self.location).pathname === url.pathname);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  let url;
  try { url = new URL(req.url); } catch (err) { return; }

  // Only ever touch our own origin. The previous version cached every
  // successful GET from anywhere, which meant unbounded growth and let any
  // third-party response sit in the app's cache indefinitely.
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return;

  // Environment configuration must never be served stale. It may change
  // independently of the app shell when switching demo/staging projects.
  // Still network-first and never served stale while online. Offline, the last
  // good copy is served instead of an empty config: an empty one made the
  // Circle tab show developer setup text to a signed-in member (audit H1).
  // CONFIG_CACHE does not start with "haimunia-demo-v", so activate keeps it
  // across app updates.
  if (url.pathname.endsWith("/cloud-config.js")) {
    e.respondWith(
      (async () => {
        const net = fetch(req, { cache: "no-store" }).then((res) => {
          if (res && res.ok && !res.redirected) {
            const copy = res.clone();
            e.waitUntil(caches.open(CONFIG_CACHE).then((c) => c.put(CONFIG_KEY, copy)).catch(() => {}));
          }
          return res;
        });
        e.waitUntil(net.catch(() => {}));
        // Lie-fi (tech P1-3): a stalled network falls back to the last good copy after NET_WAIT.
        const res = await withTimeout(net);
        if (res) return res;
        const cached = await caches.open(CONFIG_CACHE).then((c) => c.match(CONFIG_KEY)).catch(() => null);
        return cached || (await net.catch(() => null)) || new Response("window.HAIMUNIA_CONFIG={};", { headers: { "Content-Type": "application/javascript" } });
      })()
    );
    return;
  }

  // Navigations: serve the shell. Matching with ignoreSearch is what makes the
  // manifest shortcuts (./index.html?tab=add) work offline — an exact-URL match
  // missed on the query string and fell through to a network error.
  if (req.mode === "navigate") {
    e.respondWith(
      (async () => {
        const net = Promise.resolve(e.preloadResponse).then((p) => p || fetch(req));
        e.waitUntil(net.catch(() => {}));
        // Lie-fi (tech P1-3): network first, but a network that has not answered within NET_WAIT
        // no longer holds a blank screen; the cached shell answers. Updates are unaffected: they
        // come from registration.update() reading sw.js, not from this handler.
        const res = await withTimeout(net);
        if (res) return res;
        const cache = await caches.open(CACHE);
        // BL-134 (audit A-11): Cloudflare Pages answers /privacy.html with a redirect to /privacy,
        // so offline the page is asked for by either name and its precached copy is a redirected
        // response, which a navigation refuses. Both names are tried, and the copy is re-wrapped.
        const url = new URL(req.url);
        const pretty = /\/[^/.]+$/.test(url.pathname) ? new URL(url.pathname + ".html", url).href : null;
        const hit =
          (await cache.match(req, { ignoreSearch: true })) ||
          (pretty && (await cache.match(pretty, { ignoreSearch: true }))) ||
          (await cache.match("./index.html")) ||
          (await cache.match("./"));
        if (hit && hit.redirected) return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: hit.headers });
        return hit || (await net.catch(() => null)) || new Response("offline", { status: 503, headers: { "Content-Type": "text/plain" } });
      })()
    );
    return;
  }

  // Same-origin assets: stale-while-revalidate, but only re-cache things that
  // are part of the app shell.
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          // Security hunt (2026-09-11): res.redirected was never checked here.
          // A same-origin redirect still yields type:"basic"/ok:true per the
          // Fetch spec, so if a precached path were ever redirected, this
          // would have cached the REDIRECTED body under the ORIGINAL trusted
          // key - confirmed live by actually redirecting a precached path and
          // watching the redirected content get served back later, fully
          // offline. No mechanism on this app's real static-hosting origin
          // can currently produce such a redirect (checked), so this was not
          // reachable in production, but it was strictly looser than the
          // "only cache what was actually asked for" invariant this whole
          // block exists to enforce, and cheap to close outright.
          if (res && res.ok && !res.redirected && res.type === "basic" && isPrecached(url)) {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })()
  );
});
