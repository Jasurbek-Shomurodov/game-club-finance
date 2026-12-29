import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import { collectClosedDay } from '@/lib/closedDayCollect';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 255 on the full replayed schema (docs/plans/bar-spending-limit.md):
 * nobody spends bar money the bar till does not hold, a till that is short
 * already counts against collected bar money, and a collection takes no more
 * than the till holds. Each scenario has a club of its own.
 */

const MIGRATION = '255_bar_spending_limit.sql';
const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const clubOf = (n: number) => `10000000-0000-0000-0000-000000255${String(n).padStart(3, '0')}`;
const colaOf = (club: string) => club.replace('1', '4');
/** A second product, never counted, so it can be bought on any day. */
const chipsOf = (club: string) => club.replace('1', '5');
const employeeOf = (club: string) => club.replace('1', '6');
const note = 'Bar spending limit test';
let db: PGlite;
let nextId = 1;
const newId = () => `25500000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

async function newClub(n: number) {
  const club = clubOf(n);
  await db.exec(`
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}', 'Club ${n}', 6);
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${admin}','admin');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${colaOf(club)}','${club}','Cola',10000,5000,0), ('${chipsOf(club)}','${club}','Chips',10000,5000,0);
  `);
  return club;
}

const sell = (club: string, date: string, barIncome: number) => db.exec(`
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${club}','${date}','${colaOf(club)}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`);
const buy = (club: string, date: string, cost: number, { user = owner, fromCollected = false, quantity = 1 } = {}) => as(user, () => db.query<{ id: string }>(
  `select record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4, p_quantity => $5, p_cost_price => $6,
     p_sale_price => null, p_payment_method => 'cash', p_comment => null, p_paid_from_collected => $7) as id`,
  [newId(), club, date, chipsOf(club), quantity, cost, fromCollected],
)).then((result) => result.rows[0].id);
const spend = async (club: string, date: string, amount: number, { user = owner, method = 'cash', source = 'bar', fromCollected = false } = {}) => {
  const id = newId();
  await as(user, () => db.query(
    `insert into public.expenses (id, club_id, date, category, amount, payment_method, payment_source, paid_from_collected, comment, created_by)
     values ($1, $2, $3, 'cleaning', $4, $5, $6, $7, $8, $9)`, [id, club, date, amount, method, source, fromCollected, note, user],
  ));
  return id;
};
/** Money that left the till with nobody signed in: how a till gets short today. */
const shorten = (club: string, date: string, amount: number) => db.exec(`
  insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${club}','${date}','${chipsOf(club)}',1,${amount});`);
const collect = async (club: string, date: string, bar: number) => {
  const id = newId();
  await as(owner, () => db.query('select collect_money($1, $2, $3, $4::jsonb, null)', [club, id, date, JSON.stringify({ bar })]));
  return id;
};
const undo = (club: string, id: string) => as(owner, () => db.query('select delete_money_collection($1, $2)', [club, id]));
const balances = (club: string, date: string) => as(owner, () => db.query<{ b: Record<string, Record<string, number>> }>(
  'select get_collection_balances($1, $2) as b', [club, date],
)).then((result) => result.rows[0].b);
const bar = async (club: string, date: string) => {
  const { till, shownTill, collected, collectedSpendable } = parseCollectionBalances(await balances(club, date))!.bar;
  expect(till).toBe(shownTill);
  return { till, collected, collectedSpendable };
};
/** The till's running balance through the last day, below zero when it is short. */
const tillNow = async (club: string) => Number((await db.query<{ balance: string }>(
  `select balance from method_daily_balances($1, 'bar', '2026-12-01', 'till') order by day desc limit 1`, [club],
)).rows[0].balance);

const tillShort = { code: 'P0001', hint: 'INSUFFICIENT_BALANCE' };
const collectedShort = { code: 'P0001', hint: 'COLLECTED_INSUFFICIENT' };

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');`);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('the bar till is never overspent (255, rule 1)', () => {
  it('takes a purchase up to the whole till and refuses one sum more, from an owner and an admin', async () => {
    const club = await newClub(1);
    await sell(club, '2026-12-02', 300_000);
    for (const user of [owner, admin]) await expect(buy(club, '2026-12-03', 300_001, { user })).rejects.toMatchObject(tillShort);
    await buy(club, '2026-12-03', 100_000, { user: admin });
    await expect(buy(club, '2026-12-03', 200_001)).rejects.toMatchObject(tillShort);
    await buy(club, '2026-12-03', 100_000, { quantity: 2 });
    expect(await bar(club, '2026-12-03')).toMatchObject({ till: 0 });
    // Not a sum is left; stock that cost nothing still goes in.
    await expect(buy(club, '2026-12-03', 1)).rejects.toMatchObject(tillShort);
    await db.exec(`update public.products set cost_price = 0 where id = '${chipsOf(club)}'`);
    await as(owner, () => db.query(`insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ($1, '2026-12-03', $2, 5, 0)`, [club, chipsOf(club)]));
  });

  it('takes a bar expense up to the whole till and refuses one sum more, by any method of the one till', async () => {
    const club = await newClub(2);
    await sell(club, '2026-12-02', 300_000);
    for (const user of [owner, admin]) await expect(spend(club, '2026-12-02', 300_001, { user })).rejects.toMatchObject(tillShort);
    await spend(club, '2026-12-02', 100_000, { user: admin });
    await expect(spend(club, '2026-12-02', 200_001, { method: 'terminal' })).rejects.toMatchObject(tillShort);
    await spend(club, '2026-12-02', 200_000, { method: 'card' });
    expect(await tillNow(club)).toBe(0);
  });

  it('refuses a salary payment from bar money above the till, and records nothing of it', async () => {
    const club = await newClub(3);
    await sell(club, '2026-12-02', 300_000);
    await db.exec(`
      insert into public.salary_employees (id, club_id, name, job_title, joined_on, created_by) values ('${employeeOf(club)}','${club}','Admin','Admin','2026-12-01','${owner}');
      insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by)
        values ('${club}','${employeeOf(club)}','2026-12-01','monthly',3000000,0,true,'${owner}');`);
    const pay = (amount: number) => as(owner, () => db.query(
      `select * from record_salary_entry_with_status($1, $2, $3, '2026-12-03', 'payment', $4, null, 'cash', 'bar')`, [club, employeeOf(club), newId(), amount],
    ));
    await expect(pay(300_001)).rejects.toMatchObject(tillShort);
    expect((await db.query('select 1 from salary_entries where club_id = $1', [club])).rows).toHaveLength(0);
    await pay(300_000);
    expect(await tillNow(club)).toBe(0);
  });

  it('refuses a backdated payment a later collection already took the money of', async () => {
    const club = await newClub(4);
    await sell(club, '2026-12-02', 300_000);
    await collect(club, '2026-12-05', 250_000);
    await expect(spend(club, '2026-12-03', 50_001)).rejects.toMatchObject(tillShort);
    await expect(buy(club, '2026-12-03', 50_001)).rejects.toMatchObject(tillShort);
    await buy(club, '2026-12-03', 50_000);
    // Before the first sale there was nothing to pay with.
    await expect(spend(club, '2026-12-01', 1)).rejects.toMatchObject(tillShort);
  });

  it('lets a payment be changed to spend no more, no earlier, also while the till is short, and refuses more', async () => {
    const club = await newClub(5);
    await sell(club, '2026-12-02', 300_000);
    const purchase = await buy(club, '2026-12-03', 100_000);
    const expense = await spend(club, '2026-12-03', 100_000);
    const setCost = (cost: number) => as(owner, () => db.query('update stock_purchases set cost_price = $2 where id = $1', [purchase, cost]));
    const setExpense = (column: string, value: unknown) => as(owner, () => db.query(`update expenses set ${column} = $2 where id = $1`, [expense, value]));
    await expect(setCost(200_001)).rejects.toMatchObject(tillShort);
    await setCost(200_000);
    await shorten(club, '2026-12-04', 50_000);
    expect(await tillNow(club)).toBe(-50_000);
    await setCost(190_000);
    await setExpense('amount', 95_000);
    await setExpense('payment_method', 'card');
    await as(owner, () => db.query('select update_expense_date($1, $2, $3)', [club, expense, '2026-12-05']));
    await expect(setCost(190_001)).rejects.toMatchObject(tillShort);
    await expect(setExpense('amount', 95_001)).rejects.toMatchObject(tillShort);
    await expect(as(owner, () => db.query('select update_expense_date($1, $2, $3)', [club, expense, '2026-12-04']))).rejects.toMatchObject(tillShort);
  });

  it('checks neither a cash shortage, a write with no user, a corrected count, nor a day before the till began', async () => {
    const club = await newClub(6);
    await sell(club, '2026-12-02', 100_000);
    // The till is emptied, then the shortage of what was in it is recorded: that money is already gone.
    await spend(club, '2026-12-02', 40_000);
    await as(owner, () => db.query(
      `select record_cash_shortage($1, $2, '2026-12-03', 'bar', 'cash', 60000, 'stolen', null, $3, 0, null)`, [club, newId(), note],
    ));
    await shorten(club, '2026-12-03', 50_000);
    expect(await tillNow(club)).toBe(-50_000);
    await as(owner, () => db.query('update daily_stock_counts set sold_quantity = 60000, previous_stock = 60000, bar_income = 60000, bar_profit = 60000 where club_id = $1', [club]));
    expect(await tillNow(club)).toBe(-90_000);
    // The till never counted November, so paying then takes nothing from it.
    await spend(club, '2026-11-20', 500_000);
    await buy(club, '2026-11-20', 500_000);
    expect(await tillNow(club)).toBe(-90_000);
  });
});

describe('a short till counts against collected bar money (255, rule 2)', () => {
  it('refuses the till and caps collected money at the bar\'s total, then frees it as the till fills', async () => {
    const club = await newClub(10);
    await sell(club, '2026-12-02', 500_000);
    const collection = await collect(club, '2026-12-02', 500_000);
    await shorten(club, '2026-12-03', 200_000);
    expect(await bar(club, '2026-12-03')).toEqual({ till: 0, collected: 500_000, collectedSpendable: 300_000 });
    await expect(spend(club, '2026-12-03', 1)).rejects.toMatchObject(tillShort);
    await expect(buy(club, '2026-12-03', 1)).rejects.toMatchObject(tillShort);
    // A purchase, an expense, the reserve and the owner's own withdrawal: 300 000 at most, whichever takes it.
    await expect(buy(club, '2026-12-03', 300_001, { fromCollected: true })).rejects.toMatchObject(collectedShort);
    await expect(spend(club, '2026-12-03', 300_001, { fromCollected: true })).rejects.toMatchObject(collectedShort);
    await expect(as(owner, () => db.query(`select move_collected_to_reserve($1, $2, '2026-12-03', 'bar', 300001, null)`, [club, newId()]))).rejects.toMatchObject({ code: expect.stringMatching(/P0001|23514/) });
    await buy(club, '2026-12-03', 100_000, { fromCollected: true });
    await spend(club, '2026-12-03', 200_000, { fromCollected: true });
    expect(await bar(club, '2026-12-03')).toEqual({ till: 0, collected: 200_000, collectedSpendable: 0 });
    await expect(spend(club, '2026-12-03', 1, { fromCollected: true })).rejects.toMatchObject(collectedShort);
    // Sales of the 3rd are counted: the shortage is half covered.
    await sell(club, '2026-12-03', 100_000);
    expect(await bar(club, '2026-12-03')).toEqual({ till: 0, collected: 200_000, collectedSpendable: 100_000 });
    // More than is left of the collection was spent, so it cannot be given back whole.
    await expect(undo(club, collection)).rejects.toMatchObject(collectedShort);
  });

  it('gives a collection back while the till is short, even when both together are below zero', async () => {
    const club = await newClub(11);
    await sell(club, '2026-12-02', 500_000);
    const collection = await collect(club, '2026-12-02', 500_000);
    await shorten(club, '2026-12-03', 900_000);
    expect(await bar(club, '2026-12-03')).toEqual({ till: 0, collected: 500_000, collectedSpendable: 0 });
    await undo(club, collection);
    expect(await bar(club, '2026-12-03')).toEqual({ till: 0, collected: 0, collectedSpendable: 0 });
    expect(await tillNow(club)).toBe(-400_000);
  });
});

describe('bar money put into the reserve is never overspent (255, rule 3)', () => {
  const deposit = (club: string, id: string, amount: number, date: string) => as(owner, () => db.query<{ saved: boolean }>(
    `select deposit_bar_profit_to_reserve($1, $2, date_trunc('month', $4::date)::date, $3, 'bar profit', $4::date) as saved`, [club, id, amount, date],
  )).then((result) => result.rows[0].saved);
  const entries = async (club: string) => (await db.query<{ id: string; amount: string; from_collected: boolean }>(
    'select id, amount, from_collected from owner_reserve_entries where club_id = $1 order by from_collected, amount', [club],
  )).rows.map((row) => ({ ...row, amount: Number(row.amount) }));

  it('takes all the till and collected money can give, once, and refuses one sum more', async () => {
    const club = await newClub(12);
    await sell(club, '2026-12-02', 1_000_000);
    await collect(club, '2026-12-02', 600_000);
    // Stock bought on the 4th takes the till's cash, not December's profit limit, off the 3rd's offer.
    await shorten(club, '2026-12-04', 300_000);
    // More profit in the month than cash on the day: the 5th's sales.
    await sell(club, '2026-12-05', 500_000);
    const id = newId();
    // On the 3rd: 100 000 in the till (the 4th's stock taken off), 600 000 collected.
    await expect(deposit(club, newId(), 700_001, '2026-12-03')).rejects.toMatchObject(tillShort);
    expect(await deposit(club, id, 700_000, '2026-12-03')).toBe(true);
    expect(await entries(club)).toEqual([{ id, amount: 100_000, from_collected: false }, { id: expect.any(String), amount: 600_000, from_collected: true }]);
    expect(await deposit(club, id, 700_000, '2026-12-03')).toBe(false);
    expect(await bar(club, '2026-12-03')).toEqual({ till: 0, collected: 0, collectedSpendable: 0 });
    expect(await tillNow(club)).toBe(500_000);
  });

  it('takes from collected bar money only what a short till does not need', async () => {
    const club = await newClub(13);
    await sell(club, '2026-12-02', 1_000_000);
    await collect(club, '2026-12-02', 600_000);
    await shorten(club, '2026-12-03', 500_000);
    expect(await bar(club, '2026-12-03')).toEqual({ till: 0, collected: 600_000, collectedSpendable: 500_000 });
    const id = newId();
    expect(await deposit(club, id, 500_000, '2026-12-03')).toBe(true);
    expect(await entries(club)).toEqual([{ id, amount: 500_000, from_collected: true }]);
  });

  it('refuses a backdated deposit that neither held on its day, which 201 took out of the till unchecked', async () => {
    const club = await newClub(14);
    await sell(club, '2026-12-02', 1_000_000);
    await collect(club, '2026-12-02', 200_000);
    await collect(club, '2026-12-05', 800_000);
    await expect(deposit(club, newId(), 200_001, '2026-12-03')).rejects.toMatchObject(tillShort);
    expect(await entries(club)).toEqual([]);
    await deposit(club, newId(), 200_000, '2026-12-03');
    expect(await tillNow(club)).toBe(0);
  });

  it('checks the till alone when called directly, and a bar return that is deleted after its money was spent', async () => {
    const club = await newClub(15);
    await sell(club, '2026-12-02', 300_000);
    const direct = (amount: number, date: string) => as(owner, () => db.query(
      `select move_owner_profit_to_reserve($1, $2, date_trunc('month', $4::date)::date, 'bar', null, $3, 'bar profit', $4::date)`, [club, newId(), amount, date]));
    await collect(club, '2026-12-02', 100_000);
    await expect(direct(200_001, '2026-12-02')).rejects.toMatchObject(tillShort);
    await direct(200_000, '2026-12-02');
    const back = newId();
    await as(owner, () => db.query(`select return_owner_reserve($1, $2, '2026-12-01', 'bar', null, 150000, 'back to the bar', '2026-12-03')`, [club, back]));
    expect(await bar(club, '2026-12-03')).toMatchObject({ till: 150_000 });
    const undoReturn = () => as(owner, () => db.query('select delete_owner_reserve_entry($1, $2)', [club, back]));
    await spend(club, '2026-12-03', 1);
    await expect(undoReturn()).rejects.toMatchObject(tillShort);
    await db.query(`delete from public.expenses where club_id = $1`, [club]);
    await undoReturn();
    expect(await tillNow(club)).toBe(0);
  });

  it('leaves a deposit of a month before the till began as it was', async () => {
    const club = await newClub(16);
    await sell(club, '2026-11-20', 400_000);
    expect(await deposit(club, newId(), 400_000, '2026-11-20')).toBe(true);
    expect(await entries(club)).toEqual([{ id: expect.any(String), amount: 400_000, from_collected: false }]);
  });
});

describe('collecting and closing a day (255, rule 4)', () => {
  /** The signed-in owner's `rpc` over the in-memory database, errors as PostgREST returns them. */
  const supabase = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const keys = Object.keys(args);
      const list = keys.map((key, index) => `${key} => $${index + 1}${key === 'p_amounts' ? '::jsonb' : ''}`).join(', ');
      try {
        const { rows } = await as(owner, () => db.query<{ value: unknown }>(`select public.${name}(${list}) as value`, keys.map((key) => (key === 'p_amounts' ? JSON.stringify(args[key]) : args[key]))));
        return { data: rows[0].value, error: null };
      } catch (error) {
        const { code, message, hint } = error as { code?: string; message: string; hint?: string };
        return { data: null, error: { code, message, hint } };
      }
    },
  } as unknown as SupabaseClient;
  const close = (club: string, date: string) => collectClosedDay(supabase, club, date);
  const closed = (amount?: number) => ({ taken: amount ? { bar: amount } : {}, collectFailed: false, barCollectFailed: false });

  it('closes days around stock bought later without failing or taking the till below zero', async () => {
    const club = await newClub(20);
    await sell(club, '2026-12-02', 300_000);
    await sell(club, '2026-12-03', 200_000);
    await buy(club, '2026-12-04', 350_000);
    expect(await close(club, '2026-12-02')).toEqual(closed(150_000));
    expect(await tillNow(club)).toBe(0);
    expect(await close(club, '2026-12-03')).toEqual(closed());
    expect(await close(club, '2026-12-04')).toEqual(closed());
    // The 4th is counted: its sales less its stock are its own money.
    await sell(club, '2026-12-04', 500_000);
    expect(await close(club, '2026-12-04')).toEqual(closed(150_000));
    expect(await close(club, '2026-12-03')).toEqual(closed(200_000));
    expect(await close(club, '2026-12-02')).toEqual(closed(150_000));
    expect(await tillNow(club)).toBe(0);
  });

  it('closes a day of a till that is already short: nothing is taken and nothing fails', async () => {
    const club = await newClub(21);
    await sell(club, '2026-12-02', 300_000);
    await shorten(club, '2026-12-03', 400_000);
    expect(await close(club, '2026-12-02')).toEqual(closed());
    await expect(collect(club, '2026-12-02', 1)).rejects.toMatchObject(tillShort);
  });
});

describe('everything else is as it was', () => {
  it('keeps Game Club money\'s limits and leaves another club alone', async () => {
    const [club, neighbour] = [await newClub(30), await newClub(31)];
    await sell(neighbour, '2026-12-02', 1_000_000);
    await db.exec(`insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2026-12-02',100000,0,0,0,'${owner}');`);
    await shorten(club, '2026-12-02', 50_000);
    await expect(spend(club, '2026-12-02', 100_001, { source: 'game_club' })).rejects.toMatchObject(tillShort);
    await spend(club, '2026-12-02', 40_000, { source: 'game_club' });
    await as(owner, () => db.query('select collect_money($1, $2, $3, $4::jsonb, null)', [club, newId(), '2026-12-02', '{"cash": 60000}']));
    // The bar's shortage is no business of collected Game Club money.
    await spend(club, '2026-12-02', 60_000, { source: 'game_club', fromCollected: true });
    // Neither club's bar till pays for the other.
    await expect(spend(club, '2026-12-02', 1)).rejects.toMatchObject(tillShort);
    await spend(neighbour, '2026-12-02', 1_000_000);
  });

  it('writes no row, may run again, and opens nothing new to the API roles', async () => {
    const before = await fullSchemaDatabase((name) => name < '255');
    try {
      const club = clubOf(40);
      await before.exec(`
        insert into auth.users values ('${owner}','o@x.test');
        insert into public.clubs (id, name) values ('${club}', 'Short');
        insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
        insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${colaOf(club)}','${club}','Cola',10000,5000,0);
        insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${club}','2026-12-02','${colaOf(club)}',3,50000);
        insert into public.expenses (club_id, date, category, amount, payment_method, payment_source, comment, created_by)
          values ('${club}','2026-12-02','cleaning',40000,'cash','bar','${note}','${owner}');`);
      const tables = (await before.query<{ name: string }>(`select tablename as name from pg_tables where schemaname = 'public' order by 1`)).rows.map((row) => row.name);
      const rows = async () => Object.fromEntries(await Promise.all(tables.map(async (name) => [name, (await before.query<{ hash: string | null }>(
        `select md5(string_agg(t::text, '|' order by t::text)) as hash from public.${name} t`)).rows[0].hash])));
      const old = await rows();
      for (let run = 0; run < 2; run += 1) await before.exec(`begin; ${readMigration(MIGRATION)} commit;`);
      expect(await rows()).toEqual(old);
      const open = await before.query<{ name: string }>(`
        select p.proname as name from pg_proc p, unnest(array['anon', 'authenticated']) role
        where p.proname in ('bar_till_shortage', 'assert_collected_covered', 'assert_collected_never_negative', 'bar_till_cap_balances', 'expenses_never_negative', 'stock_purchases_never_negative', 'money_collections_never_negative', 'owner_reserve_never_negative', 'owner_bot_amount_limit', 'owner_bot_confirm_any', 'owner_bot_undo_any')
          and has_function_privilege(role, p.oid, 'execute')`);
      expect(open.rows).toEqual([]);
    } finally {
      await before.close();
    }
  }, 60_000);
});
