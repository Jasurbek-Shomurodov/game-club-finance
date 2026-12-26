import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildBarSummary } from '@/lib/calculations/barSummary';
import { barTillBreakdown, parseBarTillFlows, type BarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { buildBarTillBridge, type BarTillBridgeMove } from '@/lib/calculations/barTillBridge';
import { BAR_BALANCE_START } from '@/lib/calculations/collectedMoney';
import { collectClosedDay } from '@/lib/closedDayCollect';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 230 on the full replayed schema (docs/plans/bar-money-from-december.md):
 * the bar till and collected bar money count from 2026-12-01. The schema is
 * replayed through 229 and seeded first, so each figure can be read before
 * and after: the bar till changes, no other balance and no period figure does.
 */

const MIGRATION = '230_bar_money_from_december.sql';
const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000230';
/** Counted last on 28 November; stock bought after it, in November and December. */
const uncounted = '10000000-0000-0000-0000-000000000231';
const colaOf = (clubId: string) => clubId.replace('1', '4');
let db: PGlite;
let nextId = 1;
const newId = () => `23000000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}
const value = async <T,>(sql: string, params: unknown[] = []) =>
  (await signedIn(() => db.query<{ v: T }>(`select (${sql}) as v`, params))).rows[0].v;

/** The signed-in owner's `rpc`, as the close calls it. */
const supabase = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const keys = Object.keys(args);
    const list = keys.map((key, index) => `${key} => $${index + 1}${key === 'p_amounts' ? '::jsonb' : ''}`).join(', ');
    try {
      return { data: await value(`public.${name}(${list})`, keys.map((key) => (key === 'p_amounts' ? JSON.stringify(args[key]) : args[key]))), error: null };
    } catch (error) {
      const { code, message, hint } = error as { code?: string; message: string; hint?: string };
      return { data: null, error: { code, message, hint } };
    }
  },
} as unknown as SupabaseClient;

const count = (date: string, barIncome: number, clubId = club) => `
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${clubId}','${date}','${colaOf(clubId)}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`;
const buy = (date: string, cost: number, clubId = club) => `
  insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${clubId}','${date}','${colaOf(clubId)}',1,${cost});`;
const expense = (date: string, amount: number, source: string, method = 'cash') => `
  insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by)
  values ('${newId()}','${club}','${date}',${amount},'cleaning','${method}','${source}','paid for the month','${owner}');`;

interface BarBalance { till: number; shownTill: number; collected: number }
const bar = async (date: string, clubId = club): Promise<BarBalance> => {
  const { bar: row } = await value<{ bar: Record<string, unknown> }>('public.get_collection_balances($1, $2)', [clubId, date]);
  return { till: Number(row.till), shownTill: Number(row.shown_till), collected: Number(row.collected) };
};
const flows = async (date: string, clubId = club) => parseBarTillFlows(await value('public.get_bar_till_breakdown($1, $2)', [clubId, date]));

/** Everything the plan says must not move: Game Club and dollar balances, and each month's own figures. */
const unrelated = async () => {
  const shown: Record<string, unknown> = {};
  for (const day of ['2026-07-15', '2026-11-20', '2026-12-02']) {
    for (const method of ['cash', 'terminal', 'card', 'playstation', 'usd']) {
      for (const holder of ['till', 'collected']) {
        shown[`${method} ${holder} ${day}`] = (await db.query(
          'select day::text, balance::text from public.method_daily_balances($1, $2, $3, $4) order by day', [club, method, day, holder],
        )).rows;
      }
    }
    shown[`bar day ${day}`] = await value('public.get_bar_day_money($1, $2)', [club, day]);
  }
  for (const [from, to] of [['2026-07-01', '2026-07-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']]) {
    shown[`owner profit ${from}`] = await value('public.get_owner_profit_snapshot_with_methods($1, $2)', [club, from]);
    shown[`bar bucket ${from}`] = await value('public.owner_profit_bucket_available($1, $2, null, $3)::text', [club, 'bar', from]);
    shown[`report ${from}`] = await value('public.get_money_report_snapshot($1, $2, $3)', [club, from, to]);
    shown[`month sales ${from}`] = (await value<{ bar: { month_sales: number } }>('public.get_collection_balances($1, $2)', [club, to])).bar.month_sales;
  }
  return shown;
};

const definitions = async () => ({
  functions: (await db.query(`select oid::regprocedure::text as name, pg_get_functiondef(oid) as body, proacl::text as grants from pg_proc
    where pronamespace = 'public'::regnamespace and prokind = 'f' order by 1`)).rows,
  checks: (await db.query(`select conrelid::regclass::text as on_table, conname, convalidated, pg_get_constraintdef(oid) as rule from pg_constraint
    where connamespace = 'public'::regnamespace order by 1, 2`)).rows,
});

let before: { unrelated: Record<string, unknown>; bar: BarBalance; november: BarBalance; uncounted: BarBalance };
const rows = async () => (await db.query(`select
  (select count(*) from public.money_collections) as collections, (select count(*) from public.expenses) as expenses,
  (select count(*) from public.stock_purchases) as purchases, (select count(*) from public.daily_stock_counts) as counts`)).rows[0];
let rowsBefore: unknown;

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < '230');
  await db.exec(`insert into auth.users values ('${owner}','o@x.test');`);
  for (const id of [club, uncounted]) {
    await db.exec(`
      insert into public.clubs (id, name, business_day_start_hour) values ('${id}', 'Club ${id.slice(-3)}', 6);
      insert into public.club_memberships (club_id, user_id, role) values ('${id}','${owner}','owner');
      insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${colaOf(id)}','${id}','Cola',10000,5000,0);
    `);
  }
  await db.exec(`
    -- July to November: 9 000 000 more in than out, all of it before the new start.
    ${count('2026-07-01', 957_000)} ${count('2026-07-10', 2_000_000)} ${buy('2026-07-12', 400_000)}
    ${count('2026-11-20', 8_000_000)} ${buy('2026-11-21', 1_500_000)} ${expense('2026-11-22', 57_000, 'bar')}
    -- December: 700 000 sold, 150 000 of stock, 50 000 of bar expenses.
    ${count('2026-12-01', 300_000)} ${buy('2026-12-01', 150_000)} ${expense('2026-12-02', 50_000, 'bar')} ${count('2026-12-02', 400_000)}
    -- Game Club money in the same months, collected and spent, and dollars.
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by) values
      ('${club}','2026-07-15',500000,100000,40000,20000,'${owner}'),
      ('${club}','2026-11-20',900000,300000,0,60000,'${owner}'),
      ('${club}','2026-12-02',800000,200000,0,50000,'${owner}');
    insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by) values
      ('${club}','${newId()}','2026-11-20','cash',250000,'${owner}'), ('${club}','${newId()}','2026-12-02','cash',300000,'${owner}');
    ${expense('2026-11-21', 70_000, 'game_club')} ${expense('2026-12-02', 90_000, 'game_club', 'terminal')}
    insert into public.money_exchanges (id, club_id, date, from_method, to_method, from_amount, to_amount, rate, comment, created_by)
      values ('${newId()}','${club}','2026-11-21','cash','usd',130000,10,13000,'bought some dollars today','${owner}');
    -- The second club: counted on 28 November, then 100 000 of stock in November and 30 000 in December.
    ${count('2026-11-28', 600_000, uncounted)} ${buy('2026-11-29', 100_000, uncounted)} ${buy('2026-12-02', 30_000, uncounted)}
  `);
  before = { unrelated: await unrelated(), bar: await bar('2026-12-02'), november: await bar('2026-11-30'), uncounted: await bar('2026-12-02', uncounted) };
  rowsBefore = await rows();
  await db.exec(readMigration(MIGRATION));
}, 180_000);

afterAll(async () => { await db?.close(); });

describe('bar money counts from 1 December 2026 (230)', () => {
  it('takes what the bar had in November out of the till and keeps December', async () => {
    // 957 000 + 2 000 000 - 400 000 + 8 000 000 - 1 500 000 - 57 000 = 9 000 000 before December.
    expect(before.november).toEqual({ till: 9_000_000, shownTill: 9_000_000, collected: 0 });
    expect(before.bar).toEqual({ till: 9_500_000, shownTill: 9_500_000, collected: 0 });
    expect(await bar('2026-12-02')).toEqual({ till: 500_000, shownTill: 500_000, collected: 0 });
    expect(await bar('2026-12-01')).toMatchObject({ shownTill: 150_000 });
    // A day before the start holds nothing.
    expect(await bar('2026-11-30')).toEqual({ till: 0, shownTill: 0, collected: 0 });
  });

  it('never adds back stock bought before the start, which the till no longer takes off', async () => {
    expect(before.uncounted).toEqual({ till: 600_000, shownTill: 470_000, collected: 0 });
    // Adding the 29 November purchase back would let 70 000 be collected from a till that never held it.
    expect(await bar('2026-12-02', uncounted)).toEqual({ till: 0, shownTill: 0, collected: 0 });
    // What a close reads the day from today.
    for (const name of ['249_day_close_ledger.sql', '250_day_close_ledger_old_closes.sql']) await db.exec(readMigration(name));
    expect(await collectClosedDay(supabase, uncounted, '2026-12-02')).toEqual({ taken: {}, collectFailed: false, barCollectFailed: false });
  });

  it('starts on the day the app reads', async () => {
    expect(BAR_BALANCE_START).toBe('2026-12-01');
    const days = (await db.query<{ day: string }>(`select min(day)::text as day from public.method_daily_balances($1, 'bar', '2026-12-02')`, [club])).rows;
    expect(days[0].day).toBe(BAR_BALANCE_START);
  });

  it('gives the breakdown and the bridge the same till, for December, before the start and across it', async () => {
    const now = (await flows('2026-12-02'))!;
    const till = (await bar('2026-12-02')).shownTill;
    expect(now).toMatchObject({ sales: 700_000, purchases: 150_000, expenses: 50_000, collected: 0 });
    const lines = barTillBreakdown(now, till);
    expect(lines.some((line) => line.key === 'other')).toBe(false);
    expect(await flows('2026-11-30')).toEqual({ carriedIn: 0, sales: 0, purchases: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 0 });

    const summary = (sales: number, purchases: number, expenses: number) => buildBarSummary({
      stockRows: [{ bar_income: sales, bar_cost: 0 }],
      purchaseRows: [{ date: BAR_BALANCE_START, quantity: 1, cost_price: purchases }],
      expenseRows: [{ amount: expenses, payment_source: 'bar', paid_from_reserve: false, payment_method: 'cash' }],
      reserveMoves: [],
      shortageSalaryRows: [],
    });
    const december = summary(700_000, 150_000, 50_000);
    const november = summary(8_000_000, 1_500_000, 57_000);
    const bridge = async (from: string, to: string, period: typeof december, inTill?: typeof december, beforeFlows: BarTillFlows | null = null) =>
      buildBarTillBridge({
        from, to, today: '2026-12-02', period, inTill, before: beforeFlows, end: (await flows(to))!, now,
        collectedMoves: [] as BarTillBridgeMove[], tillNow: till,
      });
    expect(await bridge('2026-12-01', '2026-12-31', december)).toEqual([
      { key: 'periodLeft', amount: 500_000 }, { key: 'tillNow', amount: 500_000 },
    ]);
    // November's bar left is a figure of its own; none of it is claimed to be in the till.
    expect(await bridge('2026-11-01', '2026-11-30', november, summary(0, 0, 0))).toEqual([
      { key: 'periodLeft', amount: 6_443_000 },
      { key: 'beforeTillStart', amount: -6_443_000, date: '2026-12-01' },
      { key: 'afterPeriod', amount: 500_000, date: '2026-11-30' },
      { key: 'tillNow', amount: 500_000 },
    ]);
    expect(await bridge('2026-11-01', '2026-12-31', summary(8_700_000, 1_650_000, 107_000), december)).toEqual([
      { key: 'periodLeft', amount: 6_943_000 },
      { key: 'beforeTillStart', amount: -6_443_000, date: '2026-12-01' },
      { key: 'tillNow', amount: 500_000 },
    ]);
  });

  it('leaves Game Club money, dollars, every month\'s figures and every row as they were', async () => {
    expect(await unrelated()).toEqual(before.unrelated);
    expect(await rows()).toEqual(rowsBefore);
  });

  it('refuses bar money collected, or paid from collected, before the start', async () => {
    const refused = async (sql: string, constraint: string) => expect(db.exec(sql)).rejects.toThrow(constraint);
    await refused(`insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by)
      values ('${club}','${newId()}','2026-11-30','bar',1000,'${owner}')`, 'money_collections_bar_from_december');
    await refused(`insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, paid_from_collected, comment, created_by)
      values ('${newId()}','${club}','2026-11-30',1000,'cleaning','cash','bar',true,'paid from collected money','${owner}')`, 'expenses_collected_bar_from_december');
    await refused(`insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price, paid_from_collected)
      values ('${club}','2026-11-30','${colaOf(club)}',1,1000,true)`, 'stock_purchases_collected_bar_from_december');
    await refused(`insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by, from_collected)
      values ('${newId()}','${club}','deposit','2026-11-01','bar',null,1000,'saved for later','2026-11-30','${owner}',true)`, 'owner_reserve_entries_collected_bar_from_december');
    await refused(`insert into public.owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, paid_from_collected, taken_on)
      values ('${club}','2026-11-01','bar',null,1000,'took it home today','${owner}',true,'2026-11-30')`, 'owner_withdrawals_collected_bar_from_december');
    // The app's own collection of a November day finds an empty till.
    expect((await supabase.rpc('collect_money', { p_club_id: club, p_request_id: newId(), p_date: '2026-11-30', p_amounts: { bar: 1000 }, p_comment: null })).error).not.toBeNull();
    // Game Club money before the start is still collected as ever.
    expect((await supabase.rpc('collect_money', { p_club_id: club, p_request_id: newId(), p_date: '2026-11-20', p_amounts: { cash: 1000 }, p_comment: null })).error).toBeNull();
  });

  it('changes nothing when it runs again', async () => {
    const [first, bars] = [await definitions(), await bar('2026-12-02')];
    await db.exec(readMigration(MIGRATION));
    expect(await definitions()).toEqual(first);
    expect(await bar('2026-12-02')).toEqual(bars);
  });

  it('closes a December day with December\'s bar money only, and a November day with none', async () => {
    expect((await collectClosedDay(supabase, club, '2026-11-20')).taken.bar).toBeUndefined();
    // 400 000 sold on the 2nd less its 50 000 expense, then 300 000 less 150 000 of stock on the 1st.
    expect((await collectClosedDay(supabase, club, '2026-12-02')).taken.bar).toBe(350_000);
    expect((await collectClosedDay(supabase, club, '2026-12-01')).taken.bar).toBe(150_000);
    expect(await bar('2026-12-02')).toEqual({ till: 0, shownTill: 0, collected: 500_000 });
  });
});
