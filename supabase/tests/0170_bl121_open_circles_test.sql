-- BL-121 (202612150001): anyone signed up may create a circle; anonymous callers of the error report and
-- the feedback box have their own daily pool.
--   1. A signed-up person with no invite and no founder code creates a profile and then a circle.
--   2. An anonymous session with no invite can do neither; anon has no execute at all.
--   3. 5 circles a day per user, on top of 10 an hour.
--   4. Joining someone's circle still needs an invite: the new owner reads nothing of another circle,
--      and join_circle refuses a made-up token.
--   5. Anon (no session or an anonymous one) stops at its own pool; a signed-up caller still gets through.
-- No new table: the cross-circle test (0138) needs no new row.

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

create temp table tok (k text primary key, v text);
grant all on tok to authenticated;

-- s1: signed up (is_anonymous false), no invite, no redemption, no profile yet. a1: an anonymous session.
insert into auth.users (instance_id, id, aud, role, email, is_anonymous, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', '12100000-0000-4000-8000-000000000051', 'authenticated', 'authenticated', 's1@members.haimuniya.invalid', false, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '12100000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', null, true, now(), now());

-- 1. Grants -------------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.create_circle(text,text,text)', 'execute'), 'anon cannot execute create_circle');
select ok(has_function_privilege('authenticated', 'public.create_circle(text,text,text)', 'execute'), 'authenticated can');
select ok(not has_function_privilege('anon', 'public.caller_is_signed_up()', 'execute'), 'anon cannot execute caller_is_signed_up');

-- 2. An anonymous session with no invite: no profile, no circle ----------------------------------------
select tests.set_auth('12100000-0000-4000-8000-0000000000a1');
select ok(not public.caller_is_signed_up(), 'an anonymous session is not signed up');
select throws_ok($$ insert into public.profiles (id, handle, display_name) values ('12100000-0000-4000-8000-0000000000a1', 'anon_x', 'Anon') $$,
  '42501', null, 'an anonymous session with no invite cannot create a profile');
select throws_ok($$ select public.create_circle('friends', 'Nope', null) $$, 'P0001', 'not authorized',
  'an anonymous session with no invite cannot create a circle');
select tests.clear_auth();
-- Even with a profile row (made by the superuser), an anonymous session with no invite is refused.
insert into public.profiles (id, handle, display_name) values ('12100000-0000-4000-8000-0000000000a1', 'anon_x', 'Anon');
select tests.set_auth('12100000-0000-4000-8000-0000000000a1');
select throws_ok($$ select public.create_circle('friends', 'Nope', null) $$, 'P0001', 'not authorized',
  'an anonymous session with a profile but no invite cannot create a circle either');
select tests.clear_auth();
select is((select count(*)::int from public.clubs where name = 'Nope'), 0, 'and no circle row was left behind');

-- 3. Signed up, no invite: profile, then a circle, without a code ----------------------------------------
select tests.set_auth('12100000-0000-4000-8000-000000000051');
select ok(public.caller_is_signed_up(), 'a signed-up account is signed up');
select lives_ok($$ insert into public.profiles (id, handle, display_name) values ('12100000-0000-4000-8000-000000000051', 'open_s1', 'S1') $$,
  'a signed-up person with no invite creates their own profile');
select throws_ok($$ insert into public.profiles (id, handle, display_name) values ('12100000-0000-4000-8000-0000000000b1', 'other_x', 'X') $$,
  '42501', null, 'but only their own');
insert into tok select 'c1', public.create_circle('friends', 'Open circle', null)::text;
select tests.clear_auth();
select is((select count(*)::int from public.invite_redemptions where user_id = '12100000-0000-4000-8000-000000000051'), 0, 'with no redemption and no founder code');
select is((select role from public.circle_members where club_id = (select v::uuid from tok where k = 'c1') and user_id = '12100000-0000-4000-8000-000000000051'),
  'owner', 'they created a circle and own it');

-- 4. Joining still needs an invite ----------------------------------------------------------------------
select tests.set_auth('12100000-0000-4000-8000-000000000051');
select is((select count(*)::int from public.clubs where id = tests.circle()), 0, 'the new owner sees nothing of another circle');
select is((select count(*)::int from public.circle_members where club_id = tests.circle()), 0, 'nor its roster');
select is(public.join_circle(repeat('f', 64)) ->> 'status', 'invalid', 'join_circle without a real invite is refused');
select tests.clear_auth();
select is((select count(*)::int from public.circle_members where club_id = tests.circle() and user_id = '12100000-0000-4000-8000-000000000051'), 0,
  'and they are not in that circle');

-- 5. 5 circles a day ----------------------------------------------------------------------------------
select tests.set_auth('12100000-0000-4000-8000-000000000051');
select lives_ok($$ select public.create_circle('friends', 'D' || g, null) from generate_series(2, 5) g $$, 'circles 2 to 5 of the day are fine');
select throws_ok($$ select public.create_circle('friends', 'D6', null) $$, 'P0001', 'rate_limited', 'the 6th of the day is refused');
select tests.clear_auth();
-- The hourly counter is not what stopped it: clear it and the day still holds.
delete from public.rate_limits where user_id = '12100000-0000-4000-8000-000000000051' and action = 'create_circle';
select tests.set_auth('12100000-0000-4000-8000-000000000051');
select throws_ok($$ select public.create_circle('friends', 'D6', null) $$, 'P0001', 'rate_limited', 'the daily cap holds on its own');
select throws_ok($$ select public.create_circle('friends', '   ', null) $$, 'P0001', 'a circle needs a name', 'input checks run before the counters');
select tests.clear_auth();
select is((select count(*)::int from public.clubs where created_by = '12100000-0000-4000-8000-000000000051'), 5, 'five circles, no more');
-- A new day: the window restarts.
update public.rate_limits set window_started_at = now() - interval '25 hours'
 where user_id = '12100000-0000-4000-8000-000000000051' and action = 'create_circle_day';
select tests.set_auth('12100000-0000-4000-8000-000000000051');
select lives_ok($$ select public.create_circle('friends', 'Next day', null) $$, 'the next day it works again');
select tests.clear_auth();

-- 6. Anon pools for errors and feedback ----------------------------------------------------------------
delete from public.client_error_reports;
delete from public.app_feedback;
delete from public.transfer_attempts where action in ('client_error_ip', 'feedback_ip', 'feedback_device', 'client_error_anon', 'feedback_anon');
create function tests.hdr(p_ip text) returns void language plpgsql as $fn$
begin
  perform set_config('request.headers', json_build_object('origin', 'https://box-log.pages.dev', 'cf-connecting-ip', p_ip)::text, true);
end $fn$;
create function tests.err2() returns void language sql as $fn$
  select public.client_error_report('3.12.0', 'add', 'error', 'TypeError', 'x', 'app.js', 1, 1, 'abcd1234')
$fn$;
create function tests.fb2(p_device text) returns void language sql as $fn$
  select public.feedback_submit('3.12.0', 'add', 'ios', true, 'משהו', p_device)
$fn$;
grant execute on function tests.hdr(text), tests.err2(), tests.fb2(text) to anon, authenticated;
create function tests.err_n() returns integer language sql stable security definer set search_path = '' as $fn$ select count(*)::int from public.client_error_reports $fn$;
create function tests.fb_n() returns integer language sql stable security definer set search_path = '' as $fn$ select count(*)::int from public.app_feedback $fn$;
grant execute on function tests.err_n(), tests.fb_n() to anon, authenticated;

-- The anon pools stand one short of full (as if many IPs had used them today).
insert into public.transfer_attempts (ip_hash, action, window_started_at, attempt_count) values
  (repeat('0', 64), 'client_error_anon', now(), 499),
  (repeat('0', 64), 'feedback_anon', now(), 99);

set local role anon;
select tests.hdr('203.0.113.21');
select tests.err2();
select tests.err2();
select tests.fb2('dev-aaaaaaaaaaaaaaa1');
select tests.fb2('dev-aaaaaaaaaaaaaaa2');
select tests.clear_auth();
select is(tests.err_n(), 1, 'anon errors: the 500th of the anon pool is stored, the 501st is dropped quietly');
select is(tests.fb_n(), 1, 'anon feedback: the 100th of the anon pool is stored, the 101st is dropped quietly');

-- An anonymous session counts in the same pool.
select tests.set_auth('12100000-0000-4000-8000-0000000000a1');
select tests.hdr('203.0.113.22');
select tests.err2();
select tests.fb2('dev-aaaaaaaaaaaaaaa3');
select tests.clear_auth();
select is(tests.err_n(), 1, 'an anonymous session is in the anon error pool');
select is(tests.fb_n(), 1, 'and in the anon feedback pool');

-- A signed-up member is not.
select tests.set_auth('12100000-0000-4000-8000-000000000051');
select tests.hdr('203.0.113.23');
select tests.err2();
select tests.fb2('dev-aaaaaaaaaaaaaaa4');
select tests.clear_auth();
select is(tests.err_n(), 2, 'a signed-up member still reports an error when the anon pool is full');
select is(tests.fb_n(), 2, 'and still sends feedback');
select is((select attempt_count from public.transfer_attempts where action = 'client_error_anon'), 502, 'the member did not touch the anon error pool');
select is((select attempt_count from public.transfer_attempts where action = 'feedback_anon'), 102, 'nor the anon feedback pool');

select * from finish();
rollback;
