-- Q-70 (202611290001): the first-run funnel events are accepted from the club app, like the other counts;
-- an unknown event is still refused, a funnel event still cannot carry a screen, and anon still reads nothing.

create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions;
select * from no_plan();

select set_config('request.headers', '{"origin": "https://haimunia.pages.dev"}', true);
set local role anon;
select lives_ok(format($f$ insert into public.training_log_usage (device_id, event, screen) values ('e7000000-0000-4000-8000-%s', %L, '') $f$,
    lpad(n::text, 12, '0'), e),
  'anon counts ' || e)
  from unnest(array['invite_opened', 'standalone_first_launch', 'invite_handoff_success', 'invite_handoff_failed',
    'manual_code_used', 'passkey_started', 'passkey_completed', 'passkey_cancelled', 'migration_started',
    'migration_completed', 'migration_skipped', 'dashboard_reached', 'recovery_saved', 'first_workout_logged']) with ordinality as t(e, n);
select throws_ok($$ insert into public.training_log_usage (device_id, event, screen) values ('e7000000-0000-4000-8000-000000000099', 'signed_up', '') $$,
  '23514', null, 'an event outside the list is refused');
select throws_ok($$ insert into public.training_log_usage (device_id, event, screen) values ('e7000000-0000-4000-8000-000000000098', 'passkey_started', 'add') $$,
  '23514', null, 'a funnel event carries no screen');
select throws_ok($$ select count(*) from public.training_log_usage $$, '42501', null, 'anon still cannot read a row');
reset role;
select set_config('request.headers', '', true);
select is((select count(*)::int from public.training_log_usage where device_id::text like 'e7000000-%'), 14, 'all fourteen stored, one row each');
select is((select count(*)::int from public.training_log_usage where device_id::text like 'e7000000-%' and app = 'club'), 14, 'each as the club app');

select * from finish();
rollback;
