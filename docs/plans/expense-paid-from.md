# Show where an expense's money came from

## Goal and user flow

The owner taps an expense in Reports (closeout) and the "Entry details" sheet
says which money paid it: Game Club money (the till), Bar money, Collected
money (what a collector took out of the till) or the Reserve.

## Findings: the source is already recorded

No new data is needed. Every expense already stores its source, chosen in the
expense form's "Paid from" selector (`ExpenseRegistrationForm`, sources
`game_club`, `collected`, `bar`, `reserve`):

- `expenses.paid_from_reserve` (136) or `payment_method = 'usd'` (124/143):
  the owner reserve paid it (`isReservePaidExpense`). Such rows are stored as
  Game Club cash, which only says where the row lives.
- `expenses.paid_from_collected` (169): collected money paid it. The report
  snapshot does not return this column, but Reports already loads
  `collectedMoves` (`get_collected_money_moves`), whose `kind: 'expense'` moves
  carry the expense id, for the whole period.
- Otherwise `expenses.payment_source`: `game_club` or `bar`.

Old rows are covered by the same rules (the flags default to false), so no
inference or migration is needed.

## Placement

Reports, closeout view, `EntryDetailsSheet` (the entry's home). No other page.

## Architecture

- New pure function `expenseMoneySource` in
  `src/lib/calculations/expenseMoneySource.ts`:
  `({ paidFromReserve, paymentMethod, paymentSource, paidFromCollected }) =>
  'reserve' | 'collected' | 'bar' | 'game_club'`. Order: reserve (paid_from_reserve
  true or method `usd`), then collected, then `bar`, else `game_club`.
- `MoneyReportActivity` gains optional `paidFromReserve?: boolean`, set by
  `buildMoneyReport` on expense activities only when the row's
  `paid_from_reserve` is true.
- `ReportsPage` builds a memoised `Set` of expense ids from
  `reportRows.collectedMoves` with `kind === 'expense'` and passes the sheet a
  `moneySource: ExpenseMoneySource | null` for the selected entry (null unless
  `activity.kind === 'expense'`).
- `EntryDetailsSheet` adds a DetailList row "Paid from" right after the
  payment method row (or category when there is none), only when `moneySource`
  is set. Value: the source label with its `IconChip`-free plain text is fine;
  reuse the expense form's copy `expenses.paymentSource` (label) and
  `expenses.paymentSources.{game_club,bar,reserve,collected}` (value). Read-only.

## Data model

None. No migration.

## Design rules

Plain DetailList row, no new component, no new tones. Copy reused from the
`expenses` namespace (already in en/ru/uz), so no message changes.

## Tests

- `src/lib/calculations/expenseMoneySource.test.ts`: the four sources, usd
  counts as reserve, reserve wins over collected/bar.
- `moneyReport` test: an expense with `paid_from_reserve: true` gets
  `paidFromReserve: true`, others have no such field.
- `EntryDetailsSheet.test.tsx`: the row shows the source label for an
  expense and is absent when `moneySource` is null.

## Module requirements

`docs/modules/reports.md`: add REP-R74 (the sheet's "Paid from" row, sources
and how each is read) and add `expenseMoneySource.ts` to the code list. REP-R49
kept.

## Slices

1. All of the above in one slice.

## Risks

None material; display only.
