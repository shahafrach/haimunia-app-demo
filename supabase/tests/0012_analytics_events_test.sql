-- COMM-020: real two-user RLS enforcement for analytics_events (202608280012), counts only since BL-15
-- (202612080002): no column links an event to a person. A signed-in session inserts; nobody reads the stream
-- back through the API, not even the member who wrote it. A props payload over 4 KB is rejected by the trigger.
-- No update or delete path, and anon cannot insert.
-- CI is the first real run of this file.

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

-- --- shape: no column names a person (BL-15) -------------------------
select hasnt_column('public', 'analytics_events', 'user_id', 'analytics_events has no user_id column');
select is_empty(
  $$ select a.attname from pg_attribute a
      where a.attrelid = 'public.analytics_events'::regclass and a.attnum > 0 and not a.attisdropped
        and a.attname not in ('id', 'event_name', 'props', 'schema_version', 'created_at') $$,
  'its columns are exactly id, event_name, props, schema_version and created_at');
select is_empty(
  $$ select c.conname from pg_constraint c
      where c.conrelid = 'public.analytics_events'::regclass and c.contype = 'f' $$,
  'and no foreign key reaches a profile or an account');
select hasnt_index('public', 'analytics_events', 'analytics_events_user_idx', 'the per-user index is gone');
select is_empty(
  $$ select 1 from pg_policies where schemaname = 'public' and tablename = 'analytics_events' and policyname = 'analytics_events_insert_self' $$,
  'the own-row insert policy is gone');

-- --- insert boundary ----------------------------------------
select tests.set_auth(tests.uid('m1'));
select lives_ok(
  $$ insert into public.analytics_events (event_name) values ('community.feed_open') $$,
  'a signed-in member inserts a usage event');
select throws_ok(
  $$ insert into public.analytics_events (user_id, event_name) values (tests.uid('m1'), 'community.feed_open') $$,
  '42703',
  null,
  'a user_id cannot be sent: the column does not exist');
select tests.clear_auth();
set local role anon;
select throws_ok(
  $$ insert into public.analytics_events (event_name) values ('community.anon') $$,
  '42501',
  null,
  'anon cannot insert');
select tests.clear_auth();

-- --- read boundary ----------------------------------------
select tests.set_auth(tests.uid('m1'));
select is_empty(
  $$ select 1 from public.analytics_events $$,
  'the member who wrote the rows cannot read them back');
select tests.set_auth(tests.uid('admin'));
select is_empty(
  $$ select 1 from public.analytics_events $$,
  'nor can any other account: the table is write-only from the client');

-- --- 4 KB props cap --------------------------------------
select tests.set_auth(tests.uid('m1'));
select throws_ok(
  $$ insert into public.analytics_events (event_name, props)
     values ('community.big', jsonb_build_object('blob', repeat('x', 5000))) $$,
  'P0001',
  'props exceeds 4 KB',
  'the trigger rejects a props payload over 4 KB');

-- --- no update or delete path --------------------------
select throws_ok(
  $$ update public.analytics_events set event_name = 'community.rewritten' $$,
  '42501',
  null,
  'analytics_events has no update grant');
select throws_ok(
  $$ delete from public.analytics_events $$,
  '42501',
  null,
  'analytics_events has no delete grant');

-- --- the count still works (as the table owner, as a job would) ------
select tests.clear_auth();
select cmp_ok((select count(*) from public.analytics_events where event_name = 'community.feed_open'), '>=', 1::bigint,
  'usage is still counted by event name');

select * from finish();
rollback;
