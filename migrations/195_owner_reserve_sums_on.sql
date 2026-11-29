-- What the owner reserve's sums held at the end of a day, for Reports' "Where
-- the money is" on a period that ends before today.
--
-- owner_reserve_sums_held (155) counts every entry and reserve purchase ever
-- recorded; this counts the same rows dated on or before p_date: an entry by
-- the day its money moved (entry_date, 162; period_month before it was set),
-- a purchase by its own date. The dollar bucket stays out, as in 155.
--
-- New functions only: no table, row or existing function changes. Re-runnable.

create or replace function public.owner_reserve_balance_on(
  p_club_id uuid, p_source text, p_payment_method text, p_date date
) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((
      select sum(case kind when 'deposit' then amount else -amount end)
      from public.owner_reserve_entries
      where club_id = p_club_id and source = p_source
        and (p_payment_method is null or payment_method = p_payment_method)
        and coalesce(entry_date, period_month) <= p_date
    ), 0)
    - coalesce((
      select sum(amount) from public.expenses
      where club_id = p_club_id and paid_from_reserve
        and coalesce(payment_source, 'game_club') = p_source
        and (p_payment_method is null or public.reserve_expense_method(payment_source, payment_method) = p_payment_method)
        and date <= p_date
    ), 0)
$$;
revoke all on function public.owner_reserve_balance_on(uuid, text, text, date) from public, anon, authenticated;

create or replace function public.get_owner_reserve_sums_on(p_club_id uuid, p_date date)
returns numeric language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is distinct from 'owner' then
    raise exception 'Only a club owner can see the reserve.' using errcode = '42501';
  end if;
  return public.owner_reserve_balance_on(p_club_id, 'game_club', null, p_date)
    - public.owner_reserve_balance_on(p_club_id, 'game_club', 'usd', p_date)
    + public.owner_reserve_balance_on(p_club_id, 'bar', null, p_date);
end;
$$;
revoke all on function public.get_owner_reserve_sums_on(uuid, date) from public, anon;
grant execute on function public.get_owner_reserve_sums_on(uuid, date) to authenticated;
