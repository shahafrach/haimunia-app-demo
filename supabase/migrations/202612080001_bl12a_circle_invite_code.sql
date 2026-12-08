-- 202612080001: couple and friends invites get the short join code too (BL-12a, server half of BL-12; club Q-37).
--
-- WHY. A BOX-LOG invite was only the 64-hex token link. On an iPhone a link opened in Safari never reaches the
-- installed app (a home-screen app keeps its own storage), so the token is lost and the friend has to paste 64
-- characters. The club solved this on 2026-11-18 with an 8-character code on its link row (202611180002) and
-- hardened it (202611180003, 202611190001). This gives every couple and friends invite the same code. Decision:
-- docs/circles/decisions.md, "Short invite codes for every circle (2026-12-08)", reversing "Friends and couple
-- invites have no code".
--
-- WHAT.
--   create_circle_invite_with_code(uuid, integer)
--                              create_circle_invite's body (202611180001_staff_rpcs_require_aal2.sql), and the new
--                              row also carries a code. Returns {token, code}, once. Same checks: aal2 when the
--                              member has MFA, a member of that couple or friends circle (owner only when the
--                              circle says so), not full, 20 invites per circle per day, 1 to 20 uses.
--   create_circle_invite(uuid, integer)
--                              unchanged signature, grants and result (the token), for clients before BL-12b. A
--                              wrapper over the new function, so there is one body, not two copies (the club's
--                              rotate_club_link / rotate_club_invite pattern).
--   circle_invites.code_hash   now on couple and friends rows as well, as the HMAC under the Vault key
--                              (join_code_hmac, 202611180003). The code itself is never stored, and no client
--                              role can read the table (202610250003).
--
-- NOT CHANGED. join_circle (202611190001) already accepts either: the token, or a code in any case with spaces and
-- dashes. The code finds the same row as the token, so the 7-day expiry, the use limit and the per-account limit
-- (10 attempts an hour, a wrong code counts) are the token's. The code path also has the per-IP limit (20 an hour)
-- and the global ceiling (3000 wrong codes an hour, then codes wait; the token is not affected).
--
-- GUESSING. Live codes are now many (each invite lives 7 days), not one. Every attempt needs a signed-in account,
-- and the global ceiling caps all guessing at 3000 an hour, whatever the number of accounts or addresses. With N
-- live codes in 31^8 (about 8.5 * 10^11), each guess hits one of them with odds N / 8.5e11. A YEAR of non-stop
-- guessing at the ceiling (26 million guesses) hits a code with odds of about 1 in 650 with 50 live invites, and about 3 in 100
-- with 1000. Such a run also holds the ceiling, so every real code-join waits, which is noticed long before.
-- A hit joins one couple or friends circle (capped, its members listed, the owner can remove anyone); a couple
-- invite has one use and is spent the moment the partner joins.
--
-- Codes are unique among rows (circle_invites.code_hash is unique): a new code is drawn again until its HMAC is
-- free.

comment on column public.circle_invites.code_hash is
  'HMAC (hex) of the invite''s 8-character join code under the Vault key (202611180003). The club link row since 202611180002; couple and friends invites since 202612080001. The code is never stored.';

create or replace function public.create_circle_invite_with_code(p_club_id uuid, p_max_uses integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_type text;
  v_policy text;
  v_members integer;
  v_cap integer;
  v_max integer;
  v_token text;
  v_code text;
  v_code_hmac text;
  v_tries integer := 0;
begin
  -- F-028 (202611180001): a password-only session of a member with a verified MFA factor is refused.
  if not public.aal_satisfied() then raise exception 'not authorized' using errcode = 'P0001'; end if;
  if v_uid is null then raise exception 'not authorized'; end if;

  -- The circle row lock serialises two invites to one circle, so the daily cap
  -- below cannot be raced past.
  select c.type, c.invite_policy into v_type, v_policy
    from public.clubs c where c.id = p_club_id for update;
  if v_type is null or not public.is_circle_member(p_club_id) then
    raise exception 'not authorized';
  end if;
  -- A club has one fixed link (rotate_club_link), never per-person invites.
  if v_type = 'club' then raise exception 'use rotate_club_link'; end if;
  if v_type not in ('couple', 'friends') then raise exception 'unknown circle type %', v_type; end if;
  if v_policy = 'owner' and not public.is_circle_owner(p_club_id) then
    raise exception 'not authorized';
  end if;

  select count(*) into v_members from public.circle_members m where m.club_id = p_club_id;
  v_cap := public.circle_member_cap(v_type);
  if v_members >= v_cap then
    raise exception 'circle_full';
  end if;

  if (select count(*) from public.circle_invites i
       where i.club_id = p_club_id and i.created_at > now() - interval '1 day') >= 20 then
    raise exception 'invite_limit';
  end if;

  v_max := coalesce(p_max_uses, case v_type when 'couple' then 1 when 'friends' then 5 end);
  if v_max < 1 or v_max > 20 then raise exception 'uses must be between 1 and 20'; end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  loop
    v_code := public.join_code_generate();
    v_code_hmac := public.join_code_hmac(v_code);
    exit when not exists (select 1 from public.circle_invites i where i.code_hash = v_code_hmac);
    v_tries := v_tries + 1;
    if v_tries >= 5 then raise exception 'could not make a free join code'; end if;
  end loop;

  insert into public.circle_invites (club_id, token_hash, code_hash, created_by, expires_at, max_uses)
  values (p_club_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_code_hmac, v_uid,
          now() + interval '7 days', v_max);
  return jsonb_build_object('token', v_token, 'code', v_code);
end $$;
revoke all on function public.create_circle_invite_with_code(uuid, integer) from public, anon;
grant execute on function public.create_circle_invite_with_code(uuid, integer) to authenticated;

-- create_circle_invite: same signature, grants and result as 202611180001; the body is the function above's.
create or replace function public.create_circle_invite(p_club_id uuid, p_max_uses integer default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  -- F-028 (202611180001): a password-only session of a member with a verified MFA factor is refused.
  if not public.aal_satisfied() then raise exception 'not authorized' using errcode = 'P0001'; end if;
  return public.create_circle_invite_with_code(p_club_id, p_max_uses) ->> 'token';
end $$;
revoke all on function public.create_circle_invite(uuid, integer) from public, anon;
grant execute on function public.create_circle_invite(uuid, integer) to authenticated;
