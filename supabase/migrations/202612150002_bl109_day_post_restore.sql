-- BL-109: re-ticking a circle brings a removed day post back (2026-12-15).
--
-- THE GAP. A member's workout day reaches a circle as one workout_posts row,
-- unique on (author_id, club_id, source_type, source_record_id) with
-- source_record_id 'day:YYYY-MM-DD'. Unticking the circle (the done screen's
-- chips, the share sheet) calls post_delete(), which soft-deletes the row
-- (deleted_at, status 'removed'). Ticking it again upserts the same key, and
-- the upsert's update half meets a row posts_feed_select cannot see
-- (deleted_at is null is part of it), so Postgres refuses with 42501. Even
-- past RLS, workout_posts_guard_moderated_fields (202609060011) refuses any
-- client change to deleted_at or status. The day could not come back.
--
-- THE FIX. day_post_restore(p_club_id, p_day): the caller's own removed day
-- post in one circle goes live again (deleted_at null, status 'active'). The
-- client then writes the day's current content with its usual UPDATE.
--
-- GATES, in order: aal_satisfied() (post_delete's own first check, this is its
-- inverse), a caller, is_community_member(), membership of the circle NOW
-- (is_circle_member: a member who left cannot put a post back into it). The
-- row is looked up by the caller's own author_id, so another member's post is
-- never found, let alone restored.
--
-- MODERATION. A post a club's staff removed (club_staff_actions 'post_remove'
-- on it) or one that is hidden stays down: 'post is not available', the same
-- answer pr_share gives (202609060025). Only the author's own removal is
-- undone.
--
-- DELETE WINS (BL-63). That rule judges stale device copies of a member's own
-- records; a restore is a fresh, explicit act of the owner (a tap on a chip or
-- the share sheet's save), so it applies the owner's latest intent. The client
-- calls this only from those two taps, never from the automatic post after a
-- save, so a day removed from a circle is not brought back by the next set.
--
-- RATE LIMIT. A restore is not a new post: it is an UPDATE, so the SEC-003
-- insert trigger (202609060012) does not fire and no 'post_create' token is
-- spent.
--
-- RETURNS the post id, or null when there is no removed day post to restore
-- (none at all, or already live: the client's own write handles those).
--
-- Forward only. No table, policy or column changes.

create or replace function public.day_post_restore(p_club_id uuid, p_day date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_row public.workout_posts;
begin
  if not public.aal_satisfied() then raise exception 'not authorized' using errcode = 'P0001'; end if;
  v_uid := auth.uid();
  if v_uid is null then raise exception 'not authorized' using errcode = 'P0001'; end if;
  if p_club_id is null or p_day is null then raise exception 'not found' using errcode = 'P0001'; end if;
  if not public.is_community_member() then raise exception 'recovery method required' using errcode = 'P0001'; end if;
  if not public.is_circle_member(p_club_id) then raise exception 'not authorized' using errcode = 'P0001'; end if;

  select * into v_row from public.workout_posts p
   where p.author_id = v_uid and p.club_id = p_club_id
     and p.source_type = 'strength_entry' and p.source_record_id = 'day:' || to_char(p_day, 'YYYY-MM-DD')
   for update;
  if not found then return null; end if;
  if v_row.deleted_at is null and v_row.status = 'active' then return null; end if;
  if v_row.status = 'hidden' or exists (
    select 1 from public.club_staff_actions a where a.action = 'post_remove' and a.target_id = v_row.id
  ) then
    raise exception 'post is not available' using errcode = 'P0001';
  end if;

  perform set_config('app.allow_moderation_write', 'on', true);
  update public.workout_posts set deleted_at = null, status = 'active' where id = v_row.id;
  perform set_config('app.allow_moderation_write', 'off', true);
  return v_row.id;
end $$;
revoke all on function public.day_post_restore(uuid, date) from public, anon;
grant execute on function public.day_post_restore(uuid, date) to authenticated;

comment on function public.day_post_restore(uuid, date) is
  'BL-109 (202612150002). Brings the caller''s own removed day post (source_type strength_entry, source_record_id ''day:''||p_day) in one circle back to live: deleted_at null, status active. SECURITY DEFINER, search_path ''''. Gates: aal_satisfied, auth.uid(), is_community_member (''recovery method required''), is_circle_member(p_club_id) now (''not authorized''). Only the caller''s own row is looked up. A post hidden or removed by club staff (club_staff_actions post_remove) raises ''post is not available''. An UPDATE, so no post_create rate-limit token is spent. Returns the post id, or null when there is no removed day post. Called by the client only on an explicit re-tick (done-screen chip, share sheet).';
