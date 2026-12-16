
-- 202612150003: analytics_events loses user_id and the trigger that kept it empty (BL-15b).
--
-- WHY. BL-15 (202612080002) made usage events counts only but kept user_id one release, always null by the
-- analytics_events_forget_user trigger, because PostgREST refuses a body naming a column the table lacks (400,
-- PGRST204) and installed apps before BL-15 still sent it. Two releases (5.2.0, 5.3.x) are out since, and every
-- client path of the current app sends no user_id: src/analytics.js builds rows without it, release() deletes it,
-- and cloud.js's outbox handler deletes it from a row queued by an older app. The column and its trigger now only
-- carry dead weight.
--
-- WHAT.
--   1. The trigger analytics_events_forget_user and its function go first: the trigger is declared
--      "update of user_id", so it depends on the column.
--   2. The column goes. Its foreign key and index went in 202612080002; no view, policy or function reads it.
--   Unchanged: the insert policy analytics_events_insert_signed_in, no select policy, no anon grant, no update or
--   delete grant, the props-size trigger (4 KB), the rate-limit trigger (500 in 10 minutes per session), the
--   90-day purge.
--
-- Forward only. Nothing else changes.

drop trigger if exists analytics_events_forget_user on public.analytics_events;
drop function if exists public.analytics_events_forget_user();

alter table public.analytics_events drop column if exists user_id;

comment on table public.analytics_events is
  'Usage counts only (BL-15, 202612080002; user_id dropped in BL-15b, 202612150003): event name, small props, time. No column links an event to a person. Insert by a signed-in session; no client select, update or delete; purged after 90 days.';
