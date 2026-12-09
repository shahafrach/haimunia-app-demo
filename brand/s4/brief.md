# BOX-LOG redesign brief (round 3), 2026-12-09

## What BOX-LOG is
Free Hebrew RTL PWA (box-log.pages.dev) for logging workouts (strength sets, CrossFit-style WODs, runs) and sharing them in small private circles: a couple, or 2-4 friends. No marketing, no public sign-up. Works offline. The owner uses it himself first.

## Every feature that must have a home in the new structure
- Log a workout fast: exercise, weight, reps, sets; WOD result (time or rounds); run (distance, time); date; notes. Quick repeat of the last set. Rest day as a real choice.
- History of my workouts, a calendar of training days, edit and delete.
- Personal records per lift (estimated 1RM, % improvement), a per-lift page with its history.
- Weekly target per circle (e.g. 3 workouts a week), weeks met.
- WOD library and a WOD builder.
- Medals / achievements (quiet, no points or streaks).
- Circles: feed of the members' workouts and PRs, three reactions, "trained together" tag, the week side by side, a monthly benchmark challenge, members list, invite by short code and QR, join by code, create a circle, leave a circle, circle settings. A user can be in several circles.
- Share a workout card to WhatsApp, optionally with a personal line.
- Me: name and emoji, Face ID, recovery code, backup and restore file, notifications settings, theme, text size, app version and update check, privacy, delete account, credit line "© Shahaf Rachmany, all rights reserved".
- First run: name, Face ID, previous workouts (backup file or transfer code), create or join a circle.

## Today (what the owner rejects)
Read: /home/claude/redesign/ironledger-home.png and ironledger-log.png (the current "Iron Ledger" direction), /home/claude/redesign/old-tabs.png (the earlier look). Current structure: tab bar בית / מעגל / רישום (center +) / התקדמות, plus a hamburger menu with calendar, WOD library, Me and settings, and a medals button in the header.
The owner's verdict on Iron Ledger: too dark and heavy, too busy (too many things on a screen), the fonts and headlines (condensed Karantina display) are wrong. He wants to change BOTH the design and the structure: the tabs and navigation, what is on Home, the logging flow, and where and how the circle appears. Earlier he asked for: depth, life, fun, pleasure; "for strong people, fun but not cheerful or childish"; harmony, everything connected and linked, everything polished. His Home app (a household PWA) is his reference for "alive": a time-of-day greeting, one "next in line" card, an activity feed of the people you share with, warm layered surfaces.

## Hard rules
- Hebrew first, RTL, plural or gender-neutral wording.
- No points, streaks, leaderboards, rankings, per-person comparisons or guilt. Rest days are good. Missing a week never loses progress.
- Light theme is the hero this time; dark is a real theme too. Calm, airy, generous space, few things per screen: one main thing per screen, one primary action.
- Readable type: OFL Hebrew fonts only, self-hostable from npm @fontsource (internet is blocked except npm and GitHub), embedded as base64. No condensed display faces for body or headlines.
- WCAG 2.2 AA in light and dark (compute and show the ratios), 44px targets, reduced-motion fallbacks, text 200% must work.
- Original work, no imitation of any brand. No photos of people. Photos optional (the app's own: /home/claude/rebrand/f/*.webp, equipment only).
- Name stays BOX-LOG.

## Deliverables (your folder only, no git, no background processes, no polling loops)
1. ia.md: the information architecture in Hebrew and English: the tabs (3 to 4 at most) and what each holds, where EVERY feature above lives (a table: feature, where, how many taps from opening the app), the logging flow step by step with tap counts, and why this structure beats today's.
2. proto.html: a live, clickable, self-contained prototype of the WHOLE app in a 390x844 phone frame, dir=rtl lang=he: every tab works, logging a set end to end, the circle, Me, a PR moment, light/dark toggle.
3. Screenshots with Playwright (Chrome at /usr/bin/google-chrome; the Playwright browser download is blocked: chromium.launch({ executablePath: "/usr/bin/google-chrome" }); Playwright at /home/claude/haimunia-app-demo/scripts/browser-check/node_modules): tabs.png (each tab's main screen side by side, light, 390 wide), dark.png (same in dark), flow.png (the logging flow, frame by frame). Look at every screenshot and fix what is weak before finishing.
Final message: at most 10 lines in English: the structure in one line, tabs, Home in one line, logging tap count, fonts, colors, the strongest idea, file paths.
