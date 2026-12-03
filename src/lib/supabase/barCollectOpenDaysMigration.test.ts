import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 205 on the full replayed schema: a bar collection is capped only
 * by the days up to the last counted day (a day still open, its purchases in
 * but its stock count not, no longer caps every earlier day at zero), the
 * Game Club methods keep every later day, and get_bar_day_money reads one
 * day's bar flows for the Collect form.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const stranger = '00000000-0000-0000-0000-000000000002';
// The Algoritm case of 3 Dec 2026.
const club = '10000000-0000-0000-0000-000000000205';
// A club for one day's flows.
const flowsClub = '10000000-0000-0000-0000-000000002051';
const cola = '40000000-0000-0000-0000-000000000205';
const chips = '40000000-0000-0000-0000-000000002051';
const note = ' one bar day ';
let db: PGlite;
let nextId = 1;
const newId = () => `20500000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>, user = owner): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

const count = (clubId: string, product: string, date: string, barIncome: number) => `
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${clubId}','${date}','${product}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`;

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}', 'Algoritm', 6), ('${flowsClub}', 'Flows', 6);
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${flowsClub}','${owner}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${cola}','${club}','Cola',10000,5000,0), ('${chips}','${flowsClub}','Chips',10000,5000,0);
    -- Bar till: 1 Dec 268 001, 2 Dec 936 501, 3 Dec -8 498 (bought, not counted yet).
    ${count(club, cola, '2026-12-01', 268_001)}
    ${count(club, cola, '2026-12-02', 668_500)}
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${club}','2026-12-03','${cola}',1,944999);
    -- Game Club cash: 100 000 on 1 Dec, 60 000 spent on 3 Dec.
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2026-12-01',100000,0,0,0,'${owner}');
    insert into public.expenses (id, club_id, date, amount, category, payment_method, comment, created_by)
      values ('${newId()}','${club}','2026-12-03',60000,'cleaning','cash','${note}','${owner}');

    -- One day of every bar flow (20 Nov) and an uncounted later day (5 Dec).
    ${count(flowsClub, chips, '2026-11-20', 500_000)}
    insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values
      ('${flowsClub}','2026-11-20','${chips}',2,50000), ('${flowsClub}','2026-12-05','${chips}',1,7000);
    insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by) values
      ('${newId()}','${flowsClub}','2026-11-20',30000,'cleaning','cash','bar','${note}','${owner}');
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by) values
      ('${newId()}','${flowsClub}','deposit','2026-11-01','bar',null,40000,'${note}','2026-11-20','${owner}'),
      ('${newId()}','${flowsClub}','return','2026-11-01','bar',null,10000,'${note}','2026-11-20','${owner}');
    insert into public.owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, created_at) values
      ('${flowsClub}','2026-11-01','bar',null,20000,'${note}','${owner}','2026-11-20 12:00:00+05'),
      ('${flowsClub}','2026-11-01','bar',null,9000,'${note}','${owner}','2026-12-05 12:00:00+05');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const balances = (date: string, clubId = club) => signedIn(() => db.query<{ b: Record<string, Record<string, number>> }>(
  'select get_collection_balances($1, $2) as b', [clubId, date],
)).then((result) => result.rows[0].b);
const collect = (date: string, amounts: Record<string, number>, clubId = club) => signedIn(() => db.query(
  'select collect_money($1, $2, $3, $4::jsonb, null)', [clubId, newId(), date, JSON.stringify(amounts)],
));
const dayMoney = (date: string, clubId = flowsClub, user = owner) => signedIn(() => db.query<{ m: Record<string, unknown> }>(
  'select get_bar_day_money($1, $2) as m', [clubId, date],
), user).then((result) => result.rows[0].m);
const tillShort = { message: expect.stringMatching(/insufficient payment method balance/i), code: 'P0001' };

describe('an open day\'s stock purchases do not cap a bar collection (205)', () => {
  const countedThrough = () => db.query<{ d: string | null }>(
    `select to_char(bar_counted_through($1), 'YYYY-MM-DD') as d`, [club],
  ).then((result) => result.rows[0].d);

  it('reads the last counted day as the latest stock count that sold something', async () => {
    expect(await countedThrough()).toBe('2026-12-02');
  });

  it('offers each day its till without the open day\'s purchases', async () => {
    expect((await balances('2026-12-01')).bar).toMatchObject({ till: 268_001 });
    expect((await balances('2026-12-02')).bar).toMatchObject({ till: 936_501 });
    // The open day: its purchase waits for its sales.
    expect((await balances('2026-12-03')).bar).toMatchObject({ till: 936_501 });
  });

  it('keeps every later day for Game Club methods', async () => {
    // 100 000 on 1 Dec, but 3 Dec spends 60 000 of it.
    expect((await balances('2026-12-01')).cash).toMatchObject({ till: 40_000 });
    await expect(collect('2026-12-01', { cash: 40_001 })).rejects.toMatchObject(tillShort);
  });

  it('does not count a day a write-off saved a row for', async () => {
    // A write-off on the open day saves a row that sold nothing (188).
    await signedIn(() => db.query(
      `select record_stock_write_off($1, '2026-12-03', $2, 'expired', 1, 'went off')`, [club, cola],
    ));
    expect((await db.query<{ n: number }>(
      `select count(*)::int as n from daily_stock_counts where club_id = $1 and date = '2026-12-03'`, [club],
    )).rows[0].n).toBe(1);
    expect(await countedThrough()).toBe('2026-12-02');
    expect((await balances('2026-12-01')).bar).toMatchObject({ till: 268_001 });
    expect((await balances('2026-12-02')).bar).toMatchObject({ till: 936_501 });
    expect(await dayMoney('2026-12-03', club)).toMatchObject({ counted: false, sales: 0, purchases: 944_999 });
  });

  it('never lets cash collected on the open day be collected again through an earlier day', async () => {
    await expect(collect('2026-12-03', { bar: 936_502 })).rejects.toMatchObject(tillShort);
    // "Take all" on the open day.
    await collect('2026-12-03', { bar: 936_501 });
    expect((await balances('2026-12-03')).bar).toMatchObject({ till: 0, collected: 936_501 });
    expect((await balances('2026-12-02')).bar).toMatchObject({ till: 0 });
    expect((await balances('2026-12-01')).bar).toMatchObject({ till: 0 });
    await expect(collect('2026-12-02', { bar: 1 })).rejects.toMatchObject(tillShort);
    await expect(collect('2026-12-01', { bar: 1 })).rejects.toMatchObject(tillShort);
  });

  it('counts the purchase again once the open day is counted', async () => {
    // The day's count replaces the write-off's row.
    await db.exec(`delete from daily_stock_counts where club_id = '${club}' and date = '2026-12-03'`);
    await db.exec(count(club, cola, '2026-12-03', 20_000));
    expect(await countedThrough()).toBe('2026-12-03');
    // 3 Dec: 936 501 - 944 999 bought + 20 000 sold - 936 501 collected = -924 999, so nothing more on any day.
    expect((await balances('2026-12-03')).bar).toMatchObject({ till: 0 });
    expect((await balances('2026-12-02')).bar).toMatchObject({ till: 0 });
  });
});

describe('a bar collection with an open day that also spent bar cash (205)', () => {
  const clubC = '10000000-0000-0000-0000-000000002052';
  const cake = '40000000-0000-0000-0000-000000002052';
  const collectC = (date: string, amount: number) => collect(date, { bar: amount }, clubC);

  it('keeps an open day\'s bar expense in the cap; only its purchases wait', async () => {
    await db.exec(`
      insert into public.clubs (id, name, business_day_start_hour) values ('${clubC}', 'Open day', 6);
      insert into public.club_memberships (club_id, user_id, role) values ('${clubC}','${owner}','owner');
      insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cake}','${clubC}','Cake',10000,5000,0);
      ${count(clubC, cake, '2026-12-01', 300_000)}
      insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${clubC}','2026-12-02','${cake}',1,500000);
      insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by)
        values ('${newId()}','${clubC}','2026-12-02',100000,'cleaning','cash','bar','${note}','${owner}');
    `);
    expect((await balances('2026-12-01', clubC)).bar).toMatchObject({ till: 200_000 });
    expect((await balances('2026-12-02', clubC)).bar).toMatchObject({ till: 200_000 });
    await expect(collectC('2026-12-01', 200_001)).rejects.toMatchObject(tillShort);
    await collectC('2026-12-01', 200_000);
    expect((await balances('2026-12-02', clubC)).bar).toMatchObject({ till: 0 });
  });
});

describe('get_bar_day_money (205)', () => {
  it('reads one day\'s bar flows, the same as the bar till', async () => {
    expect(await dayMoney('2026-11-20')).toEqual({
      sales: 500_000, counted: true, purchases: 100_000, expenses: 30_000, reserve: 30_000, withdrawals: 20_000, collected: 0,
    });
  });

  it('counts bar collections dated that day', async () => {
    // Till on 20 Nov: 500 000 - 100 000 - 30 000 - 30 000 - 20 000 = 320 000.
    expect((await balances('2026-11-20', flowsClub)).bar).toMatchObject({ till: 320_000 });
    await collect('2026-11-20', { bar: 100_000 }, flowsClub);
    expect(await dayMoney('2026-11-20')).toMatchObject({ collected: 100_000 });
  });

  it('ignores bar withdrawals from 2026-12-04 on and reads an open day as not counted', async () => {
    expect(await dayMoney('2026-12-05')).toEqual({
      sales: 0, counted: false, purchases: 7_000, expenses: 0, reserve: 0, withdrawals: 0, collected: 0,
    });
  });

  it('refuses anyone outside the club', async () => {
    await expect(dayMoney('2026-11-20', flowsClub, stranger)).rejects.toMatchObject({ code: '42501' });
    await expect(db.query('select get_bar_day_money($1, $2)', [flowsClub, '2026-11-20'])).rejects.toMatchObject({ code: '42501' });
  });
});
