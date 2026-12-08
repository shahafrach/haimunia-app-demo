-- Couple and friends invites carry the short join code (202612080001, BL-12a; the club's code is 202611180002/3).
-- create_circle_invite_with_code returns {token, code} once; create_circle_invite keeps returning the token and its
-- row has a code too. join_circle (unchanged) takes either. Expiry, uses, wrong codes, the per-account, per-IP and
-- global limits, and cross-circle.
--
--   Couple C:  m1 (owner)
--   Friends F: m2 (owner)            joiners: m3, norec, admin, coach; owner spends its attempts

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

select tests.clear_auth();
delete from public.circle_members;
delete from public.circle_invites;
delete from public.clubs;
delete from public.transfer_attempts where action in ('join_code', 'join_code_wrong');

create function tests.cid() returns uuid language sql immutable as $$ select 'c1200000-0000-4000-8000-00000000000c'::uuid $$;
create function tests.fid() returns uuid language sql immutable as $$ select 'f1200000-0000-4000-8000-00000000000f'::uuid $$;
grant execute on function tests.cid() to authenticated, anon, service_role;
grant execute on function tests.fid() to authenticated, anon, service_role;
insert into public.clubs (id, name, type, created_by) values
  (tests.cid(), 'Couple C', 'couple', tests.uid('m1')),
  (tests.fid(), 'Friends F', 'friends', tests.uid('m2'));
insert into public.circle_members (club_id, user_id, role) values
  (tests.cid(), tests.uid('m1'), 'owner'),
  (tests.fid(), tests.uid('m2'), 'owner');

-- =====================================================================================================
-- 1. Grants: authenticated only; the result shape
-- =====================================================================================================
select ok(not has_function_privilege('anon', 'public.create_circle_invite_with_code(uuid, integer)', 'execute'), 'with_code: not callable by anon');
select ok(has_function_privilege('authenticated', 'public.create_circle_invite_with_code(uuid, integer)', 'execute'), 'with_code: callable by authenticated');
select ok(not has_function_privilege('anon', 'public.create_circle_invite(uuid, integer)', 'execute'), 'create_circle_invite: still not callable by anon');

select tests.set_auth(tests.uid('m3'));
select throws_ok($$ select public.create_circle_invite_with_code(tests.fid()) $$, 'P0001', 'not authorized', 'a non-member cannot invite to F');

select tests.set_auth(tests.uid('m2'));
select public.create_circle_invite_with_code(tests.fid(), 2) as inv1 \gset
select ok((:'inv1'::jsonb ->> 'token') ~ '^[0-9a-f]{64}$', 'the owner of F gets the token');
select ok((:'inv1'::jsonb ->> 'code') ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$', 'and an 8-character code from the 31 unambiguous characters');
select (:'inv1'::jsonb ->> 'token') as tok1, (:'inv1'::jsonb ->> 'code') as code1 \gset
select tests.clear_auth();
select is((select code_hash from public.circle_invites where token_hash = encode(extensions.digest(:'tok1', 'sha256'), 'hex')),
  public.join_code_hmac(:'code1'), 'the code is on the token''s own row, stored as its HMAC under the Vault key');
select ok(not exists (select 1 from public.circle_invites i where i.code_hash in (:'code1', encode(extensions.digest(:'code1', 'sha256'), 'hex'))),
  'never the code itself, nor its plain sha256');
select ok((select expires_at between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days' + interval '1 minute'
             from public.circle_invites where code_hash = public.join_code_hmac(:'code1')), 'the code lives the token''s 7 days');
select is((select max_uses from public.circle_invites where code_hash = public.join_code_hmac(:'code1')), 2, 'and has the token''s use limit');

-- create_circle_invite keeps its contract (the token only), and its row gets a code too.
select tests.set_auth(tests.uid('m1'));
select public.create_circle_invite(tests.cid()) as ctok \gset
select ok(:'ctok' ~ '^[0-9a-f]{64}$', 'create_circle_invite still returns only the token');
select tests.clear_auth();
select ok((select code_hash ~ '^[0-9a-f]{64}$' from public.circle_invites where token_hash = encode(extensions.digest(:'ctok', 'sha256'), 'hex')),
  'and its row carries a code as well');
select is((select max_uses from public.circle_invites where club_id = tests.cid()), 1, 'a couple invite has one use, as before');

-- =====================================================================================================
-- 2. Joining with the code; cross-circle
-- =====================================================================================================
select tests.set_auth(tests.uid('m3'));
select is(public.join_circle(lower(substr(:'code1', 1, 4)) || ' - ' || substr(:'code1', 5, 4)) ->> 'status', 'joined',
  'm3 joins with the code in lower case, with a space and a dash');
select is(public.join_circle(:'code1') ->> 'status', 'already_member', 'the code again: already_member');
select tests.clear_auth();
select is((select count(*)::int from public.circle_members where user_id = tests.uid('m3') and club_id = tests.fid()), 1, 'm3 is in F');
select is((select count(*)::int from public.circle_members where user_id = tests.uid('m3') and club_id <> tests.fid()), 0,
  'and in no other circle: the code named F, nothing else');

select tests.set_auth(tests.uid('norec'));
select is(public.join_circle(:'tok1') ->> 'status', 'joined', 'the token on the same row still works');
select tests.clear_auth();
select is((select uses from public.circle_invites where code_hash = public.join_code_hmac(:'code1')), 2, 'code and token count uses on one row');

-- Uses: the row is spent (2 of 2).
select tests.set_auth(tests.uid('admin'));
select is(public.join_circle(:'code1') ->> 'status', 'invalid', 'uses spent: the code is refused');

-- Cross-circle: F's code never opens C, and C's own invite is a different code.
select tests.set_auth(tests.uid('m2'));
select public.create_circle_invite_with_code(tests.fid()) ->> 'code' as code_f \gset
select tests.set_auth(tests.uid('m1'));
select public.create_circle_invite_with_code(tests.cid()) ->> 'code' as code_c \gset
select isnt(:'code_f'::text, :'code_c'::text, 'two invites, two codes');
select tests.set_auth(tests.uid('admin'));
select is(public.join_circle(:'code_c') ->> 'status', 'joined', 'admin joins C with C''s code');
select tests.set_auth(tests.uid('coach'));
select is(public.join_circle(:'code_c') ->> 'status', 'invalid', 'C''s code is spent (a couple invite has one use)');
select is(public.join_circle(:'code_f') ->> 'status', 'joined', 'F''s code opens F');
select tests.clear_auth();
select is((select count(*)::int from public.circle_members where user_id = tests.uid('admin') and club_id = tests.cid()), 1, 'admin is in C');
select is((select count(*)::int from public.circle_members where user_id = tests.uid('admin') and club_id = tests.fid()), 0, 'and not in F');
select is((select count(*)::int from public.circle_members where user_id = tests.uid('coach') and club_id = tests.fid()), 1, 'coach is in F');
select is((select count(*)::int from public.circle_members where user_id = tests.uid('coach') and club_id = tests.cid()), 0, 'and not in C');

-- Expiry
select tests.clear_auth();
update public.circle_invites set expires_at = now() - interval '1 minute' where code_hash = public.join_code_hmac(:'code_f');
select tests.set_auth(tests.uid('m1'));
select is(public.join_circle(:'code_f') ->> 'status', 'invalid', 'expired: the code is refused');
select tests.clear_auth();
update public.circle_invites set expires_at = now() + interval '1 day' where code_hash = public.join_code_hmac(:'code_f');

-- =====================================================================================================
-- 3. Wrong codes and the limits (202611180003, 202611190001), now guarding every circle's codes
-- =====================================================================================================
select tests.set_auth(tests.uid('owner'));
select is(public.join_circle('ZZZZ2345') ->> 'status', 'invalid', 'a well-formed wrong code: invalid');
select tests.clear_auth(); -- transfer_attempts has no client grants: read it as the test owner
select ok((select attempt_count from public.transfer_attempts where ip_hash = repeat('0', 64) and action = 'join_code_wrong') >= 1,
  'and counted against the global ceiling');
select tests.set_auth(tests.uid('owner'));
select is(public.join_circle('ABCD2340') ->> 'status', 'invalid', 'a 0 (not in the alphabet): invalid');
-- Per account: 10 attempts an hour, a wrong code counts; then even a right code waits.
select is((select count(*)::int from (select public.join_circle('ZZZZ2345') ->> 'status' s from generate_series(1, 12)) x where s = 'rate_limited') > 0,
  true, 'wrong codes run into the per-account limit');
select is(public.join_circle(:'code_f') ->> 'status', 'rate_limited', 'then the right code waits too');

-- Per address: 20 code attempts an hour from one cf-connecting-ip; the token is not limited by it.
select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.12"}', true);
select tests.set_auth(tests.uid('m1'));
select is(public.join_circle('ZZZZ2346') ->> 'status', 'invalid', 'a first code attempt from this address counts');
select tests.clear_auth();
update public.transfer_attempts set attempt_count = 20 where action = 'join_code' and ip_hash <> repeat('0', 64);
select tests.set_auth(tests.uid('m1'));
select is(public.join_circle(:'code_f') ->> 'status', 'rate_limited', 'the address used its 20: the right code waits');

-- Global ceiling: 3000 wrong codes an hour stop every code, from any address; the token still joins.
select set_config('request.headers', '{"cf-connecting-ip": "198.51.100.12"}', true);
select tests.clear_auth();
update public.transfer_attempts set attempt_count = 3000 where ip_hash = repeat('0', 64) and action = 'join_code_wrong';
select tests.set_auth(tests.uid('m1'));
select is(public.join_circle(:'code_f') ->> 'status', 'rate_limited', 'at the global ceiling a code waits, from a fresh address');
select tests.set_auth(tests.uid('m2'));
select public.create_circle_invite(tests.fid()) as ftok \gset
select tests.set_auth(tests.uid('m1'));
select is(public.join_circle(:'ftok') ->> 'status', 'joined', 'the long token is not held by the ceiling');
select set_config('request.headers', '', true);

select * from finish();
rollback;
