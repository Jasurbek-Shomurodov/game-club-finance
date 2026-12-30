import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 260 on the full replayed schema: the 14 Algoritm bar purchases of
 * 28 and 29 December 2026 become paid from collected bar money, all or none,
 * and the change is kept in the audit log without a Telegram notice.
 */

const MIGRATION = '260_algoritm_purchases_from_collected.sql';
const club = '8390a015-5f28-4f78-a5a2-302dd61852a7';
const otherClub = '10000000-0000-0000-0000-000000000260';
const product = '40000000-0000-0000-0000-000000000001';
const otherProduct = '40000000-0000-0000-0000-000000000002';
/** Same club, day, quantity and cost as a corrected one: only its id differs. */
const control = '50000000-0000-0000-0000-000000000001';
const otherControl = '50000000-0000-0000-0000-000000000002';
const kofe = 'aed52257-12c5-4ad4-9b9c-361a2cbd0746';
const COLLECTED = 4_020_275;

/** id, date, quantity, cost price (as text: every digit counts), payment method. */
const purchases: [string, string, number, string, string][] = [
  ['0f475425-5bc5-4e72-8277-7b2f65db5c61', '2026-12-28', 35, '5000', 'cash'],
  ['ecaba18c-41a5-47a9-a49c-c18e6e1b14de', '2026-12-28', 24, '5833', 'cash'],
  ['64d1edaf-bc37-4182-90d0-f6b762a7219e', '2026-12-28', 24, '5833.977204228036', 'cash'],
  ['73778070-52b4-4a9c-a11e-8c1a57a262e5', '2026-12-28', 24, '5833.826890907379', 'cash'],
  ['8843326a-f4cb-41c7-858a-10afbe735333', '2026-12-28', 36, '2500', 'cash'],
  ['fb30a95b-7fca-487a-a045-99adf0759840', '2026-12-28', 48, '3125', 'cash'],
  ['a31252a7-c39d-45b0-aa98-472785b9f825', '2026-12-28', 12, '9333', 'cash'],
  ['418fda7b-ae83-45ed-989b-65af6a04fcb0', '2026-12-28', 24, '10000', 'cash'],
  ['86ce5fbe-2167-4815-b6c7-e08280decc5e', '2026-12-28', 24, '13541', 'cash'],
  ['41afe49d-4434-44ea-9baa-847d629c1400', '2026-12-28', 12, '10209.080831000449', 'cash'],
  ['9946c723-1c8b-411f-8ff3-89061b0535cd', '2026-12-28', 12, '10000', 'cash'],
  ['a1be6d48-54da-4cc9-aeae-bf0b33a74330', '2026-12-28', 96, '3125', 'cash'],
  [kofe, '2026-12-29', 10, '1890', 'terminal'],
  ['3ea27492-1880-44af-9166-a49940d902f0', '2026-12-29', 20, '6670.599395317736', 'cash'],
];
const ids = purchases.map(([id]) => id).sort();
const total = purchases.reduce((sum, [, , quantity, cost]) => sum + quantity * Number(cost), 0);

type Row = Record<string, unknown> & { id: string };
const opened: PGlite[] = [];

/** A fresh database before 260, with the purchases as production has them, both controls and collected bar money. */
async function seeded(): Promise<PGlite> {
  const db = await fullSchemaDatabase((name) => name < MIGRATION);
  opened.push(db);
  const buy = (id: string, clubId: string, productId: string, date: string, quantity: number, cost: string, method: string) => `
    insert into public.stock_purchases (id, club_id, product_id, date, quantity, cost_price, payment_method, comment)
    values ('${id}', '${clubId}', '${productId}', '${date}', ${quantity}, ${cost}, '${method}', 'Поставка');`;
  await db.exec(`
    insert into public.clubs (id, name) values ('${club}', 'Algoritm'), ('${otherClub}', 'Square');
    insert into public.products (id, club_id, name, sale_price, cost_price) values
      ('${product}', '${club}', 'Cola', 10000, 5000), ('${otherProduct}', '${otherClub}', 'Cola', 10000, 5000);
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ('${club}', '2026-12-27', '${product}', 510, 0, 0, 510, 10000, 0, 5100000, 0, 5100000);
    insert into public.money_collections (club_id, request_id, date, payment_method, amount)
      values ('${club}', gen_random_uuid(), '2026-12-27', 'bar', ${COLLECTED});
    ${purchases.map(([id, ...rest]) => buy(id, club, product, ...rest)).join('')}
    ${buy(control, club, product, '2026-12-28', 35, '5000', 'cash')}
    ${buy(otherControl, otherClub, otherProduct, '2026-12-28', 35, '5000', 'cash')}
  `);
  return db;
}

const run = (db: PGlite) => db.exec(readMigration(MIGRATION));
const rowsOf = async (db: PGlite, table: string) =>
  (await db.query<{ row: Row }>(`select to_jsonb(t) as row from public.${table} t order by t.id::text`)).rows.map(({ row }) => row);
const balance = async (db: PGlite, holder: 'till' | 'collected') => Number((await db.query<{ balance: string }>(
  `select balance::text from public.method_daily_balances($1, 'bar', '2026-12-28', $2) order by day desc limit 1`, [club, holder])).rows[0].balance);
const audits = async (db: PGlite) => (await db.query<{ id: number; row_id: string; table_name: string; action: string; notice_pending: boolean; old_row: Row; new_row: Row }>(
  'select * from public.entry_audit_logs order by id')).rows;
const guardEnabled = async (db: PGlite) => (await db.query<{ tgenabled: string }>(
  `select tgenabled from pg_trigger where tgrelid = 'public.stock_purchases'::regclass and tgname = 'stock_purchases_collected_guard'`)).rows[0].tgenabled;

afterEach(async () => { await Promise.all(opened.splice(1).map((db) => db.close())); });
afterAll(async () => { await Promise.all(opened.map((db) => db.close())); });

describe('Algoritm purchases of 28 and 29 December paid from collected bar money (260)', () => {
  let db: PGlite;
  let before: { purchases: Row[]; products: Row[]; counts: Row[]; till: number; collected: number; audits: Awaited<ReturnType<typeof audits>> };

  beforeAll(async () => {
    db = await seeded();
    before = {
      purchases: await rowsOf(db, 'stock_purchases'), products: await rowsOf(db, 'products'), counts: await rowsOf(db, 'daily_stock_counts'),
      till: await balance(db, 'till'), collected: await balance(db, 'collected'), audits: await audits(db),
    };
    await run(db);
  }, 180_000);

  it('switches the 14 purchases and changes nothing else on them or on any other row', async () => {
    expect(purchases).toHaveLength(14);
    expect(await rowsOf(db, 'stock_purchases')).toEqual(before.purchases.map((row) => (
      ids.includes(row.id) ? { ...row, paid_from_collected: true, payment_method: 'cash' } : row)));
    expect(before.purchases.find(({ id }) => id === kofe)).toMatchObject({ payment_method: 'terminal', paid_from_collected: false });
    expect(await rowsOf(db, 'products')).toEqual(before.products);
    expect(await rowsOf(db, 'daily_stock_counts')).toEqual(before.counts);
  });

  it('moves 2 206 820 from collected bar money to the till and leaves their sum alone', async () => {
    expect(Math.round(total)).toBe(2_206_820);
    expect(before.till).toBeLessThan(0);
    expect(before.collected).toBe(COLLECTED);
    const till = await balance(db, 'till');
    const collected = await balance(db, 'collected');
    expect(till - before.till).toBeCloseTo(total, 4);
    expect(before.collected - collected).toBeCloseTo(total, 4);
    expect(collected).toBeCloseTo(1_813_454.74, 2);
    expect(till + collected).toBeCloseTo(before.till + before.collected, 6);
  });

  it('keeps an audit row of each change, none of them to be announced', async () => {
    const written = (await audits(db)).slice(before.audits.length);
    expect(written.map(({ row_id }) => row_id).sort()).toEqual(ids);
    for (const row of written) {
      expect(row).toMatchObject({
        table_name: 'stock_purchases', action: 'update', notice_pending: false,
        old_row: { paid_from_collected: false }, new_row: { paid_from_collected: true, payment_method: 'cash' },
      });
    }
  });

  it('leaves every older notice pending, and the sender gets only those', async () => {
    expect((await audits(db)).slice(0, before.audits.length)).toEqual(before.audits);
    const pending = before.audits.filter(({ notice_pending }) => notice_pending);
    // The same purchases' own creations are among them, and the control's.
    expect(pending.map(({ row_id }) => row_id)).toEqual(expect.arrayContaining([...ids, control, otherControl]));
    const claimed = [];
    for (const id of [club, otherClub]) {
      claimed.push(...(await db.query<{ id: number }>('select id from public.claim_activity_notices($1, 200)', [id])).rows);
    }
    expect(claimed.map(({ id }) => id).sort((a, b) => a - b)).toEqual(pending.map(({ id }) => id));
  });

  it('has the guard on again: switching a purchase is still refused', async () => {
    expect(await guardEnabled(db)).toBe('O');
    await expect(db.exec(`update public.stock_purchases set paid_from_collected = false where id = '${kofe}'`))
      .rejects.toThrow('Where a purchase was paid from cannot be changed.');
    await expect(db.exec(`update public.stock_purchases set paid_from_collected = true where id = '${control}'`))
      .rejects.toThrow('Where a purchase was paid from cannot be changed.');
  });

  it('does nothing when it runs again', async () => {
    const first = { purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) };
    await run(db);
    expect({ purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) }).toEqual(first);
    expect(await guardEnabled(db)).toBe('O');
  });
});

describe('260 stops, changing nothing', () => {
  async function expectRefused(db: PGlite, message: string) {
    const before = { purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) };
    await expect(run(db)).rejects.toThrow(message);
    expect({ purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) }).toEqual(before);
    expect(await guardEnabled(db)).toBe('O');
  }

  it.each([
    ['is missing', `delete from public.stock_purchases where id = '${ids[0]}'`],
    ['has another quantity', `update public.stock_purchases set quantity = quantity + 1 where id = '${ids[0]}'`],
    ['has another cost', `update public.stock_purchases set cost_price = cost_price + 1 where id = '${ids[0]}'`],
    ['has another date', `update public.stock_purchases set date = '2026-12-27' where id = '${ids[0]}'`],
    ['has another payment method', `update public.stock_purchases set payment_method = 'cash' where id = '${kofe}'`],
  ])('when a purchase %s', async (_case, change) => {
    const db = await seeded();
    await db.exec(change);
    await expectRefused(db, 'Expected 14 Algoritm purchases to correct, found 13.');
  });

  it('when collected bar money does not cover them', async () => {
    const db = await seeded();
    await db.exec(`update public.money_collections set amount = 2206820 where club_id = '${club}'`);
    await expectRefused(db, 'would leave collected bar money below zero');
  });

  it('when only a later day is left below zero', async () => {
    const db = await seeded();
    // Enough on the 28th and 29th, already spent on the 30th.
    await db.exec(`
      insert into public.stock_purchases (club_id, product_id, date, quantity, cost_price, payment_method, paid_from_collected)
      values ('${club}', '${product}', '2026-12-30', 1, 2000000, 'cash', true);`);
    await expectRefused(db, 'would leave collected bar money below zero');
  });
});

it('260 does nothing on an empty database', async () => {
  const db = await fullSchemaDatabase((name) => name < MIGRATION);
  try {
    await run(db);
    expect(await rowsOf(db, 'stock_purchases')).toEqual([]);
    expect(await audits(db)).toEqual([]);
    expect(await guardEnabled(db)).toBe('O');
  } finally { await db.close(); }
});
