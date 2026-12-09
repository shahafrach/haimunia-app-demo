-- BL-63: delete wins on the server too (2026-12-09).
--
-- THE GAP. private_records_reject_stale_write (202609160001) refuses an
-- un-delete only when the payload carries a device stamp (updatedAt or ts) and
-- that stamp is not newer than the deletion. A payload with no stamp
-- (movement, custom_wod, measure_type) passes, and so does any write whose
-- payload stamp was bumped by a stale copy. Lab persona R (two tabs) showed the
-- result: a set deleted in one tab came back after the other tab pushed its
-- older copy.
--
-- THE RULE. An update that would clear deleted_at keeps the row deleted unless
-- the write's own updated_at is newer than old.deleted_at. The client sends
-- updated_at = the outbox row's queuedAt (cloud.js flushOutbox), so a save
-- queued before the delete loses, and an undo-delete or a real edit made after
-- it wins (the client's undo also restamps the record, see app.js restoreEntry).
-- An update that does not set updated_at at all carries the stored value
-- forward, which says nothing about when the write was made: it is refused too.
--
-- ORDER. Triggers of one timing fire by name. private_records_delete_wins (d)
-- fires before private_records_reject_stale_write (r) and private_records_touch
-- (t), so it sees the client's updated_at before touch replaces it with now().
-- A refused write returns NULL: the UPDATE is skipped silently, the row keeps
-- its tombstone and its updated_at, and the pushing client sees no error (the
-- same contract as 202609160001). An upsert (insert ... on conflict do update)
-- reaches this through its update half, so a deleted row cannot be recreated
-- by an insert either.
--
-- Invoker, not definer: it reads only the row it fires on. Pinned search_path,
-- no grant to any role (a trigger function needs none to fire).
--
-- Forward only. Nothing else changes.

create or replace function public.private_records_delete_wins() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.deleted_at is not null and new.deleted_at is null then
    if new.updated_at is null
       or new.updated_at <= old.deleted_at
       or new.updated_at is not distinct from old.updated_at then
      return null;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.private_records_delete_wins() from public, anon, authenticated;

comment on function public.private_records_delete_wins() is
  'BEFORE UPDATE ON public.private_records, FOR EACH ROW (BL-63, 202612090001). Delete wins: a write that would clear deleted_at is skipped (returns NULL) unless its own updated_at is newer than old.deleted_at and was set by the write. Fires before private_records_reject_stale_write and private_records_touch (trigger names sort d < r < t), so it judges the client''s updated_at, not now().';

drop trigger if exists private_records_delete_wins on public.private_records;
create trigger private_records_delete_wins
  before update on public.private_records
  for each row
  execute function public.private_records_delete_wins();
