import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 277 on the full replayed schema: an expense paid from collected money is
 * not locked by a collected day (097), as one paid from the reserve is not (199),
 * and the day's own till figures do not change with it. Each test starts from the
 * same books: 30 and 31 December closed and collected, 29 December and 1 January open,
 * with their money in the till.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const collector = '00000000-0000-0000-0000-000000000002';
const admin = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000277';
const employee = '20000000-0000-0000-0000-000000000277';
const cola = '40000000-0000-0000-0000-000000000277';
const id = (n: number) => `27700000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const closed = '2026-12-31';
const closedEarlier = '2026-12-30';
const open = '2027-01-01';
const LOCKED = { code: '55000', hint: 'day_collected' };
let db: PGlite;

const signIn = (user: string) => db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${user}',false);`);
const signOut = () => db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`);
async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await signIn(user);
  try { return await work(); } finally { await signOut(); }
}
/** A statement that may be refused: undone to the savepoint, sign-in included, so the test's transaction goes on. */
async function attempt<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec('savepoint attempt');
  await signIn(user);
  let result: T;
  try {
    result = await work();
  } catch (error) {
    await db.exec('rollback to savepoint attempt');
    throw error;
  }
  await signOut();
  return result;
}

interface ExpenseInput {
  user?: string;
  date?: string;
  amount?: number;
  method?: string;
  source?: 'game_club' | 'bar';
  category?: string;
  collected?: boolean;
  reserve?: boolean;
}
const pay = (n: number, { user = owner, date = closed, amount = 600_000, method = 'cash', source = 'game_club', category = 'repair', collected = true, reserve = false }: ExpenseInput = {}) => attempt(user, () => db.query(
  `insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by, paid_from_collected, paid_from_reserve)
   values ($1, $2, $3, $4, $5, $6, $7, 'Repaired the broken chairs', $8, $9, $10)`,
  [id(n), club, date, amount, category, method, source, user, collected, reserve],
));
const rpc = (name: string, args: unknown[], user = owner) => attempt(user, () => db.query(`select * from public.${name}(${args.map((_, index) => `$${index + 1}`).join(', ')})`, args));
const salary = (n: number, kind: string, amount: number, date = closed) => rpc('record_salary_payment_paid_from_with_status', [club, employee, id(n), date, kind, amount, 'paid today', 'cash', 'game_club', 'collected']);

/** What a place holds of a method from a day on. */
const held = async (method: string, holder: 'till' | 'collected', date = closed) => Number((await db.query<{ v: string | null }>(
  'select public.method_spendable_from($1, $2, $3, $4) as v', [club, method, date, holder])).rows[0].v ?? 0);
/** Everything a close, a recollect and a reopening read about the month's days: none of it may move. */
const dayLedger = async (date = closed) => (await as(owner, () => db.query<{ v: unknown }>('select public.get_day_close_ledger($1, $2) as v', [club, date]))).rows[0].v;
const decemberProfit = async () => Number((await db.query<{ v: string }>(
  `select public.owner_source_earned_for_month($1, 'game_club', '2026-12-01') as v`, [club])).rows[0].v);
const expense = async (n: number) => (await db.query<{ date: string; category: string; payment_method: string }>(
  'select date::text, category, payment_method from public.expenses where id = $1', [id(n)])).rows[0];

const closeDay = (date: string, n: number, amounts: Record<string, number>) => as(owner, async () => {
  await db.query('select public.mark_daily_cash_collected($1, $2)', [club, date]);
  await db.query('select public.collect_day_money($1, $2, $3, $4::jsonb, null)', [club, id(n), date, JSON.stringify(amounts)]);
});

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${collector}','c@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    update public.clubs set enabled_payment_methods = array['cash','terminal'] where id = '${club}';
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner', null),
      ('${club}','${collector}','admin', array['expenses','collection']),
      ('${club}','${admin}','admin', array['expenses']);
    insert into public.products (id, club_id, name, sale_price) values ('${cola}', '${club}', 'Cola', 1);
    insert into public.salary_employees (id, club_id, name, joined_on, created_by) values ('${employee}','${club}','Izzat','2026-12-01','${owner}');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by) values
      ('${club}','2026-12-29',50000,200000,0,0,'${owner}'),
      ('${club}','${closedEarlier}',700000,0,0,0,'${owner}'),
      ('${club}','${closed}',500000,300000,0,0,'${owner}'),
      ('${club}','${open}',400000,0,0,0,'${owner}');
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ('${club}','${closed}','${cola}',90000,0,0,90000,1,0,90000,0,90000);
    grant select, insert, update, delete on public.expenses to authenticated;
  `);
  await closeDay(closedEarlier, 901, { cash: 700_000 });
  await closeDay(closed, 902, { cash: 500_000, terminal: 300_000 });
  await as(owner, () => db.query('select public.collect_day_money($1, $2, $3, $4::jsonb, null)', [club, id(903), closed, JSON.stringify({ bar: 90_000 })]));
}, 120_000);

beforeEach(async () => {
  await db.exec('begin');
  return async () => { await db.exec('rollback'); };
});

afterAll(async () => { await db?.close(); });

describe('expenses paid from collected money on a collected day (277)', () => {
  it('records 600 000 in cash on 31 December, closed, and changes nothing of the day\'s own till', async () => {
    const before = await dayLedger();
    const profit = await decemberProfit();
    await pay(1);
    expect(await expense(1)).toMatchObject({ date: closed, payment_method: 'cash' });
    expect(await dayLedger()).toEqual(before);
    expect(await held('cash', 'till')).toBe(50_000);
    expect(await held('cash', 'collected')).toBe(600_000);
    // The month's result has it, and January's money is not touched.
    expect(await decemberProfit()).toBe(profit - 600_000);
    expect(await held('cash', 'till', open)).toBe(400_000);
  });

  it('keeps till money locked, Game Club\'s and the bar\'s, and never moves an expense between the two', async () => {
    await expect(pay(1, { collected: false, amount: 100 })).rejects.toMatchObject(LOCKED);
    await expect(pay(1, { collected: false, amount: 100, source: 'bar', category: 'cleaning' })).rejects.toMatchObject(LOCKED);
    await pay(2, { amount: 1_000 });
    await expect(attempt(owner, () => db.query('update public.expenses set paid_from_collected = false where id = $1', [id(2)]))).rejects.toMatchObject({ code: '23514' });
    // A till expense of the open day: not into the closed one, and not turned into a collected one.
    await pay(3, { collected: false, amount: 100, date: open });
    await expect(rpc('update_expense_date', [club, id(3), closed])).rejects.toMatchObject(LOCKED);
    await expect(attempt(owner, () => db.query('update public.expenses set paid_from_collected = true, date = $2 where id = $1', [id(3), closed]))).rejects.toMatchObject({ code: '23514' });
  });

  it('never lets collected money go below zero, on the day or later in its month', async () => {
    // The month's cash is 1 250 000, and 1 200 000 of it is collected.
    await expect(pay(1, { amount: 1_200_001 })).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    // 30 December held 700 000, but 600 000 of it pays for the day after.
    await pay(2, { amount: 1_100_000 });
    await expect(pay(3, { date: closedEarlier, amount: 100_001 })).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    await pay(3, { date: closedEarlier, amount: 100_000 });
    expect(await held('cash', 'collected')).toBe(0);
  });

  it('corrects the method, category and date of one, each checked against what collected money holds', async () => {
    const before = await dayLedger();
    await pay(1, { amount: 250_000 });
    await rpc('update_expense_payment_method', [club, id(1), 'terminal']);
    expect(await held('cash', 'collected')).toBe(1_200_000);
    expect(await held('terminal', 'collected')).toBe(50_000);
    await rpc('update_expense_category', [club, id(1), 'cleaning']);
    // 30 December had no Terminal money collected yet.
    await expect(rpc('update_expense_date', [club, id(1), closedEarlier])).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    await rpc('update_expense_payment_method', [club, id(1), 'cash']);
    await rpc('update_expense_date', [club, id(1), closedEarlier]);
    expect(await expense(1)).toEqual({ date: closedEarlier, category: 'cleaning', payment_method: 'cash' });
    await pay(2, { amount: 400_000 });
    await expect(rpc('update_expense_payment_method', [club, id(2), 'terminal'])).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    expect(await dayLedger()).toEqual(before);
  });

  it('moves one to a later month only when that month\'s collected money can pay it', async () => {
    await pay(1, { amount: 300_000 });
    // January's till has 400 000, but nothing of it is collected.
    await expect(rpc('update_expense_date', [club, id(1), open])).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    await rpc('collect_money', [club, id(904), open, JSON.stringify({ cash: 300_000 }), null]);
    await rpc('update_expense_date', [club, id(1), open]);
    expect(await held('cash', 'collected')).toBe(1_200_000);
    expect(await held('cash', 'collected', open)).toBe(0);
    // Inside a month a later day stays free of the check, and the bar's money is one balance over the months.
    await pay(2, { amount: 700_000, date: closedEarlier });
    await rpc('update_expense_date', [club, id(2), closed]);
    await pay(3, { amount: 90_000, source: 'bar', category: 'cleaning' });
    await rpc('update_expense_date', [club, id(3), open]);
    expect(await held('bar', 'collected')).toBe(0);
  });

  it('deletes one and gives the money back to collected money, not to the till', async () => {
    const before = await dayLedger();
    await pay(1);
    await attempt(owner, () => db.query('delete from public.expenses where id = $1', [id(1)]));
    expect(await expense(1)).toBeUndefined();
    expect(await held('cash', 'collected')).toBe(1_200_000);
    expect(await held('cash', 'till')).toBe(50_000);
    expect(await dayLedger()).toEqual(before);
  });

  it('pays a bar expense from collected bar money, and none from before that money is counted', async () => {
    await pay(1, { source: 'bar', category: 'cleaning', amount: 90_000 });
    expect(await held('bar', 'collected')).toBe(0);
    expect(await held('bar', 'till')).toBe(0);
    await expect(pay(2, { source: 'bar', category: 'cleaning', amount: 1 })).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    await db.exec(`insert into public.daily_cash_collections (club_id, date, collected_by) values ('${club}','2026-11-30','${owner}')`);
    await expect(pay(3, { source: 'bar', category: 'cleaning', amount: 1, date: '2026-11-30' })).rejects.toMatchObject({ code: '23514' });
  });

  it('keeps who may pay: a collector, Terminal only the owner, and no one without the collection access', async () => {
    await pay(1, { user: collector, amount: 1_000 });
    await expect(pay(2, { user: collector, amount: 1_000, method: 'terminal' })).rejects.toMatchObject({ code: '42501' });
    await expect(pay(3, { user: admin, amount: 1_000 })).rejects.toMatchObject({ code: '42501' });
    await pay(4, { amount: 1_000, method: 'terminal' });
    // A collector enters one, but only the owner deletes, as on an open day.
    await attempt(collector, () => db.query('delete from public.expenses where id = $1', [id(1)]));
    expect(await expense(1)).toBeDefined();
  });

  it('records, corrects and deletes a salary payment, an advance and a loan from it', async () => {
    const before = await dayLedger();
    await expect(rpc('record_salary_entry_with_status', [club, employee, id(1), closed, 'payment', 100, 'paid today', 'cash', 'game_club'])).rejects.toMatchObject(LOCKED);
    await salary(2, 'payment', 100_000);
    await salary(3, 'advance', 200_000);
    await salary(4, 'loan', 300_000);
    expect(await held('cash', 'collected')).toBe(600_000);
    await expect(salary(5, 'advance', 600_001)).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    const { rows: [linked] } = await db.query<{ id: string }>('select id from public.expenses where salary_entry_id = $1', [id(2)]);
    await rpc('update_salary_payment_method', [club, linked.id, 'terminal']);
    expect(await held('cash', 'collected')).toBe(700_000);
    expect(await held('terminal', 'collected')).toBe(200_000);
    for (const n of [2, 3, 4]) await rpc('delete_salary_record', [club, id(n), 'entry', 'entered by mistake']);
    expect((await db.query('select 1 from public.expenses where club_id = $1', [club])).rows).toHaveLength(0);
    expect(await held('cash', 'collected')).toBe(1_200_000);
    expect(await held('terminal', 'collected')).toBe(300_000);
    expect(await dayLedger()).toEqual(before);
  });

  it('reopening the day gives its money back while the rest covers the expense, else keeps it collected', async () => {
    await pay(1);
    await rpc('unmark_daily_cash_collected', [club, closed]);
    // 1 200 000 collected, 500 000 of it that day's, and the other 700 000 covers the 600 000.
    await rpc('delete_money_collection', [club, id(902)]);
    expect(await held('cash', 'till')).toBe(550_000);
    expect(await held('cash', 'collected')).toBe(100_000);
    await expect(rpc('delete_money_collection', [club, id(901)])).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    // Closing it again collects the day's own 500 000, the expense not taken off it.
    await closeDay(closed, 905, { cash: 500_000, terminal: 300_000 });
    expect(await held('cash', 'collected')).toBe(600_000);
  });
});
