# index.html notes

The HTML comments that used to sit in `index.html` (BL-30). They moved here so the first load does not ship about 14.6 KB of notes to every phone. Each note is keyed by the markup it described: search `index.html` for the anchor line to find the spot. New notes about the markup go here too, not into `index.html`.

## `<script src="./frame-guard.js"></script>`

Security hunt round 8: hides the page and attempts to bust out if this
document is ever loaded inside another page's frame (frame-ancestors in
the CSP meta tag below is inert on this host - see the comment above
it). Loaded FIRST, ahead of theme-init.js, so it runs before anything
else can render. See frame-guard.js for the full reasoning.

## `<script src="./theme-init.js"></script>`

Stamps data-theme on <html> before first paint, from a stored choice.
Must be a separate file, not an inline <script> — script-src 'self'
below has no 'unsafe-inline'. Runs synchronously so there's no flash.

## `<meta http-equiv="Content-Security-Policy" content="`

Content Security Policy. Defence in depth: even if a string escape is ever
missed, an injected <script> or a remote beacon has nowhere to go.
No unsafe-inline anywhere (BL-25): no inline script, no inline style block
(the app stylesheet is app.css) and no style attribute in any markup. JS styles
elements through classes and CSSOM, which CSP allows. Guard:
test/csp-inline-style-guard.test.mjs.

Fonts are self-hosted (./assets/fonts/, see the @font-face block below), so
there is no third-party entry in font-src/style-src at all — the app makes
zero network requests to any origin but its own.
frame-ancestors / X-Frame-Options are spec-ignored in <meta> — browsers
only honor them as real HTTP response headers, so the directive below is
inert HERE and always was.

IT IS NO LONGER THE ONLY MITIGATION. Since 2026-09-16 the app is served by
Cloudflare Pages, which reads the repo's _headers file, and the real headers
are live and verified on the origin:
content-security-policy: frame-ancestors 'none'
x-frame-options: DENY
strict-transport-security: max-age=31536000; includeSubDomains
cross-origin-opener-policy: same-origin
That closes SEC-014, which every earlier version of this comment described
as unfixable on the host of the day. Verified directly
against the earlier production sibling app (COMM-334, 2026-09-03: both the
raw HTTP response headers and its served HTML) rather than assumed: production
ships the same kind of meta-tag CSP as this demo, on the same
no-real-headers host, and its meta tag already lists frame-ancestors
'none' too (as inertly as it does here) — it is not "no CSP at all" as an
earlier version of this comment claimed. At that date the only real
remaining gap on both apps, at the header/CSP layer specifically, was the
same one: moving off GitHub Pages to get real response headers. This app
closed it by moving to Cloudflare Pages on 2026-09-16 (the headers above).

Security hunt round 8: that gap is not being left fully unmitigated
anymore. frame-guard.js (loaded first, before this meta tag is even
parsed) is a client-side framebuster — it cannot be delivered as a real
header on this host, but window.top === window.self holds for every
legitimate load (an installed PWA, an ordinary tab), so a script-level
check costs nothing real and closes the gap this meta tag cannot. See
that file for the live-confirmed exploit chain that motivated it.

## `<meta http-equiv="Content-Security-Policy" content="`

Launch-readiness audit, SEC-004. script-src and frame-src carry exactly
one extra host: Cloudflare Turnstile, the only captcha provider. This is a real, deliberate
narrowing of SEC-015's mitigation (a strict `script-src 'self'` is
what stops an injected script loading remote code), traded for bot
protection on free anonymous account creation, which SEC-004 rates the
larger risk once anonymous sign-in is enabled. Both are single,
well-known, pinned hosts - not a wildcard and not a general CDN - and
`connect-src` is deliberately NOT widened, so neither host can be used
to exfiltrate a stolen token.

## `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />`

Pinch-zoom is deliberately NOT blocked: user-scalable=no fails WCAG 1.4.4
and modern iOS ignores it anyway. Accidental double-tap zoom is suppressed
in app.js instead, which leaves intentional zoom working.

## `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />`

BL-01 (club Q-77): no interactive-widget=resizes-content. It made the
keyboard shrink the layout viewport, and on an installed iPhone the layout
viewport could stay short after the keyboard or a resume. viewport-fit=cover
with black-translucent: the page runs under the status bar and the home
indicator, and env(safe-area-inset-*) pads what must stay clear (BL-129).

## `<button id="updateBanner" data-action="reload-app" role="status" aria-live="polite" style="display:none; posit`

Bigger and more explicit on purpose: an in-place reload doesn't always
fully swap the service worker on an installed/standalone PWA (iOS in
particular), so the copy tells the user the reliable fix — close and
reopen the app — rather than implying a tap alone is enough. Tapping
still fires the same SKIP_WAITING handshake as a bonus shortcut.

## `<div id="loading" role="status" aria-live="polite" style="min-height:100svh; display:flex; flex-direction:colu`

The two "add to home screen" banners used to live here, as their own
position:fixed;bottom:0 elements. They are children of #bottomNavWrap
now, docked just above .bottom-bar - see the UX-audit comment on
.install-dock in the stylesheet for why.

## `<div id="loading" role="status" aria-live="polite" style="min-height:100svh; display:flex; flex-direction:colu`

svh, not dvh: reported live as a jump specifically "getting in the
app" - this loading screen is exactly what's on screen during that
moment, and dvh recomputes as the mobile browser's chrome animates,
which is common right as a page first loads/navigates. Same fix,
same reasoning as the .scene-sheet/body dvh fix earlier - this
instance was missed then because it isn't a scene page.

## `<nav id="sideRail" class="side-rail" aria-label="ניווט ראשי"></nav>`

BL-127: the desktop side rail (from 1024px): the three tabs and Me. app.js renderSideRail()
 fills it; below 1024px it is not displayed and the bottom tab bar is the navigation.

## `<header class="header" aria-label="כותרת האפליקציה">`

BL-101 (S4): no hamburger, no logo row, no medals button. The avatar opens Me on every
 tab; it sits at the inline end of the screen's title row. The "what's new" sparkle shows
 only while there are unseen notes (app.js).

## `<button id="notificationsBellBtn" data-action="open-notifications" aria-label="עדכוני גרסה" class="icon-chip i`

Usability pass: this used to be a second bell icon, one tap away
     from the Community tab's own bell (renderNotificationBell(),
     cloud.js) which opens real member notifications - two bells with
     two different meanings (this one is "what's new" / release notes,
     see openNotifications()/RELEASE_NOTES above) read as one broken
     control. A sparkle reads as "what's new" on its own; the bell
     shape is now unambiguously the Community one.

## `<div class="modal-overlay" id="navMenuOverlay" data-action="close-nav-menu" role="dialog" aria-modal="true" ar`

The route list (BL-101). This was the hamburger's full-page menu; S4 has no hamburger and no
control opens it any more. renderNavMenuList() (app.js) still writes one button per route
into #navMenuList with the old ids (tabAddBtn, tabHistoryBtn, tabCalendarBtn, tabWodBtn,
tabMeBtn), so scripts, deep links and tests that name a route by id keep reaching it. What
the menu held for members now lives in Me's foot (what's new, Settings, support, version,
credit) and in the יומן segments.

## `<div class="modal-overlay" id="settingsOverlay" data-action="close-settings" role="dialog" aria-modal="true" a`

Settings screen, reachable from the nav menu's settings row. Same
full-page pattern as navMenuOverlay above; content comes from
renderSettingsBody() (app.js) - a straight regroup of what used to be
renderFooter()'s markup (same elements, same data-actions, same ids)
into labeled sections instead of one long stack of links.

## `<div id="installBanner" class="install-dock" role="status" style="display:none;">`

Custom "add to home screen" banner. Chrome/Android defer their native
 install prompt to us via beforeinstallprompt (see app.js); iOS Safari
 never fires that event, so this banner just never shows there.
 Distinguished from #updateBanner by the brand stripe instead of the
 solid energy color, and steps aside if an update banner is showing
 (see showUpdateBanner in app.js).

 Same id and the same two data-action hooks on the same two buttons -
 showInstallBanner()/dismissInstallBanner()/installApp() (app.js) and
 the beforeinstallprompt/appinstalled listeners are untouched; they
 only ever read/write banner.style.display, and "block" still means
 shown here exactly as before. What changed is WHERE this lives: an
 ordinary in-flow child of #bottomNavWrap rather than a position:fixed
 element of its own. See .install-dock in the stylesheet.

## `<div id="iosInstallBanner" class="install-dock" role="status" style="display:none;">`

iOS Safari never fires beforeinstallprompt, so #installBanner above
 never appears there — this is a separate banner (own show/dismiss,
 see maybeShowIOSInstallBanner()/dismissIOSInstallBanner() in app.js)
 with instructions instead of a native install button, since there is
 no deferred prompt to trigger on iOS. Same .install-dock treatment,
 for the same reason.

## `<div style="font-weight:600; font-size:13px; color:var(--color-text-muted); margin-bottom:12px;">גם התראות עוב`

ONE LINE, and only here. This banner is the app's only install hint
     on iOS, and maybeShowIOSInstallBanner() (app.js) already shows it
     exclusively on an iOS device that is NOT running standalone - which
     is exactly and only the population this sentence is true for, so it
     needs no gate of its own and must not be copied onto the
     Chrome/Android banner, where it would be false.

     It is here because iOS withholds the Push API outside an installed
     app entirely. Without this line the sequence a member meets is: no
     notifications ever arrive, they go looking, and the settings panel
     tells them (notifPushUnsupportedReason) what this banner could have
     told them before they went looking. Data eviction is still the
     banner's headline argument; notifications are the second one, and a
     second one is all this is - no new control, no new dismissal, no
     new state.

     Both colour and spacing come from tokens already on the two lines
     above, so it themes itself in light and dark with no new rule in
     either of the two dark blocks.

## `<div id="appToastDock"></div>`

The save/undo toast is painted in here by render() (app.js), not into
 #content, so that it is positioned against this wrapper rather than
 against the viewport. See #appToastDock in the stylesheet for the
 measured reason. Empty - and therefore zero-height - whenever there
 is no pending toast.

## `<svg style="position:absolute; width:0; height:0; overflow:hidden;" aria-hidden="true">`

Icon sprite: the S4 mark.

## `<symbol id="boxlogMark" viewBox="0 0 64 64"><rect class="bl-mark__tile" x="4" y="4" width="56" height="56" rx=`

The S4 mark (BL-100): a cobalt tile with a soft band, as in brand/s4/proto.html's wordmark.
   The same drawing as assets/app-icon.svg.

## `<div class="modal-overlay scene-page--community" id="notificationsOverlay" data-action="close-notifications" r`

BL-106: the medals are the יומן segment (the "medals" route), not a sheet.

## `<div class="modal-overlay" id="supportOverlay" data-action="close-support" role="dialog" aria-modal="true" ari`

Support and bug reporting (2026-09-15). Same shell as the notifications
overlay above - modal-overlay > modal-sheet > modal-head + modal-list,
backdrop click and close button both data-action="close-support" - so it
inherits the Escape/Tab-trap wiring from registerAppDialog() and the
history-anchor back-button handling every other app.js dialog already
gets, rather than inventing a fourth dialog shape. Body is rendered into
#supportBody by renderSupportContent() so the diagnostics block is
regenerated fresh on every open (a report composed from a stale snapshot
is worse than no diagnostics).

## `<div class="modal-overlay moment-overlay" id="momentOverlay" role="dialog" aria-modal="true" aria-labelledby="`

The post-workout moment (app.js, "The post-workout moment"): the PR first, then
today against last time, then the week's ring, then one share action. Drawn
into #momentBody and #momentActions; src/progress.js computes what it shows.

## `<div class="modal-overlay" id="welcomeOverlay" role="dialog" aria-modal="true" aria-labelledby="welcomeTitle">`

First run (BL-106, S4): the mark, a plain welcome, the name, and an optional start date.

## `<p class="welcome-label welcome-label--sub" id="welcomeEmojiLabel">ואימוג׳י שמייצג אתכם</p>`

BL-107b (S4 first run, proto "onboard 0"): the emoji that stands for the member, on this device;
     the avatar shows it until a circles profile has its own.

## `<script defer src="./src/shared/safe-helpers.js"></script>`

COMM-368. The shared low-level safety helpers (esc/cssSel/bag/clean*/uid)
are the one thing EVERYTHING below depends on, so they load first:
src/constants.js binds them as bare identifiers for app.js, and cloud.js
reads window.BoxLogSafe.esc directly (COMM-367). See src/shared/README.md.

## `<script defer src="./src/shared/safe-helpers.js"></script>`

Launch-readiness audit, PERF-1. `defer` on every one of these, and on
none of them before: 1.35 MB of JS (cloud.js alone is 868 KB) sat as
parser-blocking <script> tags. They are at the end of <body>, so first
paint of the markup was never blocked, but each one still stalled the
parser while it downloaded on a slow connection. Deferred, they
download in parallel and execute in document order after parsing -
which preserves the load order every one of them depends on
(safe-helpers -> supabase -> config -> platform -> cloud -> app).
theme-init.js stays synchronous in <head> on purpose: it exists to set
the theme before first paint, and deferring it would reintroduce the
flash of wrong theme it was written to prevent.

NOT lazy-loaded on first Community-tab open, which the audit floated as
the bigger win: cloud.js is not Community-only. maybeAutoStartBackup()
fires on the member's first LOCAL write with no Community involvement
at all, and the `online` handler drains the private-records outbox.
Deferring cloud.js until the Community tab opened would silently break
cloud backup for every member who never opens it - a real regression
traded for a load-time win. See docs/audit/PERFORMANCE_AUDIT.md.

## `<script defer src="./src/eventbus.js"></script>`

Shared platform modules (COMM-012 to COMM-015). Loaded before
cloud.js and app.js because both reach them through window, so
they have to exist by the time either one runs.

## `<script defer src="./src/dormancy.js"></script>`

The community write queue. Must load before cloud.js, which registers
its handlers at module load so a queue drained on the first `online`
event already knows how to send what it is holding.

## `<script defer src="./src/community/circles-core.js"></script>`

Circles. circles-core.js first: it is pure (no session, no DOM) and the
files after it read window.CirclesCore the moment they are evaluated.

## `<script defer src="./src/community/sharing-core.js"></script>`

The pure half of the sharing pipeline (what reaches a card, when an offer is due). After circles-core.js, which its week helpers read.

## `<script defer src="./src/community/share-prompt.js"></script>`

The share prompt after real training, and the one coordinator the
workout, PR and achievement prompts all pass through. After posts.js
and achievements.js by convention only - it calls into both, but only
from inside function bodies, which run long after every script has.

## `<script defer src="./src/community/circles.js"></script>`

The circles layer: data and actions, the screens (Home, Circle, Me), then
the sheets and the click vocabulary. After posts.js and share-prompt.js,
which they call into from function bodies only.

## `<script defer src="./src/community/sharing.js"></script>`

Share cards in the PR prompt and the week view, the in-app browser screen, the install steps.

## `<script defer src="./app.js"></script>`

Desktop layout detection and the staff gate. After cloud.js, whose
window.communityIsStaff() is half the answer, and before app.js,
which calls applyDesktopLayout() on every render and starts the
watch once at boot. Both calls are typeof-guarded either way.
