-- BL-142 (202612200002): the daily live check's test members.
--   1. live_check_member: needs BOTH the service-role flag and the reserved e-mail.
--   2. analytics_events: a test member's row is dropped; a real member's row is kept.
--   3. profiles: the handle prefix zz_livecheck_ is reserved for test members.
--   4. circle_members: a test member and a real member never share a circle.
--   5. live_check_reserve / bind / release: the registry and its atomic cap; live_check_hit: calls a minute.
--   6. live_check_leftovers: counts what still names a REGISTERED test member, refuses any other uuid; service_role only.

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

-- Fixtures: a flagged test member, a member who only has the prefix, a member who only has the flag.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data)
values
  ('00000000-0000-0000-0000-000000000000', 'bbbbbbbb-1420-4000-8000-000000000001', 'authenticated', 'authenticated',
   'zz_livecheck_a1b2c3@members.haimuniya.invalid', '$2a$10$rlshelpersfixturehashaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now(), now(), now(), '{"live_check": true}'),
  ('00000000-0000-0000-0000-000000000000', 'bbbbbbbb-1420-4000-8000-000000000002', 'authenticated', 'authenticated',
   'zz_livecheck_ffffff@members.haimuniya.invalid', '$2a$10$rlshelpersfixturehashaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now(), now(), now(), '{}'),
  ('00000000-0000-0000-0000-000000000000', 'bbbbbbbb-1420-4000-8000-000000000003', 'authenticated', 'authenticated',
   'flagonly@members.haimuniya.invalid', '$2a$10$rlshelpersfixturehashaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now(), now(), now(), '{"live_check": true}');

-- 1. The predicate -------------------------------------------------------------------------------------------
select ok(public.live_check_member('bbbbbbbb-1420-4000-8000-000000000001'), 'flag and reserved e-mail: a test member');
select ok(not public.live_check_member('bbbbbbbb-1420-4000-8000-000000000002'), 'the prefix alone is not enough');
select ok(not public.live_check_member('bbbbbbbb-1420-4000-8000-000000000003'), 'the flag alone is not enough');
select ok(not public.live_check_member(tests.uid('m1')), 'a real member is not');
select ok(not public.live_check_member(null), 'null is not');
select ok(not has_function_privilege('authenticated', 'public.live_check_member(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.live_check_member(uuid)', 'execute'),
  'no client role can call the predicate');

-- 2. Usage counts --------------------------------------------------------------------------------------------
select ok(exists (select 1 from pg_trigger where tgname = 'analytics_events_skip_live_check' and not tgisinternal),
  'analytics_events carries the skip trigger');
select ok(not has_function_privilege('authenticated', 'public.analytics_events_skip_live_check()', 'execute'),
  'its function is not callable by a client');
select tests.set_auth('bbbbbbbb-1420-4000-8000-000000000001');
select lives_ok($$ insert into public.analytics_events (id, event_name) values ('bbbbbbbb-1420-4000-8000-0000000000e1', 'community.feed_open') $$,
  'a test member''s usage event raises no error (the app is not disturbed)');
select tests.clear_auth();
select tests.set_auth(tests.uid('m1'));
select lives_ok($$ insert into public.analytics_events (id, event_name) values ('bbbbbbbb-1420-4000-8000-0000000000e2', 'community.feed_open') $$,
  'a real member''s usage event is accepted');
select tests.clear_auth();
select is((select count(*)::int from public.analytics_events where id = 'bbbbbbbb-1420-4000-8000-0000000000e1'), 0, 'the test member''s event was dropped');
select is((select count(*)::int from public.analytics_events where id = 'bbbbbbbb-1420-4000-8000-0000000000e2'), 1, 'the real member''s event was kept');

-- 3. Reserved handle -----------------------------------------------------------------------------------------
select lives_ok($$ insert into public.profiles (id, handle, display_name) values ('bbbbbbbb-1420-4000-8000-000000000001', 'zz_livecheck_a1b2c3', 'בדיקה חיה') $$,
  'a test member gets the reserved handle');
select throws_ok($$ insert into public.profiles (id, handle, display_name) values ('bbbbbbbb-1420-4000-8000-000000000002', 'zz_livecheck_ffffff', 'x') $$,
  '23505', 'handle_reserved', 'a member with only the prefix in the e-mail does not (23505, like a taken handle)');
select throws_ok($$ update public.profiles set handle = 'zz_livecheck_m1' where id = tests.uid('m1') $$,
  '23505', 'handle_reserved', 'a real member cannot rename into the prefix');

-- 4. Circle isolation --------------------------------------------------------------------------------------------
insert into public.clubs (id, name, type, created_by) values ('bbbbbbbb-1420-4000-8000-0000000000c1', 'bl142 real circle', 'friends', tests.uid('m1'));
insert into public.circle_members (club_id, user_id, role) values ('bbbbbbbb-1420-4000-8000-0000000000c1', tests.uid('m1'), 'owner');
select throws_ok($$ insert into public.circle_members (club_id, user_id) values ('bbbbbbbb-1420-4000-8000-0000000000c1', 'bbbbbbbb-1420-4000-8000-000000000001') $$,
  'P0001', 'live_check_isolation', 'a test member cannot join a circle with a real member');

insert into public.clubs (id, name, type, created_by) values ('bbbbbbbb-1420-4000-8000-0000000000c2', 'bl142 test circle', 'friends', 'bbbbbbbb-1420-4000-8000-000000000001');
insert into public.circle_members (club_id, user_id, role) values ('bbbbbbbb-1420-4000-8000-0000000000c2', 'bbbbbbbb-1420-4000-8000-000000000001', 'owner');
select throws_ok($$ insert into public.circle_members (club_id, user_id) values ('bbbbbbbb-1420-4000-8000-0000000000c2', tests.uid('m2')) $$,
  'P0001', 'live_check_isolation', 'a real member cannot join a test member''s circle');

-- 5. Registry, cap, rate ----------------------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.live_check_members', 'select')
      and not has_table_privilege('anon', 'public.live_check_members', 'select'), 'no client reads the registry');
select ok(not has_function_privilege('authenticated', 'public.live_check_reserve(text, integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.live_check_hit(integer)', 'execute'), 'no client reserves or counts calls');
delete from public.live_check_members;
select lives_ok($$ select public.live_check_reserve('zz_livecheck_a1b2c3', 2) $$, 'a first reservation');
select lives_ok($$ select public.live_check_bind('zz_livecheck_a1b2c3', 'bbbbbbbb-1420-4000-8000-000000000001') $$, 'bound to its user');
select lives_ok($$ select public.live_check_reserve('zz_livecheck_000001', 2) $$, 'a second one, inside the cap');
select throws_ok($$ select public.live_check_reserve('zz_livecheck_000002', 2) $$, 'P0001', 'too_many_test_members', 'the cap holds');
select throws_ok($$ select public.live_check_reserve('dana', 9) $$, '23514', null, 'only a reserved username');
select lives_ok($$ select public.live_check_release('zz_livecheck_000001', null) $$, 'release by username');
delete from public.live_check_rate;
select ok(public.live_check_hit(2) and public.live_check_hit(2) and not public.live_check_hit(2), 'the third call in a minute is refused at 2');

-- 6. Leftovers -------------------------------------------------------------------------------------------------
select ok(not has_function_privilege('authenticated', 'public.live_check_leftovers(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.live_check_leftovers(uuid)', 'execute'),
  'leftovers: no client role');
select ok(has_function_privilege('service_role', 'public.live_check_leftovers(uuid)', 'execute'), 'leftovers: service_role');
select throws_ok($$ select public.live_check_leftovers(tests.uid('m1')) $$, 'P0001', 'not_a_test_member', 'a real member''s rows are never counted');
select ok(public.live_check_leftovers('bbbbbbbb-1420-4000-8000-000000000001') ? 'public.profiles.id'
      and public.live_check_leftovers('bbbbbbbb-1420-4000-8000-000000000001') ? 'auth.users.id'
      and public.live_check_leftovers('bbbbbbbb-1420-4000-8000-000000000001') ? 'public.circle_members.user_id',
  'a live member is found in profiles, auth.users and circle_members');
delete from public.circle_members where user_id = 'bbbbbbbb-1420-4000-8000-000000000001';
delete from public.clubs where created_by = 'bbbbbbbb-1420-4000-8000-000000000001';
delete from public.profiles where id = 'bbbbbbbb-1420-4000-8000-000000000001';
delete from auth.users where id = 'bbbbbbbb-1420-4000-8000-000000000001';
select is(public.live_check_leftovers('bbbbbbbb-1420-4000-8000-000000000001'), '{}'::jsonb, 'after the deletion nothing is left (the registry row itself is not counted)');

select * from finish();
rollback;
