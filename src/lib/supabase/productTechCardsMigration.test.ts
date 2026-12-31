import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { unitCostOfTotal } from '../calculations/stock';
import { fullSchemaDatabase, migrationNames, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 263 on the full replayed schema: ingredients, tech cards, what a
 * day's sales use of them, and the same results as before for a club that has
 * neither (compared with a database that stops at 262).
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const viewer = '00000000-0000-0000-0000-000000000003';
const stranger = '00000000-0000-0000-0000-000000000004';
const club = '10000000-0000-0000-0000-000000000259';
const otherClub = '10000000-0000-0000-0000-000000000260';
const uuid = (n: number) => `40000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const coffee = uuid(1);
const mac = uuid(2);
const cola = uuid(3);
const sugar = uuid(11);
const cup = uuid(12);
const sachet = uuid(13);
const foreign = uuid(21);
const TABLES = 'daily_recipe_usage, product_recipe_items, daily_stock_counts, stock_purchases, promotions, stock_shortage_charge_lines, stock_shortage_charges, salary_entries';

let db: PGlite;
let day: string[]; // day[0] is the open business day, day[1] yesterday, ...

async function as<T>(user: string, work: () => Promise<T>, on = db): Promise<T> {
  await on.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${user}',false);`);
  try { return await work(); } finally { await on.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const caught = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error as { code?: string; hint?: string; detail?: string; message?: string });

type Item = Record<string, unknown> & { product_id: string };
const sold = (product: string, quantity: number, giveaway = 0): Item => ({ product_id: product, closing_stock: 0, sold_quantity: quantity, adjustment_quantity: 0, giveaway_quantity: giveaway });
const save = (items: Item[], date = day[0], user = owner) => as(user, () => db.query('select save_closing_stock_counts($1,$2,$3::jsonb)', [club, date, JSON.stringify(items)]));
const card = (product: string, items: Array<[string, number]>, user = owner, clubId = club) => as(user, () => db.query<{ n: number }>(
  'select set_product_recipe($1,$2,$3::jsonb) as n', [clubId, product, JSON.stringify(items.map(([ingredient_id, quantity]) => ({ ingredient_id, quantity })))],
));
const writeOff = (product: string, quantity: number, date = day[0], kind = 'shortage', user = owner) => as(user, () => db.query(
  'select record_stock_write_off($1,$2,$3,$4,$5,null)', [club, date, product, kind, quantity],
));
/** A receipt straight into the ledger (the averaging trigger runs): the bar till's own limit (255) is tested elsewhere. */
const buy = (product: string, quantity: number, cost: number, date: string) => db.query(
  `insert into stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) values ($1,$2,$3,$4,$5,'cash')`, [club, date, product, quantity, cost],
);
const row = async (product: string, date = day[0]) => (await db.query<Record<string, number | string | null>>(
  `select previous_stock::float8 as previous, added_today::float8 as added, adjustment_quantity::float8 as adjustment, recipe_used_quantity::float8 as used,
     closing_stock::float8 as closing, sold_quantity::float8 as sold, cost_price::float8 as cost, bar_income::float8 as income, bar_cost::float8 as bar_cost,
     bar_profit::float8 as profit, writeoff_cost::float8 as writeoff
   from daily_stock_counts where club_id = $1 and product_id = $2 and date = $3`, [club, product, date],
)).rows[0];
const stock = async (product: string) => Number((await db.query<{ s: string }>('select current_stock as s from products where id = $1', [product])).rows[0].s);
const setMode = (mode: 'sold' | 'closing') => db.query('update clubs set stock_entry_mode = $1 where id = $2', [mode, club]);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    -- Supabase's default table grants, which 034 narrowed for updates.
    grant select, insert on public.products to authenticated;
    grant select on public.daily_stock_counts to authenticated;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${viewer}','v@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Arena'), ('${otherClub}', 'Other');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${admin}','admin'), ('${club}','${viewer}','viewer'), ('${otherClub}','${stranger}','owner');
    insert into public.salary_employees (id, club_id, name, joined_on, created_by) values ('${uuid(90)}','${club}','Izzat','2025-01-01','${owner}');
    insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by) values ('${club}','${uuid(90)}','2025-01-01','daily',100,0,true,'${owner}');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, tracks_inventory) values
      ('${coffee}','${club}','Coffee 3in1',10000,0,0,false), ('${mac}','${club}','Coffee Mac',12000,777,0,false), ('${cola}','${club}','Cola',12000,7000,0,true);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, is_ingredient, unit) values
      ('${sugar}','${club}','Sugar',0,0,0,true,'g'), ('${cup}','${club}','Cup',0,0,0,true,'pcs'), ('${sachet}','${club}','3 in 1',0,0,0,true,'pcs'),
      ('${foreign}','${otherClub}','Sugar',0,0,0,true,'g');
  `);
  day = (await db.query<{ d: string }>(
    `select to_char(club_business_date($1) - n, 'YYYY-MM-DD') as d from generate_series(0, 5) as n order by n`, [club],
  )).rows.map(({ d }) => d);
}, 120_000);

/** 1 000 g of sugar at 10, 100 cups at 500 and 100 sachets at 1 800, bought three days ago; both cards set. */
beforeEach(async () => {
  await db.exec(`truncate ${TABLES} cascade; update products set current_stock = 0, cost_price = case when id = '${mac}' then 777 when id = '${cola}' then 7000 else 0 end where club_id = '${club}';`);
  await setMode('sold');
  await buy(sugar, 1000, 10, day[3]);
  await buy(cup, 100, 500, day[3]);
  await buy(sachet, 100, 1800, day[3]);
  await card(coffee, [[sachet, 1], [cup, 1]]);
  await card(mac, [[sugar, 80], [cup, 1]]);
});

afterAll(async () => { await db?.close(); });

describe('the tech card (263)', () => {
  const items = async (product = mac) => (await db.query<{ ingredient_id: string; quantity: number }>(
    'select ingredient_id, quantity::int as quantity from product_recipe_items where product_id = $1 order by ingredient_id', [product],
  )).rows;

  it('is replaced whole by the owner and cleared by an empty list', async () => {
    expect((await card(mac, [[sugar, 90]])).rows[0].n).toBe(1);
    expect(await items()).toEqual([{ ingredient_id: sugar, quantity: 90 }]);
    await card(mac, []);
    expect(await items()).toEqual([]);
  });

  it('refuses anyone but the owner, another club and a direct write', async () => {
    for (const user of [admin, viewer, stranger]) expect(await caught(card(mac, [[sugar, 1]], user))).toMatchObject({ code: '42501' });
    expect(await caught(card(mac, [[sugar, 1]], stranger, otherClub))).toMatchObject({ hint: 'recipe_product_invalid' });
    for (const table of ['product_recipe_items', 'daily_recipe_usage']) {
      expect(await caught(as(owner, () => db.query(`delete from ${table}`)))).toMatchObject({ code: '42501' });
    }
    expect(await items()).toHaveLength(2);
  });

  it('takes whole positive amounts of this club\'s ingredients, on a made-to-order product only', async () => {
    expect(await caught(card(mac, [[sugar, 1.5]]))).toMatchObject({ hint: 'recipe_quantity_invalid' });
    expect(await caught(card(mac, [[sugar, 0]]))).toMatchObject({ hint: 'recipe_quantity_invalid' });
    expect(await caught(as(owner, () => db.query(`select set_product_recipe($1,$2,'[{"ingredient_id":"${sugar}","quantity":"NaN"}]')`, [club, mac])))).toMatchObject({ hint: 'recipe_quantity_invalid' });
    expect(await caught(card(mac, [[sugar, 1], [sugar, 2]]))).toMatchObject({ code: '22023' });
    for (const wrong of [cola, coffee, foreign]) expect(await caught(card(mac, [[wrong, 1]]))).toMatchObject({ hint: 'recipe_ingredient_invalid' });
    for (const wrong of [cola, sugar]) expect(await caught(card(wrong, [[cup, 1]]))).toMatchObject({ hint: 'recipe_product_invalid' });
    expect(await items()).toHaveLength(2);
  });

  it('is read by members of the club only', async () => {
    const read = (user: string) => as(user, async () => (await db.query('select 1 from product_recipe_items')).rows.length);
    expect(await read(viewer)).toBe(4);
    expect(await read(stranger)).toBe(0);
  });

  it('keeps its ingredients in the catalog until they are taken out', async () => {
    const change = (sql: string) => as(owner, () => db.query(`update products set ${sql} where id = '${sugar}'`));
    expect(await caught(change('is_active = false'))).toMatchObject({ hint: 'ingredient_in_recipe' });
    expect(await caught(change('is_deleted = true'))).toMatchObject({ hint: 'ingredient_in_recipe' });
    await db.exec('begin');
    await card(mac, [[cup, 1]]);
    await change('is_active = false');
    await db.exec('rollback');
  });
});

describe('an ingredient (263)', () => {
  it('is fixed at creation, tracked and without a sale price, and only the owner adds one', async () => {
    const insert = (user: string, columns: string, values: string) => caught(as(user, () => db.query(`insert into products (club_id, name, ${columns}) values ('${club}', 'New', ${values})`)));
    expect(await insert(admin, 'sale_price, is_ingredient', '0, true')).toMatchObject({ code: '42501' });
    expect(await insert(owner, 'sale_price, is_ingredient', '100, true')).toMatchObject({ code: '23514' });
    expect(await insert(owner, 'sale_price, is_ingredient, tracks_inventory', '0, true, false')).toMatchObject({ code: '23514' });
    expect(await insert(owner, 'sale_price, is_ingredient, unit', "0, true, 'kg'")).toMatchObject({ code: '23514' });
    expect(await caught(as(owner, () => db.query(`update products set is_ingredient = false where id = '${sugar}'`)))).toMatchObject({ code: '42501' });
    expect(await caught(db.query(`update products set is_ingredient = false where id = '${sugar}'`))).toMatchObject({ hint: 'ingredient_fixed' });
  });

  it('is never sold, given away or put in a promotion', async () => {
    expect(await caught(save([sold(sugar, 1)]))).toMatchObject({ hint: 'ingredient_not_sold' });
    expect(await caught(save([sold(sugar, 0, 1)]))).toMatchObject({ hint: 'ingredient_not_sold' });
    expect(await caught(as(owner, () => db.query(`insert into promotions (club_id, product_id, name, starts_on) values ('${club}','${sugar}','Free sugar','${day[0]}')`)))).toMatchObject({ hint: 'ingredient_not_sold' });
  });
});

describe.each(['sold', 'closing'] as const)('saving the day in a club that enters %s (263)', (mode) => {
  beforeEach(() => setMode(mode));

  it('takes the ingredients of sales and giveaways, though the client never sent them, and costs the product by them', async () => {
    await save([sold(coffee, 5, 1), sold(mac, 3)]);
    expect(await row(coffee)).toMatchObject({ sold: 5, cost: 2300, income: 50_000, bar_cost: 6 * 2300, profit: 50_000 - 6 * 2300 });
    expect(await row(mac)).toMatchObject({ cost: 80 * 10 + 500, bar_cost: 3 * 1300 });
    expect(await row(sugar)).toMatchObject({ previous: 1000, used: 240, closing: 760, sold: 0, income: 0, bar_cost: 0, profit: 0 });
    expect(await row(cup)).toMatchObject({ used: 9, closing: 91 });
    expect(await row(sachet)).toMatchObject({ used: 6, closing: 94 });
    expect([await stock(sugar), await stock(cup), await stock(sachet)]).toEqual([760, 91, 94]);
  });

  it('works the same out again on a re-save, whatever closing the client sends for an ingredient', async () => {
    await save([sold(mac, 3)]);
    await save([sold(mac, 2), { product_id: sugar, closing_stock: 5, sold_quantity: 0, adjustment_quantity: 0 }]);
    expect(await row(sugar)).toMatchObject({ used: 160, closing: 840 });
    await save([sold(mac, 0)]);
    expect([await stock(sugar), await stock(cup)]).toEqual([1000, 100]);
  });

  it('refuses sales the ingredients do not cover, naming the ingredient, and saves nothing', async () => {
    const error = await caught(save([sold(mac, 13)]));
    expect(error).toMatchObject({ code: '23514', hint: 'ingredient_below_zero' });
    expect(JSON.parse(error?.detail ?? '')).toEqual({ date: day[0], ingredient_id: sugar, needed: 1040, available: 1000 });
    expect(await row(mac)).toBeUndefined();
  });

  it('on a past day keeps that day\'s amounts and cost, and moves the later days\' stock, not their use', async () => {
    await save([sold(mac, 2)], day[2]);
    await save([sold(mac, 1)], day[1]);
    // Neither a new card nor a dearer sugar changes a saved past day.
    await card(mac, [[sugar, 100]]);
    await buy(sugar, 1000, 100, day[0]);
    await save([sold(mac, 5)], day[2]);
    expect(await row(mac, day[2])).toMatchObject({ sold: 5, cost: 1300, bar_cost: 6500 });
    expect(await row(sugar, day[2])).toMatchObject({ used: 400, closing: 600 });
    expect(await row(sugar, day[1])).toMatchObject({ previous: 600, used: 80, closing: 520 });
    expect(await row(cup, day[1])).toMatchObject({ previous: 95, used: 1, closing: 94 });
    expect(await stock(sugar)).toBe(1520);
  });

  it('refuses a past change that leaves a later day without the ingredient it used', async () => {
    await save([sold(mac, 2)], day[2]);
    await save([sold(mac, 9)], day[1]);
    const error = await caught(save([sold(mac, 4)], day[2]));
    expect(error).toMatchObject({ hint: 'later_stock_below_zero' });
    expect(JSON.parse(error?.detail ?? '')).toEqual({ date: day[1], product_id: sugar });
    expect(await row(mac, day[2])).toMatchObject({ sold: 2 });
  });

  it('on the open day follows a changed or cleared card and the current costs', async () => {
    await save([sold(mac, 2)]);
    await card(mac, [[sugar, 50]]);
    await buy(sugar, 840, 20, day[0]);
    await save([sold(mac, 2)]);
    expect(await row(cup)).toMatchObject({ used: 0, closing: 100 });
    expect(await row(sugar)).toMatchObject({ added: 840, used: 100, closing: 1740 });
    expect((await row(mac)).cost).toBeCloseTo(50 * 15, 9);
    await card(mac, []);
    await save([sold(mac, 2)]);
    expect(await row(mac)).toMatchObject({ cost: 777, bar_cost: 1554 });
    expect(await row(sugar)).toMatchObject({ used: 0, closing: 1840 });
  });

  it('gives a past day saved before the card no use, and one never counted the current card', async () => {
    await card(mac, []);
    await save([sold(mac, 2)], day[1]);
    await card(mac, [[sugar, 80]]);
    await save([sold(mac, 6)], day[1]);
    expect(await row(mac, day[1])).toMatchObject({ sold: 6, cost: 777 });
    expect(await row(sugar, day[1])).toBeUndefined();
    await save([sold(coffee, 2)], day[2]);
    expect(await row(sachet, day[2])).toMatchObject({ used: 2, closing: 98 });
  });

  it('refuses to retire an ingredient today\'s saved sales used, though no card has it any more, so the day can still be saved', async () => {
    await save([sold(mac, 3)]);
    await card(mac, [[cup, 1]]);
    for (const change of ['is_deleted = true', 'is_active = false']) {
      expect(await caught(as(owner, () => db.query(`update products set ${change} where id = $1`, [sugar])))).toMatchObject({ code: '23514', hint: 'ingredient_used_today' });
    }
    await save([sold(mac, 3)]);
    expect(await row(sugar)).toMatchObject({ used: 0, closing: 1000 });
    // Once the day has let go of it, or the next day, it can be deleted.
    await db.exec('begin');
    await as(owner, () => db.query('update products set is_deleted = true where id = $1', [sugar]));
    await save([sold(mac, 4)]);
    await db.exec('rollback');
  });

  it('lets an ingredient go that today\'s counts name but did not use, and the day is saved on, sales included', async () => {
    await save([sold(mac, 0), sold(coffee, 1)]);
    expect((await db.query('select 1 from daily_recipe_usage where ingredient_id = $1 and date = $2', [sugar, day[0]])).rows).toHaveLength(1);
    await card(mac, [[sachet, 2]]);
    await db.exec('begin');
    await as(owner, () => db.query('update products set is_deleted = true where id = $1', [sugar]));
    await save([sold(coffee, 2)]);
    await save([sold(mac, 3), sold(coffee, 2)]);
    expect(await row(mac)).toMatchObject({ sold: 3, cost: 3600 });
    expect(await row(sachet)).toMatchObject({ used: 8, closing: 92 });
    expect(await row(sugar)).toMatchObject({ used: 0, closing: 1000 });
    await save([sold(mac, 0), sold(coffee, 0)]);
    await db.exec('rollback');
  });

  it('keeps an ingredient\'s catalog stock when a past day before its first count is saved', async () => {
    const fresh = () => db.exec(`delete from stock_purchases where product_id = '${cup}'; update products set current_stock = 100 where id = '${cup}';`);
    // Counted today first, with a purchase in between.
    await fresh();
    await buy(cup, 10, 500, day[1]);
    await save([sold(coffee, 2)]);
    expect(await row(cup)).toMatchObject({ previous: 110, closing: 108 });
    await save([sold(coffee, 0), { product_id: cup, closing_stock: 0, sold_quantity: 0 }], day[2]);
    expect(await row(cup, day[2])).toMatchObject({ previous: 100, used: 0, closing: 100 });
    expect(await row(cup)).toMatchObject({ previous: 110, used: 2, closing: 108 });
    expect(await stock(cup)).toBe(108);
    // What that day sold comes off the later days, as any past change does.
    await save([sold(coffee, 5)], day[2]);
    expect(await row(cup)).toMatchObject({ previous: 105, closing: 103 });
    expect(await stock(cup)).toBe(103);
  });

  it('keeps it too when no day was ever counted, and for a write-off on such a day', async () => {
    await db.exec(`delete from stock_purchases where product_id = '${cup}'; update products set current_stock = 100 where id = '${cup}';`);
    await writeOff(cup, 4, day[2]);
    expect(await row(cup, day[2])).toMatchObject({ previous: 100, adjustment: -4, closing: 96 });
    expect(await stock(cup)).toBe(96);
  });

  it('keeps the exact cost of a purchase by its total, never above what was paid, and answers its retry (PUR-R55)', async () => {
    const spend = (id: number, paid: number, quantity: number) => as(owner, () => db.query<{ id: string }>(
      `select record_stock_purchase($1::uuid,$2::uuid,$3::date,$4::uuid,$5,$6,null,'cash',null) as id`, [uuid(id), club, day[0], sugar, quantity, unitCostOfTotal(paid, quantity)],
    ));
    const till = async () => Number((await db.query<{ left: string }>(`select balance as left from method_daily_balances($1,'bar',$2::date,'till') order by day desc limit 1`, [club, day[0]])).rows[0].left);
    await db.exec(`delete from stock_purchases where club_id = '${club}'; update products set current_stock = 0, cost_price = 0 where id in ('${sugar}','${cup}','${sachet}'); update products set current_stock = 100 where id = '${cola}';`);
    // 25 000 in the till: three colas at 12 000 less a free-standing 11 000 purchase.
    await save([mode === 'sold' ? { ...sold(cola, 3), closing_stock: 97 } : { ...sold(cola, 3), closing_stock: 97 }]);
    await buy(cup, 1, 11_000, day[0]);
    expect(await till()).toBe(25_000);
    await spend(601, 12_500, 1000);
    expect(await stock(sugar)).toBe(1000);
    expect(await till()).toBe(12_500);
    // Nothing divides 12 500 by 3 000 exactly: the last sum of the till still buys it.
    const bought = await spend(602, 12_500, 3000);
    expect(await till()).toBeGreaterThanOrEqual(0);
    expect(await till()).toBeLessThan(0.001);
    expect((await spend(602, 12_500, 3000)).rows).toEqual(bought.rows);
    expect(await stock(sugar)).toBe(4000);
    expect(await caught(spend(602, 12_600, 3000))).toMatchObject({ code: '23505' });
    expect(await caught(spend(603, 1, 1))).toMatchObject({ hint: 'INSUFFICIENT_BALANCE' });
  });

  it('costs an ingredient counted today before its first purchase by that purchase', async () => {
    await db.exec(`delete from stock_purchases where product_id = '${sugar}'; update products set current_stock = 0, cost_price = 0 where id = '${sugar}';`);
    await save([sold(mac, 0)]);
    expect(await row(sugar)).toMatchObject({ closing: 0, cost: 0 });
    // Free of the bar till's limit (255): a receipt straight into the ledger, joined to the day's count as the RPC does.
    await buy(sugar, 1000, 12.5, day[0]);
    await save([sold(mac, 2)]);
    await writeOff(sugar, 100);
    expect(await row(sugar)).toMatchObject({ added: 1000, used: 160, closing: 740, cost: 12.5, writeoff: 1250, bar_cost: 1250 });
    // From then on the day keeps that cost, as every saved count keeps its own.
    await buy(sugar, 740, 25, day[0]);
    await save([sold(mac, 2)]);
    expect(await row(sugar)).toMatchObject({ cost: 12.5, writeoff: 1250 });
  });

  it('writes an ingredient off after the sales, charges only that as its cost, and keeps it over a re-save', async () => {
    await save([sold(mac, 5)]);
    await writeOff(sugar, 100);
    expect(await row(sugar)).toMatchObject({ used: 400, adjustment: -100, closing: 500, writeoff: 1000, bar_cost: 1000, profit: -1000, sold: 0 });
    await save([sold(mac, 6)]);
    expect(await row(sugar)).toMatchObject({ used: 480, adjustment: -100, closing: 420, bar_cost: 1000 });
    const error = await caught(writeOff(sugar, 521));
    expect(error).toMatchObject({ hint: 'write_off_exceeds_stock', detail: '520' });
    await writeOff(sugar, 30, day[0], 'correction');
    expect(await row(sugar)).toMatchObject({ adjustment: 30, closing: 550, bar_cost: 0 });
  });

  it('lets an admin add an ingredient write-off but not reduce it', async () => {
    await save([sold(mac, 1)], day[0], admin);
    await writeOff(sugar, 100, day[0], 'shortage', admin);
    expect(await caught(writeOff(sugar, 50, day[0], 'shortage', admin))).toMatchObject({ code: '42501' });
    await save([sold(mac, 2)], day[0], admin);
    expect(await row(sugar)).toMatchObject({ adjustment: -100, used: 160, closing: 740 });
  });

  it('takes a purchase after the closing and its deletion, keeping what was used', async () => {
    await save([sold(mac, 5)]);
    // Free units, so the bar till's limit (255) has no say here.
    const bought = await as(owner, () => db.query<{ id: string }>(`select record_stock_purchase($1::uuid,$2::uuid,$3::date,$4::uuid,100,0,null,'cash',null) as id`, [uuid(500), club, day[0], sugar]));
    expect(await row(sugar)).toMatchObject({ added: 100, used: 400, closing: 700 });
    await as(owner, () => db.query('select delete_stock_purchase($1,$2)', [club, bought.rows[0].id]));
    expect(await row(sugar)).toMatchObject({ added: 0, used: 400, closing: 600 });
    expect(await stock(sugar)).toBe(600);
  });

  it('leaves an archived ingredient of an old day alone unless its use would change', async () => {
    await save([sold(mac, 2)], day[1]);
    await card(mac, [[cup, 1]]);
    await as(owner, () => db.query(`update products set is_deleted = true where id = $1`, [sugar]));
    try {
      await save([sold(mac, 2)], day[1]);
      expect(await row(sugar, day[1])).toMatchObject({ used: 160, closing: 840 });
      const refused = await caught(save([sold(mac, 3)], day[1]));
      expect(refused).toMatchObject({ code: '23514', hint: 'ingredient_archived' });
      expect(JSON.parse(refused?.detail ?? '')).toEqual({ date: day[1], ingredient_id: sugar });
    } finally {
      await db.exec(`alter table products disable trigger user; update products set is_deleted = false, is_active = true, deleted_at = null where id = '${sugar}'; alter table products enable trigger user;`);
    }
  });
});

it('charges an ingredient shortage to staff at cost, also on the sale price basis (263)', async () => {
  await save([sold(mac, 5)]);
  await writeOff(sugar, 100);
  await as(owner, () => db.query('select * from charge_stock_shortage($1,$2,$3,$4::jsonb,$5::jsonb,$6)', [
    club, uuid(700), 'sale', JSON.stringify([{ date: day[0], product_id: sugar, units: 100 }]), JSON.stringify([{ employee_id: uuid(90), amount: 1000 }]), '',
  ]));
  expect((await db.query('select unit_price::int as price, amount::int as amount from stock_shortage_charge_lines')).rows).toEqual([{ price: 10, amount: 1000 }]);
  expect(await row(sugar)).toMatchObject({ writeoff: 1000, bar_cost: 0 });
});

it('can run again without changing a row (263)', async () => {
  await save([sold(mac, 5)]);
  const before = await row(sugar);
  await db.exec(`begin; ${readMigration('263_product_tech_cards.sql')} commit;`);
  expect(await row(sugar)).toEqual(before);
});

describe('a club without ingredients gets what it got before 263', () => {
  const plain = { sold: '10000000-0000-0000-0000-000000000301', closing: '10000000-0000-0000-0000-000000000302' };
  const products = { sold: [uuid(301), uuid(302)], closing: [uuid(303), uuid(304)] };

  /** One life of a club: opening count, sales, giveaway, write-off, late purchase, past edits, and refusals. */
  async function life(on: PGlite, mode: 'sold' | 'closing') {
    const clubId = plain[mode];
    const [water, tea] = products[mode];
    const results: unknown[] = [];
    const run = async (sql: string, args: unknown[]) => {
      const outcome = await as(owner, () => on.query<Record<string, unknown>>(sql, args), on).then(
        ({ rows }) => Object.values(rows[0] ?? {}),
        (error: { code?: string; message?: string; hint?: string; detail?: string }) => ({ code: error.code, message: error.message, hint: error.hint, detail: error.detail }),
      );
      results.push(outcome);
    };
    const count = (date: string, items: unknown[]) => run('select save_closing_stock_counts($1,$2,$3::jsonb)', [clubId, date, JSON.stringify(items)]);
    const waste = (date: string, units: number, kind = 'shortage', product = water) => run('select record_stock_write_off($1,$2,$3,$4,$5,null)', [clubId, date, product, kind, units]);
    await count(day[3], [{ product_id: water, closing_stock: 15, sold_quantity: 5 }, { product_id: tea, closing_stock: 0, sold_quantity: 4, giveaway_quantity: 1 }]);
    await count(day[2], [{ product_id: water, closing_stock: 11, sold_quantity: 3, giveaway_quantity: 1 }]);
    await count(day[1], [{ product_id: water, closing_stock: 9, sold_quantity: 2 }, { product_id: tea, closing_stock: 0, sold_quantity: 2 }]);
    await count(day[0], [{ product_id: water, closing_stock: 6, sold_quantity: 3 }, { product_id: tea, closing_stock: 0, sold_quantity: 1 }]);
    await run(`select record_stock_purchase($1::uuid,$2::uuid,$3::date,$4::uuid,5,1000,null,'cash',null)`, [uuid(mode === 'sold' ? 801 : 802), clubId, day[0], water]);
    await waste(day[3], 2);
    await waste(day[0], 1, 'expired');
    await waste(day[2], 2, 'correction');
    await count(day[3], [{ product_id: water, closing_stock: 12, sold_quantity: 6, adjustment_quantity: -2, adjustment_reason: 'shortage' }]);
    await waste(day[3], 14);
    await waste(day[0], 99);
    await waste(day[0], 1, 'shortage', tea);
    await count(day[0], [{ product_id: water, closing_stock: 1, sold_quantity: 1 }]);
    await count(day[0], [{ product_id: tea, closing_stock: 0, sold_quantity: 3, giveaway_quantity: 2 }]);
    const rows = await on.query(
      `select to_char(date, 'YYYY-MM-DD') as day, product_id, previous_stock::text, added_today::text, adjustment_quantity::text, adjustment_reason, giveaway_quantity::text,
         giveaway_cost::text, writeoff_cost::text, closing_stock::text, sold_quantity::text, sale_price::text, cost_price::text, bar_income::text, bar_cost::text, bar_profit::text
       from daily_stock_counts where club_id = $1 order by date, product_id`, [clubId],
    );
    const live = await on.query('select id, current_stock::text, cost_price::text from products where club_id = $1 order by id', [clubId]);
    return { results, rows: rows.rows, live: live.rows };
  }

  it.each(['sold', 'closing'] as const)('in a club that enters %s', async (mode) => {
    const before = await fullSchemaDatabase((name) => name < '263');
    try {
      const seed = `
        insert into public.clubs (id, name, stock_entry_mode) values ('${plain[mode]}', 'Plain', '${mode}');
        insert into public.club_memberships (club_id, user_id, role) values ('${plain[mode]}','${owner}','owner');
        insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, tracks_inventory) values
          ('${products[mode][0]}','${plain[mode]}','Water',3000,900,0,true), ('${products[mode][1]}','${plain[mode]}','Tea',5000,400,0,false);
        insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) values ('${plain[mode]}','${day[4]}','${products[mode][0]}',20,900,'cash');`;
      await before.exec(`insert into auth.users values ('${owner}','o@x.test');${seed}`);
      await db.exec(seed);
      const expected = await life(before, mode);
      expect(expected.rows.length).toBeGreaterThan(6);
      expect(await life(db, mode)).toEqual(expected);
    } finally {
      await before.close();
    }
  });
});

it('replaces only functions and adds to tables: no row is updated, deleted or dropped', () => {
  const sql = readMigration(migrationNames().find((name) => name.startsWith('263'))!);
  const outsideFunctions = sql.replace(/\$\$[\s\S]*?\$\$/g, '').replace(/--.*$/gm, '');
  expect(outsideFunctions).not.toMatch(/\b(update|delete from|truncate|drop table|drop column|drop function|disable row level security)\b(?! of| on public\.p)/i);
});
