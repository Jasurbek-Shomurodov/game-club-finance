import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 266 on the full replayed schema: the 14 Square bar purchases of
 * 29 December 2026 become paid in cash, all or none, with no balance moved, and
 * the change is kept in the audit log without a Telegram notice.
 */

const MIGRATION = '266_square_purchases_29_dec_cash.sql';
const club = '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305';
const otherClub = '10000000-0000-0000-0000-000000000266';
const product = '40000000-0000-0000-0000-000000000001';
const otherProduct = '40000000-0000-0000-0000-000000000002';
/** Terminal purchases that stay as they are: same day, another day, another club. */
const sameDay = '50000000-0000-0000-0000-000000000001';
const anotherDay = '50000000-0000-0000-0000-000000000002';
const anotherClub = '50000000-0000-0000-0000-000000000003';

/** id, quantity, cost price (as text: every digit counts). */
const purchases: [string, number, string][] = [
  ['916c159f-611c-40b3-8022-ea39ce5d7ba3', 24, '9000'],
  ['2f85793f-7b3b-4087-a43a-e031e077696d', 15, '6000'],
  ['4a0274b7-4635-4bd0-b4e8-5838915195dc', 10, '11043.060361399463'],
  ['7e6bb93d-3a98-49bb-ae52-e3db88c99ecf', 3, '28000'],
  ['48d3125e-35a2-472e-a345-e56438c15423', 5, '12907.692307692309'],
  ['2a818826-ed96-467f-8fe9-ee90a8d38e21', 6, '20500'],
  ['9b07080f-3be5-4129-8d8b-e84692e101be', 48, '6500'],
  ['e071995d-cf3e-4890-b43e-8968a4684f08', 11, '7100'],
  ['f1f5f483-4008-4b18-9670-88524a99d2e1', 24, '10000'],
  ['164276dd-2508-4c06-b167-b02a3505b981', 24, '10047.306451612903'],
  ['3a32d75d-4eda-462f-9de3-e224813a6143', 24, '13625'],
  ['c2f4fbb8-4954-44e6-af73-ee56bf859468', 24, '22392.48'],
  ['77fa6925-d8b8-4d0c-b4d8-f0bcfa6e672a', 1, '6624.541542319752'],
  ['92744576-9aa1-4784-9e6c-f5dc6f1e78e0', 100, '1800'],
];
const ids = purchases.map(([id]) => id).sort();

type Row = Record<string, unknown> & { id: string };
const opened: PGlite[] = [];

/** A fresh database before the migration, with the purchases as production has them and the controls. */
async function seeded(): Promise<PGlite> {
  const db = await fullSchemaDatabase((name) => name < MIGRATION);
  opened.push(db);
  const buy = (id: string, clubId: string, productId: string, date: string, quantity: number, cost: string) => `
    insert into public.stock_purchases (id, club_id, product_id, date, quantity, cost_price, payment_method, comment)
    values ('${id}', '${clubId}', '${productId}', '${date}', ${quantity}, ${cost}, 'terminal', 'Поставка');`;
  await db.exec(`
    insert into public.clubs (id, name) values ('${club}', 'Square'), ('${otherClub}', 'Algoritm') on conflict (id) do nothing;
    insert into public.products (id, club_id, name, sale_price, cost_price) values
      ('${product}', '${club}', 'Test cola', 10000, 5000), ('${otherProduct}', '${otherClub}', 'Test cola', 10000, 5000);
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income) values ('${club}', '2026-12-29', 402000, 2077000);
    ${purchases.map(([id, quantity, cost]) => buy(id, club, product, '2026-12-29', quantity, cost)).join('')}
    ${buy(sameDay, club, product, '2026-12-29', 24, '9000')}
    ${buy(anotherDay, club, product, '2026-12-28', 24, '9000')}
    ${buy(anotherClub, otherClub, otherProduct, '2026-12-29', 24, '9000')}
  `);
  return db;
}

const run = (db: PGlite) => db.exec(readMigration(MIGRATION));
const rowsOf = async (db: PGlite, table: string) =>
  (await db.query<{ row: Row }>(`select to_jsonb(t) as row from public.${table} t order by t.id::text`)).rows.map(({ row }) => row);
/** Every day's balance of the bar till, collected bar money, Terminal and cash. */
const balances = async (db: PGlite) => (await db.query(`
  select m.method, m.holder, d.day::text, d.balance::text
  from (values ('bar', 'till'), ('bar', 'collected'), ('terminal', 'till'), ('terminal', 'collected'), ('cash', 'till')) as m(method, holder),
    public.method_daily_balances('${club}', m.method, '2026-12-01', m.holder) d
  order by 1, 2, 3`)).rows;
const audits = async (db: PGlite) => (await db.query<{ id: number; row_id: string; table_name: string; action: string; notice_pending: boolean; old_row: Row; new_row: Row }>(
  'select * from public.entry_audit_logs order by id')).rows;

afterEach(async () => { await Promise.all(opened.splice(1).map((db) => db.close())); });
afterAll(async () => { await Promise.all(opened.map((db) => db.close())); });

describe('Square purchases of 29 December paid in cash (266)', () => {
  let db: PGlite;
  let before: { purchases: Row[]; products: Row[]; balances: unknown[]; audits: Awaited<ReturnType<typeof audits>> };

  beforeAll(async () => {
    db = await seeded();
    before = { purchases: await rowsOf(db, 'stock_purchases'), products: await rowsOf(db, 'products'), balances: await balances(db), audits: await audits(db) };
    await run(db);
  }, 180_000);

  it('switches the 14 purchases, 2 610 248 in all, and changes nothing else on them or on any other row', async () => {
    expect(Math.round(purchases.reduce((sum, [, quantity, cost]) => sum + quantity * Number(cost), 0))).toBe(2_610_248);
    expect(ids).toHaveLength(14);
    expect(await rowsOf(db, 'stock_purchases')).toEqual(before.purchases.map((row) => (
      ids.includes(row.id) ? { ...row, payment_method: 'cash' } : row)));
    expect(await rowsOf(db, 'products')).toEqual(before.products);
  });

  it('moves no balance', async () => {
    expect(before.balances.length).toBeGreaterThan(0);
    expect(await balances(db)).toEqual(before.balances);
  });

  it('keeps an audit row of each change, none of them to be announced, and leaves older notices pending', async () => {
    const after = await audits(db);
    expect(after.slice(0, before.audits.length)).toEqual(before.audits);
    const written = after.slice(before.audits.length);
    expect(written.map(({ row_id }) => row_id).sort()).toEqual(ids);
    for (const row of written) {
      expect(row).toMatchObject({
        table_name: 'stock_purchases', action: 'update', notice_pending: false,
        old_row: { payment_method: 'terminal' }, new_row: { payment_method: 'cash' },
      });
    }
  });

  it('does nothing when it runs again', async () => {
    const first = { purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) };
    await run(db);
    expect({ purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) }).toEqual(first);
  });
});

describe('266 stops, changing nothing', () => {
  it.each([
    ['is missing', `delete from public.stock_purchases where id = '${ids[0]}'`],
    ['has another quantity', `update public.stock_purchases set quantity = quantity + 1 where id = '${ids[0]}'`],
    ['has another cost', `update public.stock_purchases set cost_price = cost_price + 1 where id = '${ids[0]}'`],
    ['has another date', `update public.stock_purchases set date = '2026-12-28' where id = '${ids[0]}'`],
    ['is already cash', `update public.stock_purchases set payment_method = 'cash' where id = '${ids[0]}'`],
  ])('when a purchase %s', async (_case, change) => {
    const db = await seeded();
    await db.exec(change);
    const before = { purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) };
    await expect(run(db)).rejects.toThrow('Expected 14 Square purchases to correct, found 13.');
    expect({ purchases: await rowsOf(db, 'stock_purchases'), audits: await audits(db) }).toEqual(before);
  });
});

it('266 does nothing on an empty database', async () => {
  const db = await fullSchemaDatabase((name) => name < MIGRATION);
  try {
    await run(db);
    expect(await rowsOf(db, 'stock_purchases')).toEqual([]);
  } finally { await db.close(); }
});
