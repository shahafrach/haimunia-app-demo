-- BL-121 (202612150001): anyone signed up may create a circle; separate anon caps for the
-- error report and the feedback box. Owner decision 2026-12-15 (docs/circles/decisions.md).
--
-- 1. Creating a circle needs a signed-up account, not a founder code.
--    Until now create_circle() accepted only a community member or someone holding an
--    invite_redemptions row (the owner's bootstrap code or a friend's founder link), and
--    profiles_insert_self accepted only a redeemer, so a person with no invite could not even
--    finish sign-up. Now:
--      - caller_is_signed_up(): auth.users.is_anonymous is false (read from the database, not
--        from the JWT, for the reason in 202610290003) and the profile is not deleted.
--      - profiles_insert_self also accepts a signed-up caller, so sign-up without an invite can
--        finish. Still only the caller's own row, still recovery_verified_at null.
--      - create_circle() accepts a signed-up caller with a profile. The earlier paths stay as
--        they were (a member, or a redeemer with a profile), so existing founder links and the
--        bootstrap code keep working; a founder link is now optional, not retired.
--      - Abuse control reuses what exists: Turnstile on every sign-in and sign-up (Supabase Auth,
--        decisions.md "Auth"), the per-user rate_limits counter (check_rate_limit), and the
--        10-circles-per-person guard (circle_members_guard). New: 5 circles a day per user
--        (action create_circle_day), on top of the 10 an hour. The input checks now run before
--        both counters, so a typo does not spend the day.
--    Joining an existing circle is unchanged: join_circle with an invite only.
--
-- 2. A separate daily cap for anonymous callers of client_error_report and feedback_submit.
--    Both had only a global cap (2,000 errors, 500 feedback a day, 202611150003:155 and :213)
--    plus per-IP and per-device counters. A caller who rotates IPs could fill the whole day and
--    silence every signed-in member. Callers with no session or an anonymous session now share
--    their own pool: 500 errors and 100 feedback a day, counted in transfer_attempts under the
--    all-zero key (the global-counter convention from 202611180003, join_code_wrong). Signed-up
--    callers do not touch that pool, so at least 1,500 errors and 400 feedback a day stay theirs.
--    Still no user, device or IP column in either table.
--
-- FORWARD ONLY. create or replace keeps each function's grants; they are restated anyway.

-- ---------------------------------------------------------------------------------------------
-- 1a. Who counts as signed up
-- ---------------------------------------------------------------------------------------------
create or replace function public.caller_is_signed_up()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and exists (select 1 from auth.users u
                  where u.id = auth.uid() and not coalesce(u.is_anonymous, false) and u.deleted_at is null)
$$;
revoke all on function public.caller_is_signed_up() from public, anon;
grant execute on function public.caller_is_signed_up() to authenticated;
comment on function public.caller_is_signed_up() is
  'BL-121 (202612150001). True when the caller has a signed-up account: auth.users.is_anonymous is false. Reads only the caller''s own auth.users row. Used by profiles_insert_self and create_circle.';

-- ---------------------------------------------------------------------------------------------
-- 1b. A signed-up person may create their own profile without an invite
-- ---------------------------------------------------------------------------------------------
alter policy profiles_insert_self on public.profiles
  with check (
    id = (select auth.uid())
    and recovery_verified_at is null
    and (
      exists (select 1 from public.invite_redemptions ir where ir.user_id = (select auth.uid()))
      or (select public.caller_is_signed_up())
    )
  );

-- ---------------------------------------------------------------------------------------------
-- 1c. create_circle: signed up, a profile, 10 an hour, 5 a day
-- ---------------------------------------------------------------------------------------------
create or replace function public.create_circle(p_type text, p_name text, p_emoji text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_emoji text;
  v_id uuid;
begin
  if v_uid is null then raise exception 'not authorized'; end if;
  if p_type is null or p_type not in ('couple', 'friends') then
    raise exception 'unknown circle type';
  end if;

  -- A person with a profile who is signed up (BL-121), or, as before, a member of a circle or the
  -- holder of a bootstrap or founder redemption. An anonymous session with neither is refused.
  if not exists (select 1 from public.profiles p where p.id = v_uid and p.deleted_at is null) then
    raise exception 'not authorized';
  end if;
  if not (public.caller_is_signed_up()
          or public.is_community_member()
          or exists (select 1 from public.invite_redemptions ir where ir.user_id = v_uid)) then
    raise exception 'not authorized';
  end if;

  v_name := left(btrim(regexp_replace(coalesce(p_name, ''),
    '[' || chr(1) || '-' || chr(8) || chr(11) || '-' || chr(31) || ']', '', 'g')), 41);
  if v_name = '' then raise exception 'a circle needs a name'; end if;
  if char_length(v_name) > 40 then raise exception 'circle name is too long'; end if;
  v_emoji := nullif(btrim(coalesce(p_emoji, '')), '');
  if v_emoji is not null and char_length(v_emoji) > 16 then raise exception 'emoji is too long'; end if;

  -- check_rate_limit returns false when over the limit; it does not raise.
  if not public.check_rate_limit('create_circle', 10, 60) then raise exception 'rate_limited'; end if;
  if not public.check_rate_limit('create_circle_day', 5, 1440) then raise exception 'rate_limited'; end if;

  -- Same default as clubs.emoji (202610250003).
  insert into public.clubs (name, type, emoji, created_by)
  values (v_name, p_type, coalesce(v_emoji, E'\U0001F525'), v_uid)
  returning id into v_id;

  -- The limits (10 circles per person) are enforced by circle_members_guard.
  insert into public.circle_members (club_id, user_id, role, share_defaults)
  values (v_id, v_uid, 'owner', public.circle_share_defaults(p_type));
  return v_id;
end $$;
revoke all on function public.create_circle(text, text, text) from public, anon;
grant execute on function public.create_circle(text, text, text) to authenticated;
comment on function public.create_circle(text, text, text) is
  'Creates a couple or friends circle owned by the caller. BL-121 (202612150001): any signed-up person with a profile (no invite or founder code needed); an anonymous session only with a redemption or a membership, as before. 10 an hour and 5 a day per user (rate_limits), 10 circles per person (circle_members_guard). Joining stays invite-only (join_circle).';

-- ---------------------------------------------------------------------------------------------
-- 2. Anonymous callers get their own daily pool
-- ---------------------------------------------------------------------------------------------
alter table public.transfer_attempts drop constraint transfer_attempts_action_check;
alter table public.transfer_attempts add constraint transfer_attempts_action_check
  -- Every action already allowed (202611180003), plus the two anon pools.
  check (action in ('put', 'take', 'put_device', 'client_error_ip', 'feedback_ip', 'feedback_device', 'join_code', 'join_code_wrong',
                    'client_error_anon', 'feedback_anon'));

-- Body as in 202611150003, plus the anon pool as the last check before the insert.
create or replace function public.client_error_report(
  p_app_version text, p_screen text, p_kind text, p_name text, p_message text,
  p_file text, p_line integer, p_col integer, p_fp text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_msg text := regexp_replace(coalesce(p_message, ''), '[[:cntrl:]]', ' ', 'g');
begin
  if coalesce(p_app_version, '') !~ '^[0-9A-Za-z._-]{1,20}$'
     or not public.client_report_screen_ok(p_screen)
     or p_kind is null or p_kind not in ('error', 'unhandledrejection', 'storage')
     or (p_name is not null and p_name !~ '^[A-Za-z]{1,40}$')
     or char_length(v_msg) > 200
     or coalesce(p_file, '') !~ '^(other|[A-Za-z0-9_-]{1,60}\.js)$'
     or (p_line is not null and (p_line < 0 or p_line > 10000000))
     or (p_col is not null and (p_col < 0 or p_col > 10000000))
     or coalesce(p_fp, '') !~ '^[0-9a-f]{8}$' then
    raise exception 'invalid report' using errcode = '22023';
  end if;
  if (select count(*) from public.client_error_reports r where r.created_at > now() - interval '1 day') >= 2000 then
    return;
  end if;
  if not public.transfer_rate_ok(public.client_report_ip_hash('club-error:ip:v1:'), 'client_error_ip', 30, 60) then
    return;
  end if;
  -- No session or an anonymous one: the shared anon pool, 500 a day (BL-121).
  if not public.caller_is_signed_up()
     and not public.transfer_rate_ok(repeat('0', 64), 'client_error_anon', 500, 1440) then
    return;
  end if;
  insert into public.client_error_reports (app, app_version, screen, kind, name, message, file, line, col, fp)
  values (public.client_report_app(), p_app_version, p_screen, p_kind, p_name, v_msg, p_file, p_line, p_col, p_fp);
end $$;
revoke all on function public.client_error_report(text, text, text, text, text, text, integer, integer, text) from public;
grant execute on function public.client_error_report(text, text, text, text, text, text, integer, integer, text) to anon, authenticated;

create or replace function public.feedback_submit(
  p_app_version text, p_screen text, p_device_type text, p_standalone boolean, p_body text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_body text := btrim(regexp_replace(coalesce(p_body, ''), '[\x01-\x09\x0B-\x1F\x7F]', ' ', 'g'));
begin
  if coalesce(p_app_version, '') !~ '^[0-9A-Za-z._-]{1,20}$'
     or not public.client_report_screen_ok(p_screen)
     or p_device_type is null or p_device_type not in ('ios', 'android', 'desktop', 'other')
     or char_length(v_body) not between 1 and 1000
     or coalesce(p_device, '') !~ '^[A-Za-z0-9-]{16,64}$' then
    raise exception 'invalid feedback' using errcode = '22023';
  end if;
  if (select count(*) from public.app_feedback f where f.created_at > now() - interval '1 day') >= 500 then
    return;
  end if;
  if not public.transfer_rate_ok(public.client_report_ip_hash('club-feedback:ip:v1:'), 'feedback_ip', 20, 1440) then
    return;
  end if;
  if not public.transfer_rate_ok(public.client_report_hash('club-feedback:device:v1:', p_device), 'feedback_device', 5, 1440) then
    return;
  end if;
  -- No session or an anonymous one: the shared anon pool, 100 a day (BL-121).
  if not public.caller_is_signed_up()
     and not public.transfer_rate_ok(repeat('0', 64), 'feedback_anon', 100, 1440) then
    return;
  end if;
  insert into public.app_feedback (app, app_version, screen, device_type, standalone, body)
  values (public.client_report_app(), p_app_version, p_screen, p_device_type, coalesce(p_standalone, false), v_body);
end $$;
revoke all on function public.feedback_submit(text, text, text, boolean, text, text) from public;
grant execute on function public.feedback_submit(text, text, text, boolean, text, text) to anon, authenticated;
