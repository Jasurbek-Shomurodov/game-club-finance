import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { groupCollectionsByRequest, type DayCollectionRow } from '@/lib/calculations/dayReopen';
import { collectClosedDay } from '@/lib/closedDayCollect';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Closing a day on the full replayed schema (COL-R57, docs/plans/close-day-collects-bar.md):
 * `collectClosedDay` calls the real get_collection_balances and collect_money,
 * so the bar till is never collected twice around stock bought after the last
 * count, by later closes or by two at the same moment, and reopening gives
 * the cash back.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000230';
/** One club per scenario of the second suite. */
const twice = '10000000-0000-0000-0000-000000000231';
const reclosed = '10000000-0000-0000-0000-000000000232';
const respent = '10000000-0000-0000-0000-000000000233';
const undone = '10000000-0000-0000-0000-000000000234';
const colaOf = (clubId: string) => clubId.replace('1', '4');
let db: PGlite;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

/** The signed-in owner's `rpc` over the in-memory database, errors as PostgREST returns them. */
const supabase = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const keys = Object.keys(args);
    const list = keys.map((key, index) => `${key} => $${index + 1}${key === 'p_amounts' ? '::jsonb' : ''}`).join(', ');
    const values = keys.map((key) => (key === 'p_amounts' ? JSON.stringify(args[key]) : args[key]));
    try {
      const { rows } = await signedIn(() => db.query<{ value: unknown }>(`select public.${name}(${list}) as value`, values));
      return { data: rows[0].value, error: null };
    } catch (error) {
      const { code, message, hint } = error as { code?: string; message: string; hint?: string };
      return { data: null, error: { code, message, hint } };
    }
  },
} as unknown as SupabaseClient;

const count = (date: string, barIncome: number, clubId = club) => db.exec(`
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${clubId}','${date}','${colaOf(clubId)}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`);
const buy = (date: string, cost: number, clubId = club) => db.exec(`
  insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${clubId}','${date}','${colaOf(clubId)}',1,${cost});`);
const barCollected = async (clubId = club) => Number((await db.query<{ total: string }>(
  `select coalesce(sum(amount), 0) as total from public.money_collections where club_id = $1 and payment_method = 'bar'`, [clubId],
)).rows[0].total);
const reopen = async (date: string, clubId = club) => {
  const { rows } = await db.query<DayCollectionRow>(
    'select request_id, payment_method, amount from public.money_collections where club_id = $1 and date = $2 order by created_at', [clubId, date],
  );
  const requests = groupCollectionsByRequest(rows);
  for (const { requestId } of requests) {
    expect(await supabase.rpc('delete_money_collection', { p_club_id: clubId, p_request_id: requestId })).toEqual({ data: true, error: null });
  }
  return requests.map(({ amounts }) => amounts);
};

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`insert into auth.users values ('${owner}','o@x.test');`);
  for (const id of [club, twice, reclosed, respent, undone]) {
    await db.exec(`
      insert into public.clubs (id, name, business_day_start_hour) values ('${id}', 'Club ${id.slice(-3)}', 6);
      insert into public.club_memberships (club_id, user_id, role) values ('${id}','${owner}','owner');
      insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${colaOf(id)}','${id}','Cola',10000,5000,0);
    `);
  }
  await db.exec(`
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2026-12-02',100000,0,0,0,'${owner}');
  `);
  // Counted through 2 Dec: 936 501 in the bar till. 3 Dec: 500 000 of stock bought from it, not counted yet.
  await count('2026-12-01', 268_001);
  await count('2026-12-02', 668_500);
  await buy('2026-12-03', 500_000);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('closing a day collects the bar till (full schema)', () => {
  it('takes what is really in the bar till, not the cash an uncounted later purchase spent', async () => {
    expect(await collectClosedDay(supabase, club, '2026-12-02')).toEqual({
      taken: { cash: 100_000, bar: 436_501 }, collectFailed: false, barCollectFailed: false,
    });
  });

  it('collects nothing more from the same till, through this day or the open one', async () => {
    // The collect cap still adds the 500 000 purchase back; the till itself is empty.
    for (const date of ['2026-12-02', '2026-12-03', '2026-12-01']) {
      expect(await collectClosedDay(supabase, club, date)).toEqual({ taken: {}, collectFailed: false, barCollectFailed: false });
    }
    expect(await barCollected()).toBe(436_501);
  });

  it('takes only new money after another purchase and the counts, so the total equals sales less stock', async () => {
    await buy('2026-12-04', 200_000);
    await count('2026-12-03', 600_000);
    // 936 501 + 600 000 sold - 700 000 bought - 436 501 collected = 400 000.
    expect((await collectClosedDay(supabase, club, '2026-12-03')).taken).toEqual({ bar: 400_000 });
    await count('2026-12-04', 50_000);
    expect((await collectClosedDay(supabase, club, '2026-12-04')).taken).toEqual({ bar: 50_000 });
    expect(await barCollected()).toBe(268_001 + 668_500 + 600_000 + 50_000 - 500_000 - 200_000);
  });

  it('gives a reopened day\'s cash back to both tills, and the next close takes it again', async () => {
    expect(await reopen('2026-12-02')).toEqual([{ cash: 100_000 }, { bar: 436_501 }]);
    expect(await collectClosedDay(supabase, club, '2026-12-02')).toEqual({
      taken: { cash: 100_000, bar: 436_501 }, collectFailed: false, barCollectFailed: false,
    });
  });
});

describe('two closes and the bar\'s request id (full schema)', () => {
  const nothing = { taken: {}, collectFailed: false, barCollectFailed: false };
  const barTaken = (amount: number) => ({ taken: { bar: amount }, collectFailed: false, barCollectFailed: false });
  const barRequestId = async (clubId: string) => (await db.query<{ request_id: string }>(
    'select request_id from public.money_collections where club_id = $1 order by created_at desc limit 1', [clubId],
  )).rows[0].request_id;

  it('collects the bar once when two closes read the same state, with a later purchase not counted yet', async () => {
    await count('2026-12-02', 936_501, twice);
    await buy('2026-12-03', 500_000, twice);
    // The first close has read the tills; the second runs in full before the first one collects.
    let second: Awaited<ReturnType<typeof collectClosedDay>> | null = null;
    const first = await collectClosedDay({
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === 'collect_money' && !second) second = await collectClosedDay(supabase, twice, '2026-12-02');
        return supabase.rpc(name, args);
      },
    } as unknown as SupabaseClient, twice, '2026-12-02');
    expect(second).toEqual(barTaken(436_501));
    expect(first).toEqual(nothing);
    expect(await barCollected(twice)).toBe(436_501);
    // The database's own cap would have let a second id through: 500 000 may still be collected.
    const { data } = await supabase.rpc('get_collection_balances', { p_club_id: twice, p_date: '2026-12-02' });
    expect(data).toMatchObject({ bar: { till: 500_000, shown_till: 0 } });
  });

  it('collects again after a reopen, under the same id', async () => {
    await count('2026-12-02', 300_000, reclosed);
    expect(await collectClosedDay(supabase, reclosed, '2026-12-02')).toEqual(barTaken(300_000));
    const id = await barRequestId(reclosed);
    expect(await reopen('2026-12-02', reclosed)).toEqual([{ bar: 300_000 }]);
    expect(await barCollected(reclosed)).toBe(0);
    expect(await collectClosedDay(supabase, reclosed, '2026-12-02')).toEqual(barTaken(300_000));
    expect(await barRequestId(reclosed)).toBe(id);
    expect(await barCollected(reclosed)).toBe(300_000);
  });

  it('collects new sales of the same sum after the collected money was spent', async () => {
    await count('2026-12-01', 300_000, respent);
    expect(await collectClosedDay(supabase, respent, '2026-12-02')).toEqual(barTaken(300_000));
    await signedIn(() => db.query(
      `insert into public.expenses (club_id, date, category, amount, payment_method, payment_source, paid_from_collected, comment, created_by)
       values ($1, '2026-12-02', 'supplies', 300000, 'cash', 'bar', true, 'Paid from collected bar money', $2)`, [respent, owner],
    ));
    await count('2026-12-02', 300_000, respent);
    expect(await collectClosedDay(supabase, respent, '2026-12-02')).toEqual(barTaken(300_000));
    expect(await barCollected(respent)).toBe(600_000);
  });

  it('says so when a collection undone on its own leaves money under an id already stored', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await count('2026-12-01', 300_000, undone);
    await collectClosedDay(supabase, undone, '2026-12-02');
    const firstId = await barRequestId(undone);
    await count('2026-12-02', 300_000, undone);
    await collectClosedDay(supabase, undone, '2026-12-02');
    expect(await barCollected(undone)).toBe(600_000);
    // Undone on Collected: the state is again the one the second collection was taken from.
    await supabase.rpc('delete_money_collection', { p_club_id: undone, p_request_id: firstId });
    expect(await collectClosedDay(supabase, undone, '2026-12-02')).toEqual({ taken: {}, collectFailed: false, barCollectFailed: true });
    expect(await barCollected(undone)).toBe(300_000);
    error.mockRestore();
  });
});
