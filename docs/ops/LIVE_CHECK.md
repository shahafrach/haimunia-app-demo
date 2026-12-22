# The daily live check (BL-142)

Every morning at 03:37 UTC, `.github/workflows/live-check.yml` drives a real Chromium against the live site,
https://box-log.pages.dev, and its Supabase project. A failure opens one GitHub issue, **"Live check failed"**,
or adds a comment to it. GitHub notifies the owner. The next green run closes it.

## What it checks

| Step | What |
|---|---|
| boot | The site opens, the first-run sheet passes, the service worker becomes active. |
| version | The page's `APP_VERSION` and `sw.js`'s `SW_VERSION` equal `APP_VERSION` on `main`. A failed Cloudflare deploy shows here. |
| account | The live-check Edge Function creates a test member. The browser starts signed in with that member's session. After a reload, the account and its profile load. |
| set | A set is logged through the screens (Back Squat 60 x 5). The backup question is answered yes. The server holds the set. |
| wod | A timed benchmark WOD is saved through the app's own save function (`saveWod`). The server holds it. |
| setting | The workout reminder days are saved through `saveReminder`. The server holds them. |
| second-device | A second browser gets its own session for the same member. The set, the WOD and the setting arrive. |
| share-card | The PR card renders to a 1080 x 1350 PNG with content. The image is in the run's artifact. |
| offline | With the network off, a reload is served by the service worker. The log is still there and the version is the same. |
| face-id-on | Face ID (a passkey) is turned on in Me, with Chromium's virtual authenticator, against the real relying party. |
| face-id-sign-in | A third browser holds that passkey and tries to sign in with Face ID. See "What it cannot check". |
| delete | The member deletes itself through `delete_my_account`, the same path a member uses. Then `live_check_leftovers` must return `{}`. That means no row in `public`, `auth` or `storage` still names the member: profile, records, circle rows, sessions, passkeys and the auth user. |

## The CAPTCHA, and why it is not bypassed

Turnstile guards sign-up and every sign-in on production: password, anonymous and Face ID. Nothing in this check
weakens that, and nothing turns it off for anyone.

**What was chosen: (a), a narrow server path.** The Edge Function `live-check` accepts only one caller: the `live`
job of `live-check.yml` on `main`, proven by a GitHub Actions OIDC ID token (see "Who may call" below). Every
other caller gets 401. On the server it uses the service role to:

- create the test member. The auth user gets `app_metadata.live_check = true` and the reserved e-mail
  `zz_livecheck_<6 hex>@members.haimuniya.invalid`, and the profile gets the reserved handle.
- make sessions with admin `generateLink` plus `verifyOtp`. This route is not CAPTCHA-protected, and nothing is
  e-mailed (the address is `.invalid` and there is no SMTP).
- count the member's synced rows, delete the member, and sweep old test members.

Every per-member action refuses any member who lacks **both** marks. Only the service role can write
`app_metadata`, so no member can mark an account as a test account. The caller is checked before the body is read.
Calls are capped at 120 a minute, counted in the database (`live_check_hit`). At most 5 test members exist at once:
the place is taken under an advisory lock (`live_check_reserve`) before the user is made. No checkout keeps
credentials.

**Why not (b), a Turnstile test widget.** Cloudflare's test site keys only pass when the server checks them with
the matching test *secret*. Production's Supabase holds the real secret. A test widget on production would mean
swapping that secret, which switches the CAPTCHA off for everyone. A second hostname does not help either: one
Supabase project has one CAPTCHA secret. So (b) cannot be made safe here.

**Where the CAPTCHA routes are tested instead.** Sign-up and password sign-in through the CAPTCHA run in the e2e
suite (`scripts/e2e`). There the local stack runs with Cloudflare's always-pass test keys (BL-139). Face ID
sign-in with the CAPTCHA runs in lab persona N.

## Who may call (BL-152): GitHub OIDC, no secret

Nothing is shared and nothing is set by hand. The `live` job alone has `permissions: id-token: write`.
`scripts/live-check/lib/target.mjs` asks the runner for an ID token with the audience `box-log-live-check`
and sends it as `Authorization: Bearer`. GitHub's tokens live about five minutes, so the script asks again when
one has less than a minute left.

The function (`supabase/functions/_shared/githubOidc.mjs`, Web Crypto only) checks:

- the header: `alg` is exactly `RS256` (never `none` or `HS256`), a `kid`, no `crit`.
- the signature, against GitHub's keys at `https://token.actions.githubusercontent.com/.well-known/jwks`. The keys
  are cached. An unknown `kid` refetches them, at most once a minute. The set is refreshed every 6 hours.
- `iss` is `https://token.actions.githubusercontent.com`, `aud` is `box-log-live-check`.
- `exp`, `nbf` and `iat`, with 60 seconds of clock skew, and a lifetime of at most an hour.
- the pinned claims, each present and exactly equal (`LIVE_CHECK_PINNED_CLAIMS` in `_shared/liveCheck.mjs`):

| Claim | Value |
|---|---|
| `repository` | `shahafrach/haimunia-app-demo` |
| `repository_id` | `1346927480` |
| `repository_owner` | `shahafrach` |
| `repository_owner_id` | `105151935` |
| `ref` | `refs/heads/main` |
| `workflow_ref`, `job_workflow_ref` | `shahafrach/haimunia-app-demo/.github/workflows/live-check.yml@refs/heads/main` |
| `event_name` | `schedule` or `workflow_dispatch` |

Anything else gets 401 with no detail. So:

- A pull request run gets no token: the PR jobs have no `id-token: write`. A PR that adds it gets a token with
  `event_name` `pull_request` and a `refs/pull/...` ref, and is refused. A fork gets no token at all.
- A manual run from another branch carries that branch's `ref` and `workflow_ref`, and is refused.
- Another repository, or a deleted and recreated one of the same name (other ids), is refused.

GitHub gives the token-request variables to the whole job, not to single steps. So the job's `npm ci` runs with
`--ignore-scripts`, and a token, even if read, is good only for this audience and for minutes.

`LIVE_CHECK_TOKEN` (header `x-live-check-token`, constant-time) remains for the `pr-local` job's local stack only,
where the runner makes one for that job. Production holds no such secret, so that path admits nobody there.

## What it cannot check

- **Face ID sign-in on production.** The sign-in asks Turnstile for a token before the server gives a challenge.
  Turnstile does not give an automated browser a token, and the script does not try to get around that. When no
  token comes, the step is SKIP with that reason. When a token comes but the server refuses, the step is FAIL.
  Turning Face ID *on* needs no CAPTCHA, so that step is tested in full.
- **The password and sign-up screens on production**, for the same reason (covered in e2e, see above).
- **The test seam.** The member's session comes from the function, not from a password typed on this page. So the
  script calls `markFreshSignIn()` before it opens Face ID in Me, which is what a password sign-in would have
  done. Nothing else in the app is called around the screens, except `saveWod` and `saveReminder` named above.

## Test members stay invisible

The database enforces this (migration `202612200002_bl142_live_check.sql`, pgTAP `0174`), not only the script:

- `analytics_events`: a test member's row is dropped. The browser also blocks those requests.
- `profiles`: the handle prefix `zz_livecheck_` is reserved for test members. A member whose name maps to it gets
  23505, like a taken handle, so the profile form tries its next candidate and shows the usual message.
- `live_check_members`: the registry of test members. `live_check_leftovers` counts rows only for a uuid in it and
  refuses any other. A `delete` for a uuid that is not in auth returns `already_gone` and scans nothing.
- `circle_members`: a test member and a real member can never share a circle, in either direction. The test member
  joins no circle at all.

## Cleanup

1. The script deletes its member in a `finally` block, whatever failed.
2. The workflow deletes it again with `cleanup.mjs`, in an `always()` step. This works from `artifacts/member.json`,
   which holds the id and username only, never a session, and is not uploaded.
3. Then it sweeps every test member older than one hour (`cleanup.mjs --sweep`). This covers a run that died before
   either of the above.

A member that cannot be deleted, or anything left after a deletion, fails the run and opens the issue.

## Pull requests

A PR that changes the check runs two jobs:

- `pr-local`: the whole check against a local stack, with the function served locally and a token made on the
  runner. Then `selftest-local.mjs` checks the guards: no token, a wrong token, a self-signed OIDC token with the
  live job's claims, and an `alg: none` token all get 401; a member with the reserved e-mail but no flag is refused
  and left alone by the sweep. Passkeys are off on the local stack, so the
  two Face ID steps are SKIP there.
- `pr-readonly`: boot, version, set, WOD, share card and offline against the live site. Every request to Supabase
  is blocked in the browser, so nothing reaches the database, not even an anonymous session. No secret is used.

## Set-up

None. After the merge, `deploy-edge-functions` deploys `live-check` on its own, and the next scheduled run (03:37
UTC) is the full check. Actions > live-check > Run workflow (mode `full`) on `main` runs it at once.

## Files

- `.github/workflows/live-check.yml`: the schedule, cleanup, the issue, and the two PR jobs.
- `scripts/live-check/run.mjs`: the steps. `cleanup.mjs`, `issue.mjs` and `selftest-local.mjs` are the helpers.
- `supabase/functions/live-check/index.ts` with `supabase/functions/_shared/liveCheck.mjs` and
  `supabase/functions/_shared/githubOidc.mjs`: the server side (unit tests: `test/live-check.test.mjs`,
  `test/github-oidc.test.mjs`).
- `supabase/migrations/202612200002_bl142_live_check.sql`, `supabase/tests/0174_bl142_live_check_test.sql`.
