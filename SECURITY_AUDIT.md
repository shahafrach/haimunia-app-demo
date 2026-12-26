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
  instead confirmed statically from the actual `pg_policies` definitions and
  function bodies, which is authoritative for "can circle A reach circle B".
  Items marked below as *live-confirmable* are the ones a blackbox pass would
  reproduce against the REST API.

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

Overall posture is strong and heavily pre-audited. One genuine cross-tenant
gap (W-01). The rest are hardening and defense-in-depth.

---

## Findings

### W-01 — Profiles readable across circles (full userbase enumeration)

- **Layer:** Authorization & RLS
- **Severity:** Medium
- **Affected:** table `public.profiles`, SELECT policy
  `profiles_read_authenticated` (role `authenticated`)
- **Reproduction (live-confirmable):** as any authenticated member, even one
  in a single circle, call
  `GET /rest/v1/profiles?select=id,handle,display_name,emoji`. It returns a row
  for **every** user who belongs to **any** circle, not only users who share a
  circle with the caller.
- **Evidence:** policy `USING` clause is
  `(id = auth.uid()) OR (deleted_at IS NULL AND EXISTS(SELECT 1 FROM circle_members m WHERE m.user_id = profiles.id) AND NOT <blocked>)`.
  The `EXISTS` only checks the target belongs to *some* circle; there is no
  shared-circle predicate. Exposed columns: `id, handle, display_name, emoji,
  created_at, updated_at`. No email, phone, or health columns exist, so the
  leak is limited to display identity.
- **Why it matters:** contradicts the product's circle-isolation model and the
  username-secrecy control the project itself calls "half a takeover". It is
  not account takeover on its own (the username self-reset path is disabled,
  returns 410), but it is a real cross-tenant privacy and enumeration break on
  a circle table.
- **Remediation:** gate the non-self branch on a shared-circle requirement.
  Reuse `public.can_view_profile_field(profiles.id, 'display_name')`, which
  already encodes the correct shared-circle-and-not-blocked logic, or inline
  the same `circle_members mine JOIN circle_members theirs ON theirs.club_id =
  mine.club_id` check.
- **Sibling drift:** this is the signature defect. The correct twin
  `can_view_profile_field()` DOES require a shared circle. Other
  profile-exposing paths (`circle_members_read` gated on `my_circles()`,
  `post_training_partners_read`, feed renderers) are correctly scoped. Only the
  `profiles` SELECT policy missed the check.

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

### W-03 — Unbounded analytics/usage inserts (no DB-side rate limit)

- **Layer:** API & write-path abuse
- **Severity:** Low
- **Affected:** `analytics_events` policy `analytics_events_insert_signed_in`
  (CHECK `auth.uid() IS NOT NULL`); `training_log_usage` policy
  `training_log_usage_insert_anon` (role `anon`, CHECK `true`)
- **Reproduction (live-confirmable):** an authenticated client can
  `POST /rest/v1/analytics_events` repeatedly with arbitrary payloads; no
  `check_rate_limit` is applied at the policy or trigger level.
  `training_log_usage` accepts anon inserts with `CHECK (true)`.
- **Evidence:** the two CHECK clauses above. Unlike the RPC write-paths
  (`post_create`, `pr_share`, etc., which all call `check_rate_limit`), these
  direct-insert tables have none.
- **Why it matters:** storage/quota flooding on the free plan, not a data
  leak. Both tables are insert-only (no SELECT policy, so unreadable via API),
  and documented purge/keying bounds impact.
- **Remediation:** add a lightweight per-user or per-IP insert cap (a trigger
  calling `check_rate_limit`), or confirm a per-device/day unique constraint on
  `training_log_usage`; keep purge jobs running.
- **Sibling drift:** both direct-insert telemetry tables share the pattern; the
  RPC write-paths already rate-limit and are unaffected.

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
| Medium | 1 |
| Low | 3 (one informational) |

Top 3 fixes:

1. **W-01** — Add a shared-circle predicate to the `profiles` SELECT policy
   (reuse `can_view_profile_field`). This is the only cross-tenant gap and the
   only Medium.
2. **W-02** — Enable HaveIBeenPwned leaked-password protection in Auth
   settings.
3. **W-03** — Add a per-user/per-IP insert cap (or confirm the per-device/day
   unique key) on `analytics_events` and `training_log_usage`.

Live black-box validation of these findings against `box-log.pages.dev` was
not performed (owner decision); W-01 and W-03 are marked live-confirmable and
would reproduce against the REST API.
