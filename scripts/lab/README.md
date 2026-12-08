# The lab (Q-71)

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

Every screen: axe-core WCAG 2.2 AA (0 violations), no sideways scroll, every control at least 44x44 px, no
console errors, no unexpected LayoutProbe/HandoffProbe report, and nothing leaving the machine.

## Run it yourself

Needs Docker, the Supabase CLI and the two app checkouts next to this repository (`../haimunia-club`,
`../haimunia-app`, or `LAB_CLUB_DIR` / `LAB_OLD_DIR`). Then, as `lab.yml` does: start the stack with the lab's
config additions (passkeys on for `http://localhost:4173`), serve the Edge Functions, export `LAB_ANON_KEY`,
`LAB_API_URL`, `LAB_DB_URL` (and `LAB_PASSKEYS=on`), and:

```sh
cd scripts/lab && npm ci && npx playwright install webkit chromium
node run.mjs chromium      # or webkit; add persona letters to run some: node run.mjs chromium AH
node lighthouse.mjs
node merge.mjs             # artifacts/report.html
```

Known limits, said in the report too: CAPTCHA is off (no Turnstile secret locally); WebKit's passkey is mocked
(Playwright has no virtual authenticator there), so D's Face ID sign-in runs in Chromium only; "installed" is
emulated (navigator.standalone and matchMedia), not a real Home Screen app, so CSS `display-mode: standalone`
rules do not apply; and the iOS cookie copy at install is modelled by copying the cookie into a fresh context.

## When the lab stops running (BL-41)

`.github/workflows/lab-stale.yml` runs `stale.mjs` hourly: if lab.yml's newest completed run on main (success or
failure; cancelled and skipped do not count) finished more than 26 hours ago, it posts to `ALERT_WEBHOOK_URL`. Could
not check alerts too. No webhook, or one that refuses, makes the run red. `test/lab-stale.test.mjs` runs the script
against a fixture (`test/fixtures/lab-runs.json`) and a local webhook, and checks the alert arrives.
