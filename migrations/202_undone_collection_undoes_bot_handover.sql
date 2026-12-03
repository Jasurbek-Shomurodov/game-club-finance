-- A collection given back to the till also clears the owner bot's "taken" mark.
--
-- The owner bot (190, 192, 193) records each "✅ Забрал" as an
-- owner_money_handovers row whose request_id is the money_collections request
-- it made. When that collection is undone anywhere else (the Collected page,
-- or reopening the day on Reports, which since e22fe13 gives the day's
-- collections back to the till), the handover stayed active: the bot kept
-- showing the method as handed over and refused to mark it again
-- (owner_bot_already_marked) although the till held the money again.
--
-- NEW TRIGGER ONLY: after the last money_collections row of a request is
-- deleted, the club's not yet undone "collected" or "reserve" handover with
-- that request_id is marked undone, as the bot's own undo marks it. The
-- bot's own undo (it deletes the collection, then sets undone_at = now()) is
-- unchanged and still audited (183): this trigger writes a time after the
-- transaction start (clock_timestamp() plus 1 microsecond), so the bot's
-- later now() always changes the value, and record_activity_audit
-- skips only the nested update made here (pg_trigger_depth() > 1).
-- An app undo and a bot undo of the same request in the same second may
-- deadlock (Postgres aborts one; it can simply be retried).
-- No table, existing row or existing function changes. Re-runnable.

create or replace function public.money_collection_undoes_bot_handover() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (
    select 1 from public.money_collections rows
    where rows.club_id = old.club_id and rows.request_id = old.request_id
  ) then
    update public.owner_money_handovers handovers
      set undone_at = greatest(clock_timestamp(), handovers.created_at) + interval '1 microsecond'
      where handovers.club_id = old.club_id
        and handovers.request_id = old.request_id
        and handovers.action in ('collected', 'reserve')
        and handovers.undone_at is null;
  end if;
  return null;
end;
$$;
revoke all on function public.money_collection_undoes_bot_handover() from public, anon, authenticated;

drop trigger if exists money_collection_undoes_bot_handover on public.money_collections;
create trigger money_collection_undoes_bot_handover after delete on public.money_collections
  for each row execute function public.money_collection_undoes_bot_handover();
