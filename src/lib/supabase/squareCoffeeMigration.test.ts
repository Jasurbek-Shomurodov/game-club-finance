import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildActivityNotices, type ActivityAuditRow } from '@/lib/telegram/activityNotification';
import { fullSchemaDatabase, migrationNames, readMigration } from './__tests__/snapshotDatabase';

/** Migration 264 on the schema before it: the Square club's two coffees, and selling the first of them. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const square = '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305';
const algoritm = '8390a015-5f28-4f78-a5a2-302dd61852a7';
const coffee = '233b262c-46c4-4a6b-8e86-7761f625b71b';
const cola = '40000000-0000-0000-0000-000000000261';
const SACHET = 'Кофе 3 в 1 (пакетик)';
const CUP = 'Стакан одноразовый';
const file = migrationNames().find((name) => name.startsWith('264_'))!;
let db: PGlite;
let today: string;

const migrate = () => db.exec(readMigration(file));
async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${user}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const caught = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error as { code?: string; hint?: string; detail?: string; message: string });
const products = async (club = square) => (await db.query<Record<string, unknown>>(
  `select name, name_uz, name_ru, name_en, category, sale_price::int as sale, cost_price::float8 as cost, current_stock::int as stock, is_active, tracks_inventory, is_ingredient, unit, sort_order
   from products where club_id = $1 order by sort_order`, [club],
)).rows;
const idOf = async (name: string) => (await db.query<{ id: string }>('select id from products where club_id = $1 and name = $2', [square, name])).rows[0].id;
const save = (rows: [string, number, number?][], user = admin) => as(user, () => db.query('select save_closing_stock_counts($1,$2,$3::jsonb)', [
  square, today, JSON.stringify(rows.map(([product_id, sold_quantity, closing_stock = 0]) => ({ product_id, sold_quantity, closing_stock }))),
]));
let nextId = 1;
const buy = async (name: string, quantity: number, cost: number) => {
  const id = `50000000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;
  const product = await idOf(name);
  // By Terminal, so the owner's to buy (262).
  return as(owner, () => db.query(`select record_stock_purchase($1::uuid,$2::uuid,$3::date,$4::uuid,$5,$6,null,'terminal',null)`, [id, square, today, product, quantity, cost]));
};
const count = async (product: string) => (await db.query<Record<string, number>>(
  `select sold_quantity::int as sold, recipe_used_quantity::int as used, closing_stock::int as closing, cost_price::float8 as cost, bar_income::int as income, bar_cost::float8 as bar_cost, bar_profit::float8 as profit
   from daily_stock_counts where product_id = $1 and date = $2`, [product, today],
)).rows[0];

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < '264');
  await db.exec(`
    -- Supabase's default table grant, which 034 narrowed for updates.
    grant select on public.products to authenticated;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name) values ('${square}','PIXEL Gaming'), ('${algoritm}','Pixel Gaming');
    insert into public.club_memberships (club_id, user_id, role) values ('${square}','${owner}','owner'), ('${square}','${admin}','admin');
  `);
  today = (await db.query<{ d: string }>(`select to_char(club_business_date($1), 'YYYY-MM-DD') as d`, [square])).rows[0].d;
}, 120_000);

beforeEach(async () => {
  await db.exec(`
    truncate daily_recipe_usage, product_recipe_items, daily_stock_counts, stock_purchases, entry_audit_logs cascade;
    alter table products disable trigger user; delete from products; alter table products enable trigger user;
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, tracks_inventory, sort_order) values
      ('${coffee}','${square}','Coffee',0,0,0,false,7), ('${cola}','${square}','Кола',12000,7000,100,true,40);
    insert into public.products (club_id, name, sale_price, sort_order) values ('${algoritm}','Сахар',1000,3);
    truncate entry_audit_logs;
  `);
});

afterAll(async () => { await db?.close(); });

describe('the Square club\'s coffees (264)', () => {
  it('turns "Coffee" into the 3 in 1, adds its ingredients and the second coffee, and touches nothing else', async () => {
    const other = await products(algoritm);
    await migrate();
    const shared = { category: 'Кофе и чай', cost: 0, stock: 0 };
    const ingredient = { ...shared, sale: 0, is_active: true, tracks_inventory: true, is_ingredient: true };
    expect(await products()).toEqual([
      { ...shared, name: 'Кофе 3 в 1', name_uz: 'Kofe 3 in 1', name_ru: 'Кофе 3 в 1', name_en: '3 in 1 coffee', sale: 8000, is_active: true, tracks_inventory: false, is_ingredient: false, unit: 'pcs', sort_order: 7 },
      expect.objectContaining({ name: 'Кола', sale: 12_000, stock: 100 }),
      { ...shared, name: 'Кофе с сахаром', name_uz: 'Shakarli kofe', name_ru: 'Кофе с сахаром', name_en: 'Coffee with sugar', sale: 0, is_active: false, tracks_inventory: false, is_ingredient: false, unit: 'pcs', sort_order: 41 },
      { ...ingredient, name: SACHET, name_uz: 'Kofe 3 in 1 (paketcha)', name_ru: SACHET, name_en: '3 in 1 coffee (sachet)', unit: 'pcs', sort_order: 42 },
      { ...ingredient, name: 'Кофе растворимый', name_uz: 'Eriydigan kofe', name_ru: 'Кофе растворимый', name_en: 'Instant coffee', unit: 'g', sort_order: 43 },
      { ...ingredient, name: 'Сахар', name_uz: 'Shakar', name_ru: 'Сахар', name_en: 'Sugar', unit: 'g', sort_order: 44 },
      { ...ingredient, name: CUP, name_uz: 'Bir martalik stakan', name_ru: CUP, name_en: 'Disposable cup', unit: 'pcs', sort_order: 45 },
    ]);
    expect((await db.query(`select products.name, items.quantity::int as quantity, items.product_id from product_recipe_items items join products on products.id = items.ingredient_id order by products.name`)).rows)
      .toEqual([{ name: SACHET, quantity: 1, product_id: coffee }]);
    expect(await products(algoritm)).toEqual(other);
    expect((await db.query('select 1 from daily_stock_counts union all select 1 from stock_purchases')).rows).toEqual([]);
  });

  it('sells a 3 in 1 with no cups in stock, and takes cups too once the owner adds them to the card', async () => {
    await migrate();
    const [cup, sachet] = [await idOf(CUP), await idOf(SACHET)];
    // Colas pay for the sachets: the bar till must hold what is spent (255).
    await save([[coffee, 0], [cola, 20, 80]]);
    await buy(SACHET, 100, 1800);
    await save([[coffee, 3]]);
    expect(await count(coffee)).toEqual({ sold: 3, used: 0, closing: 0, cost: 1800, income: 24_000, bar_cost: 5400, profit: 18_600 });
    expect(await count(sachet)).toMatchObject({ used: 3, closing: 97, income: 0, bar_cost: 0 });
    expect((await products()).find((product) => product.name === CUP)?.stock).toBe(0);

    await buy(CUP, 50, 300);
    await as(owner, () => db.query('select set_product_recipe($1,$2,$3::jsonb)', [square, coffee, JSON.stringify([{ ingredient_id: sachet, quantity: 1 }, { ingredient_id: cup, quantity: 1 }])]));
    await save([[coffee, 4]]);
    expect(await count(coffee)).toMatchObject({ sold: 4, cost: 2100, income: 32_000, bar_cost: 8400 });
    expect(await count(sachet)).toMatchObject({ used: 4, closing: 96 });
    expect(await count(cup)).toMatchObject({ used: 4, closing: 46 });
  });

  it('sells at the price a count was first saved with: a day saved before the migration keeps the old one until tomorrow', async () => {
    await save([[coffee, 0]]);
    await migrate();
    await db.query(`insert into stock_purchases (club_id, date, product_id, quantity, cost_price, payment_method) select club_id, $1, id, 10, 100, 'cash' from products where club_id = $2 and unit = 'pcs' and is_ingredient`, [today, square]);
    await save([[coffee, 1]]);
    expect(await count(coffee)).toMatchObject({ sold: 1, income: 0, cost: 100 });
  });

  it('lets the owner fill in the second coffee and turn it on, and until then leaves staff\'s day alone', async () => {
    await migrate();
    const second = await idOf('Кофе с сахаром');
    // Staff's sheet lists active products only, and the database takes no count of it.
    await save([[coffee, 0], [cola, 1, 99]]);
    expect(await caught(save([[second, 1]]))).toMatchObject({ code: '23503' });
    const [instant, sugar] = [await idOf('Кофе растворимый'), await idOf('Сахар')];
    await as(owner, () => db.query('update products set is_active = true, sale_price = 10000 where id = $1', [second]));
    await as(owner, () => db.query('select set_product_recipe($1,$2,$3::jsonb)', [square, second, JSON.stringify([{ ingredient_id: instant, quantity: 7 }, { ingredient_id: sugar, quantity: 11 }])]));
    await save([[second, 0]]);
  });

  it('stops with a clear error, changing nothing, when "Coffee" or the new names are not as expected', async () => {
    const refusals: [string, RegExp][] = [
      [`update products set name = 'Кофе' where id = '${coffee}'`, /no longer the Square club's made-to-order "Coffee"/],
      [`update products set is_deleted = true where id = '${coffee}'`, /no longer the Square club/],
      [`update products set tracks_inventory = true where id = '${coffee}'`, /no longer the Square club/],
      [`insert into products (club_id, name, sale_price) values ('${square}', ' сахар ', 1)`, /already has these products:\s+сахар/],
      [`insert into products (club_id, name, sale_price) values ('${square}', 'Кофе 3 в 1', 1)`, /already has these products: Кофе 3 в 1\./],
    ];
    for (const [change, message] of refusals) {
      await db.exec(`begin; ${change};`);
      expect((await caught(migrate()))?.message).toMatch(message);
      await db.exec('rollback');
    }
    await migrate();
    const once = await products();
    // It runs once: again it finds no "Coffee", and nothing is added twice.
    expect((await caught(migrate()))?.message).toMatch(/no longer the Square club/);
    expect(await products()).toEqual(once);
  });

  it('leaves its six History entries and sends the group nothing; what it would have sent is known', async () => {
    await migrate();
    const { rows } = await db.query<{ notice_pending: boolean } & ActivityAuditRow>('select * from entry_audit_logs order by id');
    expect(rows).toHaveLength(6);
    expect(rows.every((row) => !row.notice_pending)).toBe(true);
    const notices = buildActivityNotices(rows, { people: new Map(), products: new Map(), employees: new Map(), debts: new Map(), shortages: new Map() });
    expect(notices.map((notice) => notice.text.split('\n')[0])).toEqual([
      '🆕 Новый товар бара: Кофе с сахаром', `🆕 Новый товар бара: ${SACHET}`, '🆕 Новый товар бара: Кофе растворимый',
      '🆕 Новый товар бара: Сахар', `🆕 Новый товар бара: ${CUP}`, '✏️ Изменён товар бара: Кофе 3 в 1',
    ]);
  });

  it('does nothing on a database without the club', async () => {
    await db.exec(`begin; set local session_replication_role = replica; delete from products; delete from clubs where id = '${square}';`);
    await migrate();
    expect((await db.query('select 1 from products')).rows).toEqual([]);
    await db.exec('rollback');
  });
});
