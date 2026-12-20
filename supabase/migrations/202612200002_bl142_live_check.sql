-- 202612200002: the daily live check's test members (BL-142).
--
-- WHY. .github/workflows/live-check.yml drives a real browser against box-log.pages.dev every morning with a
-- throwaway member that the live-check Edge Function creates and deletes (docs/ops/LIVE_CHECK.md). That member
-- must stay invisible and must never touch a real member's data. These are the database's own guards, so the rule
-- holds even if the script or the function is wrong.
--
-- WHO IS A TEST MEMBER. Both, never one alone:
--   * auth.users.raw_app_meta_data.live_check = true. Only the service role writes app_metadata, so no member
--     can mark themselves (or anyone else) as a test member;
--   * the e-mail zz_livecheck_<hex>@members.haimuniya.invalid, the reserved handle prefix.
--
-- WHAT.
--   1. live_check_member(uuid): the predicate above. Granted to no client role.
--   2. analytics_events: a row sent by a test member's session is dropped (BEFORE INSERT returns NULL), so the
--      usage counts never include the robot. The script also blocks those requests in the browser.
--   3. profiles: the handle prefix zz_livecheck_ is reserved for test members (insert and handle update).
--   4. circle_members: a test member and a real member can never share a circle, in either direction.
--   5. live_check_leftovers(uuid): after the deletion, counts every row in public, auth and storage that still
--      names the member (every uuid column, and text user_id / owner_id / owner columns). Counts only, no data.
--      service_role only; the function calls it to prove "nothing is left".
--
-- Forward only. No table, column or policy changes. Every function is SECURITY DEFINER with search_path ''.

-- 1. The predicate ---------------------------------------------------------------------------------------------
create or replace function public.live_check_member(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (u.raw_app_meta_data ->> 'live_check') = 'true'
       and u.email like 'zz\_livecheck\_%@members.haimuniya.invalid'
      from auth.users u
     where u.id = p_user
  ), false)
$$;
revoke all on function public.live_check_member(uuid) from public, anon, authenticated;
comment on function public.live_check_member(uuid) is
  'BL-142 (202612200002): true only for a daily live-check member: app_metadata.live_check = true (service role only) AND the reserved e-mail zz_livecheck_*@members.haimuniya.invalid. Granted to no client role.';

-- 2. Usage counts never include the robot -------------------------------------------------------------------------
create or replace function public.analytics_events_skip_live_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.live_check_member((select auth.uid())) then
    return null;
  end if;
  return new;
end $$;
revoke all on function public.analytics_events_skip_live_check() from public, anon, authenticated;

drop trigger if exists analytics_events_skip_live_check on public.analytics_events;
create trigger analytics_events_skip_live_check
  before insert on public.analytics_events
  for each row execute function public.analytics_events_skip_live_check();

-- 3. The reserved handle prefix ----------------------------------------------------------------------------------
create or replace function public.profiles_reserve_live_check_handle()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.handle like 'zz\_livecheck\_%' and not public.live_check_member(new.id) then
    raise exception 'handle_reserved' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.profiles_reserve_live_check_handle() from public, anon, authenticated;

drop trigger if exists profiles_reserve_live_check_handle on public.profiles;
create trigger profiles_reserve_live_check_handle
  before insert or update of handle on public.profiles
  for each row execute function public.profiles_reserve_live_check_handle();

-- 4. Never in a circle with real members -----------------------------------------------------------------------------
create or replace function public.circle_members_live_check_isolation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_new boolean := public.live_check_member(new.user_id);
begin
  if exists (
    select 1 from public.circle_members m
     where m.club_id = new.club_id
       and m.user_id <> new.user_id
       and public.live_check_member(m.user_id) <> v_new
  ) then
    raise exception 'live_check_isolation' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.circle_members_live_check_isolation() from public, anon, authenticated;

drop trigger if exists circle_members_live_check_isolation on public.circle_members;
create trigger circle_members_live_check_isolation
  before insert on public.circle_members
  for each row execute function public.circle_members_live_check_isolation();

-- 5. Nothing is left ---------------------------------------------------------------------------------------------------
create or replace function public.live_check_leftovers(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  n bigint;
  v_out jsonb := '{}'::jsonb;
begin
  if p_user is null then raise exception 'member is required' using errcode = 'P0001'; end if;
  for r in
    select ns.nspname as s, c.relname as t, a.attname as col, (a.atttypid = 'uuid'::regtype) as is_uuid
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname in ('public', 'auth', 'storage')
       and c.relkind in ('r', 'p')
       and a.attnum > 0 and not a.attisdropped
       and (a.atttypid = 'uuid'::regtype
            or (a.atttypid in ('text'::regtype, 'character varying'::regtype) and a.attname in ('user_id', 'owner_id', 'owner')))
     order by 1, 2, 3
  loop
    if r.is_uuid then
      execute format('select count(*) from %I.%I where %I = $1', r.s, r.t, r.col) into n using p_user;
    else
      execute format('select count(*) from %I.%I where %I = $1', r.s, r.t, r.col) into n using p_user::text;
    end if;
    if n > 0 then
      v_out := v_out || jsonb_build_object(r.s || '.' || r.t || '.' || r.col, n);
    end if;
  end loop;
  return v_out;
end $$;
revoke all on function public.live_check_leftovers(uuid) from public, anon, authenticated;
grant execute on function public.live_check_leftovers(uuid) to service_role;
comment on function public.live_check_leftovers(uuid) is
  'BL-142 (202612200002): {"schema.table.column": count} of every row in public, auth and storage that still names the member ({} = nothing left). Counts only. service_role only (the live-check Edge Function).';
