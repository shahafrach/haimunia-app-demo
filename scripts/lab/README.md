# The lab (Q-71, BOX-LOG since BL-40)

Every persona, in WebKit (iPhone 15) and Chromium (Pixel 7), at text 100% and 200%, light and dark, against a
throwaway local Supabase stack. Production is never touched. `.github/workflows/lab.yml` runs it nightly, on
demand, and when the lab changes; the `lab-report` artifact holds `report.html` (failures first, every screen's
screenshot) and the job summary has the counts.

| Persona | What it does |
|---|---|
| A | New member: club link in the browser, cookie handoff to the installed app, name, Face ID, first set, shared with a personal line |
| B | Old app: a log, a transfer code; the club app takes it; the history matches |
| C | No passkey support, 200% only: the recovery card at once, a set logged |
| D | New phone: Face ID sign-in with a synced passkey (Chromium), then the recovery card alone |
| E | Coach: sign in, new join link + QR, an announcement, delete a post (confirm), the members |
| F | Offline: log, reload offline, the data is kept |
| G | Update: a new SW version, the banner, the new version runs |
| H | Two tabs: delete in one, edit in the other, no resurrection |
| I | Abuse: wrong codes until rate-limited, an expired code, another circle's posts through RLS |

## BOX-LOG (BL-40)

This repository at main, served at `http://localhost:4175` beside the club app (`lib/server.mjs` rewrites
`cloud-config.js` in memory: the local stack, CAPTCHA off). `personas-boxlog.mjs`, members and circles made through
the real RPCs (`lib/boxlog.mjs`):

| Persona | What it does |
|---|---|
| K | Solo, no circle: the name sheet, Home, a set, the Circle tab offers sign-in, Progress; nothing of the log sent |
| L | Couple: two owners, the week side by side, a set of 87.5 kg shared without the weight (Avi's feed holds no 87.5) |
| M | Friends: owner and member, together mode, the owner's post in the member's feed, "no ranking", the members |
| N | New phone, Face ID sign-in (BL-11): a password sign-in, Face ID on in Me, then a second phone signs in with the moved passkey. Chromium real (virtual authenticator); WebKit enrolment mocked, its sign-in SKIP; SKIP everywhere if the stack runs without passkeys |
| O | Older user, text 200% only: sign in, a set, Home, Progress, Me |
| P | Offline: a set offline, the "אין חיבור" pill and no failure text, reopened offline (Chromium; Playwright's WebKit cannot navigate offline), both kept; back online, the pill goes |
| Q | Version update: a new SW version, the banner, the new version's cache |
| R | Two tabs: delete in one, edit in the other, no resurrection |
| S | Another circle's data must fail: posts, members, circle, profile, private records, circle_feed, circle_week |

Every BOX-LOG screen also checks the tab bar's bottom against the viewport's bottom after a resize (100px short and
back), a keyboard close (300px short and back, focusout) and a resume (visibilitychange, pageshow). Sideways scroll is
checked at the device's width and at 320, 375 and 390 px. Every BOX-LOG run
checks that no request carried body weight.

**OPEN and SKIP.** A BOX-LOG run whose every failure is a screen check owned by an open queue row
(`open-rows.mjs`; empty since BL-21 merged: axe, 44 px and sideways scroll are FAIL now, as BL-01's tab bar line is) is **OPEN**: red in every count and named with
the row, but not the workflow's failure, so the nightly alert stays about regressions. **Delete a row's line in
`open-rows.mjs` when the row merges.** A persona that needs an unmerged row is **SKIP** with the row's ID. Any other
failure is FAIL.

## Every screen

axe-core WCAG 2.2 AA (0 violations), no sideways scroll, every control at least 44x44 px, no
console errors, no unexpected LayoutProbe/HandoffProbe report, and nothing leaving the machine.

## Run it yourself

Needs Docker, the Supabase CLI and the two app checkouts next to this repository (`../haimunia-club`,
`../haimunia-app`, or `LAB_CLUB_DIR` / `LAB_OLD_DIR`). Then, as `lab.yml` does: start the stack with the lab's
config additions (passkeys on for `http://localhost:4173`), serve the Edge Functions, export `LAB_ANON_KEY`,
`LAB_API_URL`, `LAB_DB_URL` (and `LAB_PASSKEYS=on`), and:

```sh
cd scripts/lab && npm ci && npx playwright install webkit chromium
node run.mjs chromium      # or webkit; add persona letters to run some: node run.mjs chromium AH
node run.mjs chromium boxlog   # BOX-LOG only (needs no club checkout); "club", letters and commas: boxlog,A
node lighthouse.mjs
node merge.mjs             # artifacts/report.html
```

Where Playwright's browser download is blocked, `LAB_CHROMIUM_PATH=/usr/bin/google-chrome` launches an installed
Chrome; WebKit then runs only on GitHub Actions. `LAB_COMBO=100-light` runs one text size and theme (a working
session's shortcut; lab.yml never sets it).

Known limits, said in the report too: CAPTCHA is off (no Turnstile secret locally); WebKit's passkey is mocked
(Playwright has no virtual authenticator there), so D's Face ID sign-in runs in Chromium only; "installed" is
emulated (navigator.standalone and matchMedia), not a real Home Screen app, so CSS `display-mode: standalone`
rules do not apply; and the iOS cookie copy at install is modelled by copying the cookie into a fresh context.

## When the lab stops running (BL-41)

`.github/workflows/lab-stale.yml` runs `stale.mjs` hourly: if lab.yml's newest completed run on main (success or
failure; cancelled and skipped do not count) finished more than 26 hours ago, it posts to `ALERT_WEBHOOK_URL`. Could
not check alerts too. No webhook, or one that refuses, makes the run red. `test/lab-stale.test.mjs` runs the script
against a fixture (`test/fixtures/lab-runs.json`) and a local webhook, and checks the alert arrives.
