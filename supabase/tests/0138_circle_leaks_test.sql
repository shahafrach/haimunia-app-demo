-- Cross-circle leak tests (202610250003). GENERATED once from a table list and
-- committed as plain SQL; edit it by hand from here.
--
-- For EVERY table in public: a member of circle A (m1) sees zero rows of
-- circle B (or of a person outside A), and can neither insert, update nor
-- delete them. "Zero" is a count of rows, not an absence of an error: select
-- and DML both run and are counted. Only 42501 (permission denied / RLS
-- violation) is swallowed, so a typo in a statement fails loudly instead of
-- passing as "blocked". Every victim row is first proven to exist.
--
-- Circle A: m1, m2.   Circle B: m3 (member), owner (owner).

\set rls_helpers_included true
create extension if not exists pgtap with schema extensions;

begin;
set local search_path to public, extensions, tests;
\ir rls_helpers.sql
select * from no_plan();

-- Real columns, not the fixture's in-transaction defaults.
alter table public.workout_posts alter column club_id drop default;
alter table public.post_training_partners alter column club_id drop default;

-- Counting helpers, run as the impersonated member.
create function tests.leak_count(p_tbl text, p_pred text) returns bigint
language plpgsql as $fn$
declare n bigint;
begin
  execute format('select count(*) from public.%I where %s', p_tbl, p_pred) into n;
  return n;
exception when insufficient_privilege then return 0;
end $fn$;
create function tests.leak_dml(p_sql text) returns integer
language plpgsql as $fn$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then return 0;
end $fn$;
grant execute on function tests.leak_count(text, text), tests.leak_dml(text) to authenticated;

-- ---------------------------------------------------------------------
-- Fixtures: two circles, two posts.
-- ---------------------------------------------------------------------
select tests.clear_auth();
delete from public.circle_members;
delete from public.clubs;

insert into public.clubs (id, name, type, created_by) values
  ('a0000000-0000-4000-8000-00000000000a', 'Circle A', 'friends', tests.uid('m1')),
  ('b0000000-0000-4000-8000-00000000000b', 'Circle B', 'friends', tests.uid('m3'));
insert into public.circle_members (club_id, user_id, role) values
  ('a0000000-0000-4000-8000-00000000000a', tests.uid('m1'), 'owner'), ('a0000000-0000-4000-8000-00000000000a', tests.uid('m2'), 'member'),
  ('b0000000-0000-4000-8000-00000000000b', tests.uid('owner'), 'owner'), ('b0000000-0000-4000-8000-00000000000b', tests.uid('m3'), 'member');
insert into public.workout_posts (id, author_id, club_id, post_type, title, status, published_at) values
  ('a1000000-0000-4000-8000-000000000001', tests.uid('m2'), 'a0000000-0000-4000-8000-00000000000a', 'POST_TEXT', 'A post', 'active', now()),
  ('b1000000-0000-4000-8000-000000000001', tests.uid('m3'), 'b0000000-0000-4000-8000-00000000000b', 'POST_TEXT', 'B post', 'active', now());

insert into public.account_deletion_requests (user_id, purge_after) values (tests.uid('m3'), now() + interval '30 days');
insert into public.achievement_definitions (code, name, description, category, trigger_type, visibility) values ('leak_probe', 'Probe', 'd', 'consistency', 'WORKOUT_COMPLETED', 'club');
insert into public.analytics_events (event_name) values ('leak_probe');
insert into public.blocks (blocker_id, blocked_id) values (tests.uid('m3'), tests.uid('owner'));
insert into public.bug_reports (reporter_id, body) values (tests.uid('m3'), 'probe');
update public.clubs set benchmark_enabled = true, benchmark = 'fran' where id = 'b0000000-0000-4000-8000-00000000000b';
insert into public.benchmark_results (club_id, user_id, benchmark, month, result, rx_or_scaled) values ('b0000000-0000-4000-8000-00000000000b', tests.uid('m3'), 'fran', date_trunc('month', now() at time zone 'Asia/Jerusalem')::date, '4:10', 'rx');
insert into public.circle_invites (club_id, token_hash, created_by, expires_at) values ('b0000000-0000-4000-8000-00000000000b', repeat('b', 64), tests.uid('owner'), now() + interval '7 days');
insert into public.edge_function_invocations (request_id, slug) values (987654321, 'leak_probe');
insert into public.invite_attempts (user_id, actor_key_hash) values (tests.uid('m3'), repeat('d', 64));
insert into public.invite_codes (code_hash, role, active, max_uses) values (repeat('b', 64), 'member', true, 5);
insert into public.recovery_codes (user_id, kind, code_hmac) values (tests.uid('m3'), 'recovery', repeat('r', 64));
insert into public.reset_requests (user_id, token_hmac, created_at, ready_at, expires_at) values (tests.uid('m3'), repeat('d', 64), now() - interval '1 hour', now() + interval '11 hours', now() + interval '35 hours');
insert into public.recovery_attempts (key_hash) values (repeat('q', 64));
-- 202611120001 (Haimunia club)
insert into public.club_announcements (club_id, author_id, body) values ('b0000000-0000-4000-8000-00000000000b', tests.uid('owner'), 'probe');
insert into public.transfer_blobs (lookup_hash, iv, ciphertext, ip_hash) values (repeat('c', 64), extensions.gen_random_bytes(12), extensions.gen_random_bytes(64), repeat('c', 64));
insert into public.transfer_attempts (ip_hash, action, attempt_count) values (repeat('c', 64), 'put', 1);
-- 202611140001 (F-002)
insert into public.club_staff_actions (club_id, actor_id, action) values ('b0000000-0000-4000-8000-00000000000b', tests.uid('owner'), 'link_rotate');
insert into public.account_activity (user_id, last_active_at) values (tests.uid('m3'), now());
-- 202611130001 drops a count from neither app's Origin, so the victim row carries the club app's.
select set_config('request.headers', '{"origin": "https://haimunia.pages.dev"}', true);
insert into public.training_log_usage (device_id, event, screen) values ('e0000000-0000-4000-8000-000000000001', 'app_open', '');
select set_config('request.headers', '', true);
insert into public.invites (club_id, code_hash, role) values ('b0000000-0000-4000-8000-00000000000b', repeat('f', 64), 'member');
-- 202611150003 (3.12.0): two insert-only report tables and the HMAC key (the migration's own row).
insert into public.client_error_reports (app, app_version, screen, kind, message, file, fp) values ('club', '3.12.0', 'add', 'error', 'probe', 'app.js', 'c0ffee00');
insert into public.app_feedback (app, app_version, screen, device_type, body) values ('club', '3.12.0', 'add', 'ios', 'probe');
insert into public.job_health_state (id) values (true) on conflict do nothing;
insert into public.member_achievements (user_id, achievement_id) select tests.uid('m3'), id from public.achievement_definitions where code = 'leak_probe';
insert into public.member_targets (user_id, paused_until) values (tests.uid('m3'), null);
insert into public.circle_targets (club_id, user_id, weekly_target) values ('b0000000-0000-4000-8000-00000000000b', tests.uid('m3'), 4);
insert into public.notification_batches (user_id, category, pending_count, pending, window_started_at, next_flush_at) values (tests.uid('m3'), 'community', 0, '[]'::jsonb, now(), now());
insert into public.notification_preferences (user_id, type, channel) values (tests.uid('m3'), 'reaction', 'off');
insert into public.notifications (user_id, type, category, title, body) values (tests.uid('m3'), 'leak_probe', 'community', 't', 'b');
insert into public.post_training_partners (post_id, tagged_user_id, tagged_by) values ('b1000000-0000-4000-8000-000000000001', tests.uid('owner'), tests.uid('m3'));
insert into public.private_records (user_id, record_type, record_id, payload) values (tests.uid('m3'), 'session_note', 'leak-probe', '{}'::jsonb);
insert into public.push_subscriptions (user_id, endpoint, keys) values (tests.uid('m3'), 'https://example.test/leak', '{"p256dh":"k","auth":"a"}'::jsonb);
insert into public.rate_limits (user_id, action) values (tests.uid('m3'), 'leak_probe');
insert into public.reminder_prefs (user_id) values (tests.uid('m3'));
insert into public.reactions (post_id, user_id, kind) values ('b1000000-0000-4000-8000-000000000001', tests.uid('owner'), 'fist_bump');
insert into public.request_idempotency (user_id, action, idempotency_key) values (tests.uid('m3'), 'leak_probe', gen_random_uuid());

-- Positive controls: the victim rows exist, so a count of zero below means something.
select cmp_ok((select count(*) from public.account_deletion_requests where user_id = tests.uid('m3')), '>', 0::bigint, 'account_deletion_requests: the victim row exists');
select cmp_ok((select count(*) from public.achievement_definitions where code = 'leak_probe'), '>', 0::bigint, 'achievement_definitions: the victim row exists');
select cmp_ok((select count(*) from public.analytics_events where event_name = 'leak_probe'), '>', 0::bigint, 'analytics_events: the victim row exists');
select cmp_ok((select count(*) from public.benchmark_results where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'benchmark_results: the victim row exists');
select cmp_ok((select count(*) from public.blocks where blocker_id = tests.uid('m3')), '>', 0::bigint, 'blocks: the victim row exists');
select cmp_ok((select count(*) from public.bug_reports where reporter_id = tests.uid('m3')), '>', 0::bigint, 'bug_reports: the victim row exists');
select cmp_ok((select count(*) from public.circle_invites where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'circle_invites: the victim row exists');
select cmp_ok((select count(*) from public.circle_members where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'circle_members: the victim row exists');
select cmp_ok((select count(*) from public.clubs where id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'clubs: the victim row exists');
select cmp_ok((select count(*) from public.edge_function_invocations where slug = 'leak_probe'), '>', 0::bigint, 'edge_function_invocations: the victim row exists');
select cmp_ok((select count(*) from public.invite_attempts where user_id = tests.uid('m3')), '>', 0::bigint, 'invite_attempts: the victim row exists');
select cmp_ok((select count(*) from public.invite_codes where code_hash = repeat('b', 64)), '>', 0::bigint, 'invite_codes: the victim row exists');
select cmp_ok((select count(*) from public.recovery_codes where user_id = tests.uid('m3')), '>', 0::bigint, 'recovery_codes: the victim row exists');
select cmp_ok((select count(*) from public.reset_requests where user_id = tests.uid('m3')), '>', 0::bigint, 'reset_requests: the victim row exists');
select cmp_ok((select count(*) from public.recovery_attempts where key_hash = repeat('q', 64)), '>', 0::bigint, 'recovery_attempts: the victim row exists');
select cmp_ok((select count(*) from public.invite_redemptions where user_id = tests.uid('m3')), '>', 0::bigint, 'invite_redemptions: the victim row exists');
select cmp_ok((select count(*) from public.invites where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'invites: the victim row exists');
select cmp_ok((select count(*) from public.job_health_state where true), '>', 0::bigint, 'job_health_state: the victim row exists');
select cmp_ok((select count(*) from public.member_achievements where user_id = tests.uid('m3')), '>', 0::bigint, 'member_achievements: the victim row exists');
select cmp_ok((select count(*) from public.member_targets where user_id = tests.uid('m3')), '>', 0::bigint, 'member_targets: the victim row exists');
select cmp_ok((select count(*) from public.circle_targets where user_id = tests.uid('m3')), '>', 0::bigint, 'circle_targets: the victim row exists');
select cmp_ok((select count(*) from public.notification_batches where user_id = tests.uid('m3')), '>', 0::bigint, 'notification_batches: the victim row exists');
select cmp_ok((select count(*) from public.notification_preferences where user_id = tests.uid('m3')), '>', 0::bigint, 'notification_preferences: the victim row exists');
select cmp_ok((select count(*) from public.notifications where user_id = tests.uid('m3')), '>', 0::bigint, 'notifications: the victim row exists');
select cmp_ok((select count(*) from public.post_training_partners where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'post_training_partners: the victim row exists');
select cmp_ok((select count(*) from public.private_records where user_id = tests.uid('m3')), '>', 0::bigint, 'private_records: the victim row exists');
select cmp_ok((select count(*) from public.profiles where id = tests.uid('m3')), '>', 0::bigint, 'profiles: the victim row exists');
select cmp_ok((select count(*) from public.push_subscriptions where user_id = tests.uid('m3')), '>', 0::bigint, 'push_subscriptions: the victim row exists');
select cmp_ok((select count(*) from public.rate_limits where user_id = tests.uid('m3')), '>', 0::bigint, 'rate_limits: the victim row exists');
select cmp_ok((select count(*) from public.reminder_prefs where user_id = tests.uid('m3')), '>', 0::bigint, 'reminder_prefs: the victim row exists');
select cmp_ok((select count(*) from public.reactions where post_id = 'b1000000-0000-4000-8000-000000000001'), '>', 0::bigint, 'reactions: the victim row exists');
select cmp_ok((select count(*) from public.request_idempotency where user_id = tests.uid('m3')), '>', 0::bigint, 'request_idempotency: the victim row exists');
select cmp_ok((select count(*) from public.workout_posts where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'workout_posts: the victim row exists');
select cmp_ok((select count(*) from public.club_announcements where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'club_announcements: the victim row exists');
select cmp_ok((select count(*) from public.transfer_blobs where lookup_hash = repeat('c', 64)), '>', 0::bigint, 'transfer_blobs: the victim row exists');
select cmp_ok((select count(*) from public.transfer_attempts where ip_hash = repeat('c', 64)), '>', 0::bigint, 'transfer_attempts: the victim row exists');
select cmp_ok((select count(*) from public.club_staff_actions where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'club_staff_actions: the victim row exists');
select cmp_ok((select count(*) from public.account_activity where user_id = tests.uid('m3')), '>', 0::bigint, 'account_activity: the victim row exists');
select cmp_ok((select count(*) from public.training_log_usage where device_id = 'e0000000-0000-4000-8000-000000000001'), '>', 0::bigint, 'training_log_usage: the victim row exists');
select cmp_ok((select count(*) from public.client_error_reports where fp = 'c0ffee00'), '>', 0::bigint, 'client_error_reports: the victim row exists');
select cmp_ok((select count(*) from public.app_feedback where body = 'probe'), '>', 0::bigint, 'app_feedback: the victim row exists');
select cmp_ok((select count(*) from public.client_report_key), '>', 0::bigint, 'client_report_key: the key row exists');

-- Positive controls for the attacker's own circle.
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('workout_posts', 'club_id = ''a0000000-0000-4000-8000-00000000000a'''), 1::bigint, 'control: m1 reads circle A''s post');
select is(tests.leak_count('clubs', 'id = ''a0000000-0000-4000-8000-00000000000a'''), 1::bigint, 'control: m1 reads circle A');
select is(tests.leak_count('circle_members', 'club_id = ''a0000000-0000-4000-8000-00000000000a'''), 2::bigint, 'control: m1 reads circle A''s roster');
select is(tests.leak_count('profiles', 'id = tests.uid(''m2'')'), 1::bigint, 'control: m1 reads a circle-mate''s profile');
select is(tests.leak_dml('insert into public.circle_members (club_id, user_id) values (''a0000000-0000-4000-8000-00000000000a'', tests.uid(''m3''))'), 0, 'control: a member cannot add people to their own circle either (RPC only)');
-- ---------------------------------------------------------------------
-- The attacker: m1, a member of circle A only.
-- ---------------------------------------------------------------------

-- account_deletion_requests
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('account_deletion_requests', 'user_id = tests.uid(''m3'')'), 0::bigint, 'account_deletion_requests: select sees zero rows of circle B');
select is(tests.leak_dml('update public.account_deletion_requests set purge_after = purge_after where user_id = tests.uid(''m3'')'), 0, 'account_deletion_requests: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.account_deletion_requests where user_id = tests.uid(''m3'')'), 0, 'account_deletion_requests: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.account_deletion_requests (user_id, purge_after) values (tests.uid(''m3''), now())'), 0, 'account_deletion_requests: insert into circle B is refused');

-- achievement_definitions: a global catalogue with no circle data: readable by design, so only writes are asserted
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_dml('update public.achievement_definitions set name = ''hacked'' where code = ''leak_probe'''), 0, 'achievement_definitions: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.achievement_definitions where code = ''leak_probe'''), 0, 'achievement_definitions: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.achievement_definitions (code, name, description, category, trigger_type) values (''leak_probe_2'', ''Probe'', ''d'', ''consistency'', ''WORKOUT_COMPLETED'')'), 0, 'achievement_definitions: insert into circle B is refused');

-- analytics_events
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('analytics_events', 'event_name = ''leak_probe'''), 0::bigint, 'analytics_events: select sees zero rows of circle B');
select is(tests.leak_dml('update public.analytics_events set props = props where event_name = ''leak_probe'''), 0, 'analytics_events: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.analytics_events where event_name = ''leak_probe'''), 0, 'analytics_events: delete removes zero rows of circle B');
-- BL-15 (202612080002) and BL-15b (202612150003): an event names nobody. The table has no member column at all,
-- so there is no circle B id to aim an insert at; a plain event from circle A's member is accepted.
select is(tests.leak_dml('insert into public.analytics_events (event_name) values (''leak_probe_2'')'), 1, 'analytics_events: an event carries no member id, so it reaches no circle');
select tests.clear_auth();
select hasnt_column('public', 'analytics_events', 'user_id', 'analytics_events: no column links an event to a member (BL-15b)');
select tests.set_auth(tests.uid('m1'));

-- benchmark_results
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('benchmark_results', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'benchmark_results: select sees zero rows of circle B');
select is(tests.leak_dml('update public.benchmark_results set result = ''hacked'' where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'benchmark_results: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.benchmark_results where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'benchmark_results: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.benchmark_results (club_id, user_id, benchmark, month, result, rx_or_scaled) values (''b0000000-0000-4000-8000-00000000000b'', tests.uid(''m1''), ''fran'', date_trunc(''month'', now() at time zone ''Asia/Jerusalem'')::date, ''1:00'', ''rx'')'), 0, 'benchmark_results: insert into circle B is refused');

-- blocks
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('blocks', 'blocker_id = tests.uid(''m3'')'), 0::bigint, 'blocks: select sees zero rows of circle B');
select is(tests.leak_dml('update public.blocks set created_at = created_at where blocker_id = tests.uid(''m3'')'), 0, 'blocks: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.blocks where blocker_id = tests.uid(''m3'')'), 0, 'blocks: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.blocks (blocker_id, blocked_id) values (tests.uid(''m3''), tests.uid(''m1''))'), 0, 'blocks: insert into circle B is refused');

-- bug_reports
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('bug_reports', 'reporter_id = tests.uid(''m3'')'), 0::bigint, 'bug_reports: select sees zero rows of circle B');
select is(tests.leak_dml('update public.bug_reports set body = body where reporter_id = tests.uid(''m3'')'), 0, 'bug_reports: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.bug_reports where reporter_id = tests.uid(''m3'')'), 0, 'bug_reports: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.bug_reports (reporter_id, body) values (tests.uid(''m3''), ''probe 2'')'), 0, 'bug_reports: insert into circle B is refused');

-- circle_invites
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('circle_invites', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'circle_invites: select sees zero rows of circle B');
select is(tests.leak_dml('update public.circle_invites set uses = uses where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'circle_invites: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.circle_invites where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'circle_invites: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.circle_invites (club_id, token_hash, expires_at) values (''b0000000-0000-4000-8000-00000000000b'', repeat(''c'', 64), now() + interval ''7 days'')'), 0, 'circle_invites: insert into circle B is refused');

-- circle_members
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('circle_members', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'circle_members: select sees zero rows of circle B');
select is(tests.leak_dml('update public.circle_members set role = role where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'circle_members: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.circle_members where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'circle_members: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.circle_members (club_id, user_id) values (''b0000000-0000-4000-8000-00000000000b'', tests.uid(''m1''))'), 0, 'circle_members: insert into circle B is refused');

-- clubs
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('clubs', 'id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'clubs: select sees zero rows of circle B');
select is(tests.leak_dml('update public.clubs set name = name where id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'clubs: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.clubs where id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'clubs: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.clubs (id, name, type) values (gen_random_uuid(), ''x'', ''friends'')'), 0, 'clubs: insert into circle B is refused');

-- edge_function_invocations
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('edge_function_invocations', 'slug = ''leak_probe'''), 0::bigint, 'edge_function_invocations: select sees zero rows of circle B');
select is(tests.leak_dml('update public.edge_function_invocations set slug = slug where slug = ''leak_probe'''), 0, 'edge_function_invocations: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.edge_function_invocations where slug = ''leak_probe'''), 0, 'edge_function_invocations: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.edge_function_invocations (request_id, slug) values (987654322, ''leak_probe'')'), 0, 'edge_function_invocations: insert into circle B is refused');

-- invite_attempts
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('invite_attempts', 'user_id = tests.uid(''m3'')'), 0::bigint, 'invite_attempts: select sees zero rows of circle B');
select is(tests.leak_dml('update public.invite_attempts set attempt_count = attempt_count where user_id = tests.uid(''m3'')'), 0, 'invite_attempts: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.invite_attempts where user_id = tests.uid(''m3'')'), 0, 'invite_attempts: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.invite_attempts (user_id, actor_key_hash) values (tests.uid(''m3''), repeat(''e'', 64))'), 0, 'invite_attempts: insert into circle B is refused');

-- invite_codes
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('invite_codes', 'code_hash = repeat(''b'', 64)'), 0::bigint, 'invite_codes: select sees zero rows of circle B');
select is(tests.leak_dml('update public.invite_codes set active = active where code_hash = repeat(''b'', 64)'), 0, 'invite_codes: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.invite_codes where code_hash = repeat(''b'', 64)'), 0, 'invite_codes: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.invite_codes (code_hash, role, active, max_uses) values (repeat(''c'', 64), ''member'', true, 5)'), 0, 'invite_codes: insert into circle B is refused');

-- reset_requests (202611100001; no client grant at all: every probe is refused)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('reset_requests', 'user_id = tests.uid(''m3'')'), 0::bigint, 'reset_requests: select sees zero rows of circle B');
select is(tests.leak_dml('update public.reset_requests set cancelled_at = now() where user_id = tests.uid(''m3'')'), 0, 'reset_requests: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.reset_requests where user_id = tests.uid(''m3'')'), 0, 'reset_requests: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.reset_requests (user_id, token_hmac, ready_at, expires_at) values (tests.uid(''m3''), repeat(''e'', 64), now() + interval ''1 hour'', now() + interval ''2 hours'')'), 0, 'reset_requests: insert is refused');

-- recovery_codes (no client grant at all: every probe is refused)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('recovery_codes', 'user_id = tests.uid(''m3'')'), 0::bigint, 'recovery_codes: select sees zero rows of circle B');
select is(tests.leak_dml('update public.recovery_codes set kind = kind where user_id = tests.uid(''m3'')'), 0, 'recovery_codes: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.recovery_codes where user_id = tests.uid(''m3'')'), 0, 'recovery_codes: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.recovery_codes (user_id, kind, code_hmac) values (tests.uid(''m1''), ''recovery'', repeat(''s'', 64))'), 0, 'recovery_codes: insert is refused');

-- club_announcements (202611120001): members of the announcement's own circle only
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('club_announcements', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'club_announcements: select sees zero rows of circle B');
select is(tests.leak_dml('update public.club_announcements set body = ''hacked'' where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'club_announcements: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.club_announcements where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'club_announcements: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.club_announcements (club_id, author_id, body) values (''b0000000-0000-4000-8000-00000000000b'', tests.uid(''m1''), ''x'')'), 0, 'club_announcements: insert into circle B is refused');

-- transfer_blobs (202611120001; no client grant at all)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('transfer_blobs', 'lookup_hash = repeat(''c'', 64)'), 0::bigint, 'transfer_blobs: select sees zero rows');
select is(tests.leak_dml('update public.transfer_blobs set ip_hash = ip_hash where lookup_hash = repeat(''c'', 64)'), 0, 'transfer_blobs: update touches zero rows');
select is(tests.leak_dml('delete from public.transfer_blobs where lookup_hash = repeat(''c'', 64)'), 0, 'transfer_blobs: delete removes zero rows');
select is(tests.leak_dml('insert into public.transfer_blobs (lookup_hash, iv, ciphertext, ip_hash) values (repeat(''d'', 64), ''\x000000000000000000000000'', ''\x0000000000000000000000000000000000'', repeat(''d'', 64))'), 0, 'transfer_blobs: insert is refused');

-- account_activity (202611180003; no client grant at all: nobody sees anyone's last activity)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('account_activity', 'user_id = tests.uid(''m3'')'), 0::bigint, 'account_activity: select sees zero rows');
select is(tests.leak_dml('update public.account_activity set last_active_at = now() where user_id = tests.uid(''m3'')'), 0, 'account_activity: update touches zero rows');
select is(tests.leak_dml('delete from public.account_activity where user_id = tests.uid(''m3'')'), 0, 'account_activity: delete removes zero rows');
select is(tests.leak_dml('insert into public.account_activity (user_id, last_active_at) values (tests.uid(''m1''), now())'), 0, 'account_activity: insert is refused');

-- club_staff_actions (202611140001; no client grant at all, not even to the club's own staff)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('club_staff_actions', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'club_staff_actions: select sees zero rows');
select is(tests.leak_dml('update public.club_staff_actions set action = ''member_remove'' where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'club_staff_actions: update touches zero rows');
select is(tests.leak_dml('delete from public.club_staff_actions where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'club_staff_actions: delete removes zero rows');
select is(tests.leak_dml('insert into public.club_staff_actions (club_id, actor_id, action) values (''b0000000-0000-4000-8000-00000000000b'', tests.uid(''m1''), ''link_rotate'')'), 0, 'club_staff_actions: insert is refused');
select tests.clear_auth();

-- transfer_attempts (202611120001; no client grant at all)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('transfer_attempts', 'ip_hash = repeat(''c'', 64)'), 0::bigint, 'transfer_attempts: select sees zero rows');
select is(tests.leak_dml('update public.transfer_attempts set attempt_count = 0 where ip_hash = repeat(''c'', 64)'), 0, 'transfer_attempts: update touches zero rows');
select is(tests.leak_dml('delete from public.transfer_attempts where ip_hash = repeat(''c'', 64)'), 0, 'transfer_attempts: delete removes zero rows');
select is(tests.leak_dml('insert into public.transfer_attempts (ip_hash, action) values (repeat(''d'', 64), ''take'')'), 0, 'transfer_attempts: insert is refused');

-- live_check_members, live_check_rate (BL-142, 202612200002; no client grant at all)
select tests.clear_auth();
insert into public.live_check_members (username) values ('zz_livecheck_0138aa');
insert into public.live_check_rate (id, calls) values (1, 0) on conflict (id) do nothing;
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('live_check_members', 'true'), 0::bigint, 'live_check_members: select sees zero rows');
select is(tests.leak_dml('update public.live_check_members set user_id = tests.uid(''m1'')'), 0, 'live_check_members: update touches zero rows');
select is(tests.leak_dml('delete from public.live_check_members'), 0, 'live_check_members: delete removes zero rows');
select is(tests.leak_dml('insert into public.live_check_members (username) values (''zz_livecheck_0138bb'')'), 0, 'live_check_members: insert is refused');
select is(tests.leak_count('live_check_rate', 'true'), 0::bigint, 'live_check_rate: select sees zero rows');
select is(tests.leak_dml('update public.live_check_rate set calls = 0'), 0, 'live_check_rate: update touches zero rows');

-- training_log_usage (202611120001; anon may insert three columns, nobody reads)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('training_log_usage', 'device_id = ''e0000000-0000-4000-8000-000000000001'''), 0::bigint, 'training_log_usage: select sees zero rows');
select is(tests.leak_dml('update public.training_log_usage set screen = screen where device_id = ''e0000000-0000-4000-8000-000000000001'''), 0, 'training_log_usage: update touches zero rows');
select is(tests.leak_dml('delete from public.training_log_usage where device_id = ''e0000000-0000-4000-8000-000000000001'''), 0, 'training_log_usage: delete removes zero rows');
select is(tests.leak_dml('insert into public.training_log_usage (device_id, event, screen) values (''e0000000-0000-4000-8000-000000000002'', ''app_open'', '''')'), 0, 'training_log_usage: an authenticated insert is refused (anon only)');

-- client_error_reports, app_feedback, client_report_key (202611150003; insert only through the definer functions, nobody reads)
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('client_error_reports', 'fp = ''c0ffee00'''), 0::bigint, 'client_error_reports: select sees zero rows');
select is(tests.leak_dml('update public.client_error_reports set message = ''x'' where fp = ''c0ffee00'''), 0, 'client_error_reports: update touches zero rows');
select is(tests.leak_dml('delete from public.client_error_reports where fp = ''c0ffee00'''), 0, 'client_error_reports: delete removes zero rows');
select is(tests.leak_dml('insert into public.client_error_reports (app, app_version, screen, kind, message, file, fp) values (''club'', ''1'', ''add'', ''error'', ''x'', ''app.js'', ''00000000'')'), 0, 'client_error_reports: a direct insert is refused');
select is(tests.leak_count('app_feedback', 'body = ''probe'''), 0::bigint, 'app_feedback: select sees zero rows');
select is(tests.leak_dml('update public.app_feedback set body = ''x'' where body = ''probe'''), 0, 'app_feedback: update touches zero rows');
select is(tests.leak_dml('delete from public.app_feedback where body = ''probe'''), 0, 'app_feedback: delete removes zero rows');
select is(tests.leak_dml('insert into public.app_feedback (app, app_version, screen, device_type, body) values (''club'', ''1'', ''add'', ''ios'', ''x'')'), 0, 'app_feedback: a direct insert is refused');
select is(tests.leak_count('client_report_key', 'true'), 0::bigint, 'client_report_key: select sees nothing');
select is(tests.leak_dml('delete from public.client_report_key'), 0, 'client_report_key: delete removes nothing');

-- recovery_attempts
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('recovery_attempts', 'key_hash = repeat(''q'', 64)'), 0::bigint, 'recovery_attempts: select sees zero rows of circle B');
select is(tests.leak_dml('update public.recovery_attempts set key_hash = key_hash where key_hash = repeat(''q'', 64)'), 0, 'recovery_attempts: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.recovery_attempts where key_hash = repeat(''q'', 64)'), 0, 'recovery_attempts: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.recovery_attempts (key_hash) values (repeat(''t'', 64))'), 0, 'recovery_attempts: insert is refused');

-- invite_redemptions
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('invite_redemptions', 'user_id = tests.uid(''m3'')'), 0::bigint, 'invite_redemptions: select sees zero rows of circle B');
select is(tests.leak_dml('update public.invite_redemptions set role = role where user_id = tests.uid(''m3'')'), 0, 'invite_redemptions: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.invite_redemptions where user_id = tests.uid(''m3'')'), 0, 'invite_redemptions: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.invite_redemptions (user_id, invite_id, role) values (tests.uid(''m3''), ''11111111-2222-4333-8444-555555555555'', ''member'')'), 0, 'invite_redemptions: insert into circle B is refused');

-- invites
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('invites', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'invites: select sees zero rows of circle B');
select is(tests.leak_dml('update public.invites set label = label where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'invites: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.invites where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'invites: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.invites (club_id, code_hash, role) values (''b0000000-0000-4000-8000-00000000000b'', repeat(''9'', 64), ''member'')'), 0, 'invites: insert into circle B is refused');

-- job_health_state
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('job_health_state', 'true'), 0::bigint, 'job_health_state: select sees zero rows of circle B');
select is(tests.leak_dml('update public.job_health_state set ok = ok'), 0, 'job_health_state: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.job_health_state where true'), 0, 'job_health_state: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.job_health_state (id) values (false)'), 0, 'job_health_state: insert into circle B is refused');

-- member_achievements
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('member_achievements', 'user_id = tests.uid(''m3'')'), 0::bigint, 'member_achievements: select sees zero rows of circle B');
select is(tests.leak_dml('update public.member_achievements set visibility = visibility where user_id = tests.uid(''m3'')'), 0, 'member_achievements: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.member_achievements where user_id = tests.uid(''m3'')'), 0, 'member_achievements: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.member_achievements (user_id, achievement_id) select tests.uid(''m1''), id from public.achievement_definitions where code = ''leak_probe'''), 0, 'member_achievements: insert into circle B is refused');

-- member_targets
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('member_targets', 'user_id = tests.uid(''m3'')'), 0::bigint, 'member_targets: select sees zero rows of circle B');
select is(tests.leak_dml('update public.member_targets set paused_until = null where user_id = tests.uid(''m3'')'), 0, 'member_targets: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.member_targets where user_id = tests.uid(''m3'')'), 0, 'member_targets: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.member_targets (user_id) values (tests.uid(''m3''))'), 0, 'member_targets: insert into circle B is refused');

-- circle_targets
select is(tests.leak_count('circle_targets', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'circle_targets: select sees zero rows of circle B');
select is(tests.leak_dml('update public.circle_targets set weekly_target = 1 where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'circle_targets: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.circle_targets where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'circle_targets: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.circle_targets (club_id, user_id, weekly_target) values (''b0000000-0000-4000-8000-00000000000b'', tests.uid(''m1''), 2)'), 0, 'circle_targets: insert into circle B is refused');

-- notification_batches
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('notification_batches', 'user_id = tests.uid(''m3'')'), 0::bigint, 'notification_batches: select sees zero rows of circle B');
select is(tests.leak_dml('update public.notification_batches set pending_count = pending_count where user_id = tests.uid(''m3'')'), 0, 'notification_batches: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.notification_batches where user_id = tests.uid(''m3'')'), 0, 'notification_batches: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.notification_batches (user_id, category, pending_count, pending, window_started_at, next_flush_at) values (tests.uid(''m3''), ''training'', 0, ''[]''::jsonb, now(), now())'), 0, 'notification_batches: insert into circle B is refused');

-- notification_preferences
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('notification_preferences', 'user_id = tests.uid(''m3'')'), 0::bigint, 'notification_preferences: select sees zero rows of circle B');
select is(tests.leak_dml('update public.notification_preferences set channel = channel where user_id = tests.uid(''m3'')'), 0, 'notification_preferences: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.notification_preferences where user_id = tests.uid(''m3'')'), 0, 'notification_preferences: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.notification_preferences (user_id, type, channel) values (tests.uid(''m3''), ''weekly_card'', ''off'')'), 0, 'notification_preferences: insert into circle B is refused');

-- notifications
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('notifications', 'user_id = tests.uid(''m3'')'), 0::bigint, 'notifications: select sees zero rows of circle B');
select is(tests.leak_dml('update public.notifications set read_at = now() where user_id = tests.uid(''m3'')'), 0, 'notifications: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.notifications where user_id = tests.uid(''m3'')'), 0, 'notifications: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.notifications (user_id, type, category, title, body) values (tests.uid(''m3''), ''leak_probe_2'', ''community'', ''t'', ''b'')'), 0, 'notifications: insert into circle B is refused');

-- post_training_partners
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('post_training_partners', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'post_training_partners: select sees zero rows of circle B');
select is(tests.leak_dml('update public.post_training_partners set created_at = created_at where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'post_training_partners: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.post_training_partners where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'post_training_partners: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.post_training_partners (post_id, tagged_user_id, tagged_by) values (''b1000000-0000-4000-8000-000000000001'', tests.uid(''owner''), tests.uid(''m1''))'), 0, 'post_training_partners: insert into circle B is refused');

-- private_records
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('private_records', 'user_id = tests.uid(''m3'')'), 0::bigint, 'private_records: select sees zero rows of circle B');
select is(tests.leak_dml('update public.private_records set payload = payload where user_id = tests.uid(''m3'')'), 0, 'private_records: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.private_records where user_id = tests.uid(''m3'')'), 0, 'private_records: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.private_records (user_id, record_type, record_id, payload) values (tests.uid(''m3''), ''session_note'', ''leak-probe-2'', ''{}''::jsonb)'), 0, 'private_records: insert into circle B is refused');

-- profiles
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('profiles', 'id = tests.uid(''m3'')'), 0::bigint, 'profiles: select sees zero rows of circle B');
select is(tests.leak_dml('update public.profiles set display_name = display_name where id = tests.uid(''m3'')'), 0, 'profiles: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.profiles where id = tests.uid(''m3'')'), 0, 'profiles: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.profiles (id, handle, display_name) values (tests.uid(''m3''), ''dup_member_c'', ''Dup'')'), 0, 'profiles: insert into circle B is refused');

-- push_subscriptions
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('push_subscriptions', 'user_id = tests.uid(''m3'')'), 0::bigint, 'push_subscriptions: select sees zero rows of circle B');
select is(tests.leak_dml('update public.push_subscriptions set endpoint = endpoint where user_id = tests.uid(''m3'')'), 0, 'push_subscriptions: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.push_subscriptions where user_id = tests.uid(''m3'')'), 0, 'push_subscriptions: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.push_subscriptions (user_id, endpoint, keys) values (tests.uid(''m3''), ''https://example.test/leak2'', ''{"p256dh":"k","auth":"a"}''::jsonb)'), 0, 'push_subscriptions: insert into circle B is refused');

-- rate_limits
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('rate_limits', 'user_id = tests.uid(''m3'')'), 0::bigint, 'rate_limits: select sees zero rows of circle B');
select is(tests.leak_dml('update public.rate_limits set attempt_count = attempt_count where user_id = tests.uid(''m3'')'), 0, 'rate_limits: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.rate_limits where user_id = tests.uid(''m3'')'), 0, 'rate_limits: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.rate_limits (user_id, action) values (tests.uid(''m3''), ''leak_probe_2'')'), 0, 'rate_limits: insert into circle B is refused');

-- reminder_prefs
select is(tests.leak_count('reminder_prefs', 'user_id = tests.uid(''m3'')'), 0::bigint, 'reminder_prefs: select sees zero rows of another member');
select is(tests.leak_dml('update public.reminder_prefs set workout_hour = workout_hour where user_id = tests.uid(''m3'')'), 0, 'reminder_prefs: update touches zero rows of another member');
select is(tests.leak_dml('delete from public.reminder_prefs where user_id = tests.uid(''m3'')'), 0, 'reminder_prefs: delete removes zero rows of another member');
select is(tests.leak_dml('insert into public.reminder_prefs (user_id) values (tests.uid(''m3''))'), 0, 'reminder_prefs: insert as another member is refused');

-- reactions
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('reactions', 'post_id = ''b1000000-0000-4000-8000-000000000001'''), 0::bigint, 'reactions: select sees zero rows of circle B');
select is(tests.leak_dml('update public.reactions set kind = kind where post_id = ''b1000000-0000-4000-8000-000000000001'''), 0, 'reactions: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.reactions where post_id = ''b1000000-0000-4000-8000-000000000001'''), 0, 'reactions: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.reactions (post_id, user_id, kind) values (''b1000000-0000-4000-8000-000000000001'', tests.uid(''m1''), ''fist_bump'')'), 0, 'reactions: insert into circle B is refused');

-- request_idempotency
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('request_idempotency', 'user_id = tests.uid(''m3'')'), 0::bigint, 'request_idempotency: select sees zero rows of circle B');
select is(tests.leak_dml('update public.request_idempotency set action = action where user_id = tests.uid(''m3'')'), 0, 'request_idempotency: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.request_idempotency where user_id = tests.uid(''m3'')'), 0, 'request_idempotency: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.request_idempotency (user_id, action, idempotency_key) values (tests.uid(''m3''), ''leak_probe_2'', gen_random_uuid())'), 0, 'request_idempotency: insert into circle B is refused');

-- workout_posts
select tests.set_auth(tests.uid('m1'));
select is(tests.leak_count('workout_posts', 'club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0::bigint, 'workout_posts: select sees zero rows of circle B');
select is(tests.leak_dml('update public.workout_posts set body = ''hacked'' where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'workout_posts: update touches zero rows of circle B');
select is(tests.leak_dml('delete from public.workout_posts where club_id = ''b0000000-0000-4000-8000-00000000000b'''), 0, 'workout_posts: delete removes zero rows of circle B');
select is(tests.leak_dml('insert into public.workout_posts (author_id, club_id, post_type, title, status, published_at) values (tests.uid(''m1''), ''b0000000-0000-4000-8000-00000000000b'', ''POST_TEXT'', ''x'', ''active'', now())'), 0, 'workout_posts: insert into circle B is refused');

-- The victims are still there, unchanged in count.
select tests.clear_auth();
select cmp_ok((select count(*) from public.account_deletion_requests where user_id = tests.uid('m3')), '>', 0::bigint, 'account_deletion_requests: the victim rows survived');
select cmp_ok((select count(*) from public.achievement_definitions where code = 'leak_probe'), '>', 0::bigint, 'achievement_definitions: the victim rows survived');
select cmp_ok((select count(*) from public.analytics_events where event_name = 'leak_probe'), '>', 0::bigint, 'analytics_events: the victim rows survived');
select cmp_ok((select count(*) from public.benchmark_results where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'benchmark_results: the victim rows survived');
select cmp_ok((select count(*) from public.blocks where blocker_id = tests.uid('m3')), '>', 0::bigint, 'blocks: the victim rows survived');
select cmp_ok((select count(*) from public.bug_reports where reporter_id = tests.uid('m3')), '>', 0::bigint, 'bug_reports: the victim rows survived');
select cmp_ok((select count(*) from public.circle_invites where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'circle_invites: the victim rows survived');
select cmp_ok((select count(*) from public.circle_members where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'circle_members: the victim rows survived');
select cmp_ok((select count(*) from public.clubs where id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'clubs: the victim rows survived');
select cmp_ok((select count(*) from public.edge_function_invocations where slug = 'leak_probe'), '>', 0::bigint, 'edge_function_invocations: the victim rows survived');
select cmp_ok((select count(*) from public.invite_attempts where user_id = tests.uid('m3')), '>', 0::bigint, 'invite_attempts: the victim rows survived');
select cmp_ok((select count(*) from public.invite_codes where code_hash = repeat('b', 64)), '>', 0::bigint, 'invite_codes: the victim rows survived');
select cmp_ok((select count(*) from public.invite_redemptions where user_id = tests.uid('m3')), '>', 0::bigint, 'invite_redemptions: the victim rows survived');
select cmp_ok((select count(*) from public.invites where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'invites: the victim rows survived');
select cmp_ok((select count(*) from public.job_health_state where true), '>', 0::bigint, 'job_health_state: the victim rows survived');
select cmp_ok((select count(*) from public.member_achievements where user_id = tests.uid('m3')), '>', 0::bigint, 'member_achievements: the victim rows survived');
select cmp_ok((select count(*) from public.member_targets where user_id = tests.uid('m3')), '>', 0::bigint, 'member_targets: the victim rows survived');
select cmp_ok((select count(*) from public.circle_targets where user_id = tests.uid('m3')), '>', 0::bigint, 'circle_targets: the victim rows survived');
select cmp_ok((select count(*) from public.notification_batches where user_id = tests.uid('m3')), '>', 0::bigint, 'notification_batches: the victim rows survived');
select cmp_ok((select count(*) from public.notification_preferences where user_id = tests.uid('m3')), '>', 0::bigint, 'notification_preferences: the victim rows survived');
select cmp_ok((select count(*) from public.notifications where user_id = tests.uid('m3')), '>', 0::bigint, 'notifications: the victim rows survived');
select cmp_ok((select count(*) from public.post_training_partners where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'post_training_partners: the victim rows survived');
select cmp_ok((select count(*) from public.private_records where user_id = tests.uid('m3')), '>', 0::bigint, 'private_records: the victim rows survived');
select cmp_ok((select count(*) from public.profiles where id = tests.uid('m3')), '>', 0::bigint, 'profiles: the victim rows survived');
select cmp_ok((select count(*) from public.push_subscriptions where user_id = tests.uid('m3')), '>', 0::bigint, 'push_subscriptions: the victim rows survived');
select cmp_ok((select count(*) from public.rate_limits where user_id = tests.uid('m3')), '>', 0::bigint, 'rate_limits: the victim rows survived');
select cmp_ok((select count(*) from public.reminder_prefs where user_id = tests.uid('m3')), '>', 0::bigint, 'reminder_prefs: the victim row survived');
select cmp_ok((select count(*) from public.recovery_codes where user_id = tests.uid('m3')), '>', 0::bigint, 'recovery_codes: the victim rows survived');
select cmp_ok((select count(*) from public.reset_requests where user_id = tests.uid('m3') and cancelled_at is null), '>', 0::bigint, 'reset_requests: the victim row survived, not cancelled');
select cmp_ok((select count(*) from public.recovery_attempts where key_hash = repeat('q', 64)), '>', 0::bigint, 'recovery_attempts: the victim rows survived');
select cmp_ok((select count(*) from public.reactions where post_id = 'b1000000-0000-4000-8000-000000000001'), '>', 0::bigint, 'reactions: the victim rows survived');
select cmp_ok((select count(*) from public.request_idempotency where user_id = tests.uid('m3')), '>', 0::bigint, 'request_idempotency: the victim rows survived');
select cmp_ok((select count(*) from public.workout_posts where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'workout_posts: the victim rows survived');
select cmp_ok((select count(*) from public.club_announcements where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'club_announcements: the victim rows survived');
select cmp_ok((select count(*) from public.transfer_blobs where lookup_hash = repeat('c', 64)), '>', 0::bigint, 'transfer_blobs: the victim rows survived');
select cmp_ok((select count(*) from public.transfer_attempts where ip_hash = repeat('c', 64)), '>', 0::bigint, 'transfer_attempts: the victim rows survived');
select cmp_ok((select count(*) from public.club_staff_actions where club_id = 'b0000000-0000-4000-8000-00000000000b'), '>', 0::bigint, 'club_staff_actions: the victim rows survived');
select cmp_ok((select count(*) from public.training_log_usage where device_id = 'e0000000-0000-4000-8000-000000000001'), '>', 0::bigint, 'training_log_usage: the victim rows survived');
select cmp_ok((select count(*) from public.client_error_reports where fp = 'c0ffee00'), '>', 0::bigint, 'client_error_reports: the victim row survived');
select cmp_ok((select count(*) from public.app_feedback where body = 'probe'), '>', 0::bigint, 'app_feedback: the victim row survived');
select cmp_ok((select count(*) from public.client_report_key), '>', 0::bigint, 'client_report_key: the key survived');

-- Every table in public is covered above.
select is_empty(
  $$ select c.relname::text from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        and c.relname not in ('account_deletion_requests', 'achievement_definitions', 'analytics_events', 'blocks', 'bug_reports', 'benchmark_results', 'circle_invites', 'circle_members', 'circle_targets', 'clubs', 'edge_function_invocations', 'invite_attempts', 'invite_codes', 'invite_redemptions', 'invites', 'job_health_state', 'member_achievements', 'member_targets', 'notification_batches', 'notification_preferences', 'notifications', 'post_training_partners', 'private_records', 'profiles', 'push_subscriptions', 'rate_limits', 'reactions', 'recovery_attempts', 'recovery_codes', 'reset_requests', 'reminder_prefs', 'request_idempotency', 'workout_posts', 'club_announcements', 'transfer_blobs', 'transfer_attempts', 'training_log_usage', 'club_staff_actions', 'client_error_reports', 'app_feedback', 'client_report_key', 'account_activity', 'live_check_members', 'live_check_rate') $$,
  'this file covers every table in public: a new table must be added here');

select * from finish();
rollback;
