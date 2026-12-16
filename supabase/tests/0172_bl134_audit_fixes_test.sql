-- BL-134 (202612160001): the BL-45 audit fixes in the database.
--   1. self_export_account() returns the caller's own server-only rows, never another member's, and never a hash,
--      salt, token or credential. anon cannot call it.
--   2. Narrower grants: no achievement_definitions writes, no analytics_events read, and profiles UPDATE only on
--      (id, handle, display_name, emoji), so deleted_at cannot be cleared by its member.
--   3. No SECURITY DEFINER trigger function is executable by a client role.
--   4. The daily purge deletes bug reports older than 12 months and invite attempts idle for 30 days.

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

-- 1. self_export_account ------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.self_export_account()', 'execute'), 'anon cannot execute self_export_account');
select ok(has_function_privilege('authenticated', 'public.self_export_account()', 'execute'), 'authenticated can');

insert into public.rate_limits (user_id, action, attempt_count) values (tests.uid('m1'), 'bl134_probe', 2), (tests.uid('m2'), 'bl134_other', 9);
insert into public.recovery_codes (user_id, kind, code_hmac) values (tests.uid('m1'), 'recovery', 'bl134-secret-hmac')
  on conflict (user_id, kind) do update set code_hmac = excluded.code_hmac;

select tests.set_auth(tests.uid('m1'));
select ok((public.self_export_account() -> 'rate_limits') @> '[{"action": "bl134_probe", "attempt_count": 2}]'::jsonb,
  'the caller''s own rate-limit row is in the export');
select ok(not (public.self_export_account()::text like '%bl134_other%'), 'another member''s row is not');
select ok(jsonb_array_length(public.self_export_account() -> 'recovery_codes') >= 1, 'the recovery code is listed');
select ok(not (public.self_export_account()::text like '%bl134-secret-hmac%'), 'its HMAC is not');
select ok((select bool_and(public.self_export_account() ? k) from unnest(array['account_activity', 'recovery_codes',
    'reset_request', 'rate_limits', 'invite_attempts', 'request_idempotency', 'circle_invites_created', 'invites',
    'passkeys', 'sign_in_factors']) k), 'every export section has its key');
select ok(jsonb_typeof(public.self_export_account() -> 'passkeys') = 'array'
      and jsonb_typeof(public.self_export_account() -> 'sign_in_factors') = 'array', 'the auth sections are arrays');
select tests.clear_auth();
-- A failed auth-table read (a renamed column) empties only its own section, never the whole export.
select is((select array_length(regexp_split_to_array(p.prosrc, 'exception when others'), 1) - 1
             from pg_proc p where p.oid = 'public.self_export_account()'::regprocedure), 2,
  'each auth-table read has its own exception block');

-- 2. Grants -------------------------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.achievement_definitions', 'insert')
      and not has_table_privilege('authenticated', 'public.achievement_definitions', 'update')
      and not has_table_privilege('authenticated', 'public.achievement_definitions', 'delete'),
  'authenticated has no write grant on achievement_definitions');
select ok(has_table_privilege('authenticated', 'public.achievement_definitions', 'select'), 'it still reads them');
select ok(not has_table_privilege('authenticated', 'public.analytics_events', 'select'), 'analytics_events is write-only');
select ok(has_table_privilege('authenticated', 'public.analytics_events', 'insert'), 'and still takes an insert');
select ok(has_column_privilege('authenticated', 'public.profiles', 'display_name', 'update')
      and has_column_privilege('authenticated', 'public.profiles', 'emoji', 'update'),
  'a member still edits name and emoji');
select ok(not has_column_privilege('authenticated', 'public.profiles', 'deleted_at', 'update')
      and not has_column_privilege('authenticated', 'public.profiles', 'created_at', 'update')
      and not has_column_privilege('authenticated', 'public.profiles', 'recovery_verified_at', 'update'),
  'deleted_at, created_at and recovery_verified_at are not client-updatable');

update public.profiles set deleted_at = now() where id = tests.uid('m2');
select tests.set_auth(tests.uid('m2'));
select throws_ok($$ update public.profiles set deleted_at = null where id = tests.uid('m2') $$, '42501', null,
  'a member who asked for deletion cannot clear deleted_at');
select lives_ok($$ update public.profiles set display_name = 'BL134' where id = tests.uid('m1') $$,
  'a name update names only granted columns');
select tests.clear_auth();

-- 3. Trigger functions --------------------------------------------------------------------------------
select is_empty($$
  select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and p.prorettype = 'trigger'::regtype
     and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) $$,
  'no SECURITY DEFINER trigger function is executable by authenticated or anon');

-- 4. Retention ----------------------------------------------------------------------------------------
delete from public.invite_attempts where user_id in (tests.uid('m1'), tests.uid('m2'));
insert into public.bug_reports (reporter_id, body, created_at, app) values
  (tests.uid('m1'), 'bl134 old', now() - interval '13 months', 'box-log'),
  (tests.uid('m1'), 'bl134 new', now() - interval '11 months', 'box-log'),
  (tests.uid('m1'), 'bl134 club', now() - interval '13 months', 'club');
insert into public.invite_attempts (user_id, actor_key_hash, window_started_at, last_attempt_at) values
  (tests.uid('m1'), repeat('e', 64), now() - interval '31 days', now() - interval '31 days'),
  (tests.uid('m2'), repeat('f', 64), now() - interval '1 day', now() - interval '1 day');
select ok(public.retention_purge_reports_and_attempts() >= 2, 'the purge deletes the old report and the idle attempt');
select is((select count(*)::int from public.bug_reports where body like 'bl134 %' and app = 'box-log'), 1, 'the report under 12 months stays');
select is((select count(*)::int from public.bug_reports where body = 'bl134 club'), 1, 'a club report is not purged');
select is((select count(*)::int from public.invite_attempts where user_id = tests.uid('m2')), 1, 'the recent attempt stays');
select ok(exists (select 1 from cron.job where jobname = 'reports-and-attempts-purge'), 'the purge is scheduled');
select ok(not has_function_privilege('authenticated', 'public.retention_purge_reports_and_attempts()', 'execute'),
  'the purge is not callable by authenticated');

select * from finish();
rollback;
