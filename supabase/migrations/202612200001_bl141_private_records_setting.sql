-- BL-141. Everything a member keeps on one device follows them to the next:
-- display and training settings, the done/recap dismissals, the medals already
-- announced, WOD movement tags. They travel through private_records like the
-- log does, as one new record_type, 'setting' (record_id = the setting's name,
-- payload = { value, updatedAt }). Session notes already had 'session_note'.
--
-- FORWARD ONLY. The CHECK from 202610280001 is replaced, not edited. Body
-- weight ('bodyweight') stays out: it never leaves the device.
begin;

alter table public.private_records
  drop constraint private_records_record_type_check;

alter table public.private_records
  add constraint private_records_record_type_check
  check (record_type in ('movement','custom_wod','strength_entry','wod_entry','measure_type','measurement','session_note','setting'));

commit;
