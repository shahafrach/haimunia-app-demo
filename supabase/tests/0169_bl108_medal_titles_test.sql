-- 202612100001: the consistency medals are named as lifetime weeks met, never as a run.
\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
select plan(4);

select is(
  (select count(*)::int from public.achievement_definitions where code like 'consistency_weeks_%'),
  4, 'the four consistency medals are still there (same codes)');
select is(
  (select count(*)::int from public.achievement_definitions
    where code like 'consistency_weeks_%' and (name ~ 'ברצף|רצופ|רצף' or description ~ 'ברצף|רצופ|רצף')),
  0, 'no consistency medal is named or described as a run');
select is(
  (select name from public.achievement_definitions where code = 'consistency_weeks_4'),
  '4 שבועות ביעד', 'the names match the client copy (src/community/achievements.js)');
select is(
  (select threshold from public.achievement_definitions where code = 'consistency_weeks_52'),
  52, 'thresholds are unchanged, so earned medals stay earned');

select * from finish();
rollback;
