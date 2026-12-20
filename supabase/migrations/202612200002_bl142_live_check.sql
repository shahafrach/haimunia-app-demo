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
--   3. profiles: the handle prefix zz_livecheck_ is reserved for test members (insert and handle update). It answers
--      23505, like a taken handle, so the profile form moves on to its next candidate.
--   4. circle_members: a test member and a real member can never share a circle, in either direction.
--   5. live_check_members: the registry of test members the function made (username, user id). The cap of test
--      members is taken under an advisory lock (live_check_reserve), so two runs cannot both pass it.
--   6. live_check_hit: at most N function calls a minute, all callers together (live_check_rate, one row).
--   7. live_check_leftovers(uuid): after the deletion, counts every row in public, auth and storage that still
--      names the member (every uuid column, and text user_id / owner_id / owner columns). Counts only, no data.
--      Only for a uuid in the registry: it never counts rows for anyone else. service_role only.
--
-- Two new tables (RLS on, no policy, no client grant). Every function is SECURITY DEFINER with search_path ''.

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
  -- 23505, the code a taken handle gives: the client (auth.js) then tries its next handle candidate and, when
  -- none is left, shows the normal "name taken" message. No client change is needed.
  if new.handle like 'zz\_livecheck\_%' and not public.live_check_member(new.id) then
    raise exception 'handle_reserved' using errcode = '23505';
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

-- 5. The registry and the atomic cap ------------------------------------------------------------------------------
create table public.live_check_members (
  username   text primary key check (username ~ '^zz_livecheck_[0-9a-f]{6,10}$'),
  user_id    uuid unique,
  created_at timestamptz not null default now()
);
alter table public.live_check_members enable row level security;
revoke all on public.live_check_members from public, anon, authenticated;
comment on table public.live_check_members is
  'BL-142 (202612200002): the daily live check''s test members, one row from reserve to deletion. No policy, no client grant; written only through the live_check_* functions.';

create or replace function public.live_check_reserve(p_username text, p_max integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('live_check_reserve'));
  -- A reservation that never got its user, or whose user is gone, frees its place.
  delete from public.live_check_members m
   where (m.user_id is null and m.created_at < now() - interval '1 hour')
      or (m.user_id is not null and not exists (select 1 from auth.users u where u.id = m.user_id));
  if (select count(*) from public.live_check_members) >= p_max then
    raise exception 'too_many_test_members' using errcode = 'P0001';
  end if;
  insert into public.live_check_members (username) values (p_username);
end $$;
revoke all on function public.live_check_reserve(text, integer) from public, anon, authenticated;
grant execute on function public.live_check_reserve(text, integer) to service_role;

create or replace function public.live_check_bind(p_username text, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.live_check_members set user_id = p_user where username = p_username and user_id is null;
  if not found then raise exception 'not_reserved' using errcode = 'P0001'; end if;
end $$;
revoke all on function public.live_check_bind(text, uuid) from public, anon, authenticated;
grant execute on function public.live_check_bind(text, uuid) to service_role;

create or replace function public.live_check_release(p_username text, p_user uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.live_check_members where username = p_username or user_id = p_user
$$;
revoke all on function public.live_check_release(text, uuid) from public, anon, authenticated;
grant execute on function public.live_check_release(text, uuid) to service_role;

-- 6. Calls a minute ----------------------------------------------------------------------------------------------------
create table public.live_check_rate (
  id           integer primary key check (id = 1),
  window_start timestamptz not null default now(),
  calls        integer not null default 0
);
alter table public.live_check_rate enable row level security;
revoke all on public.live_check_rate from public, anon, authenticated;

create or replace function public.live_check_hit(p_max integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_calls integer;
begin
  insert into public.live_check_rate as r (id, window_start, calls) values (1, now(), 1)
  on conflict (id) do update
     set window_start = case when r.window_start < now() - interval '1 minute' then now() else r.window_start end,
         calls        = case when r.window_start < now() - interval '1 minute' then 1 else r.calls + 1 end
  returning calls into v_calls;
  return v_calls <= p_max;
end $$;
revoke all on function public.live_check_hit(integer) from public, anon, authenticated;
grant execute on function public.live_check_hit(integer) to service_role;

-- 7. Nothing is left ---------------------------------------------------------------------------------------------------
create or replace function public.live_check_leftovers(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  n bigint;
  v_out jsonb := '{}'::jsonb;
begin
  if p_user is null then raise exception 'member is required' using errcode = 'P0001'; end if;
  -- Only a test member's own rows: a uuid that is not in the registry is never counted.
  if not exists (select 1 from public.live_check_members m where m.user_id = p_user) then
    raise exception 'not_a_test_member' using errcode = 'P0001';
  end if;
  for r in
    select ns.nspname as s, c.relname as t, a.attname as col, (a.atttypid = 'uuid'::regtype) as is_uuid
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname in ('public', 'auth', 'storage')
       and c.relkind in ('r', 'p')
       and not (ns.nspname = 'public' and c.relname = 'live_check_members')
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
  'BL-142 (202612200002): {"schema.table.column": count} of every row in public, auth and storage that still names a REGISTERED test member ({} = nothing left); raises for any other uuid. Counts only. service_role only.';
