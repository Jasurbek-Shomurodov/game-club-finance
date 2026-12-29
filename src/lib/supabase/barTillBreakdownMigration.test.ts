import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { barTillBreakdown, parseBarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 217 on the full replayed schema: get_bar_till_breakdown sums the
 * bar till's own flows from 2026-12-01 through a day, read as the till reads
 * them (204, 205), so its lines add up to get_collection_balances' bar till
 * as shown (`shown_till`, 225: every stock purchase off on its own day).
 */

const owner = '00000000-0000-0000-0000-000000000001';
const stranger = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000217';
const cola = '40000000-0000-0000-0000-000000000217';
const note = ' bar till lines ';
let db: PGlite;
let nextId = 1;
const newId = () => `21700000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>, user = owner): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

const count = (date: string, barIncome: number) => `
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${club}','${date}','${cola}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`;

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}', 'Square', 6);
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cola}','${club}','Cola',10000,5000,0);
    -- Before the bar till starts (2026-12-01): never part of it.
    ${count('2026-11-30', 999)}
    ${count('2026-12-01', 450_000)}
    ${count('2026-12-04', 500_000)}
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values
      ('${club}','2026-12-01','${cola}',50,5000),
      -- After the last counted day (4 Dec): the till's cap leaves it out (205).
      ('${club}','2026-12-10','${cola}',1,7000);
    insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by)
      values ('${newId()}','${club}','2026-12-02',50000,'cleaning','cash','bar','${note}','${owner}');
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by) values
      ('${newId()}','${club}','deposit','2026-12-01','bar',null,30000,'${note}','2026-12-02','${owner}'),
      ('${newId()}','${club}','return','2026-12-01','bar',null,10000,'${note}','2026-12-03','${owner}');
    -- 03:00 on 3 Dec is the 2 Dec business day, before collecting: it took bar cash. 5 Dec's never does (204).
    insert into public.owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, created_at) values
      ('${club}','2026-12-01','bar',null,100000,'${note}','${owner}','2026-12-03 03:00:00+05'),
      ('${club}','2026-12-01','bar',null,50000,'${note}','${owner}','2026-12-05 12:00:00+05');
  `);
  await signedIn(() => db.query('select collect_money($1, $2, $3, $4::jsonb, null)', [club, newId(), '2026-12-04', JSON.stringify({ bar: 100_000 })]));
}, 120_000);

afterAll(async () => { await db?.close(); });

const breakdown = (date: string, user = owner) => signedIn(() => db.query<{ b: Record<string, unknown> }>(
  'select get_bar_till_breakdown($1, $2) as b', [club, date],
), user).then((result) => result.rows[0].b);
const balances = (date: string) => signedIn(() => db.query<{ b: { bar: { till: number; shown_till: number } } }>(
  'select get_collection_balances($1, $2) as b', [club, date],
)).then((result) => result.rows[0].b.bar);
/** The bar till as every surface shows it (225). */
const till = (date: string) => balances(date).then((bar) => Number(bar.shown_till));

describe('get_bar_till_breakdown (217)', () => {
  it('sums the bar till\'s flows from 2026-12-01 through the day', async () => {
    expect(await breakdown('2026-12-12')).toEqual({
      // Nothing carried over from November (234).
      carried_in: 0,
      sales: 950_000,
      purchases: 257_000,
      purchases_uncounted: 7_000,
      expenses: 50_000,
      reserve: 20_000,
      withdrawals: 100_000,
      collected: 100_000,
      counted_through: '2026-12-04',
    });
  });

  it('adds up to the bar till as get_collection_balances shows it (225)', async () => {
    // On 4 Dec the till as shown is capped by 10 Dec's 7 000 of stock, a later day: an `other` line of its own.
    for (const [date, other] of [['2026-12-02', 0], ['2026-12-04', -7_000], ['2026-12-12', 0]] as const) {
      const flows = parseBarTillFlows(await breakdown(date));
      expect(flows).not.toBeNull();
      const lines = barTillBreakdown(flows!, await till(date));
      expect(lines.find((line) => line.key === 'other')?.amount ?? 0, date).toBe(other);
      expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(await till(date));
    }
    // The 7 000 bought on 10 Dec, after the last counted day, is off the till and off what a
    // bar collection may take (255; 205 added it back there).
    expect(await till('2026-12-12')).toBe(423_000);
    expect(Number((await balances('2026-12-12')).till)).toBe(423_000);
  });

  it('stops at the day asked for', async () => {
    expect(await breakdown('2026-12-02')).toMatchObject({
      sales: 450_000, purchases: 250_000, purchases_uncounted: 0, expenses: 50_000, reserve: 30_000, withdrawals: 100_000, collected: 0,
    });
  });

  it('refuses anyone outside the club and a missing date', async () => {
    await expect(breakdown('2026-12-12', stranger)).rejects.toMatchObject({ code: '42501' });
    await expect(db.query('select get_bar_till_breakdown($1, $2)', [club, '2026-12-12'])).rejects.toMatchObject({ code: '42501' });
    await expect(signedIn(() => db.query('select get_bar_till_breakdown($1, null)', [club]))).rejects.toMatchObject({ code: '22007' });
  });

  it('is callable by signed-in users only', async () => {
    const usable = await db.query<{ role: string; usable: boolean }>(`
      select role, has_function_privilege(role, 'public.get_bar_till_breakdown(uuid,date)', 'execute') as usable
      from unnest(array['anon', 'authenticated']) as role order by role`);
    expect(usable.rows).toEqual([{ role: 'anon', usable: false }, { role: 'authenticated', usable: true }]);
  });
});
