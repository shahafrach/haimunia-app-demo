# BOX-LOG S5 · three design directions

Owner's ask: a livelier, better look, inspired by the range of styles in Home, with drawings of barbells, pull-up bars and the like.
Scope: look only. The S4 information architecture stays (היום / יומן / מעגלים, Me from the avatar, the done screen). No app code changed.

## Files
- `ill/*.svg`: eight original illustrations (barbell, pull-up rig, kettlebell, dumbbell, plyo box, rings, climbing rope, rower). One style: 2.5px ink outline, rounded joins, flat fills, one accent part, a soft ground shadow. No colors in the files: classes only (`i-f`, `i-d`, `i-s`, `i-a`, ...). `ill.css` maps them to `--ill-*` handles built from the app tokens, so they follow light, dark and the accent. 513 to 1,160 bytes each, 6,110 bytes for all eight (1,375 gzip).
- `a.html`, `b.html`, `c.html`: one prototype per direction. Each holds five screens: היום, the done/PR screen, יומן, מעגלים, and מעגלים with no circle (the empty state). Add `#dark` to the URL for the dark theme. At 1000px and wider each screen turns into the desktop layout (rail plus two columns).
- `ill.html`: the illustration sheet in light and dark.
- `build.mjs`: builds the four HTML files from one set of screens (`node brand/s5/build.mjs`). `base.css` is prototype scaffolding standing in for app.css. `proto.js` only reads the hash and toggles `aria-pressed`.
- Screenshots: `/home/claude/redesign/s5/collage-a.png`, `collage-b.png`, `collage-c.png` (row 1 light 390, row 2 dark 390, row 3 desktop 1440), `raw/ill.png`.

## A · Living sky (Home-like)
- The top of every tab is a sky that follows the clock, as in Home: morning, noon, evening, night (`data-phase`). The prototype shows a different phase on each tab so all four are visible. In the app one phase, from the clock, would apply to every tab.
- Each tab has its own equipment on the horizon: היום a barbell, יומן a kettlebell and a dumbbell, מעגלים the pull-up rig, no circle the rings. The sun or moon floats slowly.
- Cards are Home-style warm layers: bigger radius (22), deeper shadow, a tint per kind (sun, sage, sky) on the exercise chips with a faint equipment watermark, a tinted "next" card with the rope, a tinted recap card with the rower.
- The done screen is the evening sky, full screen, with the plates dropping onto the bar.
- The tab bar floats as a glass pill, as in Home.
- Change from today: header and card styling only. Same components, same order, except the week card moves under the log card on היום (the sky already states the week).

## B · Gym poster
- A solid ink poster block heads every tab: a two-line 52px Rubik 800 headline, the second line in a new hot accent (chalk orange), one giant number (2/3, 9, 3), an oversized piece of equipment breaking out of the block, and hazard tape on its lower edge.
- Cards look like printed stock: flat, 2px ink edge, no shadow, small radii. The primary action and the record are orange with ink text. Cobalt stays for links.
- The done screen is the whole poster: 119.6 at 72px, the barbell slamming in, tape on both edges.
- The tab bar is an ink strip with the current tab as an orange pill.
- Change from today: a second accent color, much heavier type, dark blocks on every tab even in the light theme.

## C · Calm with spot illustrations
- Today's S4 look, unchanged in color, type and layout.
- Adds spot illustrations on a soft cobalt disc where the screen is empty or proud: the empty "today" row (box), "next" (rope), the monthly recap (rower), the no-circle state (rings), and the PR moment (barbell, plates load in, then a dashed chalk ring).
- Change from today: the illustrations and two small keyframe animations. Nothing else.

## Size cost (first load, bytes on disk)
BL-32 (`test/budget.json`): first-load limits never rise, and the total (2,075,461) rises only with an owner-approved `totalHistory` entry.

| | CSS added | SVG added | Raw total | Gzip |
|---|---|---|---|---|
| A | 9,774 (a.css) + 1,882 (ill.css) | 5,551 (seven used) | 17,207 | about 4,600 |
| B | 8,699 (b.css) + 1,882 | 3,386 (four used) | 13,967 | about 3,800 |
| C | 2,920 (c.css) + 1,882 | 3,784 (five spots) | 8,586 | about 2,500 |

The CSS numbers are upper bounds: part of each direction file restates rules app.css already has. Either way the total needs one owner-approved budget entry. To keep first load flat, the SVGs can move to a lazy `src/illustrations.js` (well under the 56,694 `largestLazy` limit), so only the CSS lands on first load. No fonts, no images, no new requests.

## Performance
- Every illustration is inline SVG: no requests, no decoding, crisp at any size, theme changes need no second asset.
- Motion is transform and opacity only (translate, rotate, scale), so it stays off the main thread: the A orb float, card rise, plate drop, B slam, C chalk ring.
- A uses one `backdrop-filter` on the tab bar (Home does the same). B and C add none.

## Accessibility (measured)
Measured in system Chrome (`/home/claude/redesign/s5tools/shoot.mjs`), served with the app's real CSP header from `_headers`:
- Text contrast: every text node against its background, and against every stop of a gradient background. Lowest ratio: A 4.69 light, 5.75 dark. B 5.60 light, 5.57 dark. C 5.98 light, 5.75 dark. No pair under AA (4.5:1, or 3:1 for large text), across 139 to 180 pairs per page.
- Targets: no button or link under 44x44 on any screen, phone or desktop.
- CSP: zero violations on all four pages. No inline style or script, logical properties only. The one console line on the first page loaded was Chrome's favicon request, which returns 404 on the test server.
- Reduced motion: `prefers-reduced-motion: reduce` leaves 0 running animations on every page (tokens.css zeroes the motion tokens, base.css stops keyframes).
- Illustrations are decorative (`aria-hidden`). Every fact they decorate is also in text. A record always has the word שיא, never color alone.
- Not measured: UI-part contrast (3:1) for borders and icons. 200% text was not tested on these static pages. The app's own suites cover both once a direction ships.

## Recommendation: A, with C's PR moment
A answers the request most directly. It is the Home vocabulary (time-of-day sky, tinted layered cards, floating bar) carried into a gym app, with the equipment drawings in the most visible place on every tab. It stays light-first and calm, as the S4 brief asks.
B is the most energetic, but its dark blocks and heavy display type repeat what the owner rejected in Iron Ledger ("too dark and heavy").
C is the safest and cheapest, but it changes too little to read as "livelier".
Take A, and reuse C's spot-on-disc treatment for the empty states that sit below the sky.
Rollout as one branch: tokens (sky phases into tokens.css), the illustration module, the sky header, then cards. Update the contrast test to cover the sky pairs.
