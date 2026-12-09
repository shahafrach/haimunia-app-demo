-- BL-63 (202612090001): delete wins on private_records. A write that would
-- clear deleted_at keeps the row deleted unless its own updated_at is newer
-- than the deletion. Payloads here carry no device stamp on purpose: that is
-- the case 202609160001's stale-write trigger let through.

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

select has_trigger('public', 'private_records', 'private_records_delete_wins', 'the delete-wins trigger exists');
select ok(
  'private_records_delete_wins' < 'private_records_reject_stale_write'
  and 'private_records_delete_wins' < 'private_records_touch',
  'it fires before the stale-write and touch triggers (by name), so it sees the client''s updated_at');
select is(
  (select p.prosecdef from pg_proc p where p.oid = 'public.private_records_delete_wins()'::regprocedure),
  false, 'the function is security invoker');
select is(
  (select p.proconfig from pg_proc p where p.oid = 'public.private_records_delete_wins()'::regprocedure),
  array['search_path=""'], 'with an empty search_path');
select ok(
  not has_function_privilege('anon', 'public.private_records_delete_wins()', 'execute')
  and not has_function_privilege('authenticated', 'public.private_records_delete_wins()', 'execute'),
  'no client role may call it');

-- The upsert flushOutbox() sends (cloud.js), as a statement.
create function tests.bl63_push(p_user uuid, p_id text, p_deleted timestamptz, p_updated timestamptz)
returns void language sql as $$
  insert into public.private_records (user_id, record_type, record_id, payload, deleted_at, updated_at)
  values (p_user, 'movement', p_id, '{"name":"x"}', p_deleted, p_updated)
  on conflict (user_id, record_type, record_id)
  do update set payload = excluded.payload, deleted_at = excluded.deleted_at, updated_at = excluded.updated_at;
$$;
grant execute on function tests.bl63_push(uuid, text, timestamptz, timestamptz) to authenticated;

create function tests.bl63_deleted(p_user uuid, p_id text) returns boolean language sql security definer
set search_path = '' as $$
  select r.deleted_at is not null from public.private_records r
  where r.user_id = p_user and r.record_type = 'movement' and r.record_id = p_id;
$$;
grant execute on function tests.bl63_deleted(uuid, text) to authenticated;

-- ---- m1, under RLS -------------------------------------------------------------------------------------------------
select tests.set_auth(tests.uid('m1'));

select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', null, '2026-01-01 10:00+00') $$, 'm1 creates a record');
select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', '2026-01-02 10:00+00', '2026-01-02 10:00+00') $$, 'm1 deletes it');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'deleted');

select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', null, '2026-01-01 12:00+00') $$,
  'a stale upsert (queued before the delete) raises nothing');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'stale upsert: the row stays deleted');

select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', null, '2026-01-02 10:00+00') $$,
  'an upsert stamped exactly at the deletion raises nothing');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'equal stamp: the row stays deleted');

select lives_ok($$ update public.private_records set deleted_at = null
                   where user_id = tests.uid('m1') and record_id = 'mv-1' $$,
  'an update that clears deleted_at without its own updated_at raises nothing');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'no updated_at of its own: the row stays deleted');

select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', null, '2026-01-03 10:00+00') $$,
  'a fresher upsert (made after the delete: an undo or a real edit)');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), false, 'fresher upsert: the row is restored');

-- A delete still lands on a live row, and the rule holds again after it.
select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', '2026-01-04 10:00+00', '2026-01-04 10:00+00') $$, 'deleted again');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'deleted again');
select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', null, '2026-01-03 10:00+00') $$, 'the earlier restore, replayed');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'a replayed older restore does not undo the newer delete');

-- ---- m2, another owner, under RLS ----------------------------------------------------------------------------------
select tests.set_auth(tests.uid('m2'));

select lives_ok($$ update public.private_records set deleted_at = null, updated_at = '2027-01-01 00:00+00'
                   where user_id = tests.uid('m1') and record_id = 'mv-1' $$,
  'm2 tries to restore m1''s row (RLS hides it)');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'm1''s row stays deleted');

select lives_ok($$ select tests.bl63_push(tests.uid('m2'), 'mv-1', null, '2026-01-01 10:00+00') $$, 'm2 creates their own record with the same id');
select lives_ok($$ select tests.bl63_push(tests.uid('m2'), 'mv-1', '2026-01-02 10:00+00', '2026-01-02 10:00+00') $$, 'm2 deletes it');
select lives_ok($$ select tests.bl63_push(tests.uid('m2'), 'mv-1', null, '2026-01-01 12:00+00') $$, 'm2 pushes a stale copy');
select is(tests.bl63_deleted(tests.uid('m2'), 'mv-1'), true, 'm2: stale upsert, the row stays deleted');
select lives_ok($$ select tests.bl63_push(tests.uid('m2'), 'mv-1', null, '2026-01-03 10:00+00') $$, 'm2 pushes a fresher copy');
select is(tests.bl63_deleted(tests.uid('m2'), 'mv-1'), false, 'm2: fresher upsert restores');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'm1''s row is untouched by m2''s restore');

-- ---- without RLS (the table owner): the trigger, not a policy, holds the line --------------------------------------
select tests.clear_auth();
select lives_ok($$ select tests.bl63_push(tests.uid('m1'), 'mv-1', null, '2026-01-02 09:00+00') $$, 'a stale upsert as the owner role');
select is(tests.bl63_deleted(tests.uid('m1'), 'mv-1'), true, 'still deleted: the rule is the trigger''s, not RLS''s');

select * from finish();
rollback;
