import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { groupCollectionsByRequest, type DayCollectionRow } from '@/lib/calculations/dayReopen';
import { collectClosedDay } from '@/lib/closedDayCollect';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 231 on the full replayed schema (docs/plans/bar-money-from-december.md,
 * second part): each day closed from 2026-12-01 on gets the bar collection its
 * close would have made, once, and nothing else changes.
 */

const MIGRATION = '231_collect_december_bar_money_on_closed_days.sql';
const owner = '00000000-0000-0000-0000-000000000001';
const closer = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000231';
/** Two closed days, a later purchase as big as both. */
const spent = '10000000-0000-0000-0000-000000000232';
/** Closed days and Game Club money, no bar. */
const noBar = '10000000-0000-0000-0000-000000000233';
const colaOf = (clubId: string) => clubId.replace('1', '4');
let db: PGlite;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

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

const count = (date: string, barIncome: number, clubId = club) => `
  insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
  values ('${clubId}','${date}','${colaOf(clubId)}',${barIncome},0,0,${barIncome},1,0,${barIncome},0,${barIncome});`;
const buy = (date: string, cost: number, clubId = club) => `
  insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ('${clubId}','${date}','${colaOf(clubId)}',1,${cost});`;
const close = (date: string, clubId = club) => `
  insert into public.daily_cash_collections (club_id, date, collected_by) values ('${clubId}','${date}','${closer}');`;

const collected = async (clubId = club) => (await db.query<{ date: string; amount: string }>(
  `select date::text, amount::text from public.money_collections where club_id = $1 and payment_method = 'bar' order by date, created_at`, [clubId],
)).rows.map((row) => [row.date, Number(row.amount)]);
const shownTill = async (date: string, clubId = club) => Number(
  ((await supabase.rpc('get_collection_balances', { p_club_id: clubId, p_date: date })).data as { bar: { shown_till: number } }).bar.shown_till);
const audits = async () => Number((await db.query<{ n: string }>('select count(*) as n from public.entry_audit_logs')).rows[0].n);
const everyCollection = async () => (await db.query('select * from public.money_collections order by id')).rows;

let auditsBefore = 0;
let gameClubBefore: unknown;
const gameClub = async () => {
  const shown = [];
  for (const id of [club, noBar]) for (const method of ['cash', 'terminal', 'card', 'playstation', 'usd']) for (const holder of ['till', 'collected']) {
    shown.push((await db.query('select day::text, balance::text from public.method_daily_balances($1, $2, $3, $4) order by day', [id, method, '2026-12-10', holder])).rows);
  }
  return shown;
};

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < '231');
  await db.exec(`insert into auth.users values ('${owner}','o@x.test'), ('${closer}','c@x.test');`);
  for (const id of [club, spent, noBar]) {
    await db.exec(`
      insert into public.clubs (id, name, business_day_start_hour) values ('${id}', 'Club ${id.slice(-3)}', 6);
      insert into public.club_memberships (club_id, user_id, role) values ('${id}','${owner}','owner'), ('${id}','${closer}','admin');
      insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${colaOf(id)}','${id}','Cola',10000,5000,0);
    `);
  }
  await db.exec(`
    -- November: before the till starts, closed too.
    ${count('2026-11-30', 5_000_000)}
    ${count('2026-12-01', 500_000)} ${count('2026-12-02', 300_000)}
    -- 3 December was never closed.
    ${count('2026-12-03', 200_000)}
    -- 600 000 of stock on 4 December, more than that day sold: the days before keep only what is left after it.
    ${count('2026-12-04', 100_000)} ${buy('2026-12-04', 600_000)}
    ${count('2026-12-05', 250_000)} ${count('2026-12-06', 80_000)}
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by) values
      ('${club}','2026-12-01',100000,0,0,0,'${owner}'), ('${noBar}','2026-12-01',70000,0,0,0,'${owner}');
    insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by)
      values ('${club}','23100000-0000-0000-0000-000000000001','2026-12-01','cash',100000,'${owner}');
    ${count('2026-12-01', 400_000, spent)} ${count('2026-12-02', 300_000, spent)} ${buy('2026-12-03', 700_000, spent)}
  `);
  for (const date of ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05']) await db.exec(close(date));
  for (const date of ['2026-12-01', '2026-12-02']) { await db.exec(close(date, spent)); await db.exec(close(date, noBar)); }
  auditsBefore = await audits();
  gameClubBefore = await gameClub();
  await db.exec(readMigration(MIGRATION));
}, 180_000);

afterAll(async () => { await db?.close(); });

describe('December\'s bar money on closed days is marked collected (231)', () => {
  it('gives each closed day what its close would have taken, earliest first, and leaves the open days\' money', async () => {
    // After 4 December the till holds 1 100 000 - 600 000 = 500 000: 1 December takes it all, 2 and 4 December find nothing.
    expect(await collected()).toEqual([['2026-12-01', 500_000], ['2026-12-05', 250_000]]);
    // 6 December is open.
    expect(await shownTill('2026-12-06')).toBe(80_000);
  });

  it('writes a plain collection of the day, by the member who closed it', async () => {
    const { rows } = await db.query<Record<string, unknown>>(`select date::text, payment_method, comment, collected_by, created_at >= now() - interval '10 minutes' as just_now
      from public.money_collections where club_id = $1 and payment_method = 'bar' order by date`, [club]);
    expect(rows).toEqual(['2026-12-01', '2026-12-05'].map((date) => ({ date, payment_method: 'bar', comment: null, collected_by: closer, just_now: true })));
  });

  it('inserts nothing where stock bought later spent it all, or without a bar', async () => {
    expect(await collected(spent)).toEqual([]);
    expect(await collected(noBar)).toEqual([]);
  });

  it('leaves Game Club money and dollars alone and writes nothing a notice is sent from', async () => {
    expect(await gameClub()).toEqual(gameClubBefore);
    expect(await audits()).toBe(auditsBefore);
  });

  it('stores nothing twice when it runs again', async () => {
    const first = await everyCollection();
    await db.exec(readMigration(MIGRATION));
    expect(await everyCollection()).toEqual(first);
  });

  it('lets a normal close take only what is new', async () => {
    // What a close reads the day from today.
    for (const name of ['249_day_close_ledger.sql', '250_day_close_ledger_old_closes.sql']) await db.exec(readMigration(name));
    expect(await collectClosedDay(supabase, club, '2026-12-06')).toEqual({ taken: { bar: 80_000 }, collectFailed: false, barCollectFailed: false });
    expect(await shownTill('2026-12-06')).toBe(0);
  });

  it('gives a day\'s money back when it is reopened, and the next close takes it again', async () => {
    const { rows } = await db.query<DayCollectionRow>(
      `select request_id, payment_method, amount from public.money_collections where club_id = $1 and date = '2026-12-05'`, [club]);
    const requests = groupCollectionsByRequest(rows);
    expect(requests.map(({ amounts }) => amounts)).toEqual([{ bar: 250_000 }]);
    expect(await supabase.rpc('delete_money_collection', { p_club_id: club, p_request_id: requests[0].requestId })).toEqual({ data: true, error: null });
    expect(await shownTill('2026-12-06')).toBe(250_000);
    expect((await collectClosedDay(supabase, club, '2026-12-05')).taken).toEqual({ bar: 250_000 });
    expect(await shownTill('2026-12-06')).toBe(0);
  });

  it('runs on an empty database', async () => {
    const empty = await fullSchemaDatabase();
    try {
      expect((await empty.query<{ n: number }>('select count(*)::int as n from public.money_collections')).rows[0].n).toBe(0);
    } finally { await empty.close(); }
  });
});
