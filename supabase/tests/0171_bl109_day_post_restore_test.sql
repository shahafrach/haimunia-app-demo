-- BL-109 (202612150002): day_post_restore brings the caller's own removed day post back.
--   1. Grants: anon cannot execute, authenticated can.
--   2. The owner restores their own removed day post: live again, the same row, no post_create token.
--   3. Another member's removed day post cannot be restored by the caller (nothing found, nothing changed).
--   4. A circle the caller left: refused, the post stays removed.
--   5. A hidden post stays down; a live one or a missing one returns null.

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

-- A second circle m1 was in and left.
insert into public.clubs (id, name, type, created_by)
values ('10900000-0000-4000-8000-0000000000c2', 'Left circle', 'friends', tests.uid('m2'));
insert into public.circle_members (club_id, user_id, role)
values ('10900000-0000-4000-8000-0000000000c2', tests.uid('m2'), 'owner');

insert into public.workout_posts (id, author_id, club_id, source_type, source_record_id, visibility, occurred_on, status, deleted_at) values
  ('10900000-0000-4000-8000-000000000001', tests.uid('m1'), tests.circle(), 'strength_entry', 'day:2026-12-10', 'club', '2026-12-10', 'removed', now()),
  ('10900000-0000-4000-8000-000000000002', tests.uid('m2'), tests.circle(), 'strength_entry', 'day:2026-12-10', 'club', '2026-12-10', 'removed', now()),
  ('10900000-0000-4000-8000-000000000003', tests.uid('m1'), '10900000-0000-4000-8000-0000000000c2', 'strength_entry', 'day:2026-12-10', 'club', '2026-12-10', 'removed', now()),
  ('10900000-0000-4000-8000-000000000004', tests.uid('m1'), tests.circle(), 'strength_entry', 'day:2026-12-11', 'club', '2026-12-11', 'hidden', now()),
  ('10900000-0000-4000-8000-000000000005', tests.uid('m1'), tests.circle(), 'strength_entry', 'day:2026-12-12', 'club', '2026-12-12', 'active', null);

-- 1. Grants -------------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.day_post_restore(uuid,date)', 'execute'), 'anon cannot execute day_post_restore');
select ok(not has_function_privilege('public', 'public.day_post_restore(uuid,date)', 'execute'), 'public cannot execute day_post_restore');
select ok(has_function_privilege('authenticated', 'public.day_post_restore(uuid,date)', 'execute'), 'authenticated can');
set local role anon;
select throws_ok($$ select public.day_post_restore('cccccccc-0000-4000-8000-00000000000a', '2026-12-10') $$, '42501', null,
  'an anon call is refused by the grant');
reset role;

-- 2. The owner restores their own removed day post ------------------------------------------------------
create temp table tokens_before as
  select coalesce((select attempt_count from public.rate_limits where user_id = tests.uid('m1') and action = 'post_create'), 0) as n;
select tests.set_auth(tests.uid('m1'));
select is(public.day_post_restore(tests.circle(), '2026-12-10'), '10900000-0000-4000-8000-000000000001'::uuid,
  'the owner restores their own removed day post and gets its id');
select tests.clear_auth();
select is((select status::text from public.workout_posts where id = '10900000-0000-4000-8000-000000000001'), 'active', 'it is active again');
select ok((select deleted_at is null from public.workout_posts where id = '10900000-0000-4000-8000-000000000001'), 'and no longer deleted');
select is((select count(*)::int from public.workout_posts where author_id = tests.uid('m1') and club_id = tests.circle() and source_record_id = 'day:2026-12-10'), 1,
  'the same row, no second post');
select is(coalesce((select attempt_count from public.rate_limits where user_id = tests.uid('m1') and action = 'post_create'), 0), (select n from tokens_before),
  'a restore spends no post_create token');
select tests.set_auth(tests.uid('m1'));
select lives_ok($$ update public.workout_posts set title = 'Squat' where id = '10900000-0000-4000-8000-000000000001' $$,
  'the owner can write the day''s content to it again');
select is((select count(*)::int from public.workout_posts where id = '10900000-0000-4000-8000-000000000001'), 1, 'and sees it again');

-- 3. Another member's removed day post --------------------------------------------------------------------
-- The lookup is by the caller's own author_id: m1 asking for the day m2 removed finds m1's own row only.
select tests.clear_auth();
delete from public.workout_posts where id = '10900000-0000-4000-8000-000000000001';
select tests.set_auth(tests.uid('m1'));
select is(public.day_post_restore(tests.circle(), '2026-12-10'), null::uuid, 'a day only another member removed: nothing to restore');
select tests.clear_auth();
select is((select status::text from public.workout_posts where id = '10900000-0000-4000-8000-000000000002'), 'removed', 'the other member''s post stays removed');

-- 4. A circle the caller left -----------------------------------------------------------------------------
select tests.set_auth(tests.uid('m1'));
select throws_ok($$ select public.day_post_restore('10900000-0000-4000-8000-0000000000c2', '2026-12-10') $$, 'P0001', 'not authorized',
  'a circle the caller is not in now is refused');
select tests.clear_auth();
select is((select status::text from public.workout_posts where id = '10900000-0000-4000-8000-000000000003'), 'removed', 'and the post stays removed');

-- 5. Hidden, live, missing --------------------------------------------------------------------------------
select tests.set_auth(tests.uid('m1'));
select throws_ok($$ select public.day_post_restore(tests.circle(), '2026-12-11') $$, 'P0001', 'post is not available',
  'a hidden post stays down');
select is(public.day_post_restore(tests.circle(), '2026-12-12'), null::uuid, 'a live post: nothing to restore');
select is(public.day_post_restore(tests.circle(), '2026-01-01'), null::uuid, 'no post at all: nothing to restore');
select tests.clear_auth();

select * from finish();
rollback;
