-- Bar sales per business date for the salary calendar's KPI by day. Each
-- month's profit KPI (overall_profit, owner_profit) is now split over its days
-- by that day's income from the rate's pools: Game Club income comes from
-- get_salary_profit_snapshot's dailyGameClubIncome, bar sales from here.
-- Monthly KPI, earned, balances and payroll do not change. Readable only by
-- members who may read daily_stock_counts itself.
-- Additive only: one new read-only function; nothing is replaced or dropped.
-- Re-runnable.

create or replace function public.get_salary_daily_bar_income(p_club_id uuid, p_through_date date)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null then
    raise exception 'Not authorized for this club payroll.' using errcode = '42501';
  end if;
  -- The same pages that may read daily_stock_counts ("club_read_stock_counts",
  -- 054): a member without them gets no bar sales (the client splits evenly).
  if not public.current_user_can_access_club_feature_any(p_club_id, array['dashboard', 'closing_stock', 'reports', 'owner_profit']::text[]) then
    raise exception 'Not authorized to read this club bar sales.' using errcode = '42501';
  end if;
  if p_through_date is null or p_through_date > public.club_business_date(p_club_id) then
    raise exception 'Invalid payroll date.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('date', sales.date, 'amount', sales.amount) order by sales.date)
    from (
      select counts.date, sum(counts.bar_income) as amount
      from public.daily_stock_counts counts
      where counts.club_id = p_club_id and counts.date <= p_through_date
      group by counts.date
    ) sales
  ), '[]'::jsonb);
end;
$function$;

revoke all on function public.get_salary_daily_bar_income(uuid, date) from public, anon;
grant execute on function public.get_salary_daily_bar_income(uuid, date) to authenticated;
