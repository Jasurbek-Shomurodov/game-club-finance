import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 204 on the full replayed schema: the bar till and collected bar
 * money are one running balance from the bar's start (2026-12-01 since 230), never reset on the 1st, and
 * the till gives up what the owner withdrew from the bar. Game Club methods
 * still start each month at zero.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000204';
const cola = '40000000-0000-0000-0000-000000000204';
const note = ' took the bar cash out today ';
let db: PGlite;
let nextId = 1;
const newId = () => `20400000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

/** Writes as a signed-in user: the RPCs and triggers read auth.uid() from the request claim. */
async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  // The club's business day starts at 06:00, so a withdrawal recorded at 03:00 on 4 December
  // belongs to 3 December.
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}', 'Club', 6);
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cola}','${club}','Cola',10000,5000,0);
    -- Before the bar till starts counting (2026-12-01): never part of it.
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit) values
      ('${club}','2026-11-30','${cola}',1,0,0,1,999,0,999,0,999);
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values
      ('${club}','2026-12-01','${cola}',50,5000),
      ('${club}','2027-01-01','${cola}',60,5000);
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit) values
      ('${club}','2026-12-02','${cola}',50,0,5,45,10000,5000,450000,225000,225000),
      ('${club}','2026-12-15','${cola}',55,0,5,50,10000,5000,500000,250000,250000),
      ('${club}','2027-01-02','${cola}',65,0,60,5,10000,5000,50000,25000,25000);
    insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by)
      values ('${newId()}','${club}','2026-12-12',50000,'cleaning','cash','bar','${note}','${owner}');
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by)
      values ('${newId()}','${club}','deposit','2026-12-01','bar',null,30000,'${note}','2026-12-13','${owner}');
    insert into public.owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, created_at)
      values ('${club}','2026-12-01','bar',null,100000,'${note}','${owner}','2026-12-04 03:00:00+05');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2026-12-02',1000000,0,0,0,'${owner}');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const days = (holder: 'till' | 'collected', from = '2027-01-02') => db.query<{ day: string; balance: string }>(
  `select to_char(day, 'YYYY-MM-DD') as day, balance from method_daily_balances($1, 'bar', $2, $3) order by day`,
  [club, from, holder],
).then((result) => result.rows.map((row) => [row.day, Number(row.balance)]));
const balances = (date: string) => signedIn(() => db.query<{ b: Record<string, Record<string, number>> }>(
  'select get_collection_balances($1, $2) as b', [club, date],
)).then((result) => result.rows[0].b);
const collect = (date: string, amounts: Record<string, number>) => signedIn(() => db.query(
  'select collect_money($1, $2, $3, $4::jsonb, null)', [club, newId(), date, JSON.stringify(amounts)],
));
const tillShort = { message: expect.stringMatching(/insufficient payment method balance/i), code: 'P0001' };

describe('the bar till carries across months (204)', () => {
  it('runs one balance from 2026-12-01, less owner bar withdrawals on their business day', async () => {
    // Purchase -250 000, sales +450 000, withdrawal -100 000 (recorded 03:00 on 4 Dec, the 3 Dec
    // business day), expense -50 000, reserve -30 000, sales +500 000, purchase -300 000, sales +50 000.
    const expected = [
      ['2026-12-01', -250_000],
      ['2026-12-02', 200_000],
      ['2026-12-03', 100_000],
      ['2026-12-12', 50_000],
      ['2026-12-13', 20_000],
      ['2026-12-15', 520_000],
      ['2027-01-01', 220_000],
      ['2027-01-02', 270_000],
    ];
    expect(await days('till')).toEqual(expected);
    // The same whichever month the caller asks from.
    expect(await days('till', '2026-08-15')).toEqual(expected);
  });

  it('offers what December left in the bar, although January bought more than it sold', async () => {
    expect((await balances('2027-01-01')).bar).toMatchObject({ till: 220_000, collected: 0 });
    expect((await balances('2027-01-02')).bar).toMatchObject({ till: 270_000, collected: 0, month_sales: 50_000 });
    // Before the till starts there is nothing to offer.
    expect((await balances('2026-11-30')).bar).toMatchObject({ till: 0 });
  });

  it('caps a bar collection by the lowest later day, across the month end', async () => {
    // 520 000 on 15 Dec, but 1 Jan's purchase leaves 220 000.
    expect((await balances('2026-12-15')).bar).toMatchObject({ till: 220_000 });
    await expect(collect('2026-12-15', { bar: 220_001 })).rejects.toMatchObject(tillShort);
    await collect('2026-12-15', { bar: 200_000 });
    expect((await balances('2027-01-02')).bar).toMatchObject({ till: 70_000, collected: 200_000 });
    expect(await days('collected')).toEqual([['2026-12-15', 200_000]]);
  });

  it('keeps the monthly reset for Game Club methods', async () => {
    await collect('2026-12-02', { cash: 400_000 });
    expect((await balances('2026-12-31')).cash).toMatchObject({ till: 600_000, collected: 400_000 });
    expect((await balances('2027-01-02')).cash).toMatchObject({ till: 0, collected: 0 });
  });

  it('takes only bar withdrawals from before collecting (business date before 2026-12-04) out of the till', async () => {
    const withdraw = (amount: number, createdAt: string) => db.query(
      `insert into owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, created_at)
       values ($1,'2026-12-01','bar',null,$2,$3,$4,$5)`,
      [club, amount, note, owner, createdAt],
    );
    const before = await days('till');
    // Business date 5 December: an accounting record only, the cash left through a collection.
    await withdraw(50_000, '2026-12-05 12:00:00+05');
    // Business date 4 December (from 06:00): also after the cutoff.
    await withdraw(40_000, '2026-12-04 06:00:00+05');
    expect(await days('till')).toEqual(before);
    // 03:00 on 4 December is still the 3 December business day: before the cutoff, it takes bar cash that day and every later one.
    await withdraw(10_000, '2026-12-04 03:00:00+05');
    expect(await days('till')).toEqual(before.map(([day, balance]) => (
      [day, day >= '2026-12-03' ? Number(balance) - 10_000 : balance]
    )));
    expect(await days('collected')).toEqual([['2026-12-15', 200_000]]);
  });

  it('refuses collected bar money dated before the bar till starts', async () => {
    await expect(collect('2026-11-30', { bar: 1 })).rejects.toMatchObject({ code: '23514' });
    await expect(signedIn(() => db.query(
      `insert into expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by, paid_from_collected)
       values ($1,$2,'2026-11-30',1,'cleaning','cash','bar',$3,$4,true)`,
      [newId(), club, note, owner],
    ))).rejects.toMatchObject({ code: '23514' });
  });
});
