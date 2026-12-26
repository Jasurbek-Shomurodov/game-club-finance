import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { barTillBreakdown, barTillRunningSum, parseBarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { BAR_BALANCE_START, BAR_CARRIED_FROM_MONTH } from '@/lib/calculations/collectedMoney';
import { collectClosedDay } from '@/lib/closedDayCollect';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 234 on the full replayed schema (docs/plans/bar-till-carried-from-november.md):
 * the bar till opens on 2026-12-01 with the bar profit the club carried over
 * from November. The schema is replayed through 233 and seeded first, so each
 * figure can be read before and after: the bar till changes by exactly the
 * carried sum, and no other balance, period figure or row does.
 */

const MIGRATION = '234_bar_till_carried_from_november.sql';
const owner = '00000000-0000-0000-0000-000000000001';
const clubId = (n: number) => `10000000-0000-0000-0000-00000000234${n}`;
/** Carried 2 000 000 and 1 000 000 of bar profit into December, and money that is not the till's. */
const carried = clubId(0);
/** Carried nothing. */
const plain = clubId(1);
/** Its December alone leaves the till 200 000 short; 500 000 was carried. */
const short = clubId(2);
/** Carried 500 000 and has used none of it. */
const unused = clubId(3);
const clubs = [carried, plain, short, unused];
const DAY = '2026-12-02';
const colaOf = (club: string) => club.replace('1', '4');
let db: PGlite;
let nextId = 1;
const newId = () => `23400000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}
const value = async <T,>(sql: string, params: unknown[] = []) =>
  (await signedIn(() => db.query<{ v: T }>(`select (${sql}) as v`, params))).rows[0].v;

/** The signed-in owner's `rpc`, as the close calls it. */
const supabase = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const keys = Object.keys(args);
    const list = keys.map((key, index) => `${key} => $${index + 1}${key === 'p_amounts' ? '::jsonb' : ''}`).join(', ');
    try {
      return { data: await value(`public.${name}(${list})`, keys.map((key) => (key === 'p_amounts' ? JSON.stringify(args[key]) : args[key]))), error: null };
    } catch (error) {
      const { code, message, hint } = error as { code?: string; message: string; hint?: string };
      return { data: null, error: { code, message, hint } };
    }
  },
} as unknown as SupabaseClient;

const count = (club: string, date: string, income: number) => `
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${club}','${date}','${colaOf(club)}',${income},0,0,${income},1,0,${income},0,${income});`;
const buy = (club: string, date: string, cost: number) => `
  insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${club}','${date}','${colaOf(club)}',1,${cost});`;
/** A carryover as the ledger holds it, for the months and sources the till must ignore. */
const carryRow = (club: string, fromMonth: string, source: 'bar' | 'game_club', amount: number) => `
  insert into public.owner_profit_carryovers (id, club_id, from_month, source, payment_method, amount, created_by)
  values ('${newId()}','${club}','${fromMonth}','${source}',${source === 'bar' ? 'null' : "'cash'"},${amount},'${owner}');`;
/** The owner moving November's bar profit into December, as Owner Profit does. */
const carry = (club: string, amount: number) =>
  value<string>(`public.carry_owner_profit_to_next_month($1, '2026-11-01', 'bar', null, $2, 'moved on')`, [club, amount]);
const undo = (club: string, id: string) => value(`public.delete_owner_profit_carryover($1, $2)`, [club, id]);
const carryoverId = async (club: string, fromMonth: string, source: string) => (await db.query<{ id: string }>(
  'select id from public.owner_profit_carryovers where club_id = $1 and from_month = $2 and source = $3 order by amount limit 1', [club, fromMonth, source],
)).rows[0].id;

const bar = async (club: string, date = DAY) => {
  const { bar: row } = await value<{ bar: Record<string, unknown> }>('public.get_collection_balances($1, $2)', [club, date]);
  return { till: Number(row.till), shownTill: Number(row.shown_till), collected: Number(row.collected) };
};
const flows = async (club: string, date = DAY) => parseBarTillFlows(await value('public.get_bar_till_breakdown($1, $2)', [club, date]))!;

/** Everything the plan says must not move, for every club. */
const unrelated = async () => {
  const shown: Record<string, unknown> = {};
  for (const club of clubs) {
    for (const day of ['2026-11-20', DAY]) {
      for (const method of ['cash', 'terminal', 'card', 'playstation', 'usd', 'bar']) {
        for (const holder of ['till', 'collected']) {
          if (method === 'bar' && holder === 'till') continue;
          shown[`${club} ${method} ${holder} ${day}`] = (await db.query(
            'select day::text, balance::text from public.method_daily_balances($1, $2, $3, $4) order by day', [club, method, day, holder],
          )).rows;
        }
      }
      shown[`${club} bar day ${day}`] = await value('public.get_bar_day_money($1, $2)', [club, day]);
    }
    for (const [from, to] of [['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']]) {
      shown[`${club} owner profit ${from}`] = await value('public.get_owner_profit_snapshot_with_methods($1, $2)', [club, from]);
      shown[`${club} bar bucket ${from}`] = await value('public.owner_profit_bucket_available($1, $2, null, $3)::text', [club, 'bar', from]);
      shown[`${club} report ${from}`] = await value('public.get_money_report_snapshot($1, $2, $3)', [club, from, to]);
    }
  }
  return shown;
};
const rows = async () => (await db.query(`select
  (select count(*) from public.owner_profit_carryovers) as carryovers, (select count(*) from public.money_collections) as collections,
  (select count(*) from public.expenses) as expenses, (select count(*) from public.stock_purchases) as purchases,
  (select count(*) from public.daily_stock_counts) as counts, (select count(*) from public.owner_reserve_entries) as reserve`)).rows[0];
const definitions = async () => (await db.query(`select oid::regprocedure::text as name, pg_get_functiondef(oid) as body, proacl::text as grants from pg_proc
  where pronamespace = 'public'::regnamespace and prokind = 'f' order by 1`)).rows as { name: string; body: string; grants: string }[];

let before: { unrelated: Record<string, unknown>; rows: unknown; definitions: Awaited<ReturnType<typeof definitions>>; bars: Awaited<ReturnType<typeof bar>>[] };

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < '234');
  await db.exec(`insert into auth.users values ('${owner}','o@x.test');`);
  for (const club of clubs) {
    await db.exec(`
      insert into public.clubs (id, name, business_day_start_hour) values ('${club}', 'Club ${club.slice(-4)}', 6);
      insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
      insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${colaOf(club)}','${club}','Cola',10000,5000,0);
      ${count(club, '2026-11-20', 8_000_000)}
      insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by) values
        ('${club}','2026-11-20',900000,300000,0,60000,'${owner}'), ('${club}','${DAY}',800000,200000,0,50000,'${owner}');
    `);
  }
  await db.exec(`
    ${count(carried, DAY, 700_000)} ${buy(carried, DAY, 200_000)}
    ${count(plain, DAY, 400_000)}
    ${count(short, DAY, 100_000)} ${buy(short, DAY, 300_000)}
    ${count(unused, DAY, 100_000)}
  `);
  await carry(carried, 2_000_000);
  await carry(carried, 1_000_000);
  await carry(short, 500_000);
  await carry(unused, 500_000);
  await db.exec(`
    ${carryRow(carried, '2026-10-01', 'bar', 70_000)} ${carryRow(carried, '2026-12-01', 'bar', 30_000)} ${carryRow(carried, '2026-11-01', 'game_club', 90_000)}
    ${carryRow(short, '2026-12-01', 'bar', 20_000)} ${carryRow(short, '2026-11-01', 'game_club', 90_000)}
  `);
  before = { unrelated: await unrelated(), rows: await rows(), definitions: await definitions(), bars: await Promise.all(clubs.map((club) => bar(club))) };
  await db.exec(readMigration(MIGRATION));
}, 180_000);

afterAll(async () => { await db?.close(); });

describe('the bar till opens with what was carried over from November (234)', () => {
  it('adds both November carryovers to the till, and none of another month or of the Game Club', async () => {
    expect(before.bars[0]).toEqual({ till: 500_000, shownTill: 500_000, collected: 0 });
    expect(await bar(carried)).toEqual({ till: 3_500_000, shownTill: 3_500_000, collected: 0 });
    // In the till from its first day, and nothing the day before.
    expect(await bar(carried, '2026-12-01')).toMatchObject({ till: 3_000_000 });
    expect(await bar(carried, '2026-11-30')).toEqual({ till: 0, shownTill: 0, collected: 0 });
  });

  it('leaves a club that carried nothing as it was, and covers a till that was short', async () => {
    expect(await bar(plain)).toEqual(before.bars[1]);
    expect((await flows(plain)).carriedIn).toBe(0);
    expect(before.bars[2]).toMatchObject({ shownTill: 0 });
    expect(await bar(short)).toMatchObject({ shownTill: 300_000 });
  });

  it("gives the breakdown the same money as a flow of its own, so it explains the till", async () => {
    for (const club of clubs) {
      const [now, { shownTill }] = [await flows(club), await bar(club)];
      expect(barTillRunningSum(now)).toBe(shownTill);
      expect(barTillBreakdown(now, shownTill).some((line) => line.key === 'other')).toBe(false);
    }
    expect(await flows(carried)).toMatchObject({ carriedIn: 3_000_000, sales: 700_000, purchases: 200_000, collected: 0 });
    expect((await flows(carried, '2026-12-01')).carriedIn).toBe(3_000_000);
    expect((await flows(carried, '2026-11-30')).carriedIn).toBe(0);
  });

  it('starts on the day, and carries from the month, the app reads', async () => {
    expect([BAR_BALANCE_START, BAR_CARRIED_FROM_MONTH]).toEqual(['2026-12-01', '2026-11']);
    const days = (await db.query<{ day: string }>(`select min(day)::text as day from public.method_daily_balances($1, 'bar', $2)`, [carried, DAY])).rows;
    expect(days[0].day).toBe(BAR_BALANCE_START);
  });

  it('leaves Game Club money, dollars, collected money, owner profit, the reports and every row as they were', async () => {
    expect(await unrelated()).toEqual(before.unrelated);
    expect(await rows()).toEqual(before.rows);
  });

  it('replaces three functions, their grants kept, and changes nothing when it runs again', async () => {
    const after = await definitions();
    const changed = after.filter((row, index) => row.body !== before.definitions[index].body).map((row) => row.name.split('(')[0]);
    expect(changed).toEqual(['delete_owner_profit_carryover', 'get_bar_till_breakdown', 'method_daily_balances']);
    expect(after.map(({ name, grants }) => [name, grants])).toEqual(before.definitions.map(({ name, grants }) => [name, grants]));
    const held = await bar(carried);
    await db.exec(readMigration(MIGRATION));
    expect(await definitions()).toEqual(after);
    expect(await bar(carried)).toEqual(held);
  });

  it('undoes a carryover whose cash is still in the till', async () => {
    await undo(unused, await carryoverId(unused, '2026-11-01', 'bar'));
    expect(await bar(unused)).toEqual({ till: 100_000, shownTill: 100_000, collected: 0 });
    expect((await flows(unused)).carriedIn).toBe(0);
  });

  it('refuses to undo one the till has spent, as used money, and then changes nothing', async () => {
    const id = await carryoverId(short, '2026-11-01', 'bar');
    await expect(undo(short, id)).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('already been used') });
    expect(await bar(short)).toMatchObject({ shownTill: 300_000 });
  });

  it('closes the day with its own cash only, and refuses the undo once the carried cash is collected', async () => {
    // What a close reads the day from today.
    for (const name of ['249_day_close_ledger.sql', '250_day_close_ledger_old_closes.sql']) await db.exec(readMigration(name));
    const collectBar = (club: string, amount: number) => supabase.rpc('collect_money', { p_club_id: club, p_request_id: newId(), p_date: DAY, p_amounts: { bar: amount }, p_comment: null });
    // The carried cash is no day's own money: it stays in the till, so it can still be undone.
    const id = await carry(unused, 500_000);
    expect((await collectClosedDay(supabase, unused, DAY)).taken.bar).toBe(100_000);
    expect(await bar(unused)).toEqual({ till: 500_000, shownTill: 500_000, collected: 100_000 });
    await undo(unused, id);
    const again = await carry(unused, 500_000);
    expect((await collectBar(unused, 500_000)).error).toBeNull();
    await expect(undo(unused, again)).rejects.toMatchObject({ code: '23514' });
    // One of two is refused the same way once the whole till is collected.
    expect((await collectClosedDay(supabase, carried, DAY)).taken.bar).toBe(500_000);
    expect((await collectBar(carried, 3_000_000)).error).toBeNull();
    await expect(undo(carried, await carryoverId(carried, '2026-11-01', 'bar'))).rejects.toMatchObject({ code: '23514' });
  });

  it('still undoes a Game Club or another month\'s carryover, whatever the bar till holds', async () => {
    // A till below zero even with the carried money.
    await db.exec(buy(short, DAY, 1_000_000));
    expect(barTillRunningSum(await flows(short))).toBe(-700_000);
    await undo(short, await carryoverId(short, '2026-11-01', 'game_club'));
    await undo(short, await carryoverId(short, '2026-12-01', 'bar'));
    expect((await db.query('select 1 from public.owner_profit_carryovers where club_id = $1', [short])).rows).toHaveLength(1);
  });
});
