import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 224 on the full replayed schema (QA 12 Dec 2026, reviewed 13 Dec):
 * a purchase keeps the product's cost and stock from just before it was
 * averaged in (`cost_before`, `stock_before`), and deleting the product's
 * latest purchase gives that cost back, whether the day's count was saved
 * before or after it and however many units have been sold. Otherwise (an
 * older row, a later purchase on top, or a cost the owner set in the catalog
 * since) 220's value subtraction runs, and a result of 0 or less keeps the
 * current cost. A delete that does not give back its own snapshot marks the
 * product (`purchase_deleted_at`), and no purchase recorded before the mark is
 * restored from its snapshot again. The 220 feature check holds.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const counter = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000226';
const product = (n: number) => `40000000-0000-0000-0000-0000000002${String(n).padStart(2, '0')}`;
let db: PGlite;
let today = '';
let nextId = 1;
const newId = () => `22400000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

/** Records `quantity` units bought today at `cost` (each product starts with 10 held at 1 000). */
const buy = (productId: string, cost = 2000, quantity = 10) => as(owner, () => db.query<{ id: string }>(
  `select record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4,
     p_quantity => $5, p_cost_price => $6, p_payment_method => 'cash', p_comment => null) as id`,
  [newId(), club, today, productId, quantity, cost],
)).then((result) => result.rows[0].id);
const count = (productId: string, item: Record<string, unknown>) => as(owner, () => db.query(
  'select save_closing_stock_counts($1, $2, $3::jsonb)', [club, today, JSON.stringify([{ product_id: productId, ...item }])],
));
const remove = (user: string, purchase: string) => as(user, () => db.query('select delete_stock_purchase($1, $2)', [club, purchase]));
const catalog = async (productId: string) => (await db.query<{ stock: number; cost: number }>(
  'select current_stock::float8 as stock, cost_price::float8 as cost from products where id = $1', [productId],
)).rows[0];
const deletedAt = async (productId: string) => (await db.query<{ at: string | null }>(
  'select purchase_deleted_at::text as at from products where id = $1', [productId],
)).rows[0].at;
const snapshot = async (purchase: string) => (await db.query<{ cost: number | null; stock: number | null }>(
  'select cost_before::float8 as cost, stock_before::float8 as stock from stock_purchases where id = $1', [purchase],
)).rows[0];

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${counter}','c@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null), ('${club}','${counter}','admin',array['closing_stock']);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15].map((n) => `('${product(n)}','${club}','Item ${n}',5000,1000,10)`).join(',')},
      ('${product(10)}','${club}','Item 10',5000,1000,0), ('${product(99)}','${club}','Sold before',5000,1000,0);
    -- Bar sales every purchase below is paid from: the bar till is never overspent (255).
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ('${club}','2026-12-01','${product(99)}',2000,0,0,2000,5000,1000,10000000,2000000,8000000);
  `);
  today = (await db.query<{ d: string }>(`select to_char(club_business_date($1), 'YYYY-MM-DD') as d`, [club])).rows[0].d;
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('recording a purchase keeps the cost and stock before it (224)', () => {
  it('fills cost_before and stock_before from the product just before averaging', async () => {
    const purchase = await buy(product(1));
    expect(await snapshot(purchase)).toEqual({ cost: 1000, stock: 10 });
    expect(await catalog(product(1))).toEqual({ stock: 20, cost: 1500 });
    await remove(owner, purchase);
  });
});

describe('deleting the latest purchase gives back the cost before it (224)', () => {
  it('purchase recorded after the day\'s count (120\'s open-day flow)', async () => {
    await count(product(2), { closing_stock: 5, sold_quantity: 5 });
    expect(await catalog(product(2))).toEqual({ stock: 5, cost: 1000 });
    const purchase = await buy(product(2));
    expect((await catalog(product(2))).cost).toBeCloseTo((5 * 1000 + 10 * 2000) / 15, 6);
    await remove(owner, purchase);
    expect(await catalog(product(2))).toEqual({ stock: 5, cost: 1000 });
  });

  it('purchase recorded before the count, 5 sold (220 gave 500)', async () => {
    const purchase = await buy(product(3));
    await count(product(3), { closing_stock: 15, sold_quantity: 5 });
    await remove(owner, purchase);
    expect(await catalog(product(3))).toEqual({ stock: 5, cost: 1000 });
  });

  it('every unit sold (220 gave 0)', async () => {
    const purchase = await buy(product(4));
    await count(product(4), { closing_stock: 10, sold_quantity: 10 });
    await remove(owner, purchase);
    expect(await catalog(product(4))).toEqual({ stock: 0, cost: 1000 });
  });

  it('stock going to zero: a purchase on an empty product', async () => {
    const purchase = await buy(product(10));
    expect(await snapshot(purchase)).toEqual({ cost: 1000, stock: 0 });
    expect(await catalog(product(10))).toEqual({ stock: 10, cost: 2000 });
    await remove(owner, purchase);
    expect(await catalog(product(10))).toEqual({ stock: 0, cost: 1000 });
  });
});

describe('the delete mark only stops snapshots taken before it (224)', () => {
  it('deleting the newest purchase, then the one before it: both give back their snapshot, 5 sold', async () => {
    const first = await buy(product(14));
    const second = await buy(product(14), 3000);
    await count(product(14), { closing_stock: 25, sold_quantity: 5 });
    await remove(owner, second);
    expect(await catalog(product(14))).toEqual({ stock: 15, cost: 1500 });
    // A rule 1 delete leaves no mark: the first purchase's snapshot still holds.
    expect(await deletedAt(product(14))).toBeNull();
    await remove(owner, first);
    // Rule 2 would give (15 x 1 500 - 10 x 2 000) / 5 = 500.
    expect(await catalog(product(14))).toEqual({ stock: 5, cost: 1000 });
  });

  it('a purchase recorded after a marked delete gives back its own snapshot, 10 sold', async () => {
    const first = await buy(product(15));
    await buy(product(15), 3000);
    await remove(owner, first);
    // Rule 2: (30 x 2 000 - 10 x 2 000) / 20 = 2 000.
    expect(await catalog(product(15))).toEqual({ stock: 20, cost: 2000 });
    // PGlite's clock ticks in milliseconds: a purchase in the same tick as the
    // mark ties with it and, conservatively, takes rule 2.
    await db.exec('select pg_sleep(0.01)');
    const third = await buy(product(15), 4000);
    expect(await snapshot(third)).toEqual({ cost: 2000, stock: 20 });
    await count(product(15), { closing_stock: 20, sold_quantity: 10 });
    await remove(owner, third);
    // Rule 2 would give (20 x 2 666.67 - 10 x 4 000) / 10 = 1 333.33.
    const after = await catalog(product(15));
    expect(after.stock).toBe(10);
    expect(after.cost).toBeCloseTo(2000, 6);
  });
});

describe('deleting an older purchase uses the value subtraction, never 0 (224)', () => {
  it('a later purchase on top: both deletes give a sensible positive cost, the stale snapshot is not restored', async () => {
    const first = await buy(product(5));
    const second = await buy(product(5), 4000);
    // (20 x 1 500 + 10 x 4 000) / 30 = 2 333.33.
    expect((await catalog(product(5))).cost).toBeCloseTo(70000 / 30, 6);
    await remove(owner, first);
    // Rule 2: (30 x 2 333.33 - 10 x 2 000) / 20 = 2 500 (10 at 1 000 and 10 at 4 000).
    const afterFirst = await catalog(product(5));
    expect(afterFirst.stock).toBe(20);
    expect(afterFirst.cost).toBeCloseTo(2500, 6);
    // The second purchase keeps its snapshot (1 500 with the first in it), but
    // 2 500 is not the 2 333.33 it produced, so its delete takes rule 2 too:
    // (20 x 2 500 - 10 x 4 000) / 10 = 1 000, the original stock, not 1 500.
    expect(await snapshot(second)).toEqual({ cost: 1500, stock: 20 });
    await remove(owner, second);
    const afterSecond = await catalog(product(5));
    expect(afterSecond.stock).toBe(10);
    expect(afterSecond.cost).toBeCloseTo(1000, 6);
  });

  it('an earlier purchase deleted with the cost unchanged: the later snapshot is still not restored', async () => {
    const first = await buy(product(13));
    const second = await buy(product(13), 3000);
    // (20 x 1 500 + 10 x 3 000) / 30 = 2 000.
    expect(await catalog(product(13))).toEqual({ stock: 30, cost: 2000 });
    expect(await deletedAt(product(13))).toBeNull();
    await remove(owner, first);
    // Rule 2: (30 x 2 000 - 10 x 2 000) / 20 = 2 000, still the average the
    // second produced, so only the delete mark keeps its snapshot (1 500) out.
    expect(await catalog(product(13))).toEqual({ stock: 20, cost: 2000 });
    expect(await deletedAt(product(13))).not.toBeNull();
    expect(await snapshot(second)).toEqual({ cost: 1500, stock: 20 });
    await remove(owner, second);
    // (20 x 2 000 - 10 x 3 000) / 10 = 1 000, the original stock, not 1 500.
    expect(await catalog(product(13))).toEqual({ stock: 10, cost: 1000 });
  });

  it('a delete writes no "edited purchase" row for the other purchases', async () => {
    const auditRows = async () => (await db.query<{ action: string; row_id: string }>(
      `select action, row_id from entry_audit_logs where club_id = $1 and table_name = 'stock_purchases'
         and (old_row ->> 'product_id') = $2 order by id`, [club, product(12)],
    )).rows;
    const first = await buy(product(12));
    const second = await buy(product(12), 4000);
    const before = (await auditRows()).length;
    await remove(owner, first);
    const written = (await auditRows()).slice(before);
    expect(written).toEqual([{ action: 'delete', row_id: first }]);
    expect(written.some((row) => row.action === 'update')).toBe(false);
    expect(await snapshot(second)).toEqual({ cost: 1500, stock: 20 });
  });

  it('an old row without cost_before keeps the cost where 220 wrote 0', async () => {
    const purchase = await buy(product(6));
    await db.exec(`update public.stock_purchases set cost_before = null, stock_before = null where id = '${purchase}'`);
    await count(product(6), { closing_stock: 12, sold_quantity: 8 });
    // 220: (12 x 1 500 - 10 x 2 000) / 2 is below 0, written as 0.
    await remove(owner, purchase);
    expect(await catalog(product(6))).toEqual({ stock: 2, cost: 1500 });
  });

  it('an old row without cost_before keeps the cost when no stock is left', async () => {
    const purchase = await buy(product(7));
    await db.exec(`update public.stock_purchases set cost_before = null, stock_before = null where id = '${purchase}'`);
    await count(product(7), { closing_stock: 10, sold_quantity: 10 });
    await remove(owner, purchase);
    expect(await catalog(product(7))).toEqual({ stock: 0, cost: 1500 });
  });

  it('an old row without cost_before and nothing sold still works the cost back exactly', async () => {
    const purchase = await buy(product(8));
    await db.exec(`update public.stock_purchases set cost_before = null, stock_before = null where id = '${purchase}'`);
    await remove(owner, purchase);
    expect(await catalog(product(8))).toEqual({ stock: 10, cost: 1000 });
  });
});

describe('a cost set in the catalog after the purchase is not thrown away (224)', () => {
  it('the owner sets 1 800 after buying: the delete subtracts by value instead of restoring 1 000', async () => {
    const purchase = await buy(product(11));
    expect(await catalog(product(11))).toEqual({ stock: 20, cost: 1500 });
    await db.exec(`update public.products set cost_price = 1800 where id = '${product(11)}'`);
    await remove(owner, purchase);
    // (20 x 1 800 - 10 x 2 000) / 10: the edit carries into the 10 left.
    const after = await catalog(product(11));
    expect(after).toEqual({ stock: 10, cost: 1600 });
    expect(after.cost).not.toBe(1000);
  });
});

describe('access (220)', () => {
  it('still refuses a member without Stock Purchase', async () => {
    const purchase = await buy(product(9));
    await expect(remove(counter, purchase)).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/Stock purchase access/) });
    expect(await catalog(product(9))).toEqual({ stock: 20, cost: 1500 });
  });
});
