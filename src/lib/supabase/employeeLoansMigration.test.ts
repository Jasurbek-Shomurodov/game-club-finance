import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 209 on the full replayed schema: an employee loan is a payment marked at insert, repaid by its own entries. */

const owner = '00000000-0000-0000-0000-000000000001';
const viewer = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000001';
const otherClub = '10000000-0000-0000-0000-000000000002';
const employee = '20000000-0000-0000-0000-000000000070';
const other = '20000000-0000-0000-0000-000000000071';
const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
let db: PGlite;

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec('reset role'); }
}

const loan = (n: number, amount = 900, userId = owner, clubId = club, who = employee) => asUser(userId, () => db.query<{ entry_id: string; created: boolean }>(
  `select * from record_employee_loan_with_status($1,$2,$3,'2024-08-03',$4,'took from the till','cash','bar')`,
  [clubId, who, id(n), amount],
));
const repay = (n: number, amount: number, from = 'salary', userId = owner, date = '2024-08-03', who = employee) => asUser(userId, () => db.query<{ entry_id: string; created: boolean }>(
  'select * from record_employee_loan_repayment_with_status($1,$2,$3,$4,$5,$6,$7)',
  [club, who, id(n), date, amount, 'back', from],
));
const payment = (n: number, amount = 100) => asUser(owner, () => db.query(
  `select * from record_salary_entry_with_status($1,$2,$3,'2024-08-03','payment',$4,'','cash','game_club')`,
  [club, employee, id(n), amount],
));
const entry = async (n: number) => (await db.query<{ kind: string; amount: string; is_loan: boolean; is_advance: boolean; loan_repaid_from: string | null; payment_method: string | null }>(
  'select kind, amount, is_loan, is_advance, loan_repaid_from, payment_method from public.salary_entries where id = $1', [id(n)],
)).rows[0];
const expenses = async (n: number) => (await db.query<{ amount: string; category: string; payment_method: string; payment_source: string }>(
  'select amount, category, payment_method, payment_source from public.expenses where salary_entry_id = $1', [id(n)],
)).rows;
const outstanding = async (who = employee) => Number((await db.query<{ left: string }>('select employee_loan_outstanding($1,$2) as left', [club, who])).rows[0].left);
const remove = (n: number) => asUser(owner, () => db.query('select delete_salary_record($1,$2,$3,$4)', [club, id(n), 'entry', 'By mistake']));

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${viewer}','v@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club'), ('${otherClub}', 'Other');
    update public.clubs set enabled_payment_methods = array['cash','terminal'];
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${viewer}','viewer');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-02',100000,1000,500,700,'${owner}');
    insert into public.salary_employees (id, club_id, name, joined_on, created_by)
      values ('${employee}','${club}','Izzat','2024-01-01','${owner}'), ('${other}','${club}','Kamola','2024-01-01','${owner}');
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('employee loans (209)', () => {
  it('records a loan as a marked payment with the same linked salary expense', async () => {
    expect((await loan(1)).rows).toEqual([{ entry_id: id(1), created: true }]);
    expect(await entry(1)).toEqual({ kind: 'payment', amount: '900.00', is_loan: true, is_advance: false, loan_repaid_from: null, payment_method: 'cash' });
    expect(await expenses(1)).toEqual([{ amount: '900', category: 'salary', payment_method: 'cash', payment_source: 'bar' }]);
    expect(await outstanding()).toBe(900);
  });

  it('answers a retried request id without writing again, and refuses one used for another entry', async () => {
    expect((await loan(1)).rows).toEqual([{ entry_id: id(1), created: false }]);
    expect(await expenses(1)).toHaveLength(1);
    await expect(loan(1, 400)).rejects.toThrow(/already been used for a different entry/);
    await payment(2);
    await expect(loan(2, 100)).rejects.toThrow(/already been used for a different entry/);
    expect((await entry(2)).is_loan).toBe(false);
    expect(await outstanding()).toBe(900);
  });

  it('never marks a row the loan RPC did not insert, and never changes the mark later', async () => {
    await db.exec(`begin; select set_config('app.salary_loan', '${id(3)}', true);`);
    await payment(4);
    await db.exec('commit');
    expect((await entry(4)).is_loan).toBe(false);
    await db.query('update public.salary_entries set is_loan = true where id = $1', [id(4)]);
    await db.query('update public.salary_entries set is_loan = false where id = $1', [id(1)]);
    expect((await entry(4)).is_loan).toBe(false);
    expect((await entry(1)).is_loan).toBe(true);
    await db.query(
      `insert into public.salary_entries (id, club_id, employee_id, date, kind, amount, comment, created_by, is_loan)
       values ($1,$2,$3,'2024-08-03','bonus',10,'',$4,true)`,
      [id(5), club, employee, owner],
    );
    expect((await entry(5)).is_loan).toBe(false);
  });

  it('keeps the payment checks: access, club, amount and method', async () => {
    await expect(loan(6, 100, viewer)).rejects.toMatchObject({ code: '42501' });
    await expect(loan(7, 100, owner, otherClub)).rejects.toMatchObject({ code: '42501' });
    await expect(loan(8, 0)).rejects.toThrow(/Invalid salary entry/);
    expect(await entry(6)).toBeUndefined();
    expect(await entry(8)).toBeUndefined();
  });

  it('records repayments without an expense, taken from salary or handed to the owner', async () => {
    expect((await repay(10, 300, 'salary')).rows).toEqual([{ entry_id: id(10), created: true }]);
    expect((await repay(11, 200, 'owner')).rows).toEqual([{ entry_id: id(11), created: true }]);
    expect(await entry(10)).toEqual({ kind: 'loan_repayment', amount: '300.00', is_loan: false, is_advance: false, loan_repaid_from: 'salary', payment_method: null });
    expect((await entry(11)).loan_repaid_from).toBe('owner');
    expect(await expenses(10)).toEqual([]);
    expect(await expenses(11)).toEqual([]);
    expect(await outstanding()).toBe(400);
    // Another employee's loan is their own.
    expect(await outstanding(other)).toBe(0);
  });

  it('is idempotent on the request id and refuses a changed retry', async () => {
    expect((await repay(10, 300, 'salary')).rows).toEqual([{ entry_id: id(10), created: false }]);
    await expect(repay(10, 300, 'owner')).rejects.toThrow(/already been used for a different entry/);
    expect(await outstanding()).toBe(400);
  });

  it('refuses a repayment above the loan left, a bad value, and callers without salary access', async () => {
    await expect(repay(12, 401)).rejects.toMatchObject({ hint: 'loan_repayment_too_large' });
    await expect(repay(13, 100, 'salary', owner, '2024-08-03', other)).rejects.toMatchObject({ hint: 'loan_repayment_too_large' });
    await expect(repay(14, 0)).rejects.toThrow(/Invalid salary entry/);
    await expect(repay(15, 100, 'till')).rejects.toThrow(/Invalid salary entry/);
    await expect(repay(16, 100, 'salary', owner, '2023-12-31')).rejects.toThrow(/Invalid salary entry/);
    await expect(repay(17, 100, 'salary', viewer)).rejects.toMatchObject({ code: '42501' });
    expect(await outstanding()).toBe(400);
  });

  it('lets a repayment be inserted only through its RPC, and keeps its kind', async () => {
    await expect(db.query(
      `insert into public.salary_entries (id, club_id, employee_id, date, kind, amount, comment, created_by, loan_repaid_from)
       values ($1,$2,$3,'2024-08-03','loan_repayment',10,'',$4,'owner')`,
      [id(18), club, employee, owner],
    )).rejects.toMatchObject({ code: '42501' });
    await expect(db.query("update public.salary_entries set kind = 'bonus' where id = $1", [id(10)])).rejects.toThrow();
    await db.query("update public.salary_entries set loan_repaid_from = 'owner' where id = $1", [id(10)]);
    expect((await entry(10)).loan_repaid_from).toBe('salary');
  });

  it('refuses a repayment dated before the first loan, and hiding an employee who still owes', async () => {
    await expect(repay(19, 100, 'owner', owner, '2024-08-02')).rejects.toThrow(/Invalid salary entry/);
    await expect(asUser(owner, () => db.query('select delete_salary_employee($1,$2,$3)', [club, employee, 'Left']))).rejects.toMatchObject({ hint: 'employee_has_loan' });
    expect((await db.query<{ deleted_at: string | null }>('select deleted_at from public.salary_employees where id = $1', [employee])).rows[0].deleted_at).toBeNull();
  });

  it('will not delete a loan that would leave repayments above the loans left', async () => {
    await expect(remove(1)).rejects.toMatchObject({ hint: 'loan_has_repayments' });
    expect(await expenses(1)).toHaveLength(1);
    await remove(10);
    await remove(11);
    expect(await outstanding()).toBe(900);
    await remove(1);
    expect(await expenses(1)).toEqual([]);
    expect(await outstanding()).toBe(0);
  });

  it('allows only a plain payment to be a loan, and a repayment source only on a repayment', async () => {
    const { rows } = await db.query<{ conname: string; def: string }>(
      "select conname, pg_get_constraintdef(oid) as def from pg_constraint where conname in ('salary_entries_loan_is_payment','salary_entries_loan_repaid_from','salary_entries_kind_check') order by conname",
    );
    expect(rows.map((row) => row.conname)).toEqual(['salary_entries_kind_check', 'salary_entries_loan_is_payment', 'salary_entries_loan_repaid_from']);
    expect(rows[0].def).toContain('loan_repayment');
    expect(rows[1].def).toMatch(/is_loan = false\) OR \(\(kind = 'payment'/);
  });
});
