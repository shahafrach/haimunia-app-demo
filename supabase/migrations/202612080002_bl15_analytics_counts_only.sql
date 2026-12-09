-- 202612080002: usage events are counts only; nothing stored links an event to a person (BL-15, standard §2 Client).
--
-- WHY. analytics_events.user_id (202608280012) stamped each usage event with the member who caused it. Read-only
-- SQL on 2026-12-08: 15 of 15 events in 30 days carried a user_id. BOX-LOG measures how often a surface is used,
-- not what one person did, so the value is a second, unpoliced record of a member's activity with no reader that
-- needs it (the per-member analytics functions went with strip_gym, 202610250001).
--
-- WHY THE COLUMN STAYS FOR NOW (lab on PR 243, 2026-12-08). Dropping it made every app still on the release
-- before this one get 400 (PGRST204, unknown column) on each event: PostgREST refuses a body naming a column the
-- table lacks, before any SQL runs. An installed app keeps its old code until it updates, so for a while the old
-- client and this database meet. The column therefore stays, empty and unreadable, for one release:
--
--   1. Every existing value is cleared, and analytics_events_forget_user (BEFORE INSERT OR UPDATE) sets
--      user_id to null on every write, whoever sends it. Nothing is ever stored in it again.
--   2. Its foreign key to profiles and the per-user index analytics_events_user_idx are dropped: nothing to join.
--   3. The insert policy analytics_events_insert_self (a check on user_id) is replaced by
--      analytics_events_insert_signed_in: any signed-in session. A null user_id was always allowed, so this
--      was already true in practice.
--   Unchanged: no anon grant, the props-size trigger (4 KB), the rate-limit trigger (500 in 10 minutes per
--   account), no select policy (nobody reads the stream through the API), no update or delete grant, the
--   90-day purge.
--
-- The new client (src/analytics.js, cloud.js) sends no user_id. Dropping the column is queue row BL-15b, once no
-- app before this release is in use.
--
-- Forward only. Nothing else changes.

drop policy if exists analytics_events_insert_self on public.analytics_events;
drop index if exists public.analytics_events_user_idx;
alter table public.analytics_events drop constraint if exists analytics_events_user_id_fkey;

update public.analytics_events set user_id = null where user_id is not null;

create or replace function public.analytics_events_forget_user()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.user_id := null;
  return new;
end $$;
revoke all on function public.analytics_events_forget_user() from public, anon, authenticated;

create trigger analytics_events_forget_user
  before insert or update of user_id on public.analytics_events
  for each row execute function public.analytics_events_forget_user();

create policy analytics_events_insert_signed_in on public.analytics_events for insert to authenticated
  with check ((select auth.uid()) is not null);

comment on column public.analytics_events.user_id is
  'Always null (BL-15, 202612080002): cleared, and forced to null on every write by analytics_events_forget_user. Kept only so apps before this release are not refused; dropped in BL-15b.';
comment on table public.analytics_events is
  'Usage counts only (BL-15, 202612080002): event name, small props, time. Nothing stored links an event to a person. Insert by a signed-in session; no client select, update or delete; purged after 90 days.';
