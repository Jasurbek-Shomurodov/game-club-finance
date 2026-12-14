# Close the nine known differences (D1 to D9)

Owner, 14 Dec 2026: "do it all", in answer to the list of figures that still
differ between screens (section 5 of `unified-repositories-use-cases.md`,
pinned as `KNOWN_DIFFERENCES` in `src/lib/usecases/agreement.test.ts`). He
left the choice of rule to us; the rules below are the orchestrator's picks
and are reported to him. B1 stays: it is two definitions, not a disagreement.

Aim: after the last slice `KNOWN_DIFFERENCES` is empty, every closed row has
moved to the agreements of the same test (the two surfaces now read equal),
and each figure has one function that every surface calls.

## The rules

| Id | One rule | Who changes |
|---|---|---|
| D1 | "Salaries of the month" is what the Salaries page calls paid (`salaryMonth.paid`: loans are not salary). Telegram's "Зарплаты за месяц" shows that figure, read through the salaries use case. Loans given in the month go on their own line "🤝 Займы сотрудникам: X" directly under it, only when above 0, so the cash that left is still all listed. | Telegram |
| D2 | A day's money left per method counts that day's exchanges, as Reports' day does (cash that went into dollars that day is not in the till). Reserve deposits and returns are not part of Reports' day (they are on the period's method cards), so no day counts them. Telegram's day-by-method and the owner bot's day message use Reports' function for the day. | Telegram, owner bot |
| D3 | Stock value: one basis rule in one function. The running month (the as-of day is in the club's current business month) is live stock at current cost; a past month is the latest saved count on or before its end. The Dashboard already does this; Telegram calls the same function instead of always using the count, live only for the last closed day (the day before the club's business date, the date the scheduled run reports): a catch-up date or a resend for an earlier day of the month is valued on that day's saved counts (`liveDays: 'lastClosedDay'`). | Telegram |
| D4 | The assistant's money report applies dollar amounts and the collected-paid marking exactly as Reports (`loadMoneyReport` with both options on). | Assistant |
| D5 | A reserve ledger that cannot be read fails the figure: the Reserve page and Owner Profit use the strict read and show the page's load error with Retry instead of a partial sum. `fetchReserveLedgersLenient` is removed if nothing else needs it (a pre-migration "function missing" fallback is not a failed read and stays as it is). | Reserve, Owner Profit |
| D6 | Money is rounded to 2 decimals (tiyin) once, at the end of each figure, by one shared helper (reuse the existing rounding helper of `src/lib/calculations`; do not add a second). Every figure family that sums floats in one pass (`buildMoneyReport` totals and days, the Dashboard totals, the Telegram month money) rounds its results with it, so one-pass and SQL sums are the same number. A period's total is computed in one pass over its rows, never by adding day figures already rounded (the Monthly Report's totals are one `calculateFinancialReportTotals` over the month, MR-R06; its day rows stay rounded per day and their column may differ by a tiyin). Whole-sum rules of forms and limits (`wholeSums`) are a different thing and stay. | calculations |
| D7 | A debt counts once: `calculateOutstandingDebtsAsOf` drops a repeated row by id, as `debtsOpenAsOf` does (share the de-duplication). | calculations |
| D8 | Two named figures, each computed once and shown on both day views: **income** (earned: methods + PlayStation + debts written that day, `docs/agents/domain-finance.md`) and **received** (money in: methods + PlayStation + debt payments received that day). The Dashboard's day sheet keeps Income as its headline and gains a "Received" line (with "debts paid back" inside it when above 0); Reports' day keeps Received as its figure and names the debts written that day on a line "On debt: X" when above 0. Both come from one day function; the agreement test compares income with income and received with received across the two. No month total changes. | Dashboard day sheet, Reports day |
| D9 | Low stock is `listLowStockProducts`; the Dashboard's alert count is the length of that list (`lowStockAlertCount` calls it). | calculations |

## Placement

No new page, card or nav item. Every change is inside the surface that already
shows the figure. New visible text: the Telegram loans line (D1, Russian, emoji
first, amounts with space separators), the day sheet's "Received" and "debts
paid back" lines and Reports' "On debt" line (D8; en, ru, uz together).

## Architecture

- Each rule lands in `src/lib/calculations` (the formula) and is reached
  through the existing use case of its area (`usecases/salaries.ts`,
  `telegramReportFigures.ts`, `ownerBot.ts`, `inventory.ts`, `moneyReport.ts`,
  `reserve.ts`, `debts.ts`, `clubMoney.ts`). No page, component or Telegram
  module gains a `.from()`/`.rpc()` read or a figure formula
  (`architecture.guard.test.ts` must stay green without new allowances).
- D1: the Telegram report needs the month's salary overview. Read it through
  the salaries repository/use case with the service client (the reader takes
  the client as an argument since slice 1a). If the salaries overview needs
  reads the Telegram window does not have, add them to the report's read
  bundle in the repository, never in `src/lib/telegram`.
- D2: find the function Reports uses for a day's per-method figure and make
  `telegramReportFigures` and the owner bot's day call it with the day's
  exchanges (the Telegram window already reads them; reserve moves are not
  part of Reports' day).
- D3: one `inventoryBasis(asOf, businessToday)` (or the existing equivalent in
  `inventoryView.ts`/`dashboardSnapshot.ts`) used by the Dashboard and Telegram.
  Saved counts are read as saved, never recomputed (invariant 6).
- D8: extend the one day function (`dashboardDay.ts` / the report day of
  `moneyReport.ts`; pick the one both can share, or add a small shared
  `dayIncomeAndReceived`) so both day views read `income` and `received` from
  it. Skeletons follow any layout change.

## Data model

No migration expected. If D1 or D3 turns out to need a new read RPC, stop and
report instead of writing one.

## Tests

- `src/lib/usecases/agreement.test.ts`: each closed row leaves
  `KNOWN_DIFFERENCES` and becomes an agreement (same two reads, now equal);
  the D5 and D6 `it` blocks are rewritten to assert the single rule. Expected
  literals that change (for example Telegram cash left on the exchange day,
  144 000.1) are updated with a comment naming the decision.
- Unit tests beside each changed formula; the Telegram golden tests
  (`telegramReport.golden.test.ts`, `dailyFinanceReport.test.ts`, the image
  test) and the owner bot golden are updated for D1, D2, D3.
- `e2e/`: update any spec that reads a changed label or figure.

## Docs that ship with each slice

- `docs/plans/unified-repositories-use-cases.md` section 5 and its Status:
  mark each decision closed with the rule and the date.
- `docs/agents/architecture.md` and `docs/agents/domain-finance.md`: replace
  the "decision Dn, still open" notes with the rule.
- `docs/runbooks/telegram-report.md` and `docs/runbooks/owner-money-bot.md`
  for D1, D2, D3.
- Module files: `reserve.md`, `owner-profit.md` (D5), `dashboard.md` and
  `reports.md` (D8, new requirement IDs for the new lines), `dashboard.md`
  (D9, D3 wording), the assistant's module if it has one (D4). IDs are never
  reused.

## Slices

1. **D4, D5, D6, D7, D9**: the rules with no new visible text.
2. **D1, D2, D3**: Telegram report and owner bot figures.
3. **D8**: income and received on both day views.

Each slice leaves `main` working and is reviewed (all three touch financial
formulas).

## Risks

- D6 moves many expected literals by a last binary digit; change only
  expectations whose difference is below 0.005. Anything larger is a bug, not
  rounding: stop and report it.
- D5 turns a partial figure into an error state for a read that fails; make
  sure a club with no reserve rows (empty, not failed) still shows zero.
- D1/D2/D3 change what the 08:00 Telegram report prints. Nothing is sent from
  a local check: no test or script may call the Telegram API or production.
- D2: the owner bot's balances (`get_collection_balances`) are B1 and stay;
  only its day message's per-method net changes.
