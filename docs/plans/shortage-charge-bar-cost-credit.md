# Bar shortage charges lower bar cost (charge credit)

Status: planned 17 Dec 2026. Owner's ask: "this should be in overall bar cost
not under bar profit … make sure this is shown explicitly so we know where the
money came from and why bar money went down". Rule set approved the same day.
Replaces "bar cost and bar profit are unchanged by a charge"
(`docs/plans/shortage-charged-to-employee.md`, migration 215,
domain-finance "Bar shortages charged to employees").

## Goal and user flow

1. The owner writes off a bar shortage: its cost goes into bar cost as today (141).
2. The owner charges it to employees (unchanged flow). Bar cost of that
   write-off's day drops by the charged money, capped at the write-off cost;
   bar profit rises by the same. Everywhere bar cost is shown, "Charged to
   staff −X" appears as its own line.
3. The employee repays "from salary" (unchanged flow). The shortage part of
   that repayment is a salary expense in accounting profit on its date: no cash
   moves; tills, method balances, collected money unchanged. The salary side
   shows "Repaid from salary (shortages) X · no cash". Without this the money
   would count twice (credit + salary cash not paid).
4. Deleting the charge puts the cost back; deleting a repayment removes its
   salary expense.

Net: profit rises by exactly the write-off cost recovered.

## Rules

```text
row write-off cost  = daily_stock_counts.writeoff_cost              (141, at cost)
charged money(row)  = Σ live lines on the row of
                      charge.amount × line.amount / Σ line.amount of that charge
charge_credit(row)  = round(least(charged money(row), writeoff_cost), 2) ≥ 0
bar_cost(row)       = (sold + giveaway) × cost_price + writeoff_cost − charge_credit
bar_profit(row)     = bar_income − bar_cost

shortage repaid from salary (repayment r, loan_repaid_from = 'salary')
                    = part of r paying back shortage charges, debts matched
                      oldest first (as recoveredByCharge); loan part as today
accounting profit  −= that part, on r's date, on side S (see Risks 1)
money left, tills, method balances, collected, owner money, KPI: unchanged
```

A repayment "to the owner" adds no salary line: the credit stays, the cash
went to the owner outside the tills, as today.

## Placement

No new page or action. Figures change; each gets its explanation line where
shown: Closing Stock (Bar profit card), Daily and Monthly Report (cost of goods
card, expenses card), Daily Cash summary, Dashboard (bar glance, bridge, day
sheet), Financial Analysis (bar spent drill, Sankey), Money details / Reports
bar bridge, Owner Profit bar write-offs card, Salaries (month card, employee
history), Telegram daily report, assistant datasets.

## Architecture

### Credit in the database (chosen)

`bar_cost`/`bar_profit` are read raw in ~15 places (snapshot RPCs 180/156,
`get_bar_product_sales` 149, periodLedgers, ownerProfit, moneyDetails,
analysisLedgers, dailyCashSummary, barProductSales, dashboardSnapshot,
assistant, Telegram). Storing the net figure keeps every reader right and
`bar_profit = income − cost` true. Read-side subtraction was rejected: one
missed reader silently shows the old figure.

- New column `daily_stock_counts.charge_credit`.
- `validate_daily_stock_count_integrity()` (141) is replaced: computes the
  credit, accepts an incoming `bar_cost` of `base`, `base − new credit` or
  `base − OLD.charge_credit` (others refused as today), and stores
  `bar_cost = base − credit`, `bar_profit = income − bar_cost`. So
  `save_closing_stock_counts` (223), `record_stock_write_off` (188), 223's
  later-day branches and `delete_stock_purchase` (224) are not replaced.
- Sync: a deferred constraint trigger on `stock_shortage_charge_lines`
  (after insert) re-saves the line's stock row at commit; an after-update
  trigger on `salary_entries` deleting a `shortage_charge` re-saves its rows.
- 223's closing-mode recalculation will rewrite credited later rows with the
  same values (updated_at bumps). Harmless; documented.

### Salary side in app code

- `src/lib/calculations/shortageCharges.ts`:
  `shortageRepaidByRepayment(entries, throughDate)` (per repayment, the
  shortage part; difference of FIFO recovery over the first k vs k−1
  repayments; salary repayments only) and
  `shortageSalaryRows(entries, payments, from, to)` → `{date, amount,
  payment_source}[]`. Invariant: Σ parts through D = Σ `recoveredByCharge(D)`
  of salary repayments.
- `buildBarSummary` / `buildClubMoney`: new required input
  `shortageSalaryRows`; they lower the side's profit only (like reserve-paid
  expenses, 156). Outputs `barChargedToStaff` (Σ `charge_credit`),
  `gameClubSalaryRepaidShortages`, `barSalaryRepaidShortages`. Bar bridge
  lines `chargedToStaff` and `salaryRepaidShortages`; `stockNotSold` uses the
  cost before credit.
- Expense categories: own key `salaryRepaidShortages`, never mixed with cash
  `salary`.
- Read `fetchShortageSalaryRows(db, clubId, from, to)` in
  `src/lib/supabase/shortageCharges.ts` (browser and service client; `[]`
  before 215).
- Salaries: `SalaryMonthMoney.repaidFromSalaryShortages`,
  `EmployeeLoanTotals.repaidFromSalaryShortages`.
- Telegram: bar section `👤 Возмещено сотрудниками: −X UZS`; salaries
  `↩️ Удержано из зарплаты за недостачи: Y UZS (без наличных)`.
- Assistant: `charged_to_staff`, `salary_repaid_shortages` fields.

### UI

Muted helper lines from `PresentationFoundation`, shown only above 0, tappable
(bar line → write-offs, salary line → Salaries via `detailLinks.ts`). Owner
Profit write-offs card tiles: Loss at cost W · Charged to staff −C · Left in
bar cost W − C · Repaid so far R of C. Closing Stock Bar profit KPI adds the
day's saved `charge_credit` with helper "Charged to staff +X" (names owner
only). Copy in en/ru/uz. Skeletons follow card height changes.

## Data model: migration 228_shortage_charge_bar_cost_credit.sql

Changes past rows (approved by the owner 17 Dec 2026: "yes do it", after being
told past months with charges change).

1. `charge_credit numeric not null default 0`, check `0 ≤ charge_credit ≤ writeoff_cost`.
2. `stock_shortage_charged_money(club, date, product)` (security definer, revoked from public/anon/authenticated).
3. Replace `validate_daily_stock_count_integrity()` as above.
4. Constraint trigger on charge lines; trigger on salary_entries delete of a charge.
5. Replace `get_dashboard_snapshot` (180) and `get_finance_report_snapshot` (156) only to add `charge_credit`; same signatures and grants.
6. Backfill: re-save every stock row with a live charge line.
7. Manifest regenerated.

Unchanged: owner money functions, `deposit_bar_profit_to_reserve`, bar till / collected functions, salary KPI, `employee_loan_outstanding`.

## Tests

Unit: `shortageCharges.test.ts` (repayment parts, invariant, side rule),
`barSummary`, `clubMoney`, `salaryOverview`. Migration test on the replayed
schema: credit at commit, cap, partial, delete restores, re-save recalculates,
223 later-day keeps credit, 224 purchase delete, wrong bar_cost refused,
backfill, snapshot RPCs return `charge_credit`. Golden/agreement tests.
Telegram and assistant tests. e2e STOCK-009 and SAL-010 extended.

## Module requirements

CLS-R15, CLS-R57 changed; DR-R02/R04/R08 changed, DR-R33/R34 new; MR-R02/R07
changed, MR-R30/R31 new; CASH-R04/R08 changed, CASH-R53 new;
DASH-R22/R23/R50 changed, DASH-R53 new; FA-R05 changed, FA-R43 new; MD-R24,
REP-R94 changed; OWN-R17, OWN-R58 rewritten; SAL-R71/R77 changed, SAL-R83 new;
TG-R29 changed, TG-R59/R60 new; AI-R23 changed, AI-R24 new; WO-R05 wording.
Docs: domain-finance, database, inventory. (Check each file's next free ID.)

## Slices

1. Maths only: new pure functions, optional new inputs/outputs, bridge lines,
   salary month field, unit tests. No visible change.
2. Database and every in-app number (reviewer): migration 228 + manifest,
   input becomes required, every caller passes the salary rows and reads
   `charge_credit` (Telegram and assistant figures too, so nothing counts
   twice), explanation lines on every page, locales, tests, module files.
3. Telegram and assistant lines, Closing Stock KPI/helper, agent docs,
   remaining module files.

## Risks and open questions

1. Side of the non-cash salary expense: default = side of the employee's
   latest live salary payment on or before the repayment, else Game Club.
2. Who sees "Charged to staff": the amount wherever bar cost shows; names and
   charge details owner only.
3. Past days with live charges change from the backfill on; Telegram reports
   already sent are not resent.
4. 223 later-day rewrites of credited rows bump `updated_at` only.
5. Deferred trigger runs inside the charge transaction; a failure aborts the charge.
6. Backdated loans reorder matching; totals stay right.
7. Product sales profit of a charged product rises with no line there (accepted).
