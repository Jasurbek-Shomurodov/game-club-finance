import type { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 268 on the full replayed schema: the shortage of 2 Lay's 140 g at
 * Algoritm on 1 January 2027 becomes a correction of +2, so 11 are in stock.
 */

const MIGRATION = '268_algoritm_lays_140_recount.sql';
const club = '8390a015-5f28-4f78-a5a2-302dd61852a7';
const product = 'b752ec85-3f31-4ffe-bd62-cc75e9ba7e55';
const other = '40000000-0000-0000-0000-000000000268';
const owner = '5afdf2ee-0000-0000-0000-000000000268';
const opened: PGlite[] = [];

async function seeded(): Promise<PGlite> {
  const db = await fullSchemaDatabase((name) => name < MIGRATION);
  opened.push(db);
  const count = (productId: string, date: string, adjustment: number) => `
    insert into public.daily_stock_counts (club_id, product_id, date, previous_stock, added_today, adjustment_quantity,
      adjustment_reason, sold_quantity, closing_stock, sale_price, cost_price, writeoff_cost, bar_income, bar_cost, bar_profit)
    values ('${club}', '${productId}', '${date}', 9, 0, ${adjustment}, ${adjustment ? "'shortage'" : 'null'}, 0, ${9 + adjustment},
      25000, 20500, ${-adjustment * 20500}, 0, ${-adjustment * 20500}, ${adjustment * 20500});`;
  await db.exec(`
    insert into auth.users (id) values ('${owner}');
    insert into public.clubs (id, name) values ('${club}', 'Pixel Gaming (Algoritm)') on conflict (id) do nothing;
    insert into public.club_memberships (club_id, user_id, role) values ('${club}', '${owner}', 'owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${product}', '${club}', 'LAYS 140', 25000, 20500, 9), ('${other}', '${club}', 'LAYS 70', 15000, 20500, 9);
    ${count(product, '2026-12-31', 0)} ${count(product, '2027-01-01', -2)} ${count(other, '2027-01-01', -2)}
  `);
  return db;
}

const run = (db: PGlite) => db.exec(readMigration(MIGRATION));
const counts = async (db: PGlite) => (await db.query<Record<string, unknown>>(`
  select product_id, date::text, previous_stock::float prev, adjustment_quantity::float adj, adjustment_reason reason,
    sold_quantity::float sold, closing_stock::float closing, writeoff_cost::float loss, bar_cost::float cost, bar_profit::float profit
  from public.daily_stock_counts order by product_id, date`)).rows;
const stock = async (db: PGlite) => (await db.query<{ id: string; stock: number }>(
  'select id, current_stock::float as stock from public.products order by id')).rows;
const audits = async (db: PGlite) => (await db.query<Record<string, unknown>>(
  `select changed_by, notice_pending from public.entry_audit_logs where table_name = 'daily_stock_counts' order by id`)).rows;

afterEach(async () => { await Promise.all(opened.splice(0).map((db) => db.close())); });

describe('Lay\'s 140 g recount at Algoritm (268)', () => {
  it('turns the shortage into +2, leaves the rest alone, and does nothing when run again', async () => {
    const db = await seeded();
    const before = await counts(db);
    expect((await stock(db)).find(({ id }) => id === product)?.stock).toBe(7);

    await run(db);
    const after = await counts(db);
    expect(after).toEqual(before.map((row) => (row.product_id === product && row.date === '2027-01-01'
      ? { ...row, adj: 2, reason: 'correction: пересчитали, в наличии 11 шт', closing: 11, loss: 0, cost: 0, profit: 0 }
      : row)));
    expect(await stock(db)).toEqual([{ id: other, stock: 7 }, { id: product, stock: 11 }]);
    expect(await audits(db)).toEqual([{ changed_by: owner, notice_pending: false }]);

    await run(db);
    expect(await counts(db)).toEqual(after);
    expect(await audits(db)).toHaveLength(1);
  }, 180_000);

  it('stops, changing nothing, when sales were saved meanwhile', async () => {
    const db = await seeded();
    await db.exec(`update public.daily_stock_counts set sold_quantity = 1, closing_stock = 6, bar_income = 25000,
      bar_cost = 61500, bar_profit = -36500 where product_id = '${product}' and date = '2027-01-01'`);
    const before = await counts(db);
    await expect(run(db)).rejects.toThrow('has changed since it was checked');
    expect(await counts(db)).toEqual(before);
  }, 180_000);

  it('does nothing on an empty database', async () => {
    const db = await fullSchemaDatabase((name) => name < MIGRATION);
    opened.push(db);
    await run(db);
    expect(await counts(db)).toEqual([]);
  }, 180_000);
});
