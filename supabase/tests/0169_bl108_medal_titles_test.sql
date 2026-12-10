-- 202612100001: the consistency medals are named as lifetime weeks met, never as a run.
\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
select plan(8);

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
  52::numeric, 'thresholds are unchanged, so earned medals stay earned');

-- BL-107b: the notification texts address the member in the plural, like the client.
select ok(position('שלכם' in pg_get_functiondef('public.notif_on_reaction()'::regprocedure)) > 0
  and position('שלך' in pg_get_functiondef('public.notif_on_reaction()'::regprocedure)) = 0,
  'a reaction notification says "הפוסט שלכם"');
select ok(position('אתכם' in pg_get_functiondef('public.notif_on_training_partner_tag()'::regprocedure)) > 0
  and position('אותך' in pg_get_functiondef('public.notif_on_training_partner_tag()'::regprocedure)) = 0,
  'a trained-together tag says "תייג/ה אתכם"');
select ok(position('שלכם' in pg_get_functiondef('public.reminder_push_due(timestamptz)'::regprocedure)) > 0
  and position('שלך' in pg_get_functiondef('public.reminder_push_due(timestamptz)'::regprocedure)) = 0,
  'the weekly digest says "הסיכום השבועי שלכם"');
select ok(position('שלכם' in pg_get_functiondef('public.reset_notify_requested(uuid, timestamptz)'::regprocedure)) > 0
  and position('שלך' in pg_get_functiondef('public.reset_notify_requested(uuid, timestamptz)'::regprocedure)) = 0,
  'the reset alert says "הסיסמה שלכם"');

select * from finish();
rollback;
