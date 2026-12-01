-- Which one-tap reserve moves of Reports' income entries are stored, so the
-- entry sheet's "done" state survives a reload and shows on every phone.
--
-- A one-tap move's deposit id is derived from the entry and the method
-- (entryReserveRequestId in the app), so "this method of this entry is in the
-- reserve" is "a deposit with that id exists". The caller sends the ids it
-- already knows and gets back the ones stored for the club: no amounts, no
-- other rows. Any member of the club may ask (an admin granted Move to
-- reserve cannot read owner_reserve_entries itself); at most 2000 ids a call.
--
-- New function only: no table, row or existing function changes. Re-runnable.

create or replace function public.get_entry_reserve_marks(p_club_id uuid, p_ids uuid[])
returns uuid[] language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_ids), 0) > 2000 then
    raise exception 'At most 2000 ids at a time.' using errcode = '22023';
  end if;
  return coalesce((
    select array_agg(entries.id order by entries.id)
    from public.owner_reserve_entries entries
    where entries.club_id = p_club_id
      and entries.kind = 'deposit'
      and entries.id = any(p_ids)
  ), '{}'::uuid[]);
end;
$$;
revoke all on function public.get_entry_reserve_marks(uuid, uuid[]) from public, anon;
grant execute on function public.get_entry_reserve_marks(uuid, uuid[]) to authenticated, service_role;
