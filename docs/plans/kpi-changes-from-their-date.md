# A pay change moves KPI only from its date

Owner, 2 January 2027: "if I raise the kpi today it should calculate from today not
yesterday or previous days should not change".

## Goal
From January 2027, changing an employee's KPI %, KPI basis or pools, salary, or
active status, or marking an absence, never changes the KPI of any day before the
change, neither theirs nor a colleague's. December 2026 and every earlier month
keep their figures to the sum.

Not in scope: how bonuses and fines count. They still belong to the whole month
(a fine still raises the month's overall-profit pot), as the owner has not decided
on that. Later edits of income and expenses still move the month's KPI.

## Today's problem
`calculateSalaries` (`src/lib/calculations/salaries.ts`) computes an
`overall_profit` KPI once per month: `max(0, profit - group fixed pay) / (1 + sum
of time-weighted shares)`. Every setting goes into that one figure, so a change on
the 16th moves the 1st to the 15th. `spreadKpiOverDays` also gives each rate
period its even share of the month first, so a new period re-splits earlier days.

## The rule (months from 2027-01)
One constant, `KPI_BY_DAY_FROM = '2027-01'`. Earlier months run the existing code
unchanged. `game_club_income` is already per day and does not change.

Each elapsed day `d` of the month earns what the month would earn if that day's
terms had held all month, times the day's part of the month's income:

- `n` = elapsed days of the month (through the month's end or `throughDate`).
- A group is basis + pools, as today. `P` = the group's month figure before fixed
  pay, computed as today (`beforePayroll`; `owner_profit`: withdrawn).
- `w(d)` = the day's income from the group's pools (`max(0, ...)` per pool, the
  existing `dayIncome`) over the same sum for all elapsed days; `1/n` when that sum
  is 0. It never depends on anyone's terms or absences.
- `S(d)` = sum of `kpi_percent / 100` of the members: employees whose rate in force
  on `d` is active, in this group, joined, and who are not absent on `d`.
- `base(d)` = sum of the members' base pay for that one day (daily amount, or
  monthly amount / days in month), not rounded.
- `BF(d)` = each employee's whole-month `bonus - fine`, for every employee attached
  to the group on `d`. Attached by the rate in force on `d` if active (absent days
  too); otherwise their latest active terms before `d`; otherwise their first active
  terms after it. Attached to `game_club_income` terms: deducted from no group.
- `pot(d)` for overall_profit = `w(d) * max(0, P - n * base(d) - BF(d)) / (1 + S(d))`;
  for owner_profit = `w(d) * P`.
- A member's KPI for `d` = `pot(d) * their percent / 100`.

The month's KPI is the sum of its days, so `kpi`, `earned`, `balance` and
`kpiByDay` always agree. With terms unchanged all month and no absence it equals
the old formula exactly (test this). Someone who works part of a month now gets
the days they worked by those days' income, not by an even share of time.

Rounding as today: whole sums per day by cumulative rounding, the last day with a
share carries the remainder, days add up exactly to `kpi`, empty days left out.
Earlier days may therefore differ by less than 1 sum only where the remainder sat.
`effectiveKpiPercent` stays time-weighted; `kpiProfit` is the sum of the primary
group's `pot(d)` over the elapsed days.

Keep it readable: a helper for the new per-day calculation rather than more
branches in the month loop, sharing `P` and the base pay code with the old path.

## Bar sales now affect money
`dailyBarIncome` used to weight only the display. It now affects the month's KPI,
so `dailyBarIncomeQuery` (`src/lib/repositories/salaries.ts`) must not swallow a
failed read: a failure throws, as the other payroll reads do. Two cases still give
`[]`: the function is missing (before 214), and permission denied (42501: a member
without dashboard, closing stock, reports and owner profit), who then sees weights
from Game Club income alone. Every current member has one of those features. No
migration and no access change.

## Placement, UI, data model
Salaries page, no new UI, no schema change, skeletons unchanged. Copy in en, ru
and uz together: in `salaries.kpiHelp` replace the sentence about the percentage
being weighted by active days and rate changes with one saying a change of salary,
KPI or status counts from its date and earlier days stay the same. Keep the rest.

## Tests (`salaries.test.ts` or `salaries.gaps.test.ts`, and the repository tests)
1. January 2027: a KPI % raise, a salary raise, a basis or pool change, a
   deactivation, an activation, a new colleague, and an absence on day D each leave
   every `kpiByDay` before D the same (within 1 sum) for the employee and for a
   colleague in the same group; the raised employee's days from D go up.
2. Constant terms, no absence: January equals the old formula (compute the expected
   figure by hand or from the same data dated December).
3. December 2026: a mid-month change gives exactly today's figures (pin numbers).
4. Days add up to `kpi`; no income in the month: even; a loss gives no KPI; a month
   with a raise where only the later terms make a loss keeps the earlier days.
5. A fine still raises the month as before; a fine of someone deactivated counts
   against their last active group.
6. owner_profit with a mid-month change.
7. Repository: a failed bar read throws; missing function and 42501 give `[]`.
Existing tests in January 2027 or later months: change an expectation only when this
rule explains it, and list each one.

## Module requirements
`docs/modules/salaries.md`: SAL-R16, SAL-R17, SAL-R18, SAL-R27 edited; one new
requirement (next free id) for the rule above with its tests. Also
`docs/agents/domain-finance.md` (KPI section) and the comments in the code.

## Slices
1. Everything above, one slice. No migration.

## Risks
- January figures already on screen shift a little once, because part-month and
  absent days now follow income. Compare before and after on real data first.
- Review, 2 January 2027 (minor, shipped as known limits): a member without
  dashboard, closing stock, reports and owner profit would weigh days by Game Club
  income alone and could see another KPI, balance and payment cap than the owner
  (no such member exists today); a bonus or fine of someone who never had active
  terms joins a group once they are activated, for the whole month; an absence on a
  very busy day lifts a colleague's KPI for that day by more than the pay saved.
