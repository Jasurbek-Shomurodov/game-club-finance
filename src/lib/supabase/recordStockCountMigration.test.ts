import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 269 on the full replayed schema: the screen sends how many units
 * were counted, the database works out whether units are missing or extra, and
 * nothing is saved unless the stock then reads exactly what was counted.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const viewer = '00000000-0000-0000-0000-000000000003';
const stranger = '00000000-0000-0000-0000-000000000004';
const club = '10000000-0000-0000-0000-000000000269';
const otherClub = '10000000-0000-0000-0000-000000000270';
const uuid = (n: number) => `40000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const lays = uuid(1);
const coffee = uuid(2);
const sugar = uuid(3);
const foreign = uuid(4);
const izzat = uuid(90);

let db: PGlite;
let day: string[]; // day[0] is the open business day, day[1] yesterday, ...

async function as<T>(user: string | null, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${user ?? ''}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
type Refusal = { code?: string; hint?: string; message?: string };
const caught = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error as Refusal);

interface Count { counted: number | string | null; expected: number | string | null; product?: string | null; date?: string | null; user?: string | null; note?: string | null; clubId?: string; sheet?: unknown }
const count = ({ counted, expected, product = lays, date = day[0], user = admin, note = null, clubId = club, sheet = null }: Count) => as(user, async () => (
  await db.query<{ n: number }>('select record_stock_count($1,$2,$3,$4,$5,$6,$7::jsonb) as n', [clubId, date, product, counted, expected, note, sheet && JSON.stringify(sheet)])
).rows[0].n);
const writeOff = (kind: string, quantity: number, { product = lays, date = day[0], user = owner } = {}) => as(user, () => db.query(
  'select record_stock_write_off($1,$2,$3,$4,$5,null)', [club, date, product, kind, quantity],
));
const save = (item: Record<string, unknown>, { date = day[0], user = owner } = {}) => as(user, () => db.query(
  'select save_closing_stock_counts($1,$2,$3::jsonb)', [club, date, JSON.stringify([{ giveaway_quantity: 0, adjustment_quantity: 0, ...item }])],
));
const row = async (product = lays, date = day[0]) => (await db.query<Record<string, number | string | null>>(
  `select previous_stock::float8 as previous, adjustment_quantity::float8 as adjustment, adjustment_reason as reason,
     sold_quantity::float8 as sold, closing_stock::float8 as closing, writeoff_cost::float8 as loss, bar_cost::float8 as cost, bar_profit::float8 as profit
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
      ('${lays}','${club}','LAYS 140',25000,20500,9,true), ('${coffee}','${club}','Coffee',10000,0,0,false), ('${foreign}','${otherClub}','LAYS 140',25000,20500,9,true);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, is_ingredient, unit) values ('${sugar}','${club}','Sugar',0,10,1000,true,'g');
  `);
  day = (await db.query<{ d: string }>(
    `select to_char(club_business_date($1) - n, 'YYYY-MM-DD') as d from generate_series(0, 5) as n order by n`, [club],
  )).rows.map(({ d }) => d);
}, 120_000);

beforeEach(async () => {
  await db.exec(`
    truncate daily_recipe_usage, product_recipe_items, daily_stock_counts, stock_purchases, stock_shortage_charge_lines, stock_shortage_charges, salary_entries cascade;
    update products set current_stock = case when id = '${coffee}' then 0 when id = '${sugar}' then 1000 when id = '${lays}' then 0 else 9 end;
    insert into stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) values ('${club}','${day[3]}','${lays}',9,20500,'cash');
  `);
  await setMode('sold');
  // Yesterday closed with 9, as Algoritm's Lay's did on 31 December.
  await save({ product_id: lays, closing_stock: 9, sold_quantity: 0 }, { date: day[1] });
});

afterAll(async () => { await db?.close(); });

describe('record_stock_count (269)', () => {
  it('turns 11 counted where 9 were expected into +2: the stock is 11, never 7', async () => {
    expect(await count({ counted: 11, expected: 9, note: ' box behind the fridge ' })).toBeGreaterThan(0);
    expect(await row()).toEqual({ previous: 9, adjustment: 2, reason: 'correction: box behind the fridge', sold: 0, closing: 11, loss: 0, cost: 0, profit: 0 });
    expect(await stock()).toBe(11);
  });

  it('turns fewer units into a shortage at cost, and 0 is a count', async () => {
    await count({ counted: 7, expected: 9 });
    expect(await row()).toEqual({ previous: 9, adjustment: -2, reason: 'shortage', sold: 0, closing: 7, loss: 41_000, cost: 41_000, profit: -41_000 });
    expect(await stock()).toBe(7);
    await count({ counted: 0, expected: 7 });
    expect(await row()).toMatchObject({ adjustment: -9, closing: 0 });
    expect(await stock()).toBe(0);
  });

  it('works out a product never counted before from live stock', async () => {
    await db.exec('truncate daily_stock_counts cascade');
    await count({ counted: 10, expected: 9 });
    expect(await row()).toMatchObject({ previous: 9, adjustment: 1, closing: 10 });
    expect(await stock()).toBe(10);
  });

  it('keeps the sales already saved that day', async () => {
    await save({ product_id: lays, closing_stock: 6, sold_quantity: 3 });
    await count({ counted: 5, expected: 6 });
    expect(await row()).toMatchObject({ sold: 3, adjustment: -1, closing: 5 });
  });

  it('writes nothing when the count matches and nothing is recorded, with or without a saved row', async () => {
    expect(await leavesAsIs(() => count({ counted: 9, expected: 9, note: 'all there' }))).toBe(0);
    expect(await row()).toBeUndefined();
    await save({ product_id: lays, closing_stock: 6, sold_quantity: 3 });
    expect(await leavesAsIs(() => count({ counted: 6, expected: 6 }))).toBe(0);
  });

  it('refuses a count made on an out of date screen and changes nothing', async () => {
    await save({ product_id: lays, closing_stock: 6, sold_quantity: 3 });
    const stale = { code: '23514', hint: 'stock_changed_since_count' };
    // 9 was on screen, 6 are left: more, fewer, equal, and fewer than could be taken off.
    for (const counted of [11, 7, 9, 0]) {
      expect(await leavesAsIs(() => caught(count({ counted, expected: 9 })))).toMatchObject(stale);
    }
    // The screen may also be behind a delivery.
    expect(await leavesAsIs(() => caught(count({ counted: 6, expected: 5 })))).toMatchObject(stale);
  });

  it('refuses a row that holds an expired or a free-text adjustment', async () => {
    const taken = { code: '23514', hint: 'count_has_write_off' };
    await writeOff('expired', 1);
    for (const user of [owner, admin]) {
      for (const counted of [7, 9, 11]) expect(await leavesAsIs(() => caught(count({ counted, expected: 9, user })))).toMatchObject(taken);
    }
    await save({ product_id: lays, closing_stock: 7, sold_quantity: 0, adjustment_quantity: -2, adjustment_reason: 'broken' });
    expect(await leavesAsIs(() => caught(count({ counted: 6, expected: 9, user: owner })))).toMatchObject(taken);
    await save({ product_id: lays, closing_stock: 11, sold_quantity: 0, adjustment_quantity: 2, adjustment_reason: 'found' });
    expect(await leavesAsIs(() => caught(count({ counted: 12, expected: 9, user: owner })))).toMatchObject(taken);
  });

  it('reads a count against the stock the app shows, though the sales used up what was found (the row is below 0 without it)', async () => {
    const sold10 = async () => {
      await db.query('delete from daily_stock_counts where product_id = $1 and date = $2', [lays, day[0]]);
      await count({ counted: 11, expected: 9 });
      await save({ product_id: lays, closing_stock: 1, sold_quantity: 10, adjustment_quantity: 2, adjustment_reason: 'correction' });
    };
    await sold10();
    expect(await leavesAsIs(() => count({ counted: 1, expected: 1 }))).toBe(0);
    await count({ counted: 2, expected: 1 });
    expect(await row()).toMatchObject({ adjustment: 3, reason: 'correction', sold: 10, closing: 2 });
    expect(await stock()).toBe(2);
    await sold10();
    await count({ counted: 0, expected: 1, user: owner });
    expect(await row()).toMatchObject({ adjustment: 1, reason: 'correction', sold: 10, closing: 0 });
    expect(await stock()).toBe(0);
  });

  it('adds the difference to what is recorded: +2, 8 shown and 7 counted leave +1', async () => {
    await count({ counted: 11, expected: 9 });
    await save({ product_id: lays, closing_stock: 8, sold_quantity: 3, adjustment_quantity: 2, adjustment_reason: 'correction' });
    await count({ counted: 7, expected: 8, user: owner });
    expect(await row()).toMatchObject({ adjustment: 1, reason: 'correction', sold: 3, closing: 7 });
    // One fewer again and nothing is left of the record; one fewer still is a shortage.
    await count({ counted: 6, expected: 7, user: owner });
    expect(await row()).toMatchObject({ adjustment: 0, reason: null, closing: 6 });
    await count({ counted: 5, expected: 6, user: owner });
    expect(await row()).toMatchObject({ adjustment: -1, reason: 'shortage', loss: 20_500, closing: 5 });
  });

  it('turns 2 missing into 2 extra when the owner counts 11, and refuses an admin', async () => {
    await count({ counted: 7, expected: 9 });
    const ownerOnly = { code: '42501', message: expect.stringContaining('Only a club owner') };
    for (const counted of [8, 9, 11]) expect(await leavesAsIs(() => caught(count({ counted, expected: 7 })))).toMatchObject(ownerOnly);
    await count({ counted: 6, expected: 7 });
    expect(await row()).toMatchObject({ adjustment: -3, closing: 6 });
    await count({ counted: 11, expected: 6, user: owner });
    expect(await row()).toMatchObject({ adjustment: 2, reason: 'correction', loss: 0, closing: 11 });
    expect(await stock()).toBe(11);
    for (const counted of [10, 9, 7]) expect(await leavesAsIs(() => caught(count({ counted, expected: 11 })))).toMatchObject(ownerOnly);
    await count({ counted: 12, expected: 11 });
    expect(await row()).toMatchObject({ adjustment: 3, closing: 12 });
  });

  it('refuses the stock without the record as the expected one: the record is part of what the app shows', async () => {
    await count({ counted: 11, expected: 9 });
    for (const user of [owner, admin]) {
      for (const counted of [9, 11, 12]) expect(await leavesAsIs(() => caught(count({ counted, expected: 9, user })))).toMatchObject({ hint: 'stock_changed_since_count' });
    }
    expect(await leavesAsIs(() => count({ counted: 11, expected: 11 }))).toBe(0);
  });

  it('sees a purchase entered since the count was saved', async () => {
    await count({ counted: 11, expected: 9 });
    await db.query(`insert into stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) values ($1,$2,$3,5,20500,'cash')`, [club, day[0], lays]);
    expect(await leavesAsIs(() => caught(count({ counted: 10, expected: 11, user: owner })))).toMatchObject({ hint: 'stock_changed_since_count' });
    await count({ counted: 17, expected: 16 });
    expect(await row()).toMatchObject({ adjustment: 3, closing: 17 });
  });

  it('refuses a viewer, another club, a signed-out caller and a product of another club', async () => {
    await writeOff('expired', 1);
    for (const user of [viewer, stranger, null]) {
      // Not even told that the row carries a write-off.
      for (const counted of [7, 9]) expect(await leavesAsIs(() => caught(count({ counted, expected: 9, user })))).toMatchObject({ code: '42501' });
    }
    expect(await caught(count({ counted: 7, expected: 9, product: foreign }))).toMatchObject({ code: '23503' });
    await db.exec('set role anon');
    try {
      expect(await caught(db.query('select record_stock_count($1,$2,$3,7,9)', [club, day[0], lays]))).toMatchObject({ code: '42501' });
    } finally { await db.exec('reset role'); }
  });

  it('takes whole, non-negative numbers only', async () => {
    for (const wrong of [-1, 7.5, null]) {
      expect(await caught(count({ counted: wrong, expected: 9 }))).toMatchObject({ code: '22023' });
      expect(await caught(count({ counted: 9, expected: wrong }))).toMatchObject({ code: '22023' });
    }
    for (const wrong of ['NaN', 'Infinity']) {
      expect(await leavesAsIs(() => caught(count({ counted: wrong, expected: 9 })))).toMatchObject({ code: expect.stringMatching(/^2[23]/) });
      expect(await leavesAsIs(() => caught(count({ counted: wrong, expected: wrong })))).toMatchObject({ code: expect.stringMatching(/^2[23]/) });
    }
    expect(await caught(count({ counted: 7, expected: 9, product: null }))).toMatchObject({ code: '22023' });
    expect(await caught(count({ counted: 7, expected: 9, date: null }))).toMatchObject({ code: '22008' });
    // A made-to-order product has no stock to count.
    expect(await caught(count({ counted: 1, expected: 0, product: coffee }))).toMatchObject({ code: '23514' });
  });

  it('never lowers a shortage below what was charged to staff', async () => {
    await count({ counted: 6, expected: 9 });
    await as(owner, () => db.query('select * from charge_stock_shortage($1,$2,$3,$4::jsonb,$5::jsonb,$6)', [
      club, uuid(500), 'sale', JSON.stringify([{ date: day[0], product_id: lays, units: 3 }]), JSON.stringify([{ employee_id: izzat, amount: 75_000 }]), 'x',
    ]));
    for (const counted of [7, 9, 11]) {
      expect(await leavesAsIs(() => caught(count({ counted, expected: 6, user: owner })))).toMatchObject({ code: '23514', hint: 'shortage_charged' });
    }
    await count({ counted: 5, expected: 6, user: owner });
    expect(await row()).toMatchObject({ adjustment: -4, closing: 5 });
  });

  it('keeps the count\'s adjustment when the day\'s sales are saved after it', async () => {
    await count({ counted: 11, expected: 9 });
    await save({ product_id: lays, closing_stock: 8, sold_quantity: 3, adjustment_quantity: 2, adjustment_reason: 'correction' }, { user: admin });
    expect(await row()).toMatchObject({ sold: 3, adjustment: 2, reason: 'correction', closing: 8 });
    expect(await stock()).toBe(8);
  });

  it('saves a past date for the owner only and moves the later days by the rules of a write-off', async () => {
    await save({ product_id: lays, closing_stock: 6, sold_quantity: 3 });
    expect(await caught(count({ counted: 11, expected: 9, date: day[1] }))).toMatchObject({ code: '42501', message: expect.stringContaining('current business day') });
    await count({ counted: 11, expected: 9, date: day[1], user: owner });
    expect(await row(lays, day[1])).toMatchObject({ adjustment: 2, closing: 11 });
    expect(await row()).toMatchObject({ previous: 11, sold: 3, closing: 8 });
    expect(await stock()).toBe(8);
    expect(await leavesAsIs(() => caught(count({ counted: 1, expected: 11, date: day[1], user: owner })))).toMatchObject({ hint: 'later_stock_below_zero' });
    const tomorrow = (await db.query<{ d: string }>(`select ($1::date + 1)::text as d`, [day[0]])).rows[0].d;
    expect(await caught(count({ counted: 11, expected: 9, date: tomorrow, user: owner }))).toMatchObject({ code: '22008' });
  });

  it.each(['sold', 'closing'] as const)('saves yesterday\'s count of a product first counted today, which its opening stock covered (%s entry)', async (entryMode) => {
    await db.exec('truncate daily_stock_counts, stock_purchases cascade');
    await db.query('update products set current_stock = 9 where id = $1', [lays]);
    await setMode(entryMode);
    await save({ product_id: lays, closing_stock: 6, sold_quantity: 3 });
    // No purchase tells of the 9, so yesterday shows 0: saved as it stands, today's sales would go below 0.
    const yesterday = { expected: 0, date: day[1], user: owner };
    expect(await leavesAsIs(() => caught(count({ ...yesterday, counted: 0 })))).toMatchObject({ code: '23514' });
    await count({ ...yesterday, counted: 9 });
    expect(await row(lays, day[1])).toMatchObject({ adjustment: 9, closing: 9 });
    expect(await row()).toMatchObject({ previous: 9, sold: 3, closing: 6 });
    expect(await stock()).toBe(6);
    // A wrong number on screen still never saves.
    for (const expected of [8, 10]) expect(await leavesAsIs(() => caught(count({ ...yesterday, counted: 12, expected })))).toMatchObject({ hint: 'stock_changed_since_count' });
  });

  it('changes only the note of what is recorded when the count matches, for an admin too', async () => {
    await count({ counted: 7, expected: 9, note: 'seen' });
    expect(await leavesAsIs(() => count({ counted: 7, expected: 7, note: ' seen ' }))).toBe(0);
    expect(await count({ counted: 7, expected: 7, note: 'two torn packs' })).toBeGreaterThan(0);
    expect(await row()).toMatchObject({ adjustment: -2, reason: 'shortage: two torn packs', closing: 7 });
    expect(await leavesAsIs(() => caught(count({ counted: 8, expected: 8, note: 'again' })))).toMatchObject({ hint: 'stock_changed_since_count' });
  });

  it('works the same in a club that counts its closing stock', async () => {
    await setMode('closing');
    await count({ counted: 11, expected: 9 });
    expect(await row()).toMatchObject({ adjustment: 2, closing: 11 });
    expect(await leavesAsIs(() => caught(count({ counted: 10, expected: 11 })))).toMatchObject({ code: '42501' });
    expect(await leavesAsIs(() => caught(count({ counted: 13, expected: 10 })))).toMatchObject({ hint: 'stock_changed_since_count' });
  });

  it('counts an ingredient from what the day\'s sales left of it', async () => {
    await as(owner, () => db.query('select set_product_recipe($1,$2,$3::jsonb)', [club, coffee, JSON.stringify([{ ingredient_id: sugar, quantity: 80 }])]));
    await save({ product_id: coffee, closing_stock: 0, sold_quantity: 2 });
    expect(await row(sugar)).toMatchObject({ closing: 840 });
    expect(await leavesAsIs(() => caught(count({ counted: 900, expected: 1000, product: sugar })))).toMatchObject({ hint: 'stock_changed_since_count' });
    expect(await leavesAsIs(() => count({ counted: 840, expected: 840, product: sugar }))).toBe(0);
    await count({ counted: 800, expected: 840, product: sugar });
    expect(await row(sugar)).toMatchObject({ adjustment: -40, closing: 800, loss: 400 });
    expect(await stock(sugar)).toBe(800);
    await count({ counted: 900, expected: 800, product: sugar, user: owner });
    expect(await row(sugar)).toMatchObject({ adjustment: 60, reason: 'correction', closing: 900, loss: 0 });
    // Sales that use up what was found leave the row below 0 without it: a count still works.
    await save({ product_id: coffee, closing_stock: 0, sold_quantity: 13 });
    expect(await row(sugar)).toMatchObject({ closing: 20 });
    expect(await leavesAsIs(() => count({ counted: 20, expected: 20, product: sugar }))).toBe(0);
    await count({ counted: 0, expected: 20, product: sugar, user: owner });
    expect(await row(sugar)).toMatchObject({ adjustment: 40, reason: 'correction', closing: 0 });
    await count({ counted: 30, expected: 0, product: sugar });
    expect(await row(sugar)).toMatchObject({ adjustment: 70, closing: 30 });
  });
});

describe('record_stock_count with the sheet of a day not saved yet (269)', () => {
  const plain = (product_id: string, closing_stock: number) => ({ product_id, closing_stock, sold_quantity: 0, adjustment_quantity: 0, adjustment_reason: null, giveaway_quantity: 0, promotion_id: null });
  const sheet = [plain(coffee, 0), plain(lays, 9), plain(sugar, 1000)];
  const onDay2 = (more: Partial<Count>) => count({ counted: 11, expected: 9, date: day[2], user: owner, sheet, ...more });
  const buy = (product: string) => db.query(
    `insert into stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) values ($1,$2,$3,5,10,'cash')`, [club, day[2], product],
  );

  it('saves every product once, with the count in it', async () => {
    await onDay2({ note: 'found' });
    expect(await row(lays, day[2])).toMatchObject({ adjustment: 2, reason: 'correction: found', sold: 0, closing: 11 });
    expect(await row(sugar, day[2])).toMatchObject({ adjustment: 0, closing: 1000 });
    expect(await row(coffee, day[2])).toMatchObject({ sold: 0 });
  });

  it('counts an ingredient, and refuses one bought elsewhere since the day was opened', async () => {
    const sugarCount = { product: sugar, counted: 900, expected: 1000 };
    await db.exec('begin');
    await onDay2(sugarCount);
    expect(await row(sugar, day[2])).toMatchObject({ adjustment: -100, reason: 'shortage', closing: 900 });
    await db.exec('rollback');
    // A day on the books that does not reach back to the purchase: its 5 g are on top of the 1 000 shown.
    await db.query(`insert into daily_stock_counts (club_id, date, product_id, previous_stock, closing_stock, sale_price, cost_price) values ($1,$2,$3,1000,1000,0,10)`, [club, day[3], sugar]);
    await buy(sugar);
    expect(await leavesAsIs(() => caught(onDay2(sugarCount)))).toMatchObject({ code: '23514', hint: 'stock_changed_since_count' });
    expect(await row(sugar, day[2])).toBeUndefined();
  });

  it('refuses a tracked product bought elsewhere, and a day saved elsewhere, whole', async () => {
    await buy(lays);
    // The sheet itself no longer adds up: refused by the day's save, for this product as for any other on it.
    expect(await leavesAsIs(() => caught(onDay2({})))).toMatchObject({ code: '23514' });
    expect(await leavesAsIs(() => caught(onDay2({ product: sugar, counted: 900, expected: 1000 })))).toMatchObject({ code: '23514' });
    await save(plain(coffee, 0), { date: day[2] });
    expect(await leavesAsIs(() => caught(onDay2({ counted: 15, expected: 14 })))).toMatchObject({ code: '23514', hint: 'stock_changed_since_count' });
  });

  it('writes nothing of the sheet when the count matches, the product is not on it, or the caller is not the owner', async () => {
    expect(await leavesAsIs(() => onDay2({ counted: 9 }))).toBe(0);
    expect(await leavesAsIs(() => caught(onDay2({ sheet: [plain(coffee, 0)] })))).toMatchObject({ hint: 'stock_changed_since_count' });
    expect(await leavesAsIs(() => caught(onDay2({ sheet: {} })))).toMatchObject({ code: '22023' });
    expect(await leavesAsIs(() => caught(onDay2({ sheet: [] })))).toMatchObject({ code: '22023' });
    for (const user of [admin, viewer, stranger]) expect(await leavesAsIs(() => caught(onDay2({ user })))).toMatchObject({ code: '42501' });
  });
});

describe('products_current_stock_nonnegative (269)', () => {
  it('refuses a negative live stock on insert and update, and takes 0', async () => {
    const refused = { code: '23514', message: expect.stringContaining('products_current_stock_nonnegative') };
    expect(await caught(db.query('update products set current_stock = -1 where id = $1', [lays]))).toMatchObject(refused);
    expect(await caught(db.query(`insert into products (club_id, name, current_stock) values ($1,'Minus',-1)`, [club]))).toMatchObject(refused);
    await db.query('update products set current_stock = 0 where id = $1', [lays]);
    expect(await stock()).toBe(0);
  });
});
