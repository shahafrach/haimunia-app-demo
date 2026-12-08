# BOX-LOG brand: Iron Ledger (approved by Shahaf 2026-12-08)

Studio F's rebrand, the one approved after six studios. Tagline: "הברזל זוכר."
This folder is the source material. The app gets it through the BL-90 to BL-99 rows in QUEUE.md.

- proto.html: the live prototype (Home, log, PR, partner moment, couple circle, light/dark). Open it on a phone.
- board.html: the brand board (idea, logo, icon, tokens with measured contrast, photo rules, type, illustrations, share card, motion, voice).
- icon-1024.svg: app icon.
- photos/: the treated photos (tritone for dark, concrete duotone for light, grain baked in), made by source/photos.py from the app's own licensed scene photos (docs/design/photos.md).
- source/tokens.css: the studio's tokens. Written per theme; the app's rule is ONE token block with light-dark() (CLAUDE.md), so BL-90 converts them, it does not copy them.
- source/art.js: the SVG drawings (bar, plates, whiteboard, reactions, rest).
- source/contrast.json: every pair measured, including text on the worst photo pixel.
- screens/: the studio's screenshots, for comparison with what the app renders.

Fonts (all OFL, from @fontsource): Karantina 700 (numbers, headlines), IBM Plex Sans Hebrew 400-700 (text, tabular figures), Gveret Levin (whiteboard and hand-lettered lines only).
Known gap: plates over the brightest photo pixel fall below 3:1; the "2/3" text carries the same information. BL-99 must close or accept it in writing.
