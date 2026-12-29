import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 201 on the full replayed schema: the bar's cash is a line of
 * collected money of its own, apart from every Game Club method.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000201';
const cola = '40000000-0000-0000-0000-000000000201';
const note = ' paid for the bar this week ';
let db: PGlite;
let nextId = 1;
const newId = () => `20000000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

/** Writes as a signed-in user: the triggers read auth.uid() from the request claim. */
async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cola}','${club}','Cola',10000,5000,7);
    -- Bar till: -250 000 on the 3rd (stock bought before it sells), 200 000 on the 5th, 300 000 on the 12th.
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${club}','2026-12-03','${cola}',50,5000);
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit) values
      ('${club}','2026-12-05','${cola}',60,0,15,45,10000,5000,450000,225000,225000),
      ('${club}','2026-12-12','${cola}',15,0,5,10,10000,5000,100000,50000,50000);
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2026-12-05',1000000,0,0,0,'${owner}');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const collect = (date: string, amounts: Record<string, number>, requestId = newId()) => signedIn(() => db.query<{ saved: boolean }>(
  'select collect_money($1, $2, $3, $4::jsonb, $5) as saved', [club, requestId, date, JSON.stringify(amounts), null],
)).then((result) => result.rows[0].saved);
const balances = (date: string) => signedIn(() => db.query<{ b: Record<string, Record<string, number>> }>(
  'select get_collection_balances($1, $2) as b', [club, date],
)).then((result) => result.rows[0].b);
const barExpense = (date: string, amount: number, { fromCollected = false, method = 'cash' } = {}) => signedIn(() => db.query(
  `insert into expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by, paid_from_collected)
   values ($1,$2,$3,$4,'cleaning',$5,'bar',$6,$7,$8)`,
  [newId(), club, date, amount, method, note, owner, fromCollected],
));
const toReserve = (date: string, method: string, amount: number, id = newId()) => signedIn(() => db.query(
  'select move_collected_to_reserve($1, $2, $3, $4, $5, null)', [club, id, date, method, amount],
));
const tillShort = { message: expect.stringMatching(/insufficient payment method balance/i), code: 'P0001' };
const collectedShort = { message: expect.stringMatching(/insufficient collected money/i), code: 'P0001' };

describe('bar money in collected money (201)', () => {
  let barCollection: string;

  it('offers the bar till as its own line, capped by its lowest later day', async () => {
    expect((await balances('2026-12-03')).bar).toMatchObject({ till: 0, collected: 0, month_sales: 0 });
    expect((await balances('2026-12-05')).bar).toMatchObject({ till: 200_000, collected: 0, month_sales: 450_000 });
    expect((await balances('2026-12-05')).cash).toMatchObject({ till: 1_000_000, collected: 0 });
  });

  it('collects bar cash, never more than the bar till holds, and leaves Game Club cash alone', async () => {
    await expect(collect('2026-12-05', { bar: 200_001 })).rejects.toMatchObject(tillShort);
    barCollection = newId();
    expect(await collect('2026-12-05', { bar: 200_000 }, barCollection)).toBe(true);
    const day = await balances('2026-12-12');
    expect(day.bar).toMatchObject({ till: 100_000, collected: 200_000 });
    expect(day.cash).toMatchObject({ till: 1_000_000, collected: 0 });
  });

  it('pays a bar expense in cash from collected bar money, never more than it holds', async () => {
    await expect(barExpense('2026-12-06', 200_001, { fromCollected: true })).rejects.toMatchObject(collectedShort);
    await expect(barExpense('2026-12-06', 10, { fromCollected: true, method: 'terminal' })).rejects.toMatchObject({ code: '23514' });
    await barExpense('2026-12-06', 150_000, { fromCollected: true });
    const day = await balances('2026-12-12');
    expect(day.bar).toMatchObject({ till: 100_000, collected: 50_000 });
    expect(day.cash).toMatchObject({ till: 1_000_000, collected: 0 });
  });

  it('moves collected bar money into the reserve as a bar deposit', async () => {
    await expect(toReserve('2026-12-12', 'bar', 50_001)).rejects.toMatchObject({ code: 'P0001' });
    await toReserve('2026-12-12', 'bar', 50_000);
    expect((await balances('2026-12-12')).bar).toMatchObject({ till: 100_000, collected: 0 });
    const reserve = await db.query<{ source: string; payment_method: string | null; from_collected: boolean }>(
      `select source, payment_method, from_collected from owner_reserve_entries where club_id = $1`, [club],
    );
    expect(reserve.rows).toEqual([{ source: 'bar', payment_method: null, from_collected: true }]);
  });

  it('keeps the bar till and collected bar money adding up to bar money left', async () => {
    // Sales 550 000 - purchases 250 000 - the expense 150 000 - the deposit 50 000 = 100 000.
    const left = await db.query<{ left: string }>(
      `select (select balance from method_daily_balances($1, 'bar', '2026-12-12', 'till') where day <= '2026-12-12' order by day desc limit 1)
        + coalesce((select balance from method_daily_balances($1, 'bar', '2026-12-12', 'collected') where day <= '2026-12-12' order by day desc limit 1), 0) as left`,
      [club],
    );
    expect(Number(left.rows[0].left)).toBe(100_000);
  });

  it('lists the bar\'s moves on the bar line', async () => {
    const moves = await signedIn(() => db.query<{ m: Array<{ kind: string; method: string; amount: number }> }>(
      `select get_collected_money_moves($1, '2026-12-01', '2026-12-31') as m`, [club],
    ));
    expect(moves.rows[0].m.map((move) => [move.kind, move.method, Number(move.amount)])).toEqual([
      ['collect', 'bar', 200_000],
      ['expense', 'bar', -150_000],
      ['reserve', 'bar', -50_000],
    ]);
  });

  it('refuses giving back a bar collection whose money was spent', async () => {
    await expect(signedIn(() => db.query('select delete_money_collection($1, $2)', [club, barCollection])))
      .rejects.toMatchObject(collectedShort);
  });

  it('refuses an ordinary bar expense above what the bar till holds (255), and a collection a later day already spent', async () => {
    const { till } = (await balances('2026-12-13')).bar;
    expect(Number(till)).toBeGreaterThan(0);
    await expect(barExpense('2026-12-13', Number(till) + 1)).rejects.toMatchObject(tillShort);
    await barExpense('2026-12-13', Number(till));
    expect((await balances('2026-12-13')).bar).toMatchObject({ till: 0 });
    await expect(collect('2026-12-12', { bar: 1 })).rejects.toMatchObject(tillShort);
  });

  it('refuses an unknown line', async () => {
    await expect(collect('2026-12-05', { usd: 1 })).rejects.toMatchObject({ code: '23514' });
    await expect(toReserve('2026-12-12', 'usd', 1)).rejects.toMatchObject({ code: '23514' });
  });
});

describe('fractional bar till and bar deposits from Owner Profit (201)', () => {
  const clubB = '10000000-0000-0000-0000-000000000202';
  const chips = '40000000-0000-0000-0000-000000000202';
  const deposit = (id: string, amount: number, date: string) => signedIn(() => db.query<{ saved: boolean }>(
    `select deposit_bar_profit_to_reserve($1, $2, '2026-12-01', $3, 'bar profit', $4::date) as saved`, [clubB, id, amount, date],
  )).then((result) => result.rows[0].saved);
  const balancesB = (date: string) => signedIn(() => db.query<{ b: Record<string, Record<string, number>> }>(
    'select get_collection_balances($1, $2) as b', [clubB, date],
  )).then((result) => result.rows[0].b);
  const entriesB = () => db.query<{ id: string; amount: string; from_collected: boolean; source: string; payment_method: string | null }>(
    `select id, amount, from_collected, source, payment_method from owner_reserve_entries where club_id = $1 order by from_collected, amount`, [clubB],
  ).then((result) => result.rows.map((row) => ({ ...row, amount: Number(row.amount) })));

  beforeAll(async () => {
    // Stock bought at a fractional cost: 30 x 3 333.35 = 100 000.5, so the bar till holds 99 999.5 on the 5th
    // and 50 000.5 more on the 6th.
    await db.exec(`
      insert into public.clubs (id, name) values ('${clubB}', 'Club B');
      insert into public.club_memberships (club_id, user_id, role) values ('${clubB}','${owner}','owner');
      insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${chips}','${clubB}','Chips',10000,3333.35,5);
      insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${clubB}','2026-12-03','${chips}',30,3333.35);
      insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit) values
        ('${clubB}','2026-12-05','${chips}',30,0,10,20,10000,3333.35,200000,66667,133333),
        ('${clubB}','2026-12-06','${chips}',10,0,5,5,10000,3333.35,50000,16666.75,33333.25);
    `);
  });

  it('offers the bar till in whole sums, and collecting all it offers is accepted', async () => {
    expect((await balancesB('2026-12-05')).bar).toMatchObject({ till: 99_999, collected: 0 });
    const collected = await signedIn(() => db.query<{ saved: boolean }>(
      'select collect_money($1, $2, $3, $4::jsonb, null) as saved', [clubB, newId(), '2026-12-05', JSON.stringify({ bar: 99_999 })],
    ));
    expect(collected.rows[0].saved).toBe(true);
    expect((await balancesB('2026-12-05')).bar).toMatchObject({ till: 0, collected: 99_999 });
  });

  it('takes a bar deposit from the till first and the rest from collected bar money, once', async () => {
    const id = newId();
    // The till gives 50 000 on the 6th; the other 20 000 comes from the 99 999 collected.
    expect(await deposit(id, 70_000, '2026-12-06')).toBe(true);
    expect(await entriesB()).toEqual([
      { id, amount: 50_000, from_collected: false, source: 'bar', payment_method: null },
      { id: expect.any(String), amount: 20_000, from_collected: true, source: 'bar', payment_method: null },
    ]);
    expect((await balancesB('2026-12-06')).bar).toMatchObject({ till: 0, collected: 79_999 });
    // A retry is stored once; the same id for another amount is refused.
    expect(await deposit(id, 70_000, '2026-12-06')).toBe(false);
    await expect(deposit(id, 60_000, '2026-12-06')).rejects.toMatchObject({ message: expect.stringMatching(/already been used/i) });
    expect(await entriesB()).toHaveLength(2);
  });

  it('takes from collected bar money alone, under the request id itself, when the till holds nothing whole', async () => {
    const id = newId();
    // The till holds 0.5 on the 6th: all 79 999 comes from collected bar money.
    expect(await deposit(id, 79_999, '2026-12-06')).toBe(true);
    expect((await entriesB()).find((row) => row.id === id)).toEqual({ id, amount: 79_999, from_collected: true, source: 'bar', payment_method: null });
    expect((await balancesB('2026-12-06')).bar).toMatchObject({ till: 0, collected: 0 });
  });

  it('refuses more than the bar\'s month bucket allows before anything is stored', async () => {
    await expect(deposit(newId(), 10_000_000, '2026-12-06')).rejects.toMatchObject({ code: '23514' });
    expect(await entriesB()).toHaveLength(3);
  });
});
