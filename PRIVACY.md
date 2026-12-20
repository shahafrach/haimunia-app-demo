# Privacy Policy (BOX-LOG)

*Last updated: 2026-12-20. Mirrors `privacy.html`, which is the Hebrew text members read. If the two ever diverge, the Hebrew governs for members.*

BOX-LOG is a free training-log app, a personal project by Shahaf Rachmany, used in private circles of friends. There is no gym, no coach and no club behind it. This document says what is stored, where, who sees it and how to delete it. It was written from the code and the database schema.

## In short

- Body weight never leaves your device.
- The rest of your log is kept on your device and backed up to your own private account after you agree. You can turn the backup off and delete it in Settings.
- Only members of the same circle see anything, and only what you shared there.
- No email address, no phone, no payment data, no health data.
- No ads and no third-party analytics.

## What is stored on the server

- **Account:** a username. Sign-in is username and password. No email address is stored; sign-in uses a synthetic, non-real address. The time of your last activity on the account is kept too.
- **Face ID sign-in:** if you add a passkey, Supabase keeps the device's public key, its name and when you last used it. Your face and fingerprint never leave the phone.
- **Recovery code:** stored only as a hash (HMAC), never the code itself. The same goes for a reset request for a lost code: the hash and the dates.
- **Two-step login:** if you turn it on, Supabase keeps the authenticator app's key.
- **Profile:** display name and emoji, the same in every circle. No photos.
- **Circles:** which circles you belong to, your role, what you chose to share in each, your weekly target and pause. For a circle you own, its settings too: name, emoji, mode, benchmark of the month, who invites and the welcome line. Also the invite links you made and which invite you joined with. Anyone signed up can open a circle. Joining an existing circle needs an invite.
- **Benchmark of the month:** the results you logged, Rx or scaled. Circle members see them only after they log their own.
- **Reminders:** the days and times you chose for the workout reminder and the weekly summary.
- **What you shared:** workouts and personal records (PRs) you chose to share to one circle, and the reactions on them (fist bump, fire, clap). Also the medals you earned.
- **Trained together:** a tag naming a circle member. It counts for them only after they confirm.
- **Notifications:** your preferences and, if you turn push on, your browser's push subscription at its push service.
- **Blocks and פנייה messages** you submitted (the text you wrote and the app version). A פנייה message is deleted after 12 months.
- **Rate limits:** an attempt counter per action on your account, and a hash (HMAC) of the username or of the IP address on password recovery and invite attempts. This is what stops guessing. Recovery attempts are deleted after a day, and invite attempts after 30 days with no new attempt. Each write also keeps a one-time id, so a retry is not counted twice.
- **Usage events:** an action name and small properties, with no workout content. Deleted after 90 days.
- **Private backup:** your workout log, custom exercises, measurements, session notes and your settings (display, rest timer, targets, messages you dismissed), without the body weight log. Stored under your account only. No circle member sees it and it is never sent to a circle.

## What stays on the device

- Display choices and device settings.
- **Body weight never leaves your device.** The body weight log is not shared with a circle and is not part of the backup. A measure named like "weight" cannot be added, and one added before stays on the device.
- If you turn the backup off, from then on your log stays on the device only. What was already uploaded stays in the cloud until you delete the backup or the account.
- No email, phone, payment or health data is collected.

## Who sees what

Only members of the same circle, and only what you shared there. One circle never sees another. Someone who is in no circle sees nothing.

What you hide is not sent to the server at all. An absolute weight on a PR is sent only if you chose to show weights; otherwise the circle sees the lift and the percent improvement.

## Backup account

Cloud backup starts at the first workout you save. On a device that shows the "Back up your workouts to the cloud?" card, until you answer, the app opens no backup account for you and uploads no record. If you have already joined a circle with an invite link, an account was opened for you at that step. You can turn it off or on at any time in Settings.

When you create an account, the form asks whether to back up your log to it, with "yes" preselected. If you say yes, the log already on the device is uploaded too, and your settings go with it, so every device you sign in on looks and behaves the same. Body weight is not uploaded.

A backup account is opened without a username and password. If you lose this device or clear its data, nobody — including us — can restore it to you. To be able to recover it from any device, set a username and password in Settings.

An empty backup-only account is closed after 30 days. If you have saved even one workout to it, it is not deleted.

## Processors

- **Supabase:** database, sign-in and passkeys. The server is in region eu-central-1, Frankfurt, Germany, per the Supabase project settings. Data on the server is stored outside Israel, in the European Union.
- **Cloudflare Pages:** hosting. Cloudflare sees an IP address and browser type on every load, like any website. It does not receive your log.
- **Cloudflare Turnstile:** a human check at sign-up and sign-in. It is the only third-party script in the app.
- Your browser's push service (Apple, Google or Mozilla), only if you turn notifications on.
- No third-party analytics and no ads. Fonts are self-hosted.

## Leaving and deleting

**Leaving a circle:** your posts, reactions, tags and benchmark results in that circle are deleted. Your private log stays on your device. An owner who leaves passes ownership to the longest-standing member; the last member to leave deletes the circle. An owner can also remove a member, with the same clean-up.

**Deleting your account:** your profile and shares disappear immediately and everything else is permanently deleted within 30 days: posts, reactions, notifications, push subscriptions and the private backup. The circle sees "a member left". Workouts on your device stay. פנייה messages are kept without any link to you, for up to 12 months from when they were sent.

**Download your data:** on Me, under About, the row "המידע שלכם בשרת" downloads a copy of everything stored about you on the server: profile, circles and targets, shares, results, reminders, notifications, the private backup, and the dates of your recovery code and passkeys (without the hashes themselves).

## Contact

Requests, including access and deletion, go through **פנייה** in the app (Me, then פנייה). There is no email address or phone number for requests.

You can also take questions to whoever invited you.

&copy; Shahaf Rachmany, all rights reserved.
