import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 203 on the full replayed schema: a stock purchase can be paid from
 * collected bar money, which then holds less while the bar till holds the same.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const collector = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000203';
const cola = '40000000-0000-0000-0000-000000000203';
const chips = '40000000-0000-0000-0000-000000000204';
let db: PGlite;
let nextId = 1;
const newId = () => `20300000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

/** Runs as a signed-in user: the RPCs and triggers read auth.uid() from the request claim. */
async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${collector}','c@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null),
      ('${club}','${admin}','admin',array['stock_purchase']),
      ('${club}','${collector}','admin',array['stock_purchase','collection']);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${cola}','${club}','Cola',10000,5000,0),
      ('${chips}','${club}','Chips',8000,4000,0);
    -- Bar sales: 2 000 on the 2nd and 450 000 on the 5th (Cola's counts; Chips has none, so it can be bought on any day).
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit) values
      ('${club}','2026-12-02','${cola}',46,0,45,1,2000,1000,2000,1000,1000),
      ('${club}','2026-12-05','${cola}',45,0,0,45,10000,5000,450000,225000,225000);
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const balances = (date: string) => as(owner, () => db.query<{ b: Record<string, Record<string, number>> }>(
  'select get_collection_balances($1, $2) as b', [club, date],
)).then((result) => result.rows[0].b.bar);
let barCollection = '';
const collect = (date: string, bar: number) => {
  barCollection = newId();
  return as(owner, () => db.query(
    'select collect_money($1, $2, $3, $4::jsonb, null)', [club, barCollection, date, JSON.stringify({ bar })],
  ));
};
const buy = (
  user: string,
  { date = '2026-12-06', quantity = 10, cost = 20_000, method = 'cash', fromCollected, id = newId() }:
    { date?: string; quantity?: number; cost?: number; method?: string; fromCollected?: boolean; id?: string } = {},
) => as(user, () => db.query<{ id: string }>(
  fromCollected === undefined
    ? `select record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4,
         p_quantity => $5, p_cost_price => $6, p_payment_method => $7, p_comment => ' delivery ') as id`
    : `select record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4,
         p_quantity => $5, p_cost_price => $6, p_sale_price => null, p_payment_method => $7, p_comment => ' delivery ',
         p_paid_from_collected => $8) as id`,
  fromCollected === undefined ? [id, club, date, chips, quantity, cost, method] : [id, club, date, chips, quantity, cost, method, fromCollected],
)).then((result) => result.rows[0].id);
const fromCollectedRows = () => db.query<{ n: number }>(
  'select count(*)::int as n from stock_purchases where club_id = $1 and paid_from_collected', [club],
).then((result) => result.rows[0].n);
const collectedShort = { message: expect.stringMatching(/insufficient collected money/i), code: 'P0001' };

describe('stock purchases paid from collected bar money (203)', () => {
  let paid: string;

  it('stores every purchase as paid the usual way unless asked, through either signature', async () => {
    const old = await buy(owner, { date: '2026-12-02', quantity: 1, cost: 1000 });
    const explicit = await buy(owner, { date: '2026-12-02', quantity: 1, cost: 1000, fromCollected: false });
    const rows = await db.query<{ id: string; paid_from_collected: boolean }>(
      'select id, paid_from_collected from stock_purchases where id = any($1::uuid[]) order by id', [[old, explicit]],
    );
    expect(rows.rows.map((row) => row.paid_from_collected)).toEqual([false, false]);
    // Bar sales 452 000 less those two purchases.
    expect(await balances('2026-12-05')).toMatchObject({ till: 450_000, collected: 0 });
  });

  it('takes a purchase paid from collected out of collected bar money, not the bar till', async () => {
    await collect('2026-12-05', 300_000);
    expect(await balances('2026-12-06')).toMatchObject({ till: 150_000, collected: 300_000 });
    paid = newId();
    expect(await buy(owner, { fromCollected: true, id: paid })).toBe(paid);
    expect(await balances('2026-12-06')).toMatchObject({ till: 150_000, collected: 100_000 });
    // Live stock and the average cost move as for any purchase.
    const chipsRow = await db.query<{ current_stock: string }>('select current_stock from products where id = $1', [chips]);
    expect(Number(chipsRow.rows[0].current_stock)).toBe(12);
  });

  it('keeps the bar till and collected bar money adding up to bar money left', async () => {
    // Sales 452 000 - purchases 2 000 - 200 000 = 250 000.
    const left = await db.query<{ left: string }>(
      `select (select balance from method_daily_balances($1, 'bar', '2026-12-06', 'till') where day <= '2026-12-06' order by day desc limit 1)
        + (select balance from method_daily_balances($1, 'bar', '2026-12-06', 'collected') where day <= '2026-12-06' order by day desc limit 1) as left`,
      [club],
    );
    expect(Number(left.rows[0].left)).toBe(250_000);
  });

  it('returns the first result for a retry and refuses the request id for another source', async () => {
    expect(await buy(owner, { fromCollected: true, id: paid })).toBe(paid);
    await expect(buy(owner, { fromCollected: false, id: paid })).rejects.toMatchObject({ code: '23505' });
    await expect(buy(owner, { id: paid })).rejects.toMatchObject({ code: '23505' });
    expect(await fromCollectedRows()).toBe(1);
  });

  it('never pays more than collected bar money holds', async () => {
    await expect(buy(owner, { fromCollected: true, quantity: 1, cost: 100_001 })).rejects.toMatchObject(collectedShort);
    expect(await fromCollectedRows()).toBe(1);
    expect(await balances('2026-12-06')).toMatchObject({ till: 150_000, collected: 100_000 });
  });

  it('pays from collected bar money only in cash, and only for whoever collects or owns', async () => {
    await expect(buy(owner, { fromCollected: true, quantity: 1, cost: 1000, method: 'card' })).rejects.toMatchObject({ code: '23514' });
    await expect(buy(admin, { fromCollected: true, quantity: 1, cost: 1000 })).rejects.toMatchObject({ code: '42501' });
    // The same admin still records an ordinary purchase.
    await buy(admin, { quantity: 1, cost: 1000 });
    await buy(collector, { fromCollected: true, quantity: 1, cost: 1000 });
    expect(await fromCollectedRows()).toBe(2);
    // The admin's 1 000 is bought on 6 Dec, which has no stock count yet: it is off the till at once (255).
    expect(await balances('2026-12-06')).toMatchObject({ till: 149_000, collected: 99_000 });
  });

  it('never switches a saved purchase between the till and collected money', async () => {
    await expect(db.query('update stock_purchases set paid_from_collected = false where id = $1', [paid]))
      .rejects.toMatchObject({ code: '23514' });
  });

  it('lists the purchase as a bar expense of collected money, named by its product', async () => {
    const moves = await as(owner, () => db.query<{ m: Array<{ kind: string; id: string; method: string; amount: number; comment: string }> }>(
      `select get_collected_money_moves($1, '2026-12-01', '2026-12-31') as m`, [club],
    ));
    const purchase = moves.rows[0].m.find((move) => move.id === paid);
    expect(purchase).toMatchObject({ kind: 'expense', method: 'bar', comment: 'Chips · delivery' });
    expect(Number(purchase?.amount)).toBe(-200_000);
  });

  it('refuses giving back the bar collection whose money paid the purchase', async () => {
    await expect(as(owner, () => db.query('select delete_money_collection($1, $2)', [club, barCollection])))
      .rejects.toMatchObject(collectedShort);
  });

  it('gives the money back to collected bar money when the purchase is deleted', async () => {
    await as(owner, () => db.query('select delete_stock_purchase($1, $2)', [club, paid]));
    expect(await balances('2026-12-06')).toMatchObject({ till: 149_000, collected: 299_000 });
  });

  it('refuses an ordinary purchase above what the bar till holds (255), and takes one of all of it', async () => {
    await expect(buy(owner, { date: '2026-12-05', quantity: 1, cost: 149_001 }))
      .rejects.toMatchObject({ message: expect.stringMatching(/insufficient payment method balance/i), code: 'P0001', hint: 'INSUFFICIENT_BALANCE' });
    await buy(owner, { date: '2026-12-05', quantity: 1, cost: 149_000 });
    expect(await balances('2026-12-06')).toMatchObject({ till: 0, collected: 299_000 });
  });
});
