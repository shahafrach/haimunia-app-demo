# Circles: decisions

Recorded 2026-10-25. These are settled. They are written down so later sessions
build on them and do not reopen them. Open questions live in
[audit.md](audit.md) section 6, not here. Every session reads this file first.
The reasoning behind each line, and what would reverse it, is in
[../journal.md](../journal.md).

This repository moved from the gym account to a personal account. The old
Supabase project (`jajmlyrjlkhclgphbfbb`) is deleted. A new Supabase project
and a new Cloudflare Pages project come later. The app becomes a free app of
private circles for friends. It is not a gym app and not a product.

## Product

- The app is named **BOX-LOG** (with the letter O). The rename happens in the Rebrand session.

- Free, for friends. No payments, no paid services. Chat stays in WhatsApp. Anyone signed up may create a circle; joining one is invite-only (2026-12-15, below).
- Own repository (personal account) and a new Supabase project. `training_log_usage` is not needed and is dropped.
- A circle is a `clubs` row. Membership is `circle_members(club_id, user_id, role, joined_at, share_defaults)`. Up to 10 circles per user.
- Types, chosen at creation, defaults editable:
  - **Couple**: max 2, both owners, side-by-side week. Shares workouts and PRs; absolute weights hidden.
  - **Friends**: max 20, the creator is owner, "together" mode, no ranking. Shares PRs and percents; workouts as a weekly count.
- Circle settings, owner only: name, emoji, mode (together or weekly competition), benchmark of the month on or off, who invites, welcome line.
- Member settings, per circle: what I share, show absolute weights, weekly target, pause, notifications.
- A member's privacy setting always wins. Hidden data is never sent to the server.
- Profile is display name and emoji only, the same in every circle. No other profile fields; `visible_to_club` is dropped. No avatars: the `avatar-photos` bucket is dropped, emoji instead.

## Sharing

- Logging is sharing by circle defaults. No compose step. One tap skips one workout.
- A post belongs to exactly one circle. Sharing to several circles creates one post each.
- Reactions: exactly three kinds, stored as `fist_bump`, `fire`, `clap`; a member may hold all three on a post. No text comments, no mentions.
- A PR with no reaction after a day moves to the top of the circle screen. No notification.
- "Trained together": tag a circle member. It counts for them only after they confirm.

## Targets and metrics

- Personal weekly target. Any workout counts. The circle sees percent of own target. Competition compares percent of own target, never absolute numbers.
- Count weeks the target was met. No daily streaks. A missed week resets nothing and gets no message.
- Pause mode: the circle sees "paused", no percent.
- PRs show the lift and percent improvement. Absolute weight only if the member chose it. Body weight never leaves the device.
- Estimated 1RM only from sets of 10 reps or fewer, labeled "estimated". Celebrate only real rep-max PRs.
- Benchmark of the month, optional: Rx and scaled in separate lists, results visible only after you log yours, enforced in the database. The circle owner picks it from the fixed list of eight named benchmarks the app already has.

## Logging

- Prefill from the last session of that lift. Target under 30 seconds per lift. History shows the heaviest set, one tap away.

## Distribution and notifications

- WhatsApp is the main channel: invite links, PR cards, the weekly circle card. Cards are drawn on canvas on the device, Hebrew RTL, built before the tap, shared as a file alone through Web Share, with a download fallback.
- The week starts Sunday, Asia/Jerusalem, for everyone. The weekly card is ready Saturday night.
- Notifications are off by default. Four can be turned on, each with its own switch in Me (2026-10-26, widening the earlier two): a reaction to your post (at most one per post per hour), a trained-together tag waiting for your confirmation, someone joined a circle you own, and the week card (Saturday night). Every one belongs to one circle: none after you leave it, none between blocked members. The VAPID subject is `https://box-log.pages.dev`, and the key pair is rotated by the `rotate-vapid` workflow so nobody sees the private key. Optional quiet hours from Friday evening to Saturday night are not built.
- The invite page detects in-app browsers and asks to open in Safari or Chrome. After joining, a guided Add to Home Screen step.

## Lifecycle

- Leaving or removal deletes the member's posts in that circle. The private log stays on the device.
- An owner who leaves passes ownership to the longest-standing member. The last member to leave deletes the circle.
- Account deletion removes all posts and reactions, and takes the member out of every circle at the request, with the same cleanup as leaving (202610290003): the circle's count and a Couple's seat free up at once, not at the purge. The circle sees "a member left".
- **Immediate account deletion (2026-11-15, 202611150002).** `delete_my_account()` deletes the caller's account at once, for the club app's settings: out of every circle with leave_circle's cleanup (a club's ownership passes to the coach), every post deleted for real, reactions given, push subscriptions, own notifications, the profile, then the auth user. Other members' notifications about those posts lose their text. Staff audit rows (ids only) stay. 3 calls an hour. The training log on the phone is untouched. `request_account_deletion()` (30 days) is unchanged for BOX-LOG.
- **Feedback and error reports (2026-11-15, 202611150003, club 3.12.0).** The club app sends anonymous error reports (kind, a sanitized short message, screen, version, file/line, fingerprint; 30 days) and the text of the feedback box "מה לא עובד טוב?" (screen, version, device type; 12 months). No user, username, name, device or IP is stored; limits are HMAC-keyed counters (2 days). Both are insert-only for anon through definer functions; only the owner reads them, in the SQL editor ([`docs/ops/FEEDBACK.md`](../ops/FEEDBACK.md)). Error reports follow the usage-counting switch. `bug_reports` is unchanged.
- First run and empty circles get explicit screens.

## Auth

- Keep invite-based sign-up with a recovery method. No email, no SMTP.
- An invite joins one circle: 32-byte random token, only its hash stored, 7-day expiry, a use limit, the token after `#` in the URL, joined only through `join_circle` with rate limits.
- **Anonymous sign-ins stay ON** (2026-10-25, reversing the line that said off). Sign-up starts as an anonymous session, redeems an invite with `join_circle`, then upgrades to a username and password. With no email there is no other way to hold an identity during the invite step.
- **Turnstile CAPTCHA is enforced server-side**, by Supabase Auth (Authentication, Attack Protection, CAPTCHA, provider Turnstile; the secret is a dashboard setting and never enters this repository). The client already sends the token (`withCaptcha` in `cloud.js`) and fails closed; the dashboard step is in `COMMUNITY_SETUP.md`, and it must be done on the new project before the first sign-up.
- **An anonymous user who is in no circle sees nothing.** Every read policy resolves through circle membership; `is_community_member()` means "member of at least one circle".
- Keep the existing recovery mechanism. No passkeys for now.
- Rate limits: `join_circle` 10 attempts per user per hour; invite creation 20 per circle per day.
- **Founder link** (2026-10-29): still no open sign-up, but any member can send a friend a "start your own circle" link. The friend signs up and creates their own circle; they do not join the sender's circle, and the sender sees nothing of it. `create_founder_invite()`: a signed-up member with a profile, 32-byte token after `#`, only the sha256 stored, one use, 7-day expiry, at most 3 per member per day (`rate_limits`). It is a row in `invite_codes`, spent by `redeem_invite_code` like the owner's bootstrap link: it grants the right to create circles and nothing else (no membership, no read of the sender's data), and the sender is not recorded on it. How it works and its limits: [../ops/FOUNDER_LINK.md](../ops/FOUNDER_LINK.md).

## Security

- Every `SECURITY DEFINER` function: empty `search_path`, execute revoked from `public` and `anon`, listed in a reviewed-functions table checked by a pgTAP guard over `pg_proc`.
- Every circle table has a cross-circle leak test.
- Three definer functions keep EXECUTE for `anon` on purpose (BL-45 finding A-06, reviewed 2026-12-16, BL-134): `job_health_status()` (the keepalive and scheduled-job-alert workflows ask it yes or no with the publishable key; no arguments, returns ok, failing_count and last_checked_at), and `client_error_report` / `feedback_submit` (the club app's anonymous channels, insert-only into tables no client reads, rate-limited per day and per IP). Each has its reason in `supabase/tests/0135_definer_guard_test.sql`. What would reverse it: the workflows get a secret key, or the club app is retired.
- The `post-photos` and `avatar-photos` buckets are dropped, and the `sanitize_upload` edge function with them. `purge_abandoned_profiles` and `notif_push_send` stay. No third-party scripts.
- Short docs: a security procedure, a database definition (Israel Privacy Protection Law, Amendment 13), and a Hebrew privacy page.

## Home and recovery (2026-10-30)

Two owner findings from the live app.

- **Home is about me, Circle is about us.** Home always draws the member's own training from the device (IndexedDB), signed in or not, with or without a circle: a greeting, this week's workouts against the personal weekly target as the ring ("N done" early in the week, "N left" near the end), weeks met, the last session with a one-tap log of the same lift, the latest PRs with percent improvement, and the log button. Before the first workout it says what to do first. With no personal target set the ring uses the default of 3. Circles on Home are one compact card: with no account or no circle, one line and the create/join buttons; with circles, the list and the latest few posts. The full gate, feed, week and invites exist on the Circle tab only (`renderCircleGate` has no caller in the Home screen).
- **Password recovery without email: a recovery code.** Sign-in is a username mapped to a synthetic `.invalid` address, so Supabase's email reset can never work. At sign-up (right after the username and password upgrade) the member is shown a recovery code once: 4 groups of 4 characters from the unambiguous 32-symbol alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no `0 O 1 I`), exactly 80 bits, and only an HMAC-SHA256 of it, with a domain prefix, is stored (`recovery_codes`, no client grants; the key is the Edge Function secret `RECOVERY_CODE_HMAC_SECRET`). Me has "קוד שחזור חדש" (password re-entered first) that rotates it; members who signed up before this see a one-time prompt in Me to create one.
- **Recovering** is the Edge Function `recover-password` (`{username, recovery_code, new_password}`), no session needed: 5 attempts per 15 minutes per username hash and per IP hash, constant-time compare, every failure the same generic answer. On success it sets the new password with the admin API, revokes every session, rotates the code and returns the new one once.
- **A friend who lost the code**: the owner runs `select public.owner_issue_reset_code('username');` in the Supabase SQL editor. The function is `SECURITY DEFINER`, `search_path ''`, granted to no role, and returns a one-use reset code valid for one hour, stored as an HMAC. The same recover-password screen accepts it. Procedure: [../ops/PASSWORD_RESET.md](../ops/PASSWORD_RESET.md).
- **Lost code, self-service** (2026-11-10, owner's decision, fix plan F19): "אין לי קוד שחזור" on the forgot screen asks with the username alone, through the Edge Function `request-reset`. After a **one-hour wait** (12 hours until the owner shortened it the same day) the same device sets a new password and gets a new recovery code once. Any signed-in session of the account sees a banner and can cancel, which blocks new requests for 24 hours; the account's devices get a push (`reset_requested`, sent even with the other notification switches off). 3 requests per username per day plus the recover-password IP limit. No approval by anyone. **Accepted risk:** anyone who knows a username can take that account over after an hour unless the owner cancels; members never see each other's usernames (`test/username-not-exposed.test.mjs`), and an account with two-step login still needs its second factor. Migrations `202611100001` and `202611100002` (the push text). The owner's SQL line above stays as the faster path.
- **Login is username only** (2026-11-10, fix plan F5): the real-email login path is gone; nobody needs email to recover.
- This reverses "Keep the existing recovery mechanism; no passkeys" for the one thing the existing mechanism could not do (a forgotten password). Passkeys are still not built.

## Drop and keep

**Drop:** all gym, staff, coach, Arbox and gym-display features; text comments, mentions, saved and hidden posts, pins, announcements, member of the week, monthly recaps, search, follows and friends, absolute leaderboards, feed ranking and weights, reports and posting restrictions, events, the `post-photos` and `avatar-photos` buckets, `sanitize_upload`, `training_log_usage`.

**Monthly recap returns, personal only (2026-12-15, BL-75, owner's plan).** The dropped monthly recaps were the gym's, about the club. BL-75 brings back one about me: from the 1st, Home shows a card about the month before until the member hides it (kept on the device), and יומן opens any past month. Training days, new PRs once per lift per day, the lift done on most days, days trained together (circle members only, from the feeds already loaded), weeks met (the weeks that end in that month). Counted on the device; nothing new is sent. No comparison, ranking or streak. Shared only as an image the member chooses to send.

**Keep:** reactions, private records, per-user achievements, notifications and push subscriptions, account deletion, self-export, rate limits, request idempotency, `client_error`.

## Infrastructure

- Supabase free plan. Keepalive and an encrypted backup are required once the project exists. No Realtime.
- CI runs only on pull requests and relevant paths.
- Remove the Realtime code; do not gate it.
- Stay buildless. New circles modules start with `// @ts-check`. Database types come from `supabase gen types` into a `.d.ts` referenced from JSDoc.

## Privacy decisions (2026-10-28)

- **Body weight never leaves the device.** It is excluded from the `private_records` backup in the client (`isBackupRecordType`, `src/constants.js`). Migration `202610280001` deletes existing bodyweight rows and the CHECK on `private_records.record_type` refuses the type. The rest of the private log is backed up after consent and can be turned off and deleted.
- **hCaptcha is not used.** Turnstile is the only captcha and the only third-party script. The CSP names only the Turnstile host.
- **`analytics_events` stays**: first-party, purged at 90 days, disclosed on the privacy pages. Counts only since 2026-12-08 (BL-15, 202612080002): no column links an event to a person (`user_id` emptied in BL-15, dropped with its trigger in BL-15b, 202612150003), and nobody reads the stream through the API.

## Haimunia club (2026-11-11)

Owner decisions for the Haimunia club, which runs on this project beside BOX-LOG. The research, the numbers
behind them and the four build sessions are in [`docs/club/research.md`](../club/research.md).

- **The club is one circle of a third type, `club`.** At most one exists. Cap 250 (the club counts as one of a member's 10 circles). It is created once by `owner_create_club`, never from the app. Every branch on a circle type is explicit and an unknown type raises, so no type silently inherits friends' limits.
- **Roles:** owner, at most one coach, members. The coach removes members (never the owner), deletes any post in the club (soft delete), rotates the join link and writes announcements. In a couple or friends circle nothing changes.
- **One fixed join link** (`rotate_club_link`, owner or coach, 5 rotations a day). It does not expire; the cap limits joins.
- **A short join code with the link (2026-11-18, Q-37, 202611180002).** iOS keeps a home-screen app's storage apart from Safari's, so a link opened in Safari never reached the installed app and members had to paste 64 characters. The link's row now also carries an 8-character code (31 unambiguous characters: 2-9 and A-Z without 0, O, 1, I, L), stored as its sha256 only. `rotate_club_invite` returns `{token, code}` once; `rotate_club_link` is a wrapper that still returns the token. `join_circle` accepts either, the code in any case with spaces or dashes. The same row means the same expiry, cap and 10 attempts an hour per account; a rotation ends both. Friends and couple invites have no code (reversed 2026-12-08, see "Short invite codes for every circle" under "BOX-LOG is the base").
- **The password rule is length only (2026-11-18, Q-38g, owner).** 10 to 72 characters, no uppercase, lowercase or digit rule, in both apps, `recover-password`, `config.toml` and on the project (`set-auth-config.yml`: `password_min_length` 10, `password_required_characters` empty). Usernames stay a-z, 0-9 and _: the username is the local part of the synthetic address, and the screens say so in visible text.
- **The reset takeover is closed (2026-11-18, Q-41, security review).** `request-reset` (the one-hour self-service reset, F19 above) answers 410 for every account and action: anyone who knew a username could take the account, and its fresh recovery code then removed two-step login. A recovery code handed out by a reset is stored under its own HMAC domain: `recover-password` accepts it, `mfa-recovery` does not, and neither accepts the owner's reset code for removing a factor. `mfa-recovery` and turning two-step login on or off end the account's other sessions. Per-IP limits read only `cf-connecting-ip` (`_shared/clientIp.mjs`), never `x-forwarded-for`. No migration.
- **Self-service recovery, hardened (2026-11-18, Q-38c/d/e, Q-38f).** No person is part of recovery: Face ID (a passkey; stopped for the club on 2026-12-08, see "Passkeys move to BOX-LOG"), the recovery code, or a new account with the club's join code. **Abandoned accounts:** `purge_abandoned_club_accounts` (202611180003) warns once by push 30 days before, then deletes an account a year inactive (server-side `mark_active`, sign-in, session or token refresh, post, reaction), through `delete_account_now`, the one body `delete_my_account` also uses. Never the owner or coach of any circle, never an account holding training data; more than 25 due in one night aborts with nothing deleted. **Passkeys** are Supabase's native ones and **experimental** (client opt-in; the API may change). They are turned on by `set-auth-config.yml`, with relying party `haimunia.pages.dev`, fixed for good. A recovery removes every passkey of the account. A passkey sign-in is aal1, so it does not satisfy `aal_satisfied()` for a member with TOTP: staff still give their second factor. What reverses it: Supabase dropping or breaking the API (password and recovery code still work), or the club moving host. Owner action: turn off Cloudflare Pages preview deployments for the club project, since previews live under `*.haimunia.pages.dev`. **The join code** is an HMAC under a Vault key (`join_code_hmac_key`), with 20 code attempts an hour per address and a global ceiling of 300 wrong codes an hour, on top of the per-account limit. Not done, waiting for the owner: a push to staff on each join (it reverses "no join notification to the owner"), and a push on each new passkey (Supabase gives no hook for it yet).
- **Ownership** passes to the coach when the owner leaves or deletes the account; with no coach the club has no owner until `owner_set_club_owner` runs ([`docs/ops/CLUB_OWNERSHIP.md`](../ops/CLUB_OWNERSHIP.md)). A club is never deleted automatically and never handed to a random member.
- **Announcements return, for the club only:** 500 characters, one pinned, never a notification. This is the one exception to "Drop" above.
- **Notifications in a club:** "reaction on your post" and "trained together" only. No PR fan-out, no week card, no join notification to the owner, enforced in the triggers.
- **Push by app:** `push_subscriptions.app` is `box-log` or `club`. A circle notification is pushed only to the app that shows that circle; a personal one (reminder, digest, reset alert) to every device. BOX-LOG never lists the club.
- **Club share defaults:** every workout posted, PRs as percent improvement, absolute weights off. A member's own setting always wins.
- **No cloud copy of the private log in the club.** A new phone is covered by the backup file and the transfer code.
- **The recorded exception to "body weight never leaves the device": the one-time transfer code.** The backup, body weight included, is encrypted on the phone with a key that exists only in the code the member copies. The server holds ciphertext and a hash of the lookup, at most 24 hours, deleted on the first download, and refuses anything that looks like plaintext. It cannot decrypt it.
- **Transfer codes can also be created in the club app (2026-11-14, F-001).** iOS keeps a home-screen app's storage apart from Safari's, so a member who logs in a Safari tab of `haimunia.pages.dev` hands the log to the installed app with a code. `transfer-put` accepts exactly `https://haimuniya.github.io` and `https://haimunia.pages.dev`; `transfer-take` stays `haimunia.pages.dev` only. Expiry, single use and the limits are unchanged and shared by both origins.
- **Club staff actions are logged (2026-11-14, F-002).** `club_staff_actions` (202611140001) gets one row per member removal, post removal by staff, link rotation, and announcement post, pin, unpin or delete: club, actor, action, target id, time. No text. Written inside the staff functions; no client role can read it. Kept 12 months, purged daily. Friends and couple circles are not logged (owner, 2026-11-14).
- **Transfer-put limits for the move week (2026-11-14).** 30 puts per IP and 3 per device per day (202611140002), the same for both origins. The device is a random id the club app keeps in localStorage, sent only as an HMAC. The old app sends no device, so only the IP limit holds for it. The global cap is 300 pending blobs over 24 hours (was 40). Storage: blobs are rows in `transfer_blobs` (database, not Storage); at most 1 MiB of ciphertext per code (was 5 MiB; a large member measured 362 KB) and 150 MB in the table in all, expired rows included until the hourly purge.
- **`training_log_usage` returns** for the two Haimunia apps only: per device, per day, insert-only for anon, totals through a function granted to no role, purged at 180 days (400 until 202611150002, owner 2026-11-15). This reverses the 2026-10-25 drop.
- **Anonymous sign-ins:** 300 an hour for launch week through `set-auth-config.yml`, then 60, lowered by `auth-launch-limit.yml` on its own.
- **Bug reports from the club app** are `bug_reports.app = 'club'`. The owner does not read them in routine operation and nothing in the club waits on him.
- **Zero routine work for the owner.** His gates: approve PRs, one Cloudflare visit, name the coach, go or no-go on the pilot. Everything recurring is a workflow (`club-admin.yml`, `auth-launch-limit.yml`, `migration-status.yml`).
- **Timing:** launch during the owner's reserve duty, 22.11.2026 to 19.01.2027 (decided 2026-11-12, reversing "after 19.01" the same day). Every step is short and can be done from a phone. The steps are in [`docs/club/LAUNCH.md`](../club/LAUNCH.md).

## BOX-LOG is the base (2026-12-06)

Owner decision, recorded by the BOX-LOG fixes plan (`QUEUE.md` on branch
`coord-boxlog`).

- **BOX-LOG is the base and stays.** This reverses the club queue's "box-log
  retiring 2026-12-15". Work goes into BOX-LOG; the club's approaches are
  ported to it one row at a time, without the club-only rules (coach, one
  club circle, staff roles).
- **The club app (Haimunia) is frozen** except security fixes.
- **Order of use:** Shahaf alone for two weeks, then one partner, then two or
  three friends. Nothing is opened wider until the step before it is quiet.
- What would reverse it: the two weeks alone show the app is not worth
  keeping, or the owner decides to go back to one app for the club.

- **Short invite codes for every circle (2026-12-08, BL-12a, 202612080001).**
  Reverses "Friends and couple invites have no code" (Haimunia club, Q-37).
  The reason is the club's: on an iPhone an invite link opened in Safari never
  reaches the installed app, and a 64-character token cannot be typed. Every
  couple and friends invite now carries the club's 8-character code (31
  unambiguous characters, HMAC under the Vault key) on the token's own row, so
  it has the same 7-day expiry and use limit. `create_circle_invite_with_code`
  returns `{token, code}` once; `create_circle_invite` still returns the token.
  `join_circle` is unchanged: it already takes either, with the per-account
  (10 an hour), per-address (20 an hour) and global (3000 wrong codes an hour)
  limits. Live codes are now many rather than one; at the global ceiling a
  year of guessing finds one of 50 live invites with odds of about 1 in 650,
  and the attempt holds every real code-join while it runs. The client half
  (short link `#j=CODE`, QR, the Safari screen, one join field) is BL-12b.
- What would reverse it: guessing seen in `join_code_wrong`, or live invites in
  the thousands; then longer codes or a lower ceiling.

## Passkeys move to BOX-LOG (2026-12-08)

Decided by the coordinator for the owner (BOX-LOG plan, row BL-10).

- **The passkey relying party is `box-log.pages.dev`**, with
  `https://box-log.pages.dev` as its only origin (`set-auth-config.yml`). A
  Supabase project has one relying party, and WebAuthn accepts a passkey only
  on that host or a subdomain of it. It was `haimunia.pages.dev` (Q-38c/e), so
  Face ID could never work in BOX-LOG.
- **Club Face ID stops.** On 2026-12-08 `auth.webauthn_credentials` held 1
  passkey on 1 account (read-only count by the coordinator, no names). That
  member keeps the password and the recovery code. The club app is frozen
  except security fixes, so its button is not removed here.
- **Pages previews may stay on (reworded 2026-12-08).** Previews live under
  `*.box-log.pages.dev`, which the browser would accept for this relying
  party, but Supabase also checks the page's origin against
  `webauthn_rp_origins`, which lists only `https://box-log.pages.dev`: the
  server refuses a passkey ceremony from a preview. So `rp_origins` stays that
  one origin, and adding a preview origin to it is what must never happen.
- This replaces "No passkeys for now" under Auth for BOX-LOG.
- Face ID in BOX-LOG is still experimental and comes in BL-11. Password and
  recovery code stay as the fallback.
- What would reverse it: the club app is unfrozen and needs Face ID again, which
  would take a second Supabase project, or one host for both apps.

## Anyone signed up may create a circle (2026-12-15)

Owner decision (Shahaf, 2026-12-15), BL-121, migration `202612150001_bl121_open_circles.sql`.

- **Creating a circle needs a signed-up account, not a founder code.** `create_circle()` accepts
  anyone whose `auth.users.is_anonymous` is false and who has a profile (`caller_is_signed_up()`),
  and `profiles_insert_self` lets such a person create their own profile without an invite. This
  reverses "no public sign-up" for creating; it replaces the founder link as the way in for someone
  with no circle. Existing founder links and the owner's bootstrap code keep working (a redeemer can
  still create), but nobody needs one any more.
- **Joining an existing circle stays invite-only:** `join_circle` with an invite link or code,
  unchanged. A new owner sees nothing of any other circle.
- **Abuse control is what already existed, plus one cap:** Turnstile on every sign-up and sign-in
  (Supabase Auth), 10 circles per person, 10 creations an hour, and now **5 a day per user**
  (`rate_limits`, action `create_circle_day`).
- **Anon gets its own pool for the error report and the feedback box:** callers with no session
  or an anonymous one share 500 error reports and 100 feedback messages a day
  (`transfer_attempts`, all-zero key), inside the global 2,000 and 500. IP rotation by anon can no
  longer use up the day for signed-in members.
- Client: "יצירת מעגל" on Home and Circles works for any signed-up member; signed out, it starts
  sign-up with no invite step and ends on the create sheet. The gate and the terms page say both
  doors: open a circle, or join one by invite.
- What would reverse it: spam circles or sign-up abuse seen in the counts; then a lower daily cap,
  or creation behind a founder link again.

## One brand: S4, cobalt (2026-12-09)

- **The look is S4 "log first, together", cobalt accent; Iron Ledger is retired** (owner's choice after a third studio round; source in `brand/s4/` on `coord-boxlog`: `proto.html`, `ia.md`; BL-100). Warm paper `#F6F2EC` with white layered cards and ink, warm charcoal in dark; one cobalt accent (`#2D46C2`, dark `#8FA1FF`); member tints sun, sky, sage and lilac; the gain is the sage ink. Light is the hero, dark is a full theme. One palette: no palette or accent picker, light / dark / system stays, and the theme follows the system by default. Type: Rubik (headlines and every number) and Assistant (body), OFL, self-hosted from Fontsource as Hebrew and Latin subsets; Karantina, IBM Plex Sans Hebrew and Gveret Levin are retired, and so are the treated photos and the Iron Ledger drawings (`src/art.js`). Every color is one token in `tokens.css`, written once with `light-dark()`. `test/design-contrast.test.mjs` holds every pair of `ia.md`'s contrast table at its approved ratio and at WCAG 2.2 AA. Navigation and screens follow in BL-101..BL-106. What would reverse it: the owner choosing another direction, or a token that cannot hold AA in one of the two themes. (The ember accent in `ia.md` is not shipped; adding it later is a second accent block plus a Me › תצוגה choice.)

## Charts draw time left to right (2026-12-10)

- **Every chart and sparkline draws time left to right, oldest at the left, so a gain rises** (brand/s4, owner's approved design; BL-104). The words around a chart stay RTL, and each chart says "משמאל לימין: מהישן לחדש". This reverses the 2026 mirror (oldest at the right, 8afbc57): a chart is read as a chart, the way the owner's other apps and every instrument draw time, and the 52-week grid follows it. `scripts/browser-check/chart-rtl-orientation.mjs` holds the new direction on painted pixels. What would reverse it: members reading the line backwards in a real test.

## One brand: Iron Ledger (2026-12-08, superseded 2026-12-09 by S4)

- **The look is one brand, Iron Ledger, and the five palettes are retired** (owner's choice after six studios; source in `brand/iron-ledger/` on `coord-boxlog`; BL-90). Iron, chalk and concrete, one hot-iron accent; dark is the hero, light is concrete and paper, a full theme. Every color is one token in `tokens.css`, written once with `light-dark()`; there is no `data-palette`, no palette picker in Settings, and an old stored palette is ignored and cleared on the device. **The theme follows the system** unless the member picks light or dark (the default used to be dark). Type: Karantina 700 (titles and hero numbers), IBM Plex Sans Hebrew 400-700 (text and tabular figures), Gveret Levin (hand lettering only), all OFL and self-hosted; Heebo is retired. Type sizes are rem and `html` takes `-apple-system-body`, so the member's text size reaches every screen; the fixed header and tab bar are capped at the size they were drawn at. Contrast is held at WCAG 2.2 AA in both themes by `test/design-contrast.test.mjs`. What would reverse it: the owner choosing another direction, or a brand color that cannot hold AA in one of the two themes.

## Superseded

The 2026-10-02 version of this file said "same repo and same project", "keep
`training_log_usage`", "sign-up uses a real email" and "no public visibility"
for a public app. The first two are reversed above, and the email decision is
reversed too (no email, no SMTP).

The same day, "Anonymous sign-ins are off" (Auth) was reversed: they stay on,
behind Turnstile and the no-circle-sees-nothing rule above.

Also 2026-10-25 (Circles RPCs review): reactions are exactly three kinds, the
fist bump (`fist_bump`, formerly `cheer`), `fire` and `clap`; and
`purge_abandoned_profiles` skips anyone who is a member of at least one circle.
