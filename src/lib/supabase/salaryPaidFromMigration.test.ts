import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 212 on the full replayed schema: a salary payment, advance or loan
 * paid from the reserve or from collected money is the same payroll entry with
 * its linked expense marked, and every reserve and collected-money check
 * applies to it.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000212';
const employee = '20000000-0000-0000-0000-000000000212';
const id = (n: number) => `21200000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const day = '2024-08-03';
let db: PGlite;

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}

type Kind = 'payment' | 'advance' | 'loan';
const pay = (n: number, paidFrom: string, { kind = 'payment' as Kind, amount = 100, method = 'cash', source = 'game_club', user = owner } = {}) => asUser(user, () => db.query<{ entry_id: string; created: boolean }>(
  'select * from record_salary_payment_paid_from_with_status($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [club, employee, id(n), day, kind, amount, 'paid today', method, source, paidFrom],
));
const tillPayment = (n: number, amount = 100) => asUser(owner, () => db.query<{ entry_id: string; created: boolean }>(
  `select * from record_salary_entry_with_status($1,$2,$3,$4,'payment',$5,'paid today','cash','game_club')`,
  [club, employee, id(n), day, amount],
));
const entry = async (n: number) => (await db.query<{ kind: string; amount: string; is_advance: boolean; is_loan: boolean; payment_method: string; payment_source: string }>(
  'select kind, amount, is_advance, is_loan, payment_method, payment_source from public.salary_entries where id = $1', [id(n)],
)).rows[0];
const expense = async (n: number) => (await db.query<{ amount: string; category: string; payment_method: string; payment_source: string; paid_from_reserve: boolean; paid_from_collected: boolean }>(
  'select amount, category, payment_method, payment_source, paid_from_reserve, paid_from_collected from public.expenses where salary_entry_id = $1', [id(n)],
)).rows;
const reserveSums = async () => Number((await db.query<{ v: string }>('select public.owner_reserve_sums_held($1) as v', [club])).rows[0].v);
const collectedCash = async () => Number((await db.query<{ v: string }>(
  `select balance as v from public.method_daily_balances($1, 'cash', $2, 'collected') where day = $2`, [club, day],
)).rows[0]?.v ?? 0);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    update public.clubs set enabled_payment_methods = array['cash','terminal'] where id = '${club}';
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner', null), ('${club}','${admin}','admin', array['salaries','expenses']);
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-02',100000,1000,0,0,'${owner}');
    insert into public.salary_employees (id, club_id, name, joined_on, created_by)
      values ('${employee}','${club}','Izzat','2024-01-01','${owner}');
    -- The reserve holds 5 000 in sums; a collector took 2 000 in cash out of the till.
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by)
      values ('${id(900)}','${club}','deposit','2024-08-01','game_club','cash',5000,'saved for later','2024-08-02','${owner}');
    insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by)
      values ('${club}','${id(901)}','2024-08-02','cash',2000,'${owner}');
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('salary paid from the reserve or collected money (212)', () => {
  it('marks the expense right after the dollar-cost trigger, before every guard sees it', async () => {
    const triggers = (await db.query<{ tgname: string }>(`
      select tgname from pg_trigger
      where tgrelid = 'public.expenses'::regclass and not tgisinternal
        and (tgtype & 1) = 1 and (tgtype & 2) = 2 and (tgtype & 4) = 4
      order by tgname`)).rows.map((row) => row.tgname);
    // 262's check comes first: it reads only the payment method, which the mark leaves alone. 276's passes every salary, and 278's reads only the date.
    expect(triggers.slice(0, 5)).toEqual(['a0_month_open', 'a_bar_money_only', 'a_terminal_owner_only', 'expenses_at_dollar_cost', 'expenses_b_salary_paid_from']);
  });

  it('pays a salary from the reserve: Game Club cash in the ledger, out of the reserve, not the till', async () => {
    expect((await pay(1, 'reserve', { method: 'terminal', source: 'bar' })).rows).toEqual([{ entry_id: id(1), created: true }]);
    expect(await entry(1)).toMatchObject({ kind: 'payment', amount: '100.00', is_advance: false, is_loan: false, payment_method: 'cash', payment_source: 'game_club' });
    expect(await expense(1)).toEqual([{ amount: '100', category: 'salary', payment_method: 'cash', payment_source: 'game_club', paid_from_reserve: true, paid_from_collected: false }]);
    expect(await reserveSums()).toBe(4900);
  });

  it('pays an advance and a loan from collected money and lowers what collected money holds', async () => {
    expect((await pay(2, 'collected', { kind: 'advance', amount: 300 })).rows).toEqual([{ entry_id: id(2), created: true }]);
    expect((await pay(3, 'collected', { kind: 'loan', amount: 200, method: 'cash' })).rows).toEqual([{ entry_id: id(3), created: true }]);
    expect(await entry(2)).toMatchObject({ is_advance: true, is_loan: false });
    expect(await entry(3)).toMatchObject({ is_advance: false, is_loan: true });
    expect((await expense(2))[0]).toMatchObject({ paid_from_collected: true, paid_from_reserve: false, payment_method: 'cash', payment_source: 'game_club' });
    expect(await collectedCash()).toBe(1500);
  });

  it('answers a retry once, and refuses a request id used for another source or kind', async () => {
    expect((await pay(1, 'reserve')).rows).toEqual([{ entry_id: id(1), created: false }]);
    expect(await reserveSums()).toBe(4900);
    await expect(pay(1, 'collected')).rejects.toThrow(/already been used for a different entry/);
    await expect(pay(2, 'collected', { kind: 'payment', amount: 300 })).rejects.toThrow(/already been used for a different entry/);
    expect((await tillPayment(4)).rows).toEqual([{ entry_id: id(4), created: true }]);
    await expect(pay(4, 'reserve')).rejects.toThrow(/already been used for a different entry/);
    expect((await expense(4))[0]).toMatchObject({ paid_from_reserve: false, paid_from_collected: false });
  });

  it('refuses more than the reserve or collected money holds, and writes nothing', async () => {
    await expect(pay(5, 'reserve', { amount: 5000 })).rejects.toMatchObject({ hint: 'reserve_insufficient' });
    await expect(pay(6, 'collected', { amount: 1600 })).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    expect(await entry(5)).toBeUndefined();
    expect(await entry(6)).toBeUndefined();
    expect(await reserveSums()).toBe(4900);
    expect(await collectedCash()).toBe(1500);
  });

  it('lets only an owner spend the reserve, and only collectors pay from collected money', async () => {
    await expect(pay(7, 'reserve', { user: admin })).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/spend the reserve/) });
    await expect(pay(8, 'collected', { user: admin })).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/Collection access/) });
    expect(await entry(7)).toBeUndefined();
    expect(await entry(8)).toBeUndefined();
  });

  it('refuses bad values and a bar payment from collected money in another method', async () => {
    await expect(pay(9, 'owner')).rejects.toThrow(/Invalid salary entry/);
    await expect(pay(10, 'reserve', { kind: 'bonus' as Kind })).rejects.toThrow(/Invalid salary entry/);
    await expect(pay(11, 'collected', { source: 'bar', method: 'terminal' })).rejects.toThrow(/bar expense in cash/);
    expect(await entry(11)).toBeUndefined();
  });

  it('never marks a payroll expense the RPC did not ask for, and keeps till payroll off the reserve', async () => {
    // A setting left for another request id does not mark this one.
    await db.exec(`begin; select set_config('app.salary_paid_from', '${id(12)}:reserve', true);`);
    await tillPayment(13);
    await db.exec('commit');
    expect((await expense(13))[0]).toMatchObject({ paid_from_reserve: false, paid_from_collected: false });
    // A payroll expense written by hand cannot claim the reserve or collected money.
    await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
    await expect(db.query(
      `update public.expenses set paid_from_reserve = true where salary_entry_id = $1`, [id(13)],
    )).rejects.toMatchObject({ hint: 'reserve_expense_locked' });
    await expect(db.query(
      `update public.expenses set paid_from_collected = true where salary_entry_id = $1`, [id(13)],
    )).rejects.toThrow(/cannot be changed/);
    await db.exec(`select set_config('request.jwt.claim.sub','',false)`);
  });

  it('corrects a collected payment\'s method, keeps a reserve payment as it is, and deletes either', async () => {
    const expenseId = async (n: number) => (await db.query<{ id: string }>('select id from public.expenses where salary_entry_id = $1', [id(n)])).rows[0].id;
    await db.exec(`update public.clubs set enabled_payment_methods = array['cash','terminal','card'] where id = '${club}'`);
    await db.exec(`insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by) values ('${club}','${id(902)}','2024-08-02','terminal',500,'${owner}')`);
    const collectedLoan = await expenseId(3);
    await asUser(owner, () => db.query('select update_salary_payment_method($1,$2,$3)', [club, collectedLoan, 'terminal']));
    expect((await expense(3))[0]).toMatchObject({ payment_method: 'terminal', paid_from_collected: true });
    const reservePayment = await expenseId(1);
    await expect(asUser(owner, () => db.query('select update_salary_payment_method($1,$2,$3)', [club, reservePayment, 'terminal'])))
      .rejects.toMatchObject({ hint: 'reserve_expense_locked' });
    expect((await expense(1))[0]).toMatchObject({ payment_method: 'cash', paid_from_reserve: true });

    await asUser(owner, () => db.query('select delete_salary_record($1,$2,$3,$4)', [club, id(1), 'entry', 'Paid by mistake']));
    expect(await expense(1)).toEqual([]);
    expect(await reserveSums()).toBe(5000);
  });

  it('leaves payroll out of what the reserve paid in the KPI snapshot', async () => {
    await db.exec(`
      insert into public.expenses (club_id, date, amount, category, payment_method, payment_source, comment, created_by, paid_from_reserve)
        values ('${club}','${day}',700,'equipment','cash','game_club','new chair for hall','${owner}',true);
    `);
    await pay(14, 'reserve', { amount: 50 });
    const snapshot = await asUser(owner, () => db.query<{ s: { monthlyBalances: { period_month: string; game_club_reserve_paid: number }[] } }>(
      'select get_salary_profit_snapshot($1, $2) as s', [club, '2024-08-31'],
    ));
    const august = snapshot.rows[0].s.monthlyBalances.find((row) => row.period_month.startsWith('2024-08'));
    expect(Number(august?.game_club_reserve_paid)).toBe(700);
  });
});
