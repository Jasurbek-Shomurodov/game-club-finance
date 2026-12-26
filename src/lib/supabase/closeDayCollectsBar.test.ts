import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { groupCollectionsByRequest, type DayCollectionRow } from '@/lib/calculations/dayReopen';
import { COLLECTIONS_MARKED_FROM } from '@/lib/calculations/collectedMoney';
import { planDayClose } from '@/lib/calculations/dayCloseMoney';
import { collectClosedDay, recollectClosedDays } from '@/lib/closedDayCollect';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';
import { fetchDayCloseLedger } from './moneyCollections';

/**
 * Closing a day on the full replayed schema (COL-R57, docs/plans/close-collects-own-day.md):
 * `collectClosedDay` calls the real get_day_close_ledger and collect_day_money, so
 * a close takes its own day's money only, in any order of closing, no money is
 * collected twice (around stock bought after the last count, by later closes
 * or by two at the same moment), and reopening gives the money back.
 */

const owner = '00000000-0000-0000-0000-000000000001';
/** A signed-in user of no club here. */
const other = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000230';
/** One club per scenario of the second suite. */
const twice = '10000000-0000-0000-0000-000000000231';
const reclosed = '10000000-0000-0000-0000-000000000232';
const respent = '10000000-0000-0000-0000-000000000233';
const undone = '10000000-0000-0000-0000-000000000234';
/** And per scenario of the third. */
const [anyOrder, swept, racing, carried, recollected, stranger, byHand, carriedByHand, marked, algoritm, oldBar, afterMark] = ['235', '236', '237', '238', '239', '240', '241', '242', '243', '244', '245', '246'].map((id) => `10000000-0000-0000-0000-000000000${id}`);
const colaOf = (clubId: string) => clubId.replace('1', '4');
let db: PGlite;

async function signedIn<T>(work: () => Promise<T>, user = owner): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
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
  // The one table a recollect reads: whether the day is still closed.
  from: () => {
    const filters: unknown[] = [];
    const builder = {
      select: () => builder,
      eq: (_column: string, value: unknown) => { filters.push(value); return builder; },
      maybeSingle: async () => ({
        data: (await db.query('select date::text from public.daily_cash_collections where club_id = $1 and date = $2', filters)).rows[0] ?? null, error: null,
      }),
    };
    return builder;
  },
} as unknown as SupabaseClient;

const count = (date: string, barIncome: number, clubId = club) => db.exec(`
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${clubId}','${date}','${colaOf(clubId)}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`);
const buy = (date: string, cost: number, clubId = club) => db.exec(`
  insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${clubId}','${date}','${colaOf(clubId)}',1,${cost});`);
const recount = (date: string, barIncome: number, clubId = club) => db.query(
  'update public.daily_stock_counts set sold_quantity = $3, previous_stock = $3, bar_income = $3, bar_profit = $3 where club_id = $1 and date = $2', [clubId, date, barIncome]);
const income = (clubId: string, date: string, amounts: { cash?: number; terminal?: number; playstation?: number; qr?: number }) => db.query(
  `insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, qr_income, created_by)
   values ($1, $2, $3, $4, 0, $5, $6, $7)`, [clubId, date, amounts.cash ?? 0, amounts.terminal ?? 0, amounts.playstation ?? 0, amounts.qr ?? null, owner]);
const spend = (clubId: string, date: string, amount: number, method = 'cash') => signedIn(() => db.query(
  `insert into public.expenses (club_id, date, category, amount, payment_method, payment_source, comment, created_by)
   values ($1, $2, 'supplies', $3, $4, 'game_club', 'Paid from the till that day', $5)`, [clubId, date, amount, method, owner]));
const tick = (clubId: string, date: string) => db.query(
  'insert into public.daily_cash_collections (club_id, date, collected_by) values ($1, $2, $3)', [clubId, date, owner]);
const tills = async (clubId: string, date: string) => {
  const { data } = await supabase.rpc('get_collection_balances', { p_club_id: clubId, p_date: date });
  const balances = data as Record<string, { till: number; shown_till?: number }>;
  return Object.fromEntries(Object.entries(balances)
    .map(([line, row]): [string, number] => [line, Number(row.shown_till ?? row.till)]).filter(([, amount]) => amount !== 0));
};
const collectedTotal = async (clubId: string) => Number((await db.query<{ total: string }>(
  'select coalesce(sum(amount), 0) as total from public.money_collections where club_id = $1', [clubId])).rows[0].total);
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
  await db.exec(`insert into auth.users values ('${owner}','o@x.test'), ('${other}','n@x.test');`);
  for (const id of [club, twice, reclosed, respent, undone, anyOrder, swept, racing, carried, recollected, stranger, byHand, carriedByHand, marked, algoritm, oldBar, afterMark]) {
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

describe('closing a day collects its bar money (full schema)', () => {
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

  it('gives each day its own money after another purchase and the counts, and the total equals sales less stock', async () => {
    await buy('2026-12-04', 200_000);
    await count('2026-12-03', 600_000);
    await count('2026-12-04', 50_000);
    // The 3rd: 600 000 sold less 500 000 of stock. The 4th bought more than it sold. The 1st is still open.
    expect((await collectClosedDay(supabase, club, '2026-12-03')).taken).toEqual({ bar: 100_000 });
    expect((await collectClosedDay(supabase, club, '2026-12-04')).taken).toEqual({});
    expect((await collectClosedDay(supabase, club, '2026-12-01')).taken).toEqual({ bar: 268_001 });
    // What the 4th overspent comes off the last day still to be taken.
    expect((await collectClosedDay(supabase, club, '2026-12-02')).taken).toEqual({ bar: 81_999 });
    expect(await barCollected()).toBe(268_001 + 668_500 + 600_000 + 50_000 - 500_000 - 200_000);
    expect(await tills(club, '2026-12-04')).toEqual({});
  });

  it('gives a reopened day\'s cash back to both tills, and the next close takes it again', async () => {
    expect(await reopen('2026-12-02')).toEqual([{ cash: 100_000 }, { bar: 436_501 }, { bar: 81_999 }]);
    expect(await collectClosedDay(supabase, club, '2026-12-02')).toEqual({
      taken: { cash: 100_000, bar: 518_500 }, collectFailed: false, barCollectFailed: false,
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
        if (name === 'collect_day_money' && !second) second = await collectClosedDay(supabase, twice, '2026-12-02');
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

  it('collects new sales of the same sum on the same day after the collected money was spent', async () => {
    await count('2026-12-02', 300_000, respent);
    expect(await collectClosedDay(supabase, respent, '2026-12-02')).toEqual(barTaken(300_000));
    await signedIn(() => db.query(
      `insert into public.expenses (club_id, date, category, amount, payment_method, payment_source, paid_from_collected, comment, created_by)
       values ($1, '2026-12-02', 'supplies', 300000, 'cash', 'bar', true, 'Paid from collected bar money', $2)`, [respent, owner],
    ));
    await recount('2026-12-02', 600_000, respent);
    expect(await collectClosedDay(supabase, respent, '2026-12-02')).toEqual(barTaken(300_000));
    expect(await barCollected(respent)).toBe(600_000);
  });

  it('collects again what a collection undone on its own gave back, whichever of two equal ones it was', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await count('2026-12-02', 300_000, undone);
    await collectClosedDay(supabase, undone, '2026-12-02');
    const firstId = await barRequestId(undone);
    await recount('2026-12-02', 600_000, undone);
    await collectClosedDay(supabase, undone, '2026-12-02');
    expect(await barCollected(undone)).toBe(600_000);
    await supabase.rpc('delete_money_collection', { p_club_id: undone, p_request_id: firstId });
    expect(await collectClosedDay(supabase, undone, '2026-12-02')).toEqual(barTaken(300_000));
    expect(await barCollected(undone)).toBe(600_000);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('a close takes only its own day (full schema)', () => {
  const nothing = { taken: {}, collectFailed: false, barCollectFailed: false };
  const DAYS = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  const collectByHand = async (clubId: string, requestId: string, date: string, amounts: Record<string, number>) => {
    expect(await supabase.rpc('collect_money', { p_club_id: clubId, p_request_id: requestId, p_date: date, p_amounts: amounts, p_comment: null })).toEqual({ data: true, error: null });
  };
  const madeAt = (requestId: string, at: string) => db.query('update public.money_collections set created_at = $2 where request_id = $1', [requestId, at]);
  /** What a close before 249 stored: `collect_money` with no mark, created before the marks began. */
  const oldClose = async (clubId: string, requestId: string, date: string, amounts: Record<string, number>) => {
    await collectByHand(clubId, requestId, date, amounts);
    await madeAt(requestId, `${date}T20:00:00Z`);
  };

  it('collects each open day when it is closed, in any order, as the confirm said, and the same in all', async () => {
    await income(anyOrder, DAYS[0], { cash: 400_000, terminal: 1_000_000, playstation: 45_000 });
    await count(DAYS[0], 60_000, anyOrder);
    // Expenses above the day's income: nothing of its own, and it eats into the others.
    await income(anyOrder, DAYS[1], { cash: 50_000 });
    await spend(anyOrder, DAYS[1], 150_000);
    // QR money is in Terminal (243).
    await db.query('update public.clubs set qr_income_from = $2 where id = $1', [anyOrder, DAYS[2]]);
    await income(anyOrder, DAYS[2], { cash: 200_000, terminal: 300_000, qr: 55_000 });
    await count(DAYS[2], 80_000, anyOrder);
    // A day whose stock is not counted: a purchase, no sales.
    await buy(DAYS[3], 20_000, anyOrder);

    const inTill = { cash: 500_000, terminal: 1_355_000, playstation: 45_000, bar: 120_000 };
    expect(await tills(anyOrder, DAYS[3])).toEqual(inTill);
    const alone: Record<string, unknown> = {
      // 100 000 of its 400 000 cash was spent on the 2nd.
      [DAYS[0]]: { cash: 300_000, terminal: 1_000_000, playstation: 45_000, bar: 60_000 },
      [DAYS[1]]: {},
      [DAYS[2]]: { cash: 200_000, terminal: 355_000, bar: 80_000 },
      [DAYS[3]]: {},
    };
    for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1], [1, 3, 2, 0]]) {
      for (const [index, day] of order.map((position) => DAYS[position]).entries()) {
        const plan = planDayClose(await fetchDayCloseLedger(supabase, anyOrder, day), day);
        const result = await collectClosedDay(supabase, anyOrder, day);
        expect(result).toEqual({ taken: { ...plan.gameClub, ...(plan.bar > 0 ? { bar: plan.bar } : {}) }, collectFailed: false, barCollectFailed: false });
        if (index === 0) expect(result.taken).toEqual(alone[day]);
      }
      expect(await tills(anyOrder, DAYS[3])).toEqual({});
      expect(await collectedTotal(anyOrder)).toBe(500_000 + 1_355_000 + 45_000 + 120_000);
      for (const day of DAYS) await reopen(day, anyOrder);
      expect(await tills(anyOrder, DAYS[3])).toEqual(inTill);
    }
  });

  it('collects nothing, without a failure, on days an old close already swept', async () => {
    await income(swept, DAYS[0], { terminal: 2_000_000 });
    await income(swept, DAYS[1], { terminal: 1_555_000 });
    await income(swept, DAYS[2], { terminal: 2_000_000 });
    await oldClose(swept, '23600000-0000-0000-0000-000000000001', DAYS[2], { terminal: 5_555_000 });
    for (const day of DAYS) expect(await collectClosedDay(supabase, swept, day)).toEqual(nothing);
    // New money of a later day is that day's alone.
    await income(swept, DAYS[3], { terminal: 100_000 });
    expect((await collectClosedDay(supabase, swept, DAYS[1])).taken).toEqual({});
    expect((await collectClosedDay(supabase, swept, DAYS[3])).taken).toEqual({ terminal: 100_000 });
  });

  it('collects both sides once when two closes run at the same moment with other days\' money in the till', async () => {
    for (const day of [DAYS[0], DAYS[1]]) {
      await income(racing, day, { cash: 300_000 });
      await count(day, 90_000, racing);
    }
    // Before each of the first close's collects, another close runs in full.
    const others: unknown[] = [];
    const first = await collectClosedDay({
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === 'collect_day_money') others.push((await collectClosedDay(supabase, racing, DAYS[1])).taken);
        return supabase.rpc(name, args);
      },
    } as unknown as SupabaseClient, racing, DAYS[1]);
    expect(first).toEqual(nothing);
    expect(others).toEqual([{ cash: 300_000, bar: 90_000 }]);
    expect(await tills(racing, DAYS[1])).toEqual({ cash: 300_000, bar: 90_000 });
  });

  it('leaves the bar money carried over from November in the till, for Collect money to take', async () => {
    await db.query(`insert into public.owner_profit_carryovers (id, club_id, from_month, source, payment_method, amount, created_by)
      values ('23800000-0000-0000-0000-000000000001', $1, '2026-11-01', 'bar', null, 500000, $2)`, [carried, owner]);
    await count(DAYS[0], 40_000, carried);
    const plan = planDayClose(await fetchDayCloseLedger(supabase, carried, DAYS[0]), DAYS[0]);
    expect(plan).toEqual({ gameClub: {}, bar: 40_000, openDays: [], rest: { gameClub: 0, bar: 500_000 } });
    expect((await collectClosedDay(supabase, carried, DAYS[0])).taken).toEqual({ bar: 40_000 });
    expect(await tills(carried, DAYS[0])).toEqual({ bar: 500_000 });
    expect((await supabase.rpc('collect_money', {
      p_club_id: carried, p_request_id: '23800000-0000-0000-0000-000000000002', p_date: DAYS[0], p_amounts: { bar: 500_000 }, p_comment: null,
    })).error).toBeNull();
    // Taken by hand it was the carried money, not the day's: more bar money of the day is still collected.
    await recount(DAYS[0], 70_000, carried);
    expect((await collectClosedDay(supabase, carried, DAYS[0])).taken).toEqual({ bar: 30_000 });
  });

  it('collects money that comes back into the closed days that were short of it, later ones too, and leaves an open day\'s', async () => {
    await income(recollected, DAYS[0], { cash: 100_000 });
    await spend(recollected, DAYS[0], 100_000);
    await income(recollected, DAYS[2], { cash: 300_000 });
    await spend(recollected, DAYS[3], 200_000);
    await tick(recollected, DAYS[2]);
    expect((await collectClosedDay(supabase, recollected, DAYS[2])).taken).toEqual({ cash: 100_000 });
    // The expense of the 1st, an open day, is deleted: the 3rd is still short of 200 000 and closed.
    await signedIn(() => db.query('delete from public.expenses where club_id = $1 and date = $2', [recollected, DAYS[0]]));
    expect(await recollectClosedDays(supabase, recollected, [DAYS[0]])).toEqual([{ date: DAYS[2], taken: { cash: 100_000 } }]);
    // Then the 4th's: the 3rd gets its last 100 000, the open 1st keeps its own.
    await signedIn(() => db.query('delete from public.expenses where club_id = $1 and date = $2', [recollected, DAYS[3]]));
    expect(await recollectClosedDays(supabase, recollected, [DAYS[3]])).toEqual([{ date: DAYS[2], taken: { cash: 100_000 } }]);
    expect(await recollectClosedDays(supabase, recollected, [DAYS[3]])).toEqual([]);
    expect(await tills(recollected, DAYS[3])).toEqual({ cash: 100_000 });
  });

  it('collects all of a day after older money was taken by hand on it, and nothing of the older day later (review case A)', async () => {
    await income(byHand, DAYS[0], { cash: 700_000 });
    await collectByHand(byHand, '24100000-0000-0000-0000-000000000001', DAYS[1], { cash: 700_000 });
    await income(byHand, DAYS[1], { cash: 600_000 });
    expect((await collectClosedDay(supabase, byHand, DAYS[1])).taken).toEqual({ cash: 600_000 });
    expect(await collectClosedDay(supabase, byHand, DAYS[0])).toEqual(nothing);
    // The day now holds a collection by hand and one of its own. Undoing either gives its own money back.
    const requests = async () => (await db.query<{ request_id: string; own_day: boolean }>(
      'select request_id, own_day from public.money_collections where club_id = $1 order by own_day', [byHand])).rows;
    expect((await requests()).map((row) => row.own_day)).toEqual([false, true]);
    const [hand, own] = await requests();
    await supabase.rpc('delete_money_collection', { p_club_id: byHand, p_request_id: own.request_id });
    expect((await collectClosedDay(supabase, byHand, DAYS[0])).taken).toEqual({});
    expect((await collectClosedDay(supabase, byHand, DAYS[1])).taken).toEqual({ cash: 600_000 });
    await supabase.rpc('delete_money_collection', { p_club_id: byHand, p_request_id: hand.request_id });
    expect((await collectClosedDay(supabase, byHand, DAYS[1])).taken).toEqual({});
    expect((await collectClosedDay(supabase, byHand, DAYS[0])).taken).toEqual({ cash: 700_000 });
  });

  it('collects an earlier bar day in full after the carried money was taken by hand on a later one (review cases B and B2)', async () => {
    await db.query(`insert into public.owner_profit_carryovers (id, club_id, from_month, source, payment_method, amount, created_by)
      values ('24200000-0000-0000-0000-000000000001', $1, '2026-11-01', 'bar', null, 9190000, $2)`, [carriedByHand, owner]);
    await count(DAYS[1], 800_000, carriedByHand);
    await count(DAYS[2], 500_000, carriedByHand);
    expect((await collectClosedDay(supabase, carriedByHand, DAYS[2])).taken).toEqual({ bar: 500_000 });
    // 1 000 000 of it on the 4th, whose own sales are counted only afterwards.
    await collectByHand(carriedByHand, '24200000-0000-0000-0000-000000000002', DAYS[2], { bar: 8_190_000 });
    await collectByHand(carriedByHand, '24200000-0000-0000-0000-000000000003', DAYS[3], { bar: 1_000_000 });
    expect((await collectClosedDay(supabase, carriedByHand, DAYS[1])).taken).toEqual({ bar: 800_000 });
    await count(DAYS[3], 40_000, carriedByHand);
    expect((await collectClosedDay(supabase, carriedByHand, DAYS[3])).taken).toEqual({ bar: 40_000 });
    expect(await tills(carriedByHand, DAYS[3])).toEqual({});
  });

  describe('collections from before the marks (250), Algoritm\'s 18 to 21 December', () => {
    const [D18, D19, D20, D21] = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'];
    const close = async (date: string) => {
      await tick(algoritm, date);
      const result = await collectClosedDay(supabase, algoritm, date);
      expect(result).toMatchObject({ collectFailed: false, barCollectFailed: false });
      return result.taken;
    };
    const open = async (date: string) => {
      await db.query('delete from public.daily_cash_collections where club_id = $1 and date = $2', [algoritm, date]);
      await reopen(date, algoritm);
    };
    const setCash = (date: string, cash: number) => db.query('update public.daily_cash_entries set cash_income = $3 where club_id = $1 and date = $2', [algoritm, date, cash]);
    const left = async (date: string) => planDayClose(await fetchDayCloseLedger(supabase, algoritm, date), date).openDays;

    beforeAll(async () => {
      await income(algoritm, D18, { cash: 944_000, terminal: 3_250_000 });
      await income(algoritm, D19, { cash: 3_634_000, terminal: 1_416_000 });
      await income(algoritm, D20, { cash: 1_796_000, terminal: 889_000 });
      // The 20th was closed with the 18th and the 19th open and swept all three; the 21st then took its own.
      await tick(algoritm, D20);
      await oldClose(algoritm, '24400000-0000-0000-0000-000000000001', D20, { cash: 6_374_000, terminal: 5_555_000 });
      await income(algoritm, D21, { cash: 811_000, terminal: 1_740_000 });
      await tick(algoritm, D21);
      await oldClose(algoritm, '24400000-0000-0000-0000-000000000002', D21, { cash: 811_000, terminal: 1_740_000 });
    });

    it('takes nothing for the swept days while the close that swept them stands', async () => {
      expect(await left(D21)).toEqual([]);
      for (const day of [D18, D19, D20, D21]) expect(await collectClosedDay(supabase, algoritm, day)).toEqual(nothing);
      expect(await recollectClosedDays(supabase, algoritm, [D18, D19])).toEqual([]);
    });

    it('leaves income raised on an open swept day to the open days, never to a closed one', async () => {
      await setCash(D19, 3_734_000);
      expect(await recollectClosedDays(supabase, algoritm, [D19])).toEqual([]);
      expect(await left(D21)).toEqual([{ date: D19, gameClub: 100_000, bar: 0 }]);
      expect(await close(D19)).toEqual({ cash: 100_000 });
      await open(D19);
      await setCash(D19, 3_634_000);
      // The sweep pays off the 18th first, so what the 18th is raised by is left of the 19th, open too.
      await setCash(D18, 1_044_000);
      expect(await recollectClosedDays(supabase, algoritm, [D18])).toEqual([]);
      expect(await left(D21)).toEqual([{ date: D19, gameClub: 100_000, bar: 0 }]);
      await setCash(D18, 944_000);
    });

    it('gives each day exactly its own once the 20th is reopened, in either order, and nothing more to the 21st', async () => {
      const own = { [D18]: { cash: 944_000, terminal: 3_250_000 }, [D19]: { cash: 3_634_000 }, [D20]: { cash: 1_796_000, terminal: 889_000 } };
      await open(D20);
      // The correction the sweep stood in the way of: the 19th had no Terminal money.
      await db.query('update public.daily_cash_entries set terminal_income = 0 where club_id = $1 and date = $2', [algoritm, D19]);
      for (const order of [[D20, D18, D19], [D18, D19, D20]]) {
        // Three days' money is in the till and none of it is the closed 21st's.
        expect(await recollectClosedDays(supabase, algoritm, [D18])).toEqual([]);
        expect(await left(D21)).toEqual([
          { date: D18, gameClub: 4_194_000, bar: 0 }, { date: D19, gameClub: 3_634_000, bar: 0 }, { date: D20, gameClub: 2_685_000, bar: 0 },
        ]);
        for (const day of order) {
          expect(await close(day)).toEqual(own[day]);
          expect(await recollectClosedDays(supabase, algoritm, [D18])).toEqual([]);
        }
        expect(await tills(algoritm, D21)).toEqual({});
        expect((await db.query(`select payment_method, amount::int from public.money_collections where club_id = $1 and date = $2 order by payment_method`, [algoritm, D21])).rows)
          .toEqual([{ payment_method: 'cash', amount: 811_000 }, { payment_method: 'terminal', amount: 1_740_000 }]);
        for (const day of order) await open(day);
      }
    });
  });

  it('does not collect again, out of the carried money, the bar cash an old close took for an earlier open day (250)', async () => {
    await db.query(`insert into public.owner_profit_carryovers (id, club_id, from_month, source, payment_method, amount, created_by)
      values ('24500000-0000-0000-0000-000000000001', $1, '2026-11-01', 'bar', null, 500000, $2)`, [oldBar, owner]);
    await count(DAYS[0], 100_000, oldBar);
    await count(DAYS[1], 80_000, oldBar);
    await oldClose(oldBar, '24500000-0000-0000-0000-000000000002', DAYS[1], { bar: 180_000 });
    for (const day of [DAYS[1], DAYS[0]]) expect(await collectClosedDay(supabase, oldBar, day)).toEqual(nothing);
    expect(await tills(oldBar, DAYS[1])).toEqual({ bar: 500_000 });
    // Sales added to the open day are still that day's.
    await recount(DAYS[0], 130_000, oldBar);
    expect(await collectClosedDay(supabase, oldBar, DAYS[1])).toEqual(nothing);
    expect((await collectClosedDay(supabase, oldBar, DAYS[0])).taken).toEqual({ bar: 30_000 });
  });

  it('still takes a collection by hand for the oldest days from the moment the marks began (250)', async () => {
    const request = '24600000-0000-0000-0000-000000000001';
    await income(afterMark, DAYS[0], { cash: 300_000 });
    await income(afterMark, DAYS[1], { cash: 300_000 });
    await collectByHand(afterMark, request, DAYS[1], { cash: 300_000 });
    const own = async () => (await fetchDayCloseLedger(supabase, afterMark, DAYS[1])).lines.cash.map((row) => [row.collected, row.collectedOwn]);
    expect(await own()).toEqual([[0, 0], [300_000, 0]]);
    await madeAt(request, '2026-12-26T12:51:59.999999Z');
    expect(await own()).toEqual([[0, 0], [300_000, 300_000]]);
    await madeAt(request, COLLECTIONS_MARKED_FROM);
    expect(await own()).toEqual([[0, 0], [300_000, 0]]);
    expect(await collectClosedDay(supabase, afterMark, DAYS[0])).toEqual(nothing);
    expect((await collectClosedDay(supabase, afterMark, DAYS[1])).taken).toEqual({ cash: 300_000 });
  });

  it('marks a day\'s own collection and nothing after it, also when it is refused, in one transaction', async () => {
    const collect = (name: string, id: number, amount: number) => db.query<{ saved: boolean }>(
      `select public.${name}($1, $2, $3, $4::jsonb, null) as saved`,
      [marked, `24300000-0000-0000-0000-00000000000${id}`, DAYS[0], JSON.stringify({ cash: amount })]);
    const setting = async () => (await db.query<{ value: string | null }>(`select current_setting('app.collection_own_day', true) as value`)).rows[0].value ?? '';
    await income(marked, DAYS[0], { cash: 500_000 });
    await signedIn(async () => {
      await db.exec('begin');
      expect((await collect('collect_day_money', 1, 100_000)).rows[0].saved).toBe(true);
      // Same id again: false, as collect_money says it.
      expect((await collect('collect_day_money', 1, 100_000)).rows[0].saved).toBe(false);
      expect(await setting()).toBe('');
      await collect('collect_money', 2, 50_000);
      // The refusal reaches the caller unchanged, and a transaction that goes on after it is not marked either.
      await db.exec('savepoint refused');
      await expect(collect('collect_day_money', 3, 9_000_000)).rejects.toMatchObject({ code: 'P0001', hint: 'INSUFFICIENT_BALANCE' });
      await db.exec('rollback to savepoint refused');
      expect(await setting()).toBe('');
      await db.exec(`do $$ begin
        perform public.collect_day_money('${marked}', '24300000-0000-0000-0000-000000000004', '${DAYS[0]}', '{"cash": 9000000}', null);
      exception when others then
        perform public.collect_money('${marked}', '24300000-0000-0000-0000-000000000004', '${DAYS[0]}', '{"cash": 7000}', null);
      end $$`);
      await db.exec('commit');
      expect(await setting()).toBe('');
      await collect('collect_money', 5, 3_000);
    });
    const { rows } = await db.query<{ amount: string; own_day: boolean }>('select amount, own_day from public.money_collections where club_id = $1 order by request_id', [marked]);
    expect(rows.map((row) => [Number(row.amount), row.own_day])).toEqual([[100_000, true], [50_000, false], [7_000, false], [3_000, false]]);
    // An undo is audited and noticed as before, with the column in its row.
    await supabase.rpc('delete_money_collection', { p_club_id: marked, p_request_id: '24300000-0000-0000-0000-000000000001' });
    const { rows: audit } = await db.query(`select action, notice_pending, old_row ->> 'amount' as amount, old_row ->> 'own_day' as own_day
      from public.entry_audit_logs where club_id = $1 and table_name = 'money_collections'`, [marked]);
    expect(audit).toEqual([{ action: 'delete', notice_pending: true, amount: '100000', own_day: 'true' }]);
  });

  it('lets only a member who may collect use collect_day_money, and nobody write the mark', async () => {
    const ask = () => db.query(`select public.collect_day_money($1, '24300000-0000-0000-0000-000000000009', $2, '{"cash": 1}'::jsonb, null)`, [marked, DAYS[0]]);
    await expect(ask()).rejects.toMatchObject({ code: '42501' });
    await expect(signedIn(ask, other)).rejects.toMatchObject({ code: '42501' });
    // As the browser's own database role, which may only call it.
    await db.exec('set role authenticated');
    try { expect((await signedIn(ask)).rows).toEqual([{ collect_day_money: true }]); } finally { await db.exec('reset role'); }
    const { rows } = await db.query(`select has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as member,
        has_table_privilege('authenticated', 'public.money_collections', 'insert') or has_any_column_privilege('authenticated', 'public.money_collections', 'update') as writes
      from pg_proc where proname = 'collect_day_money'`);
    expect(rows).toEqual([{ anon: false, member: true, writes: false }]);
  });

  it('answers a member of the club only, and with that club\'s days only', async () => {
    const empty = await fetchDayCloseLedger(supabase, stranger, DAYS[3]);
    expect(empty).toEqual({ lines: { cash: [], terminal: [], card: [], playstation: [], bar: [] }, carried: 0, closed: [], requests: { gameClub: [], bar: [] } });
    const ask = (date: string | null) => db.query('select public.get_day_close_ledger($1, $2)', [racing, date]);
    await expect(ask(DAYS[1])).rejects.toMatchObject({ code: '42501' });
    await expect(signedIn(() => ask(DAYS[1]), other)).rejects.toMatchObject({ code: '42501' });
    await expect(signedIn(() => ask(null))).rejects.toMatchObject({ code: '22007' });
    const { rows } = await db.query(`select has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as member
      from pg_proc where proname = 'get_day_close_ledger'`);
    expect(rows).toEqual([{ anon: false, member: true }]);
  });
});
