// One browser context per persona run: the device, the text size, the colour scheme, "installed" or not, a
// passkey authenticator or none. Every request to FAKE_HOST is answered from the local stack, with the Origin
// header the live site would send; anything else that tries to leave the machine is aborted and recorded.
//
//   webkit    iPhone 15 (Playwright's descriptor). The installed app is emulated: navigator.standalone and
//             matchMedia("(display-mode: standalone)") are true. Playwright's WebKit has no virtual
//             authenticator, so a passkey there is MOCKED (navigator.credentials and the verify call).
//   chromium  Pixel 7. A passkey is a real WebAuthn ceremony against the local Auth, through the Chrome
//             DevTools virtual authenticator (internal, resident keys, user verification).
//
// Text 200% is the root font size doubled (how a phone's larger text reaches rem sizes), not CSS zoom.
import { devices } from "playwright";
import { ANON_KEY, API_URL, FAKE_HOST, PROD_ORIGIN, TURNSTILE_SCRIPT_RE, TURNSTILE_STUB } from "./env.mjs";
import { httpLine } from "./http-detail.mjs";

// WebKit's refusal of the <style> Playwright's screenshot adds (see wire() below and run.mjs's probe).
export const SHOT_STYLE_REFUSAL = /^Refused to apply a stylesheet because its hash/;

export const DEVICES = {
  webkit: { browser: "webkit", descriptor: "iPhone 15", label: "WebKit iPhone 15" },
  chromium: { browser: "chromium", descriptor: "Pixel 7", label: "Chromium Pixel 7" },
};

function cors(origin, requested) {
  return {
    "access-control-allow-origin": origin || "*",
    "access-control-allow-headers": requested || "*",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "access-control-expose-headers": "*",
    vary: "Origin",
  };
}

/**
 * opts: { text: 100|200, theme: "light"|"dark", installed, passkey: "real"|"mock"|"none", ip, sw: true|false,
 *         cookie: {name, value}, permissions }
 * Returns { ctx, page, log, newPage() }.
 */
export async function openContext(browser, deviceKey, opts) {
  const d = DEVICES[deviceKey];
  const base = devices[d.descriptor];
  const ctx = await browser.newContext({
    ...base,
    // An installed app has no browser bars: its viewport is the whole screen. The device descriptors keep Safari's
    // and Chrome's bars out of the viewport, so without this the app's own short-viewport check (Q-69) sees a gap.
    ...(opts.installed ? { screen: { ...base.viewport } } : {}),
    // Q-77: an installed app whose viewport is shorter than its screen from the start (the iOS fault, as far as a lab
    // browser can show it). A resize cannot do this: Playwright moves window.screen with the viewport.
    ...(opts.installed && opts.shortBy ? { viewport: { ...base.viewport, height: base.viewport.height - opts.shortBy } } : {}),
    locale: "he-IL", timezoneId: "Asia/Jerusalem", colorScheme: opts.theme === "dark" ? "dark" : "light",
    serviceWorkers: opts.sw ? "allow" : "block", acceptDownloads: true,
    permissions: deviceKey === "chromium" ? ["clipboard-read", "clipboard-write"] : [],
  });
  const log = { forbidden: [], console: [], http: [], probes: [], rpc: [], usage: [], requests: 0, bodies: [], shotCredit: 0 };

  if (opts.text === 200) {
    await ctx.addInitScript(() => {
      // BL-25: a constructed sheet (CSSOM). The strict CSP (style-src 'self') blocks an injected <style>,
      // which left the 200% runs at 100% and logged a CSP error on every page.
      const s = new CSSStyleSheet();
      s.replaceSync("html{font-size:200% !important}");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
    });
  }
  // Q-75 (2): the app sets its invite cookie with Secure, as on the live https site. WebKit refuses a Secure cookie on
  // http://localhost (Chromium accepts it), so in the lab only, on this one origin, "; Secure" is dropped before the
  // cookie is stored. The app's code is unchanged; on https it is Secure.
  if (deviceKey === "webkit") {
    await ctx.addInitScript(() => {
      try {
        const d = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
        if (!d || location.protocol !== "http:" || location.hostname !== "localhost") return;
        Object.defineProperty(document, "cookie", { configurable: true, get() { return d.get.call(document); }, set(v) { d.set.call(document, String(v).replace(/;\s*Secure/ig, "")); } });
      } catch (e) { /* leave the cookie as it is */ }
    });
  }
  if (opts.installed) {
    await ctx.addInitScript(() => {
      try { Object.defineProperty(navigator, "standalone", { configurable: true, get: () => true }); } catch (e) { /* read-only here */ }
      const mm = window.matchMedia.bind(window);
      window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q) ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; } } : mm(q));
    });
  }
  if (opts.passkey === "none") {
    await ctx.addInitScript(() => { try { Object.defineProperty(window, "PublicKeyCredential", { configurable: true, value: undefined }); } catch (e) { /* ignore */ } });
  }
  if (opts.passkey === "mock") {
    await ctx.addInitScript(() => {
      const cred = (kind) => ({ id: "bGFi", rawId: new Uint8Array([108, 97, 98]).buffer, type: "public-key", authenticatorAttachment: "platform",
        response: kind === "create" ? { attestationObject: new Uint8Array([1]).buffer, clientDataJSON: new Uint8Array([2]).buffer }
          : { authenticatorData: new Uint8Array([1]).buffer, clientDataJSON: new Uint8Array([2]).buffer, signature: new Uint8Array([3]).buffer, userHandle: null },
        getClientExtensionResults: () => ({}) });
      window.__labCreates = 0;
      const c = navigator.credentials || {};
      Object.defineProperty(navigator, "credentials", { configurable: true, value: {
        // BL-146: whether the call ran inside the tap's user activation (WebKit refuses one that did not), and a
        // DOMException a persona can ask for, as the owner's iPhone gave on 5.6.2 (InvalidStateError).
        create: () => {
          window.__labCreates++;
          const ua = navigator.userActivation;
          (window.__labCreateActive = window.__labCreateActive || []).push(ua ? ua.isActive : null);
          const err = window.__labCreateError;
          if (err) { window.__labCreateError = ""; return Promise.reject(new DOMException("lab: " + err, err)); }
          return Promise.resolve(cred("create"));
        },
        get: () => Promise.reject(Object.assign(new Error("no credential in the mock"), { name: "NotAllowedError" })),
        store: c.store ? c.store.bind(c) : async () => {},
      } });
    });
  }
  if (opts.cookie) {
    await ctx.addCookies([{ name: opts.cookie.name, value: opts.cookie.value, url: opts.cookie.url, sameSite: "Lax" }]);
  }

  await ctx.route(/.*/, async (route) => {
    const req = route.request();
    let u;
    try { u = new URL(req.url()); } catch (e) { return route.abort(); }
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return route.continue();
    if (u.protocol === "data:" || u.protocol === "blob:") return route.continue();
    if (TURNSTILE_SCRIPT_RE.test(req.url())) return route.fulfill({ status: 200, contentType: "application/javascript", body: TURNSTILE_STUB });
    if (u.host === FAKE_HOST) {
      const requested = req.headers()["access-control-request-headers"];
      const pageOrigin = req.headers()["origin"] || "";
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(pageOrigin, requested) });
      log.requests += 1;
      // BL-40: what each request carried to the backend, so a persona can prove what did NOT leave the phone
      // (absolute weights in a couple, body weight anywhere).
      if (log.bodies.length < 600) log.bodies.push({ method: req.method(), path: u.pathname + u.search, body: String(req.postData() || "").slice(0, 4000) });
      if (/\/rest\/v1\/rpc\/client_error_report$/.test(u.pathname)) { try { log.probes.push(JSON.parse(req.postData() || "{}")); } catch (e) { /* ignore */ } }
      if (/\/rest\/v1\/training_log_usage$/.test(u.pathname)) { try { log.usage.push(JSON.parse(req.postData() || "{}").event); } catch (e) { /* ignore */ } }
      // The mocked WebKit passkey: its made-up credential could never verify, so the verify call is answered here.
      if (opts.passkey === "mock" && /\/auth\/v1\/passkeys\/registration\/verify$/.test(u.pathname)) {
        return route.fulfill({ status: 200, headers: { "content-type": "application/json", ...cors(pageOrigin, requested) }, body: JSON.stringify({ id: "lab-mock-passkey", created_at: new Date().toISOString() }) });
      }
      try {
        const headers = { ...req.headers(), host: new URL(API_URL).host };
        if (PROD_ORIGIN[pageOrigin]) headers.origin = PROD_ORIGIN[pageOrigin];
        if (opts.ip) headers["cf-connecting-ip"] = opts.ip;
        const resp = await route.fetch({ url: API_URL.replace(/\/$/, "") + u.pathname + u.search, headers, timeout: 40000 });
        const out = {};
        for (const [k, v] of Object.entries(resp.headers())) if (!/^(content-encoding|content-length|transfer-encoding|access-control-)/i.test(k)) out[k] = v;
        const respBody = await resp.body();
        // BL-62 step 1: a 4xx also says what it was about (body start, which bearer, a JWT's role and exp - now).
        if (resp.status() >= 400) {
          log.http.push(httpLine({ status: resp.status(), method: req.method(), path: u.pathname, authorization: req.headers()["authorization"],
            publishableKey: ANON_KEY, body: resp.status() < 500 ? respBody.toString("utf8") : "" }));
        }
        // Q-77: what the server said to each error/probe report (it answers 204 even when its limits drop one).
        if (/\/rest\/v1\/rpc\/client_error_report$/.test(u.pathname)) { try { log.rpc.push(`${resp.status()} ${JSON.parse(req.postData() || "{}").p_name || "-"}`); } catch (e) { log.rpc.push(String(resp.status())); } }
        return route.fulfill({ status: resp.status(), headers: { ...out, ...cors(pageOrigin, requested) }, body: respBody });
      } catch (e) {
        return route.abort("connectionfailed");
      }
    }
    log.forbidden.push(req.method() + " " + u.origin + u.pathname);
    return route.abort("blockedbyclient");
  });

  const wire = (page) => {
    page.setDefaultTimeout(15000);
    // The resource's address, when the message is about one ("Failed to load resource" carries none in its text).
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      // Playwright's screenshot on WebKit appends <style>body {}</style> to every frame to resync animations
      // (shouldToggleStyleSheetToSyncAnimations), and the strict CSP (BL-25) refuses it. That is the harness,
      // not the app: the screenshot hook below grants one credit per frame for each shot, and each refusal of
      // that kind spends one whenever its event arrives (WebKit can deliver it after the shot returns).
      // Refusals beyond the credits still count. run.mjs's probe shows the refusal on a page with no app code.
      if (log.shotCredit > 0 && SHOT_STYLE_REFUSAL.test(m.text())) { log.shotCredit--; return; }
      let where = "";
      try { const l = m.location(); if (l && l.url) { const u = new URL(l.url); where = " @ " + u.host + u.pathname; } } catch (e) { /* no location */ }
      log.console.push((m.text() + where).slice(0, 300));
    });
    page.on("pageerror", (e) => log.console.push("pageerror: " + String(e.message).slice(0, 300)));
    if (d.browser === "webkit") {
      const shot = page.screenshot.bind(page);
      page.screenshot = (o) => { log.shotCredit += page.frames().length; return shot(o); };
    }
  };
  const page = await ctx.newPage();
  wire(page);
  let authenticator = null;
  if (opts.passkey === "real" && deviceKey === "chromium") {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable", { enableUI: false });
    const r = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    authenticator = { cdp, id: r.authenticatorId };
  }
  return {
    ctx, page, log, authenticator,
    async newPage() { const p = await ctx.newPage(); wire(p); return p; },
  };
}

/** The credentials a real (Chromium) authenticator holds, to put on a "new phone" (passkey sync). */
export async function exportCredentials(authenticator) {
  if (!authenticator) return [];
  const r = await authenticator.cdp.send("WebAuthn.getCredentials", { authenticatorId: authenticator.id });
  return r.credentials || [];
}
export async function importCredentials(authenticator, creds) {
  for (const c of creds) await authenticator.cdp.send("WebAuthn.addCredential", { authenticatorId: authenticator.id, credential: c });
}
