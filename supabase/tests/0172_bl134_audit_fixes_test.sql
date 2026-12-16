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
select ok((public.self_export_account() ? 'passkeys') and (public.self_export_account() ? 'account_activity'),
  'passkeys and account activity have their keys');
select tests.clear_auth();

select * from finish();
rollback;
