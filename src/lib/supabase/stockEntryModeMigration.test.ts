import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, migrationNames, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 223 on the full replayed schema (QA 12 Dec 2026): a club that
 * enters sold quantities keeps every later day's reported sales when an
 * earlier day's stock changes (a write-off, a re-saved count); its later
 * closings follow instead, and the change is refused when one would go below
 * zero. A club that counts closing stock keeps the behaviour it had.
 *
 * The clubs are created before 223 runs and their `clubs.stock_entry_mode`
 * stays null (the migration writes no row): the name rule decides an unset
 * mode, and a set mode wins over the name.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const pixel = '10000000-0000-0000-0000-000000000223';
const arena = '10000000-0000-0000-0000-000000000224';
const pixelCola = '40000000-0000-0000-0000-000000000223';
const arenaCola = '40000000-0000-0000-0000-000000000224';
const sale = 10000;
const cost = 6000;
let db: PGlite;

async function asOwner<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

const writeOff = (club: string, product: string, quantity: number, date = '2026-10-01') => asOwner(() => db.query(
  `select record_stock_write_off($1, $2, $3, 'shortage', $4, null)`, [club, date, product, quantity],
));
const saveCount = (club: string, product: string, closing: number, sold: number, date = '2026-10-01') => asOwner(() => db.query(
  'select save_closing_stock_counts($1, $2, $3::jsonb)',
  [club, date, JSON.stringify([{ product_id: product, closing_stock: closing, sold_quantity: sold }])],
));

interface CountRow { date: string; previous: number; closing: number; sold: number; income: number; cost: number; profit: number }
const counts = async (club: string, product: string) => (await db.query<CountRow>(
  `select to_char(date, 'YYYY-MM-DD') as date, previous_stock::float8 as previous, closing_stock::float8 as closing,
     sold_quantity::float8 as sold, bar_income::float8 as income, bar_cost::float8 as cost, bar_profit::float8 as profit
   from daily_stock_counts where club_id = $1 and product_id = $2 order by date`, [club, product],
)).rows;
const liveStock = async (product: string) => Number((await db.query<{ s: string }>(
  'select current_stock as s from products where id = $1', [product],
)).rows[0].s);

/** One saved day with its bar amounts, as the integrity trigger requires. */
const countRow = (club: string, product: string, date: string, previous: number, sold: number) => `
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity,
    sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${club}','${date}','${product}',${previous},0,${previous - sold},${sold},
    ${sale},${cost},${sold * sale},${sold * cost},${sold * (sale - cost)});`;

/**
 * Three saved days per club: 1 Oct (20 open, 5 sold, 15 left), 2 Oct (4 sold,
 * 11 left), a purchase of 10 on the skipped 4 Oct, then 5 Oct (21 open, 3
 * sold, 18 left).
 */
async function seedDays() {
  await db.exec(`delete from public.daily_stock_counts where club_id in ('${pixel}','${arena}');`);
  for (const [club, product] of [[pixel, pixelCola], [arena, arenaCola]]) {
    await db.exec(countRow(club, product, '2026-10-01', 20, 5)
      + countRow(club, product, '2026-10-02', 15, 4)
      + countRow(club, product, '2026-10-05', 21, 3));
  }
}

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < '223');
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${pixel}', 'PIXEL Gaming Test'), ('${arena}', 'Arena');
    insert into public.club_memberships (club_id, user_id, role) values ('${pixel}','${owner}','owner'), ('${arena}','${owner}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${pixelCola}','${pixel}','Cola',${sale},${cost},0), ('${arenaCola}','${arena}','Cola',${sale},${cost},0);
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price, sale_price, payment_method) values
      ('${pixel}','2026-10-04','${pixelCola}',10,${cost},${sale},'cash'),
      ('${arena}','2026-10-04','${arenaCola}',10,${cost},${sale},'cash');
  `);
  for (const name of migrationNames().filter((file) => file >= '223')) await db.exec(readMigration(name));
}, 120_000);

beforeEach(seedDays);

afterAll(async () => { await db?.close(); });

describe('stock entry mode per club (223)', () => {
  const later = '10000000-0000-0000-0000-000000000225';
  const modes = async () => Object.fromEntries((await db.query<{ id: string; mode: string | null }>(
    'select id, stock_entry_mode as mode from clubs where id in ($1, $2, $3)', [pixel, arena, later],
  )).rows.map((row) => [row.id, row.mode]));

  it('adds the column without writing a row: existing and new clubs stay unset', async () => {
    expect(await modes()).toEqual({ [pixel]: null, [arena]: null });

    await db.exec(`insert into public.clubs (id, name) values ('${later}', 'Pixel Two');`);
    expect((await modes())[later]).toBeNull();
    await expect(db.exec(`update public.clubs set stock_entry_mode = 'both' where id = '${arena}'`)).rejects.toThrow();

    // Running the migration again leaves every club's mode as it is.
    await db.exec(`update public.clubs set stock_entry_mode = 'sold' where id = '${arena}';`);
    await db.exec(readMigration(migrationNames().find((file) => file.startsWith('223'))!));
    expect(await modes()).toEqual({ [pixel]: null, [arena]: 'sold', [later]: null });
    await db.exec(`update public.clubs set stock_entry_mode = null where id = '${arena}';
      delete from public.clubs where id = '${later}';`);
  });

  it('a set mode wins over the name rule', async () => {
    await db.exec(`update public.clubs set stock_entry_mode = 'closing' where id = '${pixel}';
      update public.clubs set stock_entry_mode = 'sold' where id = '${arena}';`);
    try {
      await writeOff(pixel, pixelCola, 2);
      await writeOff(arena, arenaCola, 2);
      // The Pixel-named club now counts closing stock: later counts kept, sales recomputed.
      expect((await counts(pixel, pixelCola)).map(({ closing, sold }) => ({ closing, sold }))).toEqual([
        { closing: 13, sold: 5 }, { closing: 11, sold: 2 }, { closing: 18, sold: 3 },
      ]);
      // Arena now enters sold quantities: later sales kept, closings moved.
      expect((await counts(arena, arenaCola)).map(({ closing, sold }) => ({ closing, sold }))).toEqual([
        { closing: 13, sold: 5 }, { closing: 9, sold: 4 }, { closing: 16, sold: 3 },
      ]);
    } finally {
      await db.exec(`update public.clubs set stock_entry_mode = null where id in ('${pixel}', '${arena}');`);
    }
  });
});

describe('sold-entry club (unset mode, Pixel name): an earlier change keeps later sales (223)', () => {
  it('a past write-off moves later closings and keeps their sold quantity and bar money', async () => {
    const before = await counts(pixel, pixelCola);
    await writeOff(pixel, pixelCola, 2);
    const after = await counts(pixel, pixelCola);

    expect(after.map(({ date, previous, closing, sold }) => ({ date, previous, closing, sold }))).toEqual([
      { date: '2026-10-01', previous: 20, closing: 13, sold: 5 },
      { date: '2026-10-02', previous: 13, closing: 9, sold: 4 },
      { date: '2026-10-05', previous: 19, closing: 16, sold: 3 },
    ]);
    // Reported sales of the later days are exactly as saved.
    for (const index of [1, 2]) {
      expect(after[index]).toMatchObject({ income: before[index].income, cost: before[index].cost, profit: before[index].profit });
    }
    expect(await liveStock(pixelCola)).toBe(16);
  });

  it('a re-saved earlier count moves later closings and keeps their sales', async () => {
    await saveCount(pixel, pixelCola, 14, 6);
    expect((await counts(pixel, pixelCola)).map(({ previous, closing, sold, income }) => ({ previous, closing, sold, income }))).toEqual([
      { previous: 20, closing: 14, sold: 6, income: 6 * sale },
      { previous: 14, closing: 10, sold: 4, income: 4 * sale },
      { previous: 20, closing: 17, sold: 3, income: 3 * sale },
    ]);
    expect(await liveStock(pixelCola)).toBe(17);
  });

  it('refuses a change that would take a later closing below zero, naming that day, and keeps everything', async () => {
    const before = await counts(pixel, pixelCola);
    const stock = await liveStock(pixelCola);
    const error = await writeOff(pixel, pixelCola, 14).then(
      () => null,
      (caught: unknown) => caught as { code?: string; hint?: string; detail?: string },
    );
    expect(error).toMatchObject({ code: '23514', hint: 'later_stock_below_zero' });
    expect(JSON.parse(error?.detail ?? '{}')).toEqual({ date: '2026-10-02', product_id: pixelCola });
    expect(await counts(pixel, pixelCola)).toEqual(before);
    expect(await liveStock(pixelCola)).toBe(stock);
  });
});

describe('closing-entry club (unset mode, other name) keeps today\'s forward recalculation (223)', () => {
  it('a past write-off keeps later counted closings and recomputes their sales', async () => {
    await writeOff(arena, arenaCola, 2);
    expect((await counts(arena, arenaCola)).map(({ previous, closing, sold, income }) => ({ previous, closing, sold, income }))).toEqual([
      { previous: 20, closing: 13, sold: 5, income: 5 * sale },
      { previous: 13, closing: 11, sold: 2, income: 2 * sale },
      { previous: 21, closing: 18, sold: 3, income: 3 * sale },
    ]);
    expect(await liveStock(arenaCola)).toBe(18);
  });

  it('refuses a change that makes a later count invalid as before', async () => {
    const before = await counts(arena, arenaCola);
    await expect(writeOff(arena, arenaCola, 14)).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(/Historical change makes the saved stock count on 2026-10-02 invalid/),
    });
    expect(await counts(arena, arenaCola)).toEqual(before);
  });
});
