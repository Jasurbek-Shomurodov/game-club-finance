# Daily KPI follows each day's income

## Goal
The salary calendar ("Faoliyat taqvimi") shows the same KPI on every day of a
month (for example +44 185 every day of December), because
`spreadKpiOverDays` in `src/lib/calculations/salaries.ts` splits a profit-based
KPI (`overall_profit`, `owner_profit`) evenly over the days. The owner wants
each day's KPI to follow that day's numbers: busy days more, quiet days less.

**Monthly KPI totals, earned, balances and payroll do not change.** Only how
each month's profit KPI is split across its days (`kpiByDay`) changes.
`game_club_income` KPI is already credited per day and stays as it is.

## Placement
Salaries page, history calendar (SAL-R14, SAL-R27) and the KPI-by-day rows in
Transactions (SAL-R28). No new UI.

## Architecture
- New migration `migrations/214_salary_daily_bar_income.sql`: a new function
  `public.get_salary_daily_bar_income(p_club_id uuid, p_through_date date)`
  returning `jsonb` array of `{date, amount}` = `sum(bar_income)` per date from
  `public.daily_stock_counts` for the club and `date <= p_through_date`.
  `stable security definer`, `set search_path = public, pg_temp`, same
  authorization checks as `get_salary_profit_snapshot` (auth.uid() not null,
  `current_user_club_role(p_club_id)` not null, date not after the business
  date). Revoke from public/anon, grant execute to authenticated. Additive
  only: no existing function is replaced. Regenerate the manifest
  (`npm run migrations:manifest`).
- `src/lib/supabase/salaries.ts` `loadSalaries`: call the new RPC alongside
  the others; best effort (an error or a missing function, before 214, gives
  `[]` and must not fail the page). Return it as `dailyBarIncome`.
  Update `emptyData` in `SalaryManager.tsx` and every caller passing data into
  `calculateSalaries` (grep `dailyIncome`) to pass `dailyBarIncome` too.
- `calculateSalaries` gets an optional `dailyBarIncome?: SalaryDailyIncome[]`.
  `spreadKpiOverDays` changes:
  - Each span keeps its current share of the month's profit KPI (its
    `perDay × non-absent days`, as today), so the split between rate periods
    and groups is unchanged.
  - Within a span, that share is split over its non-absent days in proportion
    to the day's income from the span's pools: `max(0, Game Club income)` if
    the group has `gameClub`, plus `max(0, bar income)` if it has `bar`.
    Game Club income per day = the existing `dailyIncome` rows (already net of
    discounts and corrections); bar = `dailyBarIncome`.
  - A span whose days have no income at all falls back to the even split
    (so the page before migration 214, or with no data, behaves as now).
  - Keep the existing rounding contract: whole sums per day, cumulative
    rounding, the last day carries the remainder, days add up exactly to
    `profitKpi`, zero-amount days are left out. Then the `game_club_income`
    amounts are added on top as now.
  Spans need their group's pools: pass `gameClub`/`bar` for each span (from
  `groups.get(span.key)` or the config).

## Data model
One new function (migration 214). No tables, columns or policies change.

## Tests
- `src/lib/calculations/salaries.test.ts` "KPI by day": update the even-split
  expectations to cover: income-weighted split (a day with twice the income
  gets about twice the KPI); bar-only pools use bar income only, game-club-only
  pools use Game Club income only; days still sum exactly to `row.kpi`;
  absent days get nothing; no income data falls back to the even split;
  negative income days count as zero; the percent-in-force weighting between
  spans still holds.
- `src/lib/supabase/salaryQueries.test.ts`: the new RPC is called, its rows
  are returned as `dailyBarIncome`, and its failure returns `[]` without
  throwing.
- Run the migration tests that exist for the manifest.

## Module requirements
`docs/modules/salaries.md`: edit SAL-R27 (day KPI: each month's profit KPI is
split over its days by that day's income from the rate's pools, Game Club net
income and bar sales, even split when a span has no income; monthly totals
unchanged) and SAL-R16 (calculateSalaries also takes `dailyBarIncome`).
Update the calendar help text only if it now misleads (it says "oylik KPI
ulushi"; change all three locales together to say the day's share of the
month's KPI, by that day's income).

## Slices
1. Single slice: migration 214 + manifest, query, calculation, tests, module
   file, copy.

## Risks
- Today's income in the current month is partial, so today may show less KPI
  until the day closes. Acceptable.
- A day with a closing stock count but no cash entry still gets bar weight.
