import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 220 on the full replayed schema: recording or deleting a stock
 * purchase needs the Stock Purchase feature in the database, through every
 * signature (QA 12 Dec 2026), and a non-member is refused by all of them.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const buyer = '00000000-0000-0000-0000-000000000002';
/** An admin whose Team access leaves Stock Purchase out. */
const counter = '00000000-0000-0000-0000-000000000003';
/** Signed in, but not a member of the club. */
const stranger = '00000000-0000-0000-0000-000000000004';
const club = '10000000-0000-0000-0000-000000000220';
const cola = '40000000-0000-0000-0000-000000000220';
let db: PGlite;
let nextId = 1;
const newId = () => `22000000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;
const day = '2026-10-06';

async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

/** The 120 signature (request id), which calls the 203 overload. */
const buy = (user: string, id = newId()) => as(user, () => db.query<{ id: string }>(
  `select record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4,
     p_quantity => 2, p_cost_price => 1000, p_payment_method => 'cash', p_comment => null) as id`,
  [id, club, day, cola],
)).then((result) => result.rows[0].id);
/** The 203 overload itself. */
const buyFrom203 = (user: string) => as(user, () => db.query(
  `select record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4,
     p_quantity => 2, p_cost_price => 1000, p_sale_price => null, p_payment_method => 'cash', p_comment => null,
     p_paid_from_collected => false)`,
  [newId(), club, day, cola],
));
/** The 034 signature, without a request id. */
const buyWithoutId = (user: string) => as(user, () => db.query<{ id: string }>(
  `select record_stock_purchase(p_club_id => $1, p_date => $2, p_product_id => $3,
     p_quantity => 2, p_cost_price => 1000, p_sale_price => null, p_payment_method => 'cash', p_comment => null) as id`,
  [club, day, cola],
)).then((result) => result.rows[0].id);
const remove = (user: string, purchase: string) => as(user, () => db.query(
  'select delete_stock_purchase($1, $2)', [club, purchase],
));
const purchaseCount = () => db.query<{ n: number }>(
  'select count(*)::int as n from stock_purchases where club_id = $1', [club],
).then((result) => result.rows[0].n);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${buyer}','b@x.test'), ('${counter}','c@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null),
      ('${club}','${buyer}','admin',array['stock_purchase']),
      ('${club}','${counter}','admin',array['closing_stock','daily_cash']);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${cola}','${club}','Cola',10000,1000,0);
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('stock purchases need the Stock Purchase feature (220)', () => {
  it('lets the owner and an admin granted Stock Purchase record through every signature', async () => {
    await buy(owner);
    await buy(buyer);
    await buyFrom203(buyer);
    await buyWithoutId(buyer);
    expect(await purchaseCount()).toBe(4);
  });

  it('refuses an admin without the feature through every signature, storing nothing', async () => {
    const before = await purchaseCount();
    await expect(buy(counter)).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/Stock purchase access/) });
    await expect(buyFrom203(counter)).rejects.toMatchObject({ code: '42501' });
    await expect(buyWithoutId(counter)).rejects.toMatchObject({ code: '42501' });
    expect(await purchaseCount()).toBe(before);
  });

  it('refuses a non-member, including through the 034 signature its role check let through', async () => {
    const before = await purchaseCount();
    await expect(buy(stranger)).rejects.toMatchObject({ code: '42501' });
    await expect(buyWithoutId(stranger)).rejects.toMatchObject({ code: '42501' });
    expect(await purchaseCount()).toBe(before);
  });

  it('lets only the owner and the granted admin delete a purchase, keeping stock in step', async () => {
    const purchase = await buy(buyer);
    const stock = async () => Number((await db.query<{ s: string }>('select current_stock as s from products where id = $1', [cola])).rows[0].s);
    const before = await stock();
    await expect(remove(counter, purchase)).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/Stock purchase access/) });
    await expect(remove(stranger, purchase)).rejects.toMatchObject({ code: '42501' });
    expect(await stock()).toBe(before);
    await remove(buyer, purchase);
    expect(await stock()).toBe(before - 2);
    await remove(owner, await buy(owner));
  });

  it('keeps a retried request id answering the first purchase', async () => {
    const id = newId();
    expect(await buy(buyer, id)).toBe(id);
    const before = await purchaseCount();
    expect(await buy(buyer, id)).toBe(id);
    expect(await purchaseCount()).toBe(before);
  });
});
