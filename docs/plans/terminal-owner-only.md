# Only the owner spends Terminal money

Owner, 1 Jan 2027: "make sure only the owner can spend from the terminal not admins."
Applies to every club. Recording Terminal income is not part of this. Past records stay.

## What exists today

A member who is not an owner can take money out of Terminal in four ways:

- a Game Club expense by Terminal, from the till or from collected Terminal money
  (`expenses` insert through `/api/expenses`, features `expenses` and `collection`);
- a salary payment, advance or loan by Terminal (`record_salary_entry*` and the RPCs
  around them write an `expenses` row, feature `salaries`);
- an exchange from Terminal to cash, card or dollars (`record_money_exchange`, feature
  `expenses`), which would let Terminal be spent as cash;
- a bar purchase or bar expense labelled Terminal. It lowers the bar till, not
  Terminal, but it is a payment by Terminal in every list.

QR money is held inside Terminal (`qr_money_method()`, 244) and no payment can name QR,
so the rule covers it. The reserve, owner withdrawals, cash shortages, corrections of a
method and deletions are owner-only already. Nothing automatic pays from Terminal: the
agent purchase tool pays in cash, and planned expenses are only templates.

## Rule

A signed-in user who is not an owner of the club cannot record a payment whose method is
Terminal, nor an exchange out of Terminal, from any source. Allowed as before: exchanges
into Terminal, collecting (it moves Terminal money to Collected, where it is still
Terminal and still the owner's to spend), and writes without a user (`auth.uid()` null).

## Database: `migrations/262_terminal_owner_only.sql`

Additive; no row is read or written.

- Trigger function `guard_terminal_spending()` (security definer, `search_path` public,
  pg_temp; execute revoked from public, anon, authenticated). The column to check is
  `tg_argv[0]`, read as `to_jsonb(new) ->> tg_argv[0]`. Returns new when it is not
  'terminal', when `auth.uid()` is null, when an UPDATE leaves that column as it was, or
  when `current_user_club_role(new.club_id)` is 'owner'. Otherwise raises 42501, hint
  `terminal_owner_only`, "Only a club owner can spend Terminal money."
  A null role (not a member) is refused too: use `is distinct from`.
- BEFORE triggers named `a_terminal_owner_only`, so they run before the balance checks and locks:
  `expenses` insert or update of payment_method; `stock_purchases` the same;
  `money_exchanges` insert, on `from_method`.
- `npm run migrations:manifest` (npx is missing on this Mac; `node_modules/.bin/tsx` works).

## App

- `src/lib/paymentMethods.ts`: `spendablePaymentMethods(methods, isOwner)` (all for an
  owner, without 'terminal' otherwise) and `isTerminalOwnerOnlyError(error)` (the hint).
- Routes: code `TERMINAL_OWNER_ONLY` (403) in expenses, salaries and exchanges
  `errors.ts`, checked before the generic 42501. The database is the check; no extra
  role read.
- Copy: `common.terminalOwnerOnly` in en/ru/uz ("Only the owner can spend Terminal
  money."), used for the refusals and as the field hint below.
- Expense form, salary record form, stock purchase form: offered methods, defaults,
  fallbacks, suggestions, automatic moves and a plan's usual method use the spendable
  methods. History filters and lists keep every method.
- Exchange form: "from" offers spendable methods and dollars; "to" offers all. Default
  from/to are the first two "from" methods. Picking a "to" equal to "from" must never
  swap Terminal into "from" for a non-owner: take the first other allowed "from".
- Where a non-owner's club has Terminal enabled, the payment method field (the exchange's
  "from") adds the copy to its existing hint, so a missing option is explained.
- Owners see no change at all.

## Tests

- PGlite on the full schema (`src/lib/supabase/terminalOwnerOnlyMigration.test.ts`):
  admin refused and owner allowed for each path: expense from the till, expense from
  collected Terminal, bar expense, salary payment (nothing left in `salary_entries`),
  both `record_stock_purchase` paths, `record_stock_purchases`, exchange out of Terminal
  to cash and to dollars. Admin allowed: the same by cash, exchange cash to Terminal,
  collecting Terminal. A write with no user passes. An admin saving Telegram coordinates
  on an existing Terminal expense passes. A direct insert as role `authenticated` is
  refused, not only the RPCs. An owner of another club is refused here.
- Unit tests for the helpers and three error maps; form tests as admin and as owner for
  the four forms, with the exchange swap case.
- Fix existing tests and e2e that spend Terminal as an admin.

## Module files

New IDs, each with its test: reports.md (expense and exchange forms), salaries.md,
bar-stock-purchase.md; one line each in `docs/agents/database.md` and
`docs/agents/domain-finance.md`.

## Slices

1. All of it, in one push.
