-- 202612080002: usage events are counts only; no column links an event to a person (BL-15, standard §2 Client).
--
-- WHY. analytics_events.user_id (202608280012) stamped each usage event with the member who caused it. Read-only
-- SQL on 2026-12-08: 15 of 15 events in 30 days carried a user_id. BOX-LOG measures how often a surface is used,
-- not what one person did, so the column is a second, unpoliced record of a member's activity with no reader
-- that needs it (the per-member analytics functions went with strip_gym, 202610250001).
--
-- WHAT.
--   1. The insert policy analytics_events_insert_self is dropped: its check is on user_id.
--   2. analytics_events_user_idx is dropped, then the column (its values, and the foreign key to profiles, go with it).
--   3. analytics_events_insert_signed_in: any signed-in session may insert. That was already true in practice
--      (a null user_id was always allowed, 202608280012); what stays in force is unchanged: authenticated only
--      (no anon grant), the props-size trigger (4 KB), the rate-limit trigger (500 in 10 minutes per account),
--      no select policy (nobody reads the stream through the API), no update or delete grant, 90-day purge.
--
-- CLIENT. src/analytics.js and cloud.js's outbox handler stop sending user_id. A row still queued by the app
-- before this release has the key removed before it is sent. An app that has not updated yet sends user_id and
-- PostgREST refuses the row (unknown column); that only loses usage counts until the app updates.
--
-- Forward only. Nothing else changes.

drop policy if exists analytics_events_insert_self on public.analytics_events;
drop index if exists public.analytics_events_user_idx;
alter table public.analytics_events drop column user_id;

create policy analytics_events_insert_signed_in on public.analytics_events for insert to authenticated
  with check ((select auth.uid()) is not null);

comment on table public.analytics_events is
  'Usage counts only (BL-15, 202612080002): event name, small props, time. No column links an event to a person. Insert by a signed-in session; no client select, update or delete; purged after 90 days.';
