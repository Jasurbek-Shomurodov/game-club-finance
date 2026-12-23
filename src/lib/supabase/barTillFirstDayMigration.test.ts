import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { calculateAvailableMoneyByMonth, sumAvailableMoneyResults } from '@/lib/calculations/availableMoney';
import type { ExpenseRow, StockCountRow } from '@/lib/calculations/dashboardMetrics';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 219 on the schema replayed through 229 (230 moved the start to 2026-12-01): the bar till starts on the bar's
 * first day, 2026-07-01 (204 started it on 2 July and missed that day's sales),
 * while stock purchases still count from 2026-07-02, as owner profit counts
 * them. With everything carried and nothing collected, the till equals owner
 * profit's bar money (the month buckets less withdrawals).
 */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000219';
const cola = '40000000-0000-0000-0000-000000000219';
const note = ' first bar day counted ';
let db: PGlite;
let nextId = 1;
const newId = () => `21900000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

// The same rows go to the database and to owner profit's formula.
const sales: Array<[string, number]> = [['2026-07-01', 957_000], ['2026-07-02', 200_000], ['2026-10-05', 450_000]];
const purchases: Array<[string, number, number]> = [
  // Opening stock of the first day was not bought from the till: never counted.
  ['2026-07-01', 10, 5_000],
  ['2026-07-02', 20, 5_000],
  ['2026-10-03', 50, 5_000],
];
const expenses: Array<[string, number]> = [['2026-07-01', 7_000], ['2026-10-20', 50_000]];
// 12:00 on 10 Aug, before collecting began (204's 2026-12-04): it took bar cash.
const withdrawal = { periodMonth: '2026-07-01', amount: 300_000, createdAt: '2026-08-10 12:00:00+05' };

beforeAll(async () => {
  // Before 230, which starts the till on 2026-12-01 (barMoneyFromDecemberMigration.test.ts): what 219 did.
  db = await fullSchemaDatabase((name) => name < '230');
  const ids = expenses.map(() => newId());
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}', 'Square', 6);
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cola}','${club}','Cola',10000,5000,0);
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit) values
      ${sales.map(([date, amount]) => `('${club}','${date}','${cola}',${amount},0,0,${amount},1,0,${amount},0,${amount})`).join(',\n      ')};
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values
      ${purchases.map(([date, quantity, cost]) => `('${club}','${date}','${cola}',${quantity},${cost})`).join(',\n      ')};
    insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by) values
      ${expenses.map(([date, amount], index) => `('${ids[index]}','${club}','${date}',${amount},'cleaning','cash','bar','${note}','${owner}')`).join(',\n      ')};
    insert into public.owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, created_at)
      values ('${club}','${withdrawal.periodMonth}','bar',null,${withdrawal.amount},'${note}','${owner}','${withdrawal.createdAt}');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const tillDays = (from: string) => db.query<{ day: string; balance: string }>(
  `select to_char(day, 'YYYY-MM-DD') as day, balance from method_daily_balances($1, 'bar', $2, 'till') order by day`,
  [club, from],
).then((result) => result.rows.map((row) => [row.day, Number(row.balance)]));
const breakdown = (date: string) => signedIn(() => db.query<{ b: Record<string, unknown> }>(
  'select get_bar_till_breakdown($1, $2) as b', [club, date],
)).then((result) => result.rows[0].b);
const till = (date: string) => signedIn(() => db.query<{ b: { bar: { till: number } } }>(
  'select get_collection_balances($1, $2) as b', [club, date],
)).then((result) => Number(result.rows[0].b.bar.till));

describe('the bar till counts the bar\'s first day (219)', () => {
  it('starts the running balance on 2026-07-01, stock purchases from 2026-07-02', async () => {
    expect(await tillDays('2026-12-12')).toEqual([
      // 957 000 sold less 7 000 of bar expenses; 1 July's 50 000 of stock is not counted.
      ['2026-07-01', 950_000],
      ['2026-07-02', 1_050_000],
      ['2026-08-10', 750_000],
      ['2026-10-03', 500_000],
      ['2026-10-05', 950_000],
      ['2026-10-20', 900_000],
    ]);
  });

  it('lists the first day in the till\'s breakdown, purchases from 2 July', async () => {
    expect(await breakdown('2026-07-01')).toMatchObject({ sales: 957_000, purchases: 0, expenses: 7_000 });
    expect(await breakdown('2026-12-12')).toEqual({
      sales: 1_607_000,
      purchases: 350_000,
      purchases_uncounted: 0,
      expenses: 57_000,
      reserve: 0,
      withdrawals: 300_000,
      collected: 0,
      counted_through: '2026-10-05',
    });
  });

  it('equals owner profit\'s bar money when everything is carried and nothing collected', async () => {
    const stockRows: StockCountRow[] = sales.map(([date, amount]) => ({
      date, bar_income: amount, bar_profit: amount, bar_cost: 0, sold_quantity: amount,
    }));
    const expenseRows: ExpenseRow[] = expenses.map(([date, amount], index) => ({
      id: String(index), date, amount, category: 'cleaning', payment_method: 'cash', payment_source: 'bar',
      comment: note, created_at: `${date}T09:00:00Z`,
    }));
    const ownerProfit = sumAvailableMoneyResults(Object.values(calculateAvailableMoneyByMonth({
      cashRows: [],
      stockRows,
      purchaseRows: purchases.map(([date, quantity, cost_price]) => ({ date, quantity, cost_price })),
      expenseRows,
      withdrawalRows: [{ period_month: withdrawal.periodMonth, source: 'bar', amount: withdrawal.amount }],
    })));
    expect(ownerProfit.bar.available).toBe(900_000);
    expect(await till('2026-12-12')).toBe(ownerProfit.bar.available);
  });
});
