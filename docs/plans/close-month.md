# Entries in past months, then close the month

Owner's ask, 2 Jan 2027: "I should be able to enter to the previous months too.
Once done we can close the month for all. Implement this feature", with a photo
of the expense form: 600 000, Collected money, Cash, dated 31 December 2026,
refused because that day is closed.

Today nothing closes a month; only the day lock (097) stops a past date. It
protects the day's till. 199 already lets reserve expenses through, because the
reserve is not the day's money. Collected money is not either: it left the till.

## Slice 1: collected money on a closed day

- Migration 277: `prevent_collected_day_expense_changes()` also skips the day
  check for an expense with `paid_from_collected` (Game Club or bar), before and
  after the write, exactly as 199 does for the reserve. Till expenses, and moving
  an expense between the till and another source, stay refused on a closed day.
  Everything else still holds: collected money never below zero on that date or
  later in its month (169, 201), terminal owner-only (262), bar money rules (276),
  required note, who may spend collected money.
- `ExpenseRegistrationForm`: the lock shows and blocks only while the source is a
  till (Game Club money, Bar money). On a closed day with a till source, say that
  Collected money or the reserve can still pay. The balances shown are those of the
  chosen date, as now.
- Salary payments, advances and loans from collected money write the same expense
  rows, so they follow; check their form and error text. Stock purchases are not
  under the day lock; check, do not change.
- Reports: a collected-money or reserve expense on a closed day can be deleted or
  corrected by whoever can today on an open day, since the database allows it (today
  the row shows a lock). Till rows keep the lock.
- Check reopening a closed day (COL-R46) and the day's closing figures with such an
  expense on it: the day's own till figures must not change, the month's expenses must.
- Docs: REP-R69, RES-R41, COL-*, SAL-*, `docs/agents/database.md`.

## Slice 2: close the month

Meaning: the owner declares a finished month final. From then on nobody, the
owner included, can add, change or delete what makes that month's result, from
any source. The owner can reopen it.

- Placement: Owner Profit (`/money-taken`), which already has the month picker:
  a "Close month" action for a past month, a "Month closed by <name>, <date>"
  badge and "Reopen month" (owner) on a closed one, both after a confirm. Per club.
  The confirm names the month and club and lists, without blocking, days not
  closed yet and days without an entry. Members see the badge, not the action.
- Only a month before the club's current business month can be closed.
- Migration (next number): table `month_closes` (club_id, month first day,
  closed_by, closed_at, primary key club+month), RLS on, members of the club read,
  no direct writes; owner-only security definer RPCs `close_month` and
  `reopen_month`, idempotent, audited in the history like other owner actions;
  `assert_month_open(club, date)` raising 55000 with hint `month_closed`; triggers
  on every ledger below. Closing waits for a write under way and a write sees a
  close under way (one lock per club), so nothing slips in.
- Locked by business date, insert, update and delete, every role and RPC:
  `daily_cash_entries`, `expenses` (every source, reserve and USD included),
  `new_debts`, `debt_payments`, `money_exchanges`, `cash_shortages`,
  `salary_entries`, `stock_purchases`, `daily_stock_counts`, `stock_shortage_charges`.
  An update that moves a row in or out of a closed month is refused.
- Still allowed: bookkeeping columns (Telegram message ids, `updated_at`); a January
  payment updating a December debt's remaining amount; deleting a whole club;
  reading. Check every trigger and RPC that updates an old row as a side effect
  (shortage charges, loans, recipes, product cost, late terminal photos 275) and
  either keep it out of closed months with a clear message or let it through when
  it does not change the month's result. List each in the migration header.
- Also still allowed, because it moves money and does not change the month's
  result: closing or reopening a day, collecting, moving to the reserve, the
  owner's withdrawals and carrying profit on. The owner closes December and can
  still take December's profit.
- App: one `isMonthClosedError` and one hook for the forms (expense, salary,
  exchange, debt, purchase, closing stock, daily cash, shortage): with a date in a
  closed month the field says the month is closed and only the owner can reopen it
  on Owner Profit; routes answer 409 `MONTH_CLOSED`. Same for the Telegram terminal
  photo flow (Russian), the owner bot, and MCP bar purchases.
- Three locales, skeleton unchanged unless the header changes shape, modules
  owner-profit, reports, daily-cash, debts, salaries, bar-*, mcp, telegram-report.
- Tests: migration test for every locked table and every allowed case, RPC rights
  (owner, admin, other club), forms, e2e: close, refused entry, reopen, entry saved.

- Also fix here, from slice 1's review: (a) Reports offers a payment-method
  correction on an expense paid from the reserve's sums, which the database always
  refuses (212): hide the method, keep date and category. (b) `reports.dayClosedDetails`
  must also cover exchanges and debt payments. (c) the salary form's closed-day text
  must not offer the reserve to a non-owner. (d) shared texts that still say no expense
  can be added on a closed day (`common.dayClosed`, the close-day confirm, the
  Collection access description). (e) the close-month confirm warns when the month's
  profit was already carried or taken beyond what is left, since a late expense can
  take the month below zero.

Both migrations are additive: a new table and functions, one function replaced
under the same signature, no row changed.

Order: after docs/plans/owner-profit-left-includes-collected.md ships; slice 1
ships on its own first.
