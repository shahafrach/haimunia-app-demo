-- Q-70 (2026-11-29): the club app's new first run counts its steps, so the pilot can see where members drop out.
-- Forward only. training_log_usage takes three events since 202611120001; this adds the first-run funnel.
--
-- Same shape as every other count: one row per device, event and day, anon insert only (device_id, event,
-- screen), no role can read a row, the app set from the Origin header. The new events carry no screen (the
-- screen_only_for_screen_open check is unchanged) and nothing else: no code, no name, no account.
--
--   invite_opened              the link page opened in a browser (Safari) with a club code
--   standalone_first_launch    the installed app opened for the first time
--   invite_handoff_success     ... and the code Safari left in a cookie was there
--   invite_handoff_failed      ... and it was not (the member pastes or types it)
--   manual_code_used           the code was pasted or typed on the join screen
--   passkey_started            'אישור עם Face ID' tapped
--   passkey_completed          ... Face ID registered
--   passkey_cancelled          ... cancelled or failed
--   migration_started          'העברת אימונים' or a backup file chosen on screen 4
--   migration_completed        a transfer code's log imported
--   migration_skipped          'אין לי' on screen 4
--   dashboard_reached          the first run ended on רישום
--   recovery_saved             the recovery card was shared, saved or copied
--   first_workout_logged       the first workout ever logged on this device

alter table public.training_log_usage drop constraint training_log_usage_event_known;
alter table public.training_log_usage add constraint training_log_usage_event_known
  check (event in ('app_open', 'workout_logged', 'screen_open',
    'invite_opened', 'standalone_first_launch', 'invite_handoff_success', 'invite_handoff_failed', 'manual_code_used',
    'passkey_started', 'passkey_completed', 'passkey_cancelled',
    'migration_started', 'migration_completed', 'migration_skipped',
    'dashboard_reached', 'recovery_saved', 'first_workout_logged'));
