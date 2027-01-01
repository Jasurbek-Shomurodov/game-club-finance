# Owner Profit: "Left to take" includes collected money

Owner's ask, 2 Jan 2027, with a photo of December 2026 on `/money-taken`: money
collected from the admins is not money the owner took, so it belongs in «Осталось
забрать». Scope, in the owner's words: "This is only for the owner profit page".
This replaces the owner's display rule of 12 Dec 2026 ("month profit should not
include collected money") for the figures shown; what each withdrawal source
offers does not change.

Example (Game Club, December 2026): earned 29 339 575, withdrawn 0, collected
25 287 100. Shown before: 4 052 475. Shown after: 29 339 575, of which 25 287 100
is already collected.

## Rules

1. **Side panel "Left to take"** = the side's month balance (`sides[source].available`,
   signed, after carryovers and the reserve). It already has withdrawals from
   collected money taken off (they are month withdrawals, 218), so nothing counts twice.
2. **Top line** = `ownerLeftToTake({ gameClub, bar })` of those two balances (total
   and shares), so it equals the two panels (each from zero).
3. **PlayStation strip** = `methodWithdrawable.playstation` (the method's left,
   capped by the side's, collected money included).
4. **By payment method table**: the remaining column = the row's own full remaining
   (split.left + split.collected), always headed `monthlyRemaining`. The collected
   column moves AFTER it and is headed as a part of it ("Of it, collected").
5. **In collected money row** of a panel: kept, same amount, link and permission
   rule (`visibleCollected`), placed last in the flow and worded as part of what is
   left: ru «Из остатка уже собрано», en "Of what's left, already collected",
   uz «Qolganidan yig‘ilgani». It is no longer subtracted.
6. **Split bar**: withdrawn, into reserve, left (the whole figure, green). No
   collected segment and no amber dot on the collected row; aria-label follows.
7. **Subtitle** is always `hero.leftToTake` ("Left to take · month").
8. These figures no longer depend on the collected read, so they show as soon as
   owner money is loaded, also while collected money loads or after it failed.
   Only the collected row/column waits: a small placeholder while loading, a dash
   after a failed read (only for whoever may open `/collected`), never a zero or a
   silently missing row. Remove the props, branches and message keys this leaves unused
   (`outsideCollected` and `collectedError` of ProfitPool, `collectedRetryElsewhere`,
   `availablePending`, `poolRow.profitNotCollected`, `monthlyRemainingOutsideCollected`).

## Must not change

- The withdraw dialog's limits: Month profit offers only money not collected
  (`outside`, `profitWithdrawable`, `outsideMethodWithdrawable`), Collected money its
  own limits, "All" blocked while the month holds collected money. Because the panel
  now shows more than Month profit offers, add a hint under the pool picker when
  Month profit is chosen and the month holds collected money (beside
  `poolCollectedHint`/`poolReserveHint`): ru «Здесь только ещё не собранные деньги.
  Уже собранные снимайте через «Собранные деньги».» (en/uz to match, using the exact
  label the pool option has in each language).
- "Put all in" for the reserve (OWN-R31), "Where the money is now", the History tab,
  the database, Financial Analysis, Dashboard, Reports, Telegram, assistant, MCP.

## Files

`src/lib/calculations/ownerProfitView.ts` (profitPool, sideCards, breakdown; keep
`outside` and `split`), `src/app/(dashboard)/money-taken/{MoneyTakenPage,MonthSummaryCard}.tsx`,
the three message files, stale comments in those files and in `ownerWithdrawalPools.ts`.

## Tests

- `ownerProfitView.test.ts` golden: change the expected sideCards, profitPool and
  breakdown rules on purpose, keep the rest; add a case with the December figures
  above, and one where a withdrawal from collected money lowers "left" exactly once.
- `MonthSummaryCard.test.tsx`; `usecases/agreement.test.ts` where it reads sideCards.
- `e2e/` OWN-* specs that assert the old figures, subtitle or column header.

## Module requirements

`docs/modules/owner-profit.md`: edit OWN-R05, R06, R07, R10, R61 (and the intro, the
states text and the "Verified against" row) with "changed 2 Jan 2027"; OWN-R24/R25/R31
keep their limits; add the pool hint. Other module docs or `docs/agents` lines that
describe the old display rule are corrected too.

One slice. No migration.
