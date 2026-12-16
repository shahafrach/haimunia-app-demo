-- 202612160001: the BL-45 pre-1.0 audit fixes that need the database (BL-134).
--
-- WHAT.
--   1. A-02 (right of access). self_export_account(): the rows the server keeps about the caller in tables no
--      client role can read: account activity, whether a recovery code or a reset request exists (never the HMAC,
--      salt or token), passkeys and other sign-in factors (name and dates, never the credential or secret), rate
--      limit counters, invite attempts (never the hashed key), idempotency records (action and time only), and the
--      circle and club invites the caller made or redeemed (never a code or token hash). cloud.js adds it to the
--      "download my data" file beside the tables RLS already lets the member read.
--   2. A-07 (least privilege). Grants narrowed to what the client uses:
--      - achievement_definitions: no INSERT, UPDATE or DELETE for authenticated (definitions are seeded by
--        migrations; no policy ever allowed a write).
--      - analytics_events: no SELECT for authenticated (write-only from the client; there is no select policy).
--      - profiles: UPDATE only on (id, handle, display_name, emoji), the columns src/community/auth.js writes (id
--        and handle are in the payload of the first-profile upsert and the edit; RLS and profiles_protect_columns
--        still pin both). deleted_at, created_at, updated_at and recovery_verified_at are no longer client-updatable,
--        so a member who asked for deletion cannot clear deleted_at during the 30-day window.
--   3. A-08. Every SECURITY DEFINER trigger function in public loses EXECUTE for authenticated, anon and PUBLIC.
--      Postgres never lets a client call a trigger function directly, and triggers still fire.
--   4. A-09 (retention). retention_purge_reports_and_attempts(), daily: BOX-LOG bug reports (the free text of פנייה)
--      older than 12 months and invite attempt counters idle for 30 days. privacy.html states both periods.
--
-- NOT CHANGED. A-06: job_health_status() keeps its anon grant (the keepalive and scheduled-job-alert workflows ask
-- it yes/no with the publishable key, 0113/0116), and client_error_report / feedback_submit keep theirs (the club
-- app's anonymous channels, insert-only and rate-limited). Each is in the reviewed-functions table with its reason.
--
-- Forward only.

-- ---------------------------------------------------------------- 1. self_export_account()
create or replace function public.self_export_account()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
  v_passkeys jsonb := '[]'::jsonb;
  v_factors jsonb := '[]'::jsonb;
begin
  if v_uid is null then raise exception 'not authorized' using errcode = 'P0001'; end if;
  if not public.aal_satisfied() then raise exception 'not authorized' using errcode = 'P0001'; end if;

  -- Auth tables differ between Supabase versions: each is read only where it exists, and in its own block, so a
  -- renamed column leaves that section empty instead of failing the whole export.
  if to_regclass('auth.webauthn_credentials') is not null then
    begin
      execute $q$select coalesce(jsonb_agg(jsonb_build_object('friendly_name', w.friendly_name, 'created_at', w.created_at,
                   'last_used_at', w.last_used_at) order by w.created_at), '[]'::jsonb)
                 from auth.webauthn_credentials w where w.user_id = $1$q$ into v_passkeys using v_uid;
    exception when others then v_passkeys := '[]'::jsonb;
    end;
  end if;
  if to_regclass('auth.mfa_factors') is not null then
    begin
      execute $q$select coalesce(jsonb_agg(jsonb_build_object('factor_type', f.factor_type, 'friendly_name', f.friendly_name,
                   'status', f.status, 'created_at', f.created_at) order by f.created_at), '[]'::jsonb)
                 from auth.mfa_factors f where f.user_id = $1$q$ into v_factors using v_uid;
    exception when others then v_factors := '[]'::jsonb;
    end;
  end if;

  select jsonb_build_object(
    'account_activity', (select jsonb_build_object('last_active_at', a.last_active_at, 'purge_warned_at', a.purge_warned_at)
                           from public.account_activity a where a.user_id = v_uid),
    'recovery_codes', (select coalesce(jsonb_agg(jsonb_build_object('kind', r.kind, 'created_at', r.created_at,
                          'expires_at', r.expires_at, 'used_at', r.used_at) order by r.kind), '[]'::jsonb)
                         from public.recovery_codes r where r.user_id = v_uid),
    'reset_request', (select jsonb_build_object('created_at', q.created_at, 'ready_at', q.ready_at, 'expires_at', q.expires_at,
                         'cancelled_at', q.cancelled_at, 'blocked_until', q.blocked_until)
                        from public.reset_requests q where q.user_id = v_uid),
    'passkeys', v_passkeys,
    'sign_in_factors', v_factors,
    'rate_limits', (select coalesce(jsonb_agg(jsonb_build_object('action', l.action, 'window_started_at', l.window_started_at,
                      'attempt_count', l.attempt_count) order by l.action), '[]'::jsonb)
                     from public.rate_limits l where l.user_id = v_uid),
    'invite_attempts', (select coalesce(jsonb_agg(jsonb_build_object('window_started_at', i.window_started_at,
                          'attempt_count', i.attempt_count, 'last_attempt_at', i.last_attempt_at)), '[]'::jsonb)
                         from public.invite_attempts i where i.user_id = v_uid),
    'request_idempotency', (select coalesce(jsonb_agg(jsonb_build_object('action', d.action, 'created_at', d.created_at)
                              order by d.created_at), '[]'::jsonb)
                             from public.request_idempotency d where d.user_id = v_uid),
    'circle_invites_created', (select coalesce(jsonb_agg(jsonb_build_object('club_id', c.club_id, 'created_at', c.created_at,
                                 'expires_at', c.expires_at, 'max_uses', c.max_uses, 'uses', c.uses) order by c.created_at), '[]'::jsonb)
                                from public.circle_invites c where c.created_by = v_uid),
    'invites', (select coalesce(jsonb_agg(jsonb_build_object('club_id', v.club_id, 'role', v.role, 'label', v.label,
                  'created_by_you', v.created_by = v_uid, 'redeemed_by_you', v.redeemed_by = v_uid,
                  'revoked_by_you', v.revoked_by = v_uid, 'created_at', v.created_at, 'expires_at', v.expires_at,
                  'redeemed_at', v.redeemed_at, 'revoked_at', v.revoked_at) order by v.created_at), '[]'::jsonb)
                 from public.invites v where v_uid in (v.created_by, v.redeemed_by, v.revoked_by))
  ) into v_out;
  return v_out;
end $$;
revoke all on function public.self_export_account() from public, anon;
grant execute on function public.self_export_account() to authenticated;
comment on function public.self_export_account() is
  'BL-134 (202612160001): the caller''s own rows in server-only tables, for the "download my data" file. Dates, counts and names only: never an HMAC, salt, token, code hash, credential or secret.';

-- ---------------------------------------------------------------- 2. narrower grants
revoke insert, update, delete on public.achievement_definitions from authenticated;
revoke select on public.analytics_events from authenticated;
revoke update on public.profiles from authenticated;
grant update (id, handle, display_name, emoji) on public.profiles to authenticated;

-- ---------------------------------------------------------------- 3. trigger functions are not callable
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------- 4. retention
create or replace function public.retention_purge_reports_and_attempts()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_total integer := 0; v_n integer;
begin
  delete from public.bug_reports where app = 'box-log' and created_at < now() - interval '12 months';
  get diagnostics v_n = row_count; v_total := v_total + v_n;
  delete from public.invite_attempts where last_attempt_at < now() - interval '30 days';
  get diagnostics v_n = row_count; v_total := v_total + v_n;
  return v_total;
end $$;
revoke all on function public.retention_purge_reports_and_attempts() from public, anon, authenticated;
grant execute on function public.retention_purge_reports_and_attempts() to service_role;
select cron.schedule('reports-and-attempts-purge', '53 4 * * *', $$select public.retention_purge_reports_and_attempts()$$);
