import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 274 on the full replayed schema: a count of the open day goes with
 * what the product sold that day, in one save, so units sold before the count and
 * entered with it come off the stock once.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const viewer = '00000000-0000-0000-0000-000000000003';
const stranger = '00000000-0000-0000-0000-000000000004';
const club = '10000000-0000-0000-0000-000000000275';
const otherClub = '10000000-0000-0000-0000-000000000276';
const uuid = (n: number) => `40000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const lays = uuid(1);
const coffee = uuid(2);
const sugar = uuid(3);
const foreign = uuid(4);
const cola = uuid(5);
const promotion = uuid(80);
const izzat = uuid(90);

let db: PGlite;
let day: string[]; // day[0] is the open business day, day[1] yesterday, ...

async function as<T>(user: string | null, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${user ?? ''}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
type Refusal = { code?: string; hint?: string; message?: string };
const caught = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error as Refusal);

type Amount = number | string | null;
interface Count { counted: Amount; expected: Amount; sold: Amount; shown?: Amount; product?: string | null; date?: string | null; user?: string | null; note?: string | null; clubId?: string }
/** `shown` is the saved sold number on screen: none, unless a test says so. */
const count = ({ counted, expected, sold, shown = 0, product = lays, date = day[0], user = admin, note = null, clubId = club }: Count) => as(user, async () => (
  await db.query<{ n: number }>('select record_stock_count_with_sales($1,$2,$3,$4,$5,$6,$7,$8) as n', [clubId, date, product, counted, expected, sold, shown, note])
).rows[0].n);
const save = (item: Record<string, unknown>, { date = day[0], user = owner } = {}) => as(user, () => db.query(
  'select save_closing_stock_counts($1,$2,$3::jsonb)', [club, date, JSON.stringify([{ giveaway_quantity: 0, adjustment_quantity: 0, ...item }])],
));
const row = async (product = lays, date = day[0]) => (await db.query<Record<string, number | string | null>>(
  `select previous_stock::float8 as previous, adjustment_quantity::float8 as adjustment, adjustment_reason as reason,
     sold_quantity::float8 as sold, giveaway_quantity::float8 as free, closing_stock::float8 as closing,
     bar_income::float8 as income, bar_cost::float8 as cost, bar_profit::float8 as profit
   from daily_stock_counts where club_id = $1 and product_id = $2 and date = $3`, [club, product, date],
)).rows[0];
const stock = async (product = lays) => Number((await db.query<{ s: string }>('select current_stock as s from products where id = $1', [product])).rows[0].s);
/** Everything a save could leave behind: the rows, the live stock and the audit log a notice is made from. */
const everything = async () => (await db.query(`select
  (select jsonb_agg(to_jsonb(c) order by c.id) from daily_stock_counts c) as counts,
  (select jsonb_agg(to_jsonb(p) order by p.id) from products p) as products,
  (select count(*)::int from entry_audit_logs) as audits`)).rows[0];
/** A refused or empty count leaves the database as it was. */
async function leavesAsIs<T>(work: () => Promise<T>): Promise<T> {
  const before = await everything();
  const result = await work();
  expect(await everything()).toEqual(before);
  return result;
}
const setMode = (mode: 'sold' | 'closing') => db.query('update clubs set stock_entry_mode = $1 where id = $2', [mode, club]);
const changed = { code: '23514', hint: 'stock_changed_since_count' };

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    grant select, insert on public.products to authenticated;
    grant select on public.daily_stock_counts to authenticated;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${viewer}','v@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Arena'), ('${otherClub}', 'Other');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${admin}','admin'), ('${club}','${viewer}','viewer'), ('${otherClub}','${stranger}','owner');
    insert into public.salary_employees (id, club_id, name, joined_on, created_by) values ('${izzat}','${club}','Izzat','2025-01-01','${owner}');
    insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by) values ('${club}','${izzat}','2025-01-01','daily',100,0,true,'${owner}');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, tracks_inventory) values
      ('${lays}','${club}','LAYS 140',25000,20500,12,true), ('${cola}','${club}','Cola',12000,8000,12,true),
      ('${coffee}','${club}','Coffee',10000,0,0,false), ('${foreign}','${otherClub}','LAYS 140',25000,20500,12,true);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, is_ingredient, unit) values ('${sugar}','${club}','Sugar',0,10,1000,true,'g');
  `);
  day = (await db.query<{ d: string }>(
    `select to_char(club_business_date($1) - n, 'YYYY-MM-DD') as d from generate_series(0, 3) as n order by n`, [club],
  )).rows.map(({ d }) => d);
  await db.query(
    `insert into promotions (id, club_id, name, product_id, min_spend, free_quantity, starts_on) values ($1,$2,'Free pack',$3,50000,1,$4)`,
    [promotion, club, lays, day[3]],
  );
}, 120_000);

beforeEach(async () => {
  await db.exec(`
    truncate daily_recipe_usage, product_recipe_items, daily_stock_counts, stock_purchases, stock_shortage_charge_lines, stock_shortage_charges, salary_entries cascade;
    update products set current_stock = case when id = '${coffee}' then 0 when id = '${sugar}' then 1000 when id = '${foreign}' then 12 else 0 end;
    insert into stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) values
      ('${club}','${day[2]}','${lays}',12,20500,'cash'), ('${club}','${day[2]}','${cola}',12,8000,'cash');
  `);
  await setMode('sold');
  // Yesterday closed with 12 of each.
  for (const product_id of [lays, cola]) await save({ product_id, closing_stock: 12, sold_quantity: 0 }, { date: day[1] });
});

afterAll(async () => { await db?.close(); });

describe('record_stock_count_with_sales (274)', () => {
  it.each(['sold', 'closing'] as const)('takes sales not entered yet off once: 12 in the app, 5 sold, 7 counted (%s entry)', async (mode) => {
    await setMode(mode);
    expect(await count({ counted: 7, expected: 12, sold: 5 })).toBeGreaterThan(0);
    expect(await row()).toEqual({ previous: 12, adjustment: 0, reason: null, sold: 5, free: 0, closing: 7, income: 125_000, cost: 102_500, profit: 22_500 });
    expect(await stock()).toBe(7);
    // The evening's sheet adds 3 more sold: 8 that day, 4 left, and nothing missing.
    await save({ product_id: lays, closing_stock: 4, sold_quantity: 8 }, { user: admin });
    expect(await row()).toMatchObject({ sold: 8, adjustment: 0, closing: 4 });
    expect(await stock()).toBe(4);
  });

  it('records what the same sale entered on Closing Stock does, and touches no other product', async () => {
    await count({ counted: 7, expected: 12, sold: 5 });
    await save({ product_id: cola, closing_stock: 7, sold_quantity: 5 }, { user: admin });
    expect(await row()).toEqual({ ...await row(cola), income: 5 * 25_000, cost: 5 * 20_500, profit: 5 * 4_500 });
    expect(await stock()).toBe(await stock(cola));
    const others = (await db.query('select distinct product_id from daily_stock_counts where date = $1', [day[0]])).rows;
    expect(others).toHaveLength(2);
  });

  it.each(['sold', 'closing'] as const)('tells a real shortage and extra units from the sales (%s entry)', async (mode) => {
    await setMode(mode);
    await count({ counted: 6, expected: 12, sold: 5, note: ' one gone ' });
    expect(await row()).toEqual({ previous: 12, adjustment: -1, reason: 'shortage: one gone', sold: 5, free: 0, closing: 6, income: 125_000, cost: 123_000, profit: 2_000 });
    expect(await stock()).toBe(6);
    // 1 more sold since and 7 on the shelf: 2 more than the 5 that should be left.
    await count({ counted: 7, expected: 6, sold: 6, shown: 5, user: owner });
    expect(await row()).toMatchObject({ adjustment: 1, reason: 'correction', sold: 6, closing: 7, cost: 123_000 });
    expect(await stock()).toBe(7);
  });

  it('leaves one line in the audit log, with the real closing stock, so a notice tells the right number', async () => {
    await save({ product_id: lays, closing_stock: 9, sold_quantity: 3 });
    const audits = async () => (await db.query<{ old_row: Record<string, unknown>; new_row: Record<string, unknown> }>(
      `select old_row, new_row from entry_audit_logs where table_name = 'daily_stock_counts' order by id`,
    )).rows;
    const before = (await audits()).length;
    await count({ counted: 8, expected: 9, sold: 5, shown: 3 });
    const written = (await audits()).slice(before);
    expect(written).toHaveLength(1);
    expect(written[0].old_row).toMatchObject({ closing_stock: 9, sold_quantity: 3, adjustment_quantity: 0 });
    expect(written[0].new_row).toMatchObject({ closing_stock: 8, sold_quantity: 5, adjustment_quantity: 1 });
  });

  it('saves more sold than the app had, with the correction that makes it add up', async () => {
    await count({ counted: 2, expected: 12, sold: 15 });
    expect(await row()).toMatchObject({ adjustment: 5, reason: 'correction', sold: 15, closing: 2, income: 375_000, cost: 307_500 });
    await count({ counted: 0, expected: 2, sold: 20, shown: 15 });
    expect(await row()).toMatchObject({ adjustment: 8, sold: 20, closing: 0 });
    expect(await stock()).toBe(0);
  });

  it('is the count of 269 when nothing new was sold', async () => {
    expect(await leavesAsIs(() => count({ counted: 12, expected: 12, sold: 0 }))).toBe(0);
    await count({ counted: 11, expected: 12, sold: 0 });
    expect(await row()).toMatchObject({ adjustment: -1, sold: 0, closing: 11 });
    await save({ product_id: lays, closing_stock: 8, sold_quantity: 3, adjustment_quantity: -1, adjustment_reason: 'shortage' });
    expect(await leavesAsIs(() => count({ counted: 8, expected: 8, sold: 3, shown: 3 }))).toBe(0);
    await count({ counted: 8, expected: 8, sold: 3, shown: 3, note: 'torn' });
    expect(await row()).toMatchObject({ adjustment: -1, reason: 'shortage: torn', sold: 3, closing: 8 });
  });

  it('keeps what is recorded when the sales explain the count, for an admin too', async () => {
    await count({ counted: 10, expected: 12, sold: 0, note: 'seen' });
    await count({ counted: 7, expected: 10, sold: 3, note: 'seen' });
    expect(await row()).toMatchObject({ adjustment: -2, reason: 'shortage: seen', sold: 3, closing: 7 });
    // An admin adds to it, and cannot take from it.
    await count({ counted: 5, expected: 7, sold: 4, shown: 3, note: 'seen' });
    expect(await row()).toMatchObject({ adjustment: -3, sold: 4, closing: 5 });
    expect(await leavesAsIs(() => caught(count({ counted: 5, expected: 5, sold: 5, shown: 4 })))).toMatchObject({ code: '42501', message: expect.stringContaining('Only a club owner') });
    await count({ counted: 5, expected: 5, sold: 7, shown: 4, user: owner });
    expect(await row()).toMatchObject({ adjustment: 0, reason: null, sold: 7, closing: 5 });
  });

  it('keeps the giveaway and its promotion', async () => {
    await save({ product_id: lays, closing_stock: 9, sold_quantity: 2, giveaway_quantity: 1, promotion_id: promotion });
    await count({ counted: 5, expected: 9, sold: 5, shown: 2 });
    expect(await row()).toMatchObject({ free: 1, sold: 5, adjustment: -1, closing: 5, income: 125_000, cost: 7 * 20_500 });
    expect((await db.query('select promotion_id from daily_stock_counts where product_id = $1 and date = $2', [lays, day[0]])).rows).toEqual([{ promotion_id: promotion }]);
  });

  it('sees the day\'s purchase', async () => {
    await db.query(`insert into stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) values ($1,$2,$3,10,20500,'cash')`, [club, day[0], lays]);
    expect(await leavesAsIs(() => caught(count({ counted: 7, expected: 12, sold: 5 })))).toMatchObject(changed);
    await count({ counted: 17, expected: 22, sold: 5 });
    expect(await row()).toMatchObject({ adjustment: 0, sold: 5, closing: 17 });
  });

  it('refuses sales or stock that are no longer what the screen showed, and changes nothing', async () => {
    await save({ product_id: lays, closing_stock: 9, sold_quantity: 3 });
    // The screen still shows nothing sold and 12: the same 3 would come off again.
    for (const counted of [0, 7, 9, 12]) {
      expect(await leavesAsIs(() => caught(count({ counted, expected: 12, sold: 5 })))).toMatchObject(changed);
      expect(await leavesAsIs(() => caught(count({ counted, expected: 9, sold: 5 })))).toMatchObject(changed);
      expect(await leavesAsIs(() => caught(count({ counted, expected: 12, sold: 5, shown: 3 })))).toMatchObject(changed);
      expect(await leavesAsIs(() => caught(count({ counted, expected: 10, sold: 4, shown: 4 })))).toMatchObject(changed);
    }
    // Stock that moved by as much as was sold is told apart by the sold number alone.
    await save({ product_id: lays, closing_stock: 12, sold_quantity: 3, adjustment_quantity: 3, adjustment_reason: 'correction' });
    expect(await leavesAsIs(() => caught(count({ counted: 12, expected: 12, sold: 0 })))).toMatchObject(changed);
  });

  it('refuses fewer sold than saved, and takes whole, non-negative numbers only', async () => {
    await save({ product_id: lays, closing_stock: 9, sold_quantity: 3 });
    const now = { counted: 9, expected: 9, sold: 3, shown: 3 };
    for (const user of [owner, admin]) expect(await leavesAsIs(() => caught(count({ ...now, sold: 2, user })))).toMatchObject({ code: '22023' });
    for (const field of ['counted', 'expected', 'sold', 'shown'] as const) {
      for (const wrong of [-1, 7.5, null]) expect(await leavesAsIs(() => caught(count({ ...now, [field]: wrong })))).toMatchObject({ code: '22023' });
      for (const wrong of ['NaN', 'Infinity']) expect(await leavesAsIs(() => caught(count({ ...now, [field]: wrong })))).toMatchObject({ code: expect.stringMatching(/^2[23]/) });
    }
    expect(await caught(count({ ...now, product: null }))).toMatchObject({ code: '22023' });
  });

  it('is for the open day only', async () => {
    const tomorrow = (await db.query<{ d: string }>(`select ($1::date + 1)::text as d`, [day[0]])).rows[0].d;
    for (const date of [day[1], tomorrow, null]) {
      for (const user of [owner, admin]) expect(await leavesAsIs(() => caught(count({ counted: 7, expected: 12, sold: 5, date, user })))).toMatchObject({ code: '22023' });
    }
  });

  it('refuses a viewer, another club, a signed-out caller and a product of another club', async () => {
    await save({ product_id: lays, closing_stock: 9, sold_quantity: 3 });
    for (const user of [viewer, stranger, null]) {
      // Not even told that the product was sold.
      for (const shown of [0, 3]) expect(await leavesAsIs(() => caught(count({ counted: 7, expected: 9, sold: 5, shown, user })))).toMatchObject({ code: '42501' });
    }
    for (const sold of [0, 5]) expect(await leavesAsIs(() => caught(count({ counted: 7, expected: 12, sold, product: foreign })))).toMatchObject({ code: '23503' });
    await db.exec('set role anon');
    try {
      expect(await caught(db.query('select record_stock_count_with_sales($1,$2,$3,7,12,5,0)', [club, day[0], lays]))).toMatchObject({ code: '42501' });
    } finally { await db.exec('reset role'); }
  });

  it('refuses a row with an expired or free-text adjustment, an ingredient\'s sales and a made-to-order product, whole', async () => {
    for (const adjustment of [{ adjustment_quantity: -1, adjustment_reason: 'expired' }, { adjustment_quantity: -1, adjustment_reason: 'broken' }]) {
      await save({ product_id: lays, closing_stock: 11, sold_quantity: 0, ...adjustment });
      for (const counted of [6, 5, 9]) expect(await leavesAsIs(() => caught(count({ counted, expected: 11, sold: 5, user: owner })))).toMatchObject({ code: '23514', hint: 'count_has_write_off' });
    }
    for (const counted of [995, 900]) expect(await leavesAsIs(() => caught(count({ counted, expected: 1000, sold: 5, product: sugar })))).toMatchObject({ code: '23514', hint: 'ingredient_not_sold' });
    expect(await leavesAsIs(() => caught(count({ counted: 0, expected: 0, sold: 5, product: coffee })))).toMatchObject({ code: '23514' });
  });

  it('never lowers a shortage below what was charged to staff', async () => {
    await count({ counted: 9, expected: 12, sold: 0 });
    await as(owner, () => db.query('select * from charge_stock_shortage($1,$2,$3,$4::jsonb,$5::jsonb,$6)', [
      club, uuid(500), 'sale', JSON.stringify([{ date: day[0], product_id: lays, units: 3 }]), JSON.stringify([{ employee_id: izzat, amount: 75_000 }]), 'x',
    ]));
    expect(await leavesAsIs(() => caught(count({ counted: 8, expected: 9, sold: 2, user: owner })))).toMatchObject({ code: '23514', hint: 'shortage_charged' });
    await count({ counted: 7, expected: 9, sold: 2, user: owner });
    expect(await row()).toMatchObject({ adjustment: -3, sold: 2, closing: 7 });
  });
});
