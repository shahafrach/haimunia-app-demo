# BOX-LOG / Haimunia — Security Audit

Authorized, read-only penetration test of the owner's own pre-launch app.
Date: 2026-12-26.

## Method and scope

Two-worker engagement under one PT lead.

- **Whitebox** (performed): full source review of the repository plus
  read-only inspection of the live Supabase project `hvwakffluwvegedefoth`
  (`box-log`) through the Supabase management API — schema, RLS policies,
  function bodies, grants, and security/performance/health advisors. No
  writes of any kind.
- **Blackbox** (not performed): live external probing of
  `https://box-log.pages.dev` and its backend was planned but **not run**, by
  the owner's decision, because it required creating accounts and writing test
  rows against the live project. The authorization layer (top priority) was
  instead checked statically from `pg_policies` and the function bodies.
  Reading one policy on its own misled the first version: RLS also applies to
  the tables a policy reads, and limits can sit in triggers. The re-check also
  uses the pgTAP suite, which runs the policies as real members.

Layers audited: recon/surface, secrets/config, auth, authorization/RLS
(priority), API/edge functions, injection/client, dependencies, infra.

## Inventory

- 43 public tables, **43 RLS-enabled (100%)**.
- 10 edge functions.
- ~55 `SECURITY DEFINER` functions in `public`: 52 callable by
  `authenticated` (the intended RPC API), 3 by `anon` (reviewed and accepted),
  the rest granted to no role.
- `anon` holds **zero** table grants. Every circle-scoped table carries a
  RESTRICTIVE `aal2_required` policy plus a membership/self predicate.

Overall posture is strong and heavily pre-audited. No cross-tenant gap was
found. The first version of this report claimed one (W-01) and a missing rate
limit (W-03). Both were re-checked on 2026-12-26 and are false positives; the
evidence is under each finding.

---

## Findings

### W-01 — Profiles readable across circles: FALSE POSITIVE

- **Layer:** Authorization & RLS
- **Status:** withdrawn on re-check, 2026-12-26. No change needed.
- **Original claim:** `profiles_read_authenticated` only checks that the target
  belongs to *some* circle, so any member can list every user.
- **Why it is wrong:** the policy's `EXISTS (SELECT 1 FROM circle_members m
  WHERE m.user_id = profiles.id)` runs as the caller, so RLS on
  `circle_members` applies inside it. `circle_members_read` is
  `club_id IN (SELECT my_circles())`: the caller sees only membership rows of
  their own circles. The `EXISTS` is therefore true only for someone who shares
  a circle with the caller.
- **Evidence, production catalog (read-only):** RLS is enabled on both tables,
  `circle_members_read` is the only permissive SELECT policy on
  `circle_members`, and `authenticated` has neither BYPASSRLS nor superuser.
- **Evidence, tests:** `supabase/tests/0138_circle_leaks_test.sql` (a member of
  circle A reads zero profiles of circle B, and does read a circle-mate's) and
  `supabase/tests/0003_profile_privacy_and_recovery_test.sql` (a person in no
  circle sees only their own profile). Both ran green in CI on this branch:
  75 files, 2132 tests, PASS.
- **Note:** the protection depends on the `circle_members` policy. The two
  tests above fail if that policy is ever widened.

### W-02 — Leaked-password protection disabled with a length-only policy

- **Layer:** Auth
- **Severity:** Low
- **Affected:** Supabase Auth project config; password policy
  `password_min_length=10`, `password_required_characters=""`
- **Reproduction:** security advisor `auth_leaked_password_protection` reports
  HaveIBeenPwned checking is OFF; a new signup may use a known-breached
  password of length >= 10.
- **Evidence:** advisor WARN `auth_leaked_password_protection`; policy is
  length-only (10–72, no complexity) by design.
- **Remediation:** enable Auth → Password Security → "Check against
  HaveIBeenPwned". It composes with the length-only rule and does not change UX
  for non-breached passwords. (Owner previously declined the paid plan this may
  require; noted.)
- **Sibling drift:** none (single project-level setting).

### W-03 — Unbounded analytics/usage inserts: FALSE POSITIVE

- **Layer:** API & write-path abuse
- **Status:** withdrawn on re-check, 2026-12-26. No change needed.
- **Original claim:** `analytics_events` and `training_log_usage` accept direct
  inserts with no DB-side limit. Only the policies' CHECK clauses were read;
  the limits are in BEFORE INSERT triggers.
- **Evidence, production catalog (read-only):**
  - `analytics_events_guard_rate_limit_trigger` calls
    `check_rate_limit('analytics_event', 500, 10)`: 500 events per user per 10
    minutes. `analytics_events_props_size` rejects props over 4 KB.
  - `training_log_usage_before_insert` stops at 2,000 rows a day in total, and
    the primary key `(day, device_id, event, screen)` allows one row per
    device, event and screen a day. The table has fixed value lists.
  - Both tables are purged by daily cron jobs.

### W-04 — Reviewed and accepted (informational, no change required)

- **Layer:** mixed
- **Severity:** Low (informational)
- **Items:**
  - **3 anon-executable `SECURITY DEFINER` functions** (`client_error_report`,
    `feedback_submit`, `job_health_status`): insert-only or boolean-only,
    rate-limited, read no client-readable table. Explicitly reviewed and
    accepted, covered by `supabase/tests/0135_definer_guard_test.sql`.
  - **52 authenticated-executable `SECURITY DEFINER` functions:** the intended
    RPC API. Spot-checked `create_circle`, `create_circle_invite_with_code`,
    `join_circle`, `update_circle`, `remove_member`, `post_delete`, `pr_share`,
    `post_create`, `toggle_reaction`, `set_share_defaults`,
    `post_tag_training_partners`, `day_post_restore`,
    `confirm_trained_together`. Each sets `search_path ''`, re-checks
    `auth.uid()` and `is_circle_member`/`is_circle_owner`/`is_club_staff`,
    validates and length-caps input, applies `check_rate_limit`, and where
    relevant `aal_satisfied()`. No authz bypass, mass assignment, or RPC abuse.
  - **21 "RLS enabled, no policy" tables** (`recovery_codes`, `rate_limits`,
    `transfer_blobs`, `reset_requests`, etc.): intended deny-by-default
    lockdown, reachable only through definer functions or service-role edge
    functions. Correct.
  - **`cron.job` / `cron.job_run_details` advisor warning:** pg_cron internal
    tables in the `cron` schema, not exposed through the PostgREST (`public`)
    API.
  - **`aal2_required` "anonymous access" advisor warnings:** the policies
    target the `authenticated` role; anonymous sign-in sessions are
    `authenticated`. Mitigated by the RESTRICTIVE `aal_satisfied()` gate plus
    per-table membership/self predicates; `is_community_member()` additionally
    requires a non-anonymous, circle-joined profile. No leak.

---

## Verified-safe (negative results)

- **Secrets:** no service-role key, DB password, VAPID private key, SMTP
  credential, or JWT in any served or committed file; `SUPABASE_SERVICE_ROLE_KEY`
  appears only as `Deno.env.get(...)` inside edge functions. Targeted
  git-history greps (`service_role`, `sb_secret_`) found no committed secret.
  `cloud-config.js` ships only the publishable key, VAPID public key, and
  Turnstile site key (all public by design).
- **Client XSS (stored/reflected):** all user and server content
  (`display_name`, post `body`, circle `name`, `welcome_line`, announcements,
  reaction names) reaches `innerHTML` through `bidiText()`/`esc()` (a single
  HTML-escape helper in `src/shared/safe-helpers.js`) or is escaped at the
  attribute sink. No unescaped user-content sink found across `app.js`,
  `cloud.js`, `src/community/*`. No open-redirect sink in the community layer.
- **CSP / clickjacking:** real response headers in `_headers` — `X-Frame-Options:
  DENY`, `frame-ancestors 'none'`, no `'unsafe-inline'` in script-src or
  style-src, `object-src 'none'`, `form-action 'none'`, HSTS, `nosniff`,
  `no-referrer`. Backed by `frame-guard.js` and a meta CSP.
- **Disclosure control (`functions/_middleware.js`):** 404s `/docs/`,
  `/supabase/`, `/test/`, `/scripts/`, `/.github/`, `/functions/` with path
  normalization against `%64ocs`/double-encoding/backslash/duplicate-slash.
  Documented as disclosure control, not an access boundary.
- **Body weight device-only:** doubly enforced. The client excludes it from the
  backup outbox (`DEVICE_ONLY_RECORD_TYPES=["bodyweight"]`) AND the DB
  `private_records_record_type_check` CHECK omits `bodyweight`, so a bodyweight
  row cannot be inserted server-side at all.
- **Post write-path integrity:** direct `authenticated` UPDATE on
  `workout_posts` is contained by BEFORE-UPDATE triggers —
  `workout_posts_circle_immutable` (blocks `club_id` change),
  `workout_posts_guard_moderated_fields` (gates `status`/`deleted_at`/`score_*`/
  `published_at`/`is_pinned` behind an RPC-only flag), and
  `workout_posts_guard_privileged_type` (blocks client-set `post_type`). No
  mass-assignment or moderation bypass via direct UPDATE.
- **Password recovery (`recover-password` / `request-reset`):** constant-time
  compare, one generic failure for every case, 5/15-minute limits on
  username-hash and IP-hash, IP taken only from `cf-connecting-ip` (never
  `x-forwarded-for`), separate HMAC domains so a reset-issued code cannot remove
  a second factor, and `request-reset` disabled (410).
- **Dependencies:** single direct runtime dependency
  `@supabase/supabase-js@2.120.1` (current). Dev-only `eslint`, `jsdom`,
  `fake-indexeddb`, `globals`. No vulnerable direct dependency loaded by the
  app.

---

## Summary

| Severity | Count |
|----------|-------|
| Critical | 0 |
| High | 0 |
| Medium | 0 |
| Low | 2 (one informational) |
| Withdrawn (false positive) | 2 (W-01, W-03) |

Open item:

- **W-02** — leaked-password check. Accepted: it needs a paid Supabase plan,
  which the owner declined.

Live black-box validation against `box-log.pages.dev` was not performed (owner
decision).
