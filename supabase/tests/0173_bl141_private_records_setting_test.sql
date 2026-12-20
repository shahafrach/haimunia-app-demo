-- 202612200001 (BL-141): settings sync as 'setting' rows; body weight stays out.

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

select tests.set_auth(tests.uid('m1'));

select lives_ok(
  $$ insert into public.private_records (user_id, record_type, record_id, payload)
     values (tests.uid('m1'), 'setting', 'theme', '{"value":"dark","updatedAt":1}') $$,
  'a member backs up a setting');

select throws_ok(
  $$ insert into public.private_records (user_id, record_type, record_id, payload)
     values (tests.uid('m1'), 'bodyweight', 'bw-3', '{"weight":80}') $$,
  '23514', null,
  'body weight is still refused');

select throws_ok(
  $$ insert into public.private_records (user_id, record_type, record_id, payload)
     values (tests.uid('m2'), 'setting', 'theme', '{"value":"dark"}') $$,
  '42501', null,
  'a setting row belongs to its own member only');

select tests.clear_auth();
select * from finish();
rollback;
