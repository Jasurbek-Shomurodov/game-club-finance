# Employee loans

Status: asked for by the owner 7 December 2026 ("create employee loan and it
should be shown in employee page"). The Square admin took about 9 000 000 from
bar cash; the bar till must stop counting it and the employee must show what
they owe.

## Goal and flow

Salaries → Daily operations → Record: two new kinds.

- **Loan**: employee, amount, date, payment method, source (Game Club / Bar),
  comment. The money leaves that till on that day.
- **Loan repayment**: employee, amount (at most what they still owe), date,
  how it is paid back (taken from salary / handed to the owner), comment.

The employee's page and card show "Loan" = what they still owe. Loans and
repayments are listed with the employee's other transactions and deleted the
same way (owner, with a reason).

## Money model

A loan rides on the salary payment engine (as an advance does, migration 197),
so every money formula already knows it:

```text
loan given     = salary_entries row, kind 'payment', is_loan = true,
                 with its linked `salary` expense (cash leaves the till of its
                 source and method; never-negative and closed-day checks apply)
loan repayment = salary_entries row, kind 'loan_repayment', no expense,
                 loan_repaid_from = 'salary' | 'owner'

loan outstanding(employee) = live loans − live repayments
salary paid (a month)      = payments that are not loans
                           + repayments taken from salary
salary balance             = earned − salary paid        (unchanged formula)
```

- A loan is not salary: it never lowers the salary balance. The employee still
  earns and is paid their salary; what is taken from salary to repay is entered
  as a repayment and lowers the balance like a payment, with no cash moving.
- A repayment "handed to the owner" only lowers the loan: the cash goes to the
  owner, not back into the till. Putting cash back into the till is not part of
  this change.
- KPI: the loan's expense is a linked salary payment, which the overall-profit
  KPI already adds back (`paidFrom`), so a loan changes nobody's KPI.
- Reports show the loan as a Salary expense named "<employee>: <comment>" on
  its day, the same as an advance.

## Placement

People area, Salaries. Recording joins the record form on Daily operations
(system-design §2.2); the figure joins the employee card and the employee's
history headline row (§2.1); the records join the transactions list (§2.3).
No new page.

## Data model (migration 209, additive)

- `salary_entries.is_loan boolean not null default false`;
  `salary_entries.loan_repaid_from text` (null unless a repayment).
- `salary_entries_kind_check` also allows `'loan_repayment'`.
- Checks: a loan is a payment and not an advance; `loan_repaid_from` is
  `salary` or `owner` exactly on a repayment.
- `mark_salary_loan()` BEFORE INSERT OR UPDATE: `is_loan` is true only for the
  request id `record_employee_loan_with_status` set for this transaction;
  a `loan_repayment` row can only be inserted by
  `record_employee_loan_repayment_with_status`; both columns are fixed at
  insert.
- `record_employee_loan_with_status(...)`: delegates to
  `record_salary_entry_with_status` with kind `payment` (same access, dates,
  method, idempotency, linked expense).
- `record_employee_loan_repayment_with_status(club, employee, request, date,
  amount, comment, from)`: salaries feature, employee row locked, date from the
  joining date through the business today, amount above zero and at most the
  loan outstanding, idempotent on the request id.
- `employee_loan_outstanding(club, employee)`: internal.
- `salary_entries_loan_delete_guard` BEFORE UPDATE: deleting a loan may not
  leave repayments above the loans left.
- No existing function or row changes. Re-runnable.

## Architecture

- `src/lib/calculations/salaries.ts`: `SalaryEntry` gains `is_loan`,
  `loan_repaid_from`, kind `loan_repayment`; `isEmployeeLoan`,
  `employeeLoans(entries, throughDate)` (given, repaid, outstanding per
  employee); `calculateSalaries` paid as above; `salaryPaymentsBySource` and
  `salaryAdvancesPaid` leave loans out.
- `/api/salaries` `record_entry`: kinds `loan` and `loan_repayment`
  (`repaidFrom`); `LOAN_UNAVAILABLE` before 209, `LOAN_REPAYMENT_TOO_LARGE`.
- Telegram: loan and repayment notices to the club group, like a payment.
- UI: record form kinds and fields; employee card "Loan" line; employee
  history "Loan" headline card (filters the transactions to loans); history
  rows and the entry sheet name loans and repayments.
- Copy in en, ru, uz. Skeletons follow the headline row.

## Tests

- `salaries.test.ts`: loans out of paid, salary repayments in, owner
  repayments not, outstanding, deleted rows.
- `employeeLoansMigration.test.ts` on the replayed schema: loan row and
  expense, flag only through the RPC, repayment cap, idempotency, access,
  delete guard.
- `route.test.ts`: both kinds, error codes, notices.
- `salaryNotification.test.ts`.
- e2e `SAL-010`: a loan and a repayment show on the employee.

## Module requirements

`docs/modules/salaries.md`: SAL-R38, R39, R41 extended; new requirements for
loans (record, balance rule, card, history, delete guard).

## Slices

1. Everything above (one slice: the migration alone would leave rows the app
   cannot name).

## Risks and open questions

- Cash repayments do not return to the till (owner told 7 Dec).
- A loan shows inside the Salary expense category in Reports.
