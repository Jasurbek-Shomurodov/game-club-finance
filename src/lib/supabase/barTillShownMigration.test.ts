import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { barTillBreakdown, parseBarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 225 on the full replayed schema (docs/plans/one-bar-use-case.md,
 * slice 4): get_collection_balances' bar gains `shown_till`, the bar till as
 * every surface shows it, which takes each stock purchase off on its own day,
 * counted or not; `till`, what a bar collection may take, keeps 205's rule
 * (stock bought after the last counted day added back), so collect_money
 * takes exactly as much as before.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000225';
const cola = '40000000-0000-0000-0000-000000000225';
const note = ' till as shown ';
let db: PGlite;
let nextId = 1;
const newId = () => `22500000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

const count = (date: string, barIncome: number) => `
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${club}','${date}','${cola}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`;

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}', 'Square', 6);
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cola}','${club}','Cola',10000,5000,0);
    -- Counted through 2 Dec: the bar till 268 001 on 1 Dec, 936 501 on 2 Dec.
    ${count('2026-12-01', 268_001)}
    ${count('2026-12-02', 668_500)}
    -- 3 Dec is open: 500 000 of stock bought from bar cash, its count not saved yet.
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${club}','2026-12-03','${cola}',1,500000);
    -- Game Club cash, which 225 leaves alone.
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2026-12-01',100000,0,0,0,'${owner}');
    insert into public.expenses (id, club_id, date, amount, category, payment_method, comment, created_by)
      values ('${newId()}','${club}','2026-12-03',60000,'cleaning','cash','${note}','${owner}');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const balances = (date: string) => signedIn(() => db.query<{ b: Record<string, Record<string, number>> }>(
  'select get_collection_balances($1, $2) as b', [club, date],
)).then((result) => result.rows[0].b);
const bar = async (date: string) => {
  const { till, shown_till: shownTill } = (await balances(date)).bar;
  return { till: Number(till), shownTill: Number(shownTill) };
};
const collect = (date: string, amounts: Record<string, number>) => signedIn(() => db.query(
  'select collect_money($1, $2, $3, $4::jsonb, null)', [club, newId(), date, JSON.stringify(amounts)],
));
const tillShort = { message: expect.stringMatching(/insufficient payment method balance/i), code: 'P0001' };

describe('the bar till as shown takes stock purchases off on their own day (225)', () => {
  it('takes the open day\'s purchase off the till as shown, while the collect offer keeps 205\'s rule', async () => {
    // The open day: 936 501 - 500 000 bought = 436 501 in the till; a collection may still take 936 501.
    expect(await bar('2026-12-03')).toEqual({ till: 936_501, shownTill: 436_501 });
    // An earlier counted day: the collect offer is unchanged; the till as shown is capped by the open day.
    expect(await bar('2026-12-02')).toEqual({ till: 936_501, shownTill: 436_501 });
    expect(await bar('2026-12-01')).toEqual({ till: 268_001, shownTill: 268_001 });
  });

  it('is what the app reads as "In the bar till now", and the till\'s flows add up to it with nothing added back', async () => {
    const parsed = parseCollectionBalances(await balances('2026-12-03'));
    expect(parsed?.bar).toMatchObject({ till: 936_501, shownTill: 436_501 });
    const flows = parseBarTillFlows((await signedIn(() => db.query<{ b: unknown }>(
      'select get_bar_till_breakdown($1, $2) as b', [club, '2026-12-03'],
    ))).rows[0].b);
    const lines = barTillBreakdown(flows!, parsed!.bar.shownTill);
    expect(lines).toEqual([
      { key: 'sales', amount: 936_501 },
      { key: 'purchases', amount: -500_000 },
    ]);
  });

  it('leaves the Game Club methods as they were', async () => {
    // 100 000 on 1 Dec, 60 000 of it spent on 3 Dec.
    expect((await balances('2026-12-01')).cash).toEqual({ till: 40_000, collected: 0 });
  });

  it('collects an earlier counted day exactly as before: up to the collect offer, not the till as shown', async () => {
    await expect(collect('2026-12-02', { bar: 936_502 })).rejects.toMatchObject(tillShort);
    await collect('2026-12-02', { bar: 936_501 });
    // All of it is collected: nothing more to take, and the open day's purchase leaves the till as shown at zero.
    expect(await bar('2026-12-02')).toEqual({ till: 0, shownTill: 0 });
    expect(await bar('2026-12-03')).toEqual({ till: 0, shownTill: 0 });
    await expect(collect('2026-12-03', { bar: 1 })).rejects.toMatchObject(tillShort);
  });

  it('counts the purchase in both once its day is counted', async () => {
    await db.exec(count('2026-12-03', 600_000));
    // 3 Dec: 0 left after the collection, - 500 000 bought + 600 000 sold = 100 000.
    expect(await bar('2026-12-03')).toEqual({ till: 100_000, shownTill: 100_000 });
  });

  it('keeps the shown till internal and get_collection_balances callable by signed-in users only', async () => {
    const usable = await db.query<{ role: string; shown: boolean; balances: boolean }>(`
      select role,
        has_function_privilege(role, 'public.bar_till_shown_from(uuid,date)', 'execute') as shown,
        has_function_privilege(role, 'public.get_collection_balances(uuid,date)', 'execute') as balances
      from unnest(array['anon', 'authenticated']) as role order by role`);
    expect(usable.rows).toEqual([
      { role: 'anon', shown: false, balances: false },
      { role: 'authenticated', shown: false, balances: true },
    ]);
  });
});
