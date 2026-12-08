# Photos

Status (2026-12-08, BL-91): the Iron Ledger treated photos replace the scene photos.
Four photos, each in a dark and a light treatment, in `assets/photos/`. The last scene
photo (`assets/scenes/welcome.webp`; BL-70 removed the other five) is gone, and so are the
scene tokens (`--scene-photo`, `--scene-art`, `--scene-scrim`, `--color-scene`) and the welcome rule.

## The rule

A photo is the floor under the top of a screen, never a banner and never under a card
(brand/iron-ledger/board.html on coord-boxlog, "photo rules").

- Tight crops only: iron, chalk, grip, hands on a bar, rubber floor. Never a face, never a wide shot.
- Text on a photo is `--color-on-photo` only: chalk in dark, ink in light. Never the accent, never a muted gray.
- The photo fades hard into the page (`.photo-floor::after`).
- The share card is always dark: `--photo-share` is the dark plate photo in both themes (used from BL-96).

## Where each photo is used

| Token | Files | Used on |
|-------|-------|---------|
| `--photo-floor` | `floor-dark.webp`, `floor-light.webp` | Home, under the greeting and the bar (`.home-intro.photo-floor`) |
| `--photo-grip` | `grip-dark.webp`, `grip-light.webp` | the welcome sheet (`.photo-floor--grip`); the log screen from BL-94 |
| `--photo-plate` | `plate-dark.webp`, `plate-light.webp` | the PR moment from BL-94 |
| `--photo-pair` | `pair-dark.webp`, `pair-light.webp` | the partner moment and the circle header from BL-94 and BL-95 |
| `--photo-share` | `plate-dark.webp` | the WhatsApp share card from BL-96 |

The tokens are in `tokens.css`. `light-dark()` takes colors, not images, so the pair is
picked by the same three conditions that set `color-scheme`: the system's dark, a forced
dark, and the light default. That OS-dark block holds photo urls only
(`test/design-tokens-guard.test.mjs` enforces it).

## Treatment

Made from the app's own licensed photos (the table below) by the studio's script,
brand/iron-ledger/source/photos.py, with three changes for the app:

1. Width: up to 860 px (2x at 430 px), where the crop is that wide. floor is 860, pair 760, plate 640, grip 520 (its crop is 520 px wide in the source; it is not upscaled).
2. Lossy WebP, quality 82, so each file is 13 to 54 KB (lossless at 860 px was 100 to 180 KB). All eight are about 256 KB.
3. A contrast margin per file: lossy encoding moves single pixels, so each file was clamped with a tighter target (chalk at 4.8:1 to 5.8:1 before encoding) and the brightest treatment that still measures 4.6:1 or more after encoding was kept.

The steps: tight crop, a contrast curve (3% blacks crushed, 1% whites clipped, an S curve),
the dark tritone `#040404 → #24201D → #5A4A40 → #A8461E` or the light duotone
`#8A857E → #C4BFB6 → #F3F0EA`, Gaussian grain at 0.34 baked in, 28 colors with dither, then
the luminance clamp (dark: a ceiling for chalk, light: a floor for ink).

## Measured (scripts/browser-check/photos-contrast.mjs, Chromium decodes the files)

Text color against the worst pixel of each file, after encoding:

| File | Size | Worst pixel |
|------|------|-------------|
| floor-dark.webp | 860x443 | 4.79:1 (chalk) |
| floor-light.webp | 860x443 | 4.61:1 (ink) |
| grip-dark.webp | 520x650 | 4.65:1 (chalk) |
| grip-light.webp | 520x650 | 4.74:1 (ink) |
| plate-dark.webp | 640x380 | 4.81:1 (chalk) |
| plate-light.webp | 640x380 | 4.67:1 (ink) |
| pair-dark.webp | 760x520 | 5.02:1 (chalk) |
| pair-light.webp | 760x520 | 4.67:1 (ink) |

Where the photo fades into the page, the mix stays on the safe side: in dark the page is
darker than the photo's ceiling in every channel, in light it is lighter than the photo's floor.

Known gap, from the brand README: plates drawn over the brightest photo pixel fall below
3:1. The words next to the bar carry the same information. BL-99 closes or accepts it in writing.

## Source licenses

All free Unsplash photos (Unsplash License: free use, including commercial, no attribution
required; not resold unaltered, no implied endorsement). Attribution is still recorded.

| Treated photo | Source file (retired) | Source URL | License | Downloaded |
|---------------|-----------------------|------------|---------|------------|
| floor, plate | `assets/scenes/log.webp` | https://images.unsplash.com/photo-1517963879433-6ad2b056d712 | Unsplash License | 2026-10-29 |
| grip | `assets/scenes/circle.webp` | https://images.unsplash.com/photo-1583454110551-21f2fa2afe61 | Unsplash License | 2026-10-29 |
| pair | `assets/scenes/calendar.webp` | https://images.unsplash.com/photo-1584735935682-2f2b69dff9d2 | Unsplash License | 2026-10-29 |

Authors were not recorded (the unsplash.com page lookup was blocked in 2026-10). Checked by
eye: no faces, no gym name or logo. The other scene photos (home, progress, welcome) are not
used any more.
