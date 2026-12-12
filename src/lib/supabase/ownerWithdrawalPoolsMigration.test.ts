import type { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 218 on the full replayed schema: the owner takes money from
 * collected money (an ordinary withdrawal of its month that also lowers
 * collected money) or from the reserve (lowers the reserve, no month's profit).
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
/** A member who may collect money but not read owner profit. */
const collector = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000218';
const id = (n: number) => `21800000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const day = '2024-08-03';
const month = '2024-08-01';
const note = 'took it home today';
let db: PGlite;

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}

const fromCollected = (line: string, amount: number, { user = owner, date = day, period = month, comment = note } = {}) => asUser(user, () => db.query(
  'select public.withdraw_owner_money_from_collected($1,$2,$3,$4,$5,$6)', [club, period, line, amount, comment, date],
));
const fromReserve = (amount: number, { user = owner, comment = note } = {}) => asUser(user, () => db.query(
  'select public.withdraw_owner_money_from_reserve($1,$2,$3)', [club, amount, comment],
));
const scalar = async (sql: string, params: unknown[] = []) => Number((await db.query<{ v: string | null }>(sql, params)).rows[0]?.v ?? 0);
const collectedOn = (line: string, on = day) => scalar(
  `select balance as v from public.method_daily_balances($1, $2, $3, 'collected') where day <= $3 order by day desc limit 1`, [club, line, on],
);
const tillOn = (line: string, on = day) => scalar(
  `select balance as v from public.method_daily_balances($1, $2, $3, 'till') where day <= $3 order by day desc limit 1`, [club, line, on],
);
const reserveSums = () => scalar('select public.owner_reserve_sums_held($1) as v', [club]);
const gameClubMonthWithdrawn = () => scalar(
  `select coalesce(sum(amount), 0) as v from public.owner_withdrawals where club_id = $1 and source = 'game_club' and period_month = $2`, [club, month],
);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${collector}','c@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    update public.clubs set enabled_payment_methods = array['cash','terminal'] where id = '${club}';
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner', null), ('${club}','${admin}','admin', array['owner_profit','collection']),
      ('${club}','${collector}','admin', array['collection']);
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-02',10000,1000,0,0,'${owner}');
    -- A collector took 3 000 in cash out of the till; the reserve holds 5 000 in sums.
    insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by)
      values ('${club}','${id(900)}','2024-08-02','cash',3000,'${owner}');
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by)
      values ('${id(901)}','${club}','deposit','2024-08-01','game_club','cash',5000,'saved for later','2024-08-02','${owner}');
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('owner withdrawals from collected money or the reserve (218)', () => {
  it('takes Game Club cash from collected money: an ordinary withdrawal of the month that lowers collected money only', async () => {
    const tillBefore = await tillOn('cash');
    await fromCollected('cash', 1000);
    const row = (await db.query<{ source: string; payment_method: string; paid_from_collected: boolean; taken_on: string; period_month: string }>(
      `select source, payment_method, paid_from_collected, taken_on::text, period_month::text from public.owner_withdrawals where club_id = $1`, [club],
    )).rows;
    expect(row).toEqual([{ source: 'game_club', payment_method: 'cash', paid_from_collected: true, taken_on: day, period_month: month }]);
    expect(await collectedOn('cash')).toBe(2000);
    expect(await tillOn('cash')).toBe(tillBefore);
    expect(await gameClubMonthWithdrawn()).toBe(1000);
    const moves = (await asUser(owner, () => db.query<{ m: Array<{ kind: string; method: string; amount: number; date: string }> }>(
      'select public.get_collected_money_moves($1, $2, $3) as m', [club, month, '2024-08-31'],
    ))).rows[0].m;
    expect(moves.filter((move) => move.kind === 'withdrawal')).toEqual([
      expect.objectContaining({ kind: 'withdrawal', method: 'cash', amount: -1000, date: day, comment: note }),
    ]);
  });

  it('shows the owner\'s note on a withdrawal move only to whoever may read owner profit; the amount to every member', async () => {
    const movesAs = async (user: string) => (await asUser(user, () => db.query<{ m: Array<{ kind: string; amount: number; comment: string | null }> }>(
      'select public.get_collected_money_moves($1, $2, $3) as m', [club, month, '2024-08-31'],
    ))).rows[0].m.filter((move) => move.kind === 'withdrawal');
    expect(await movesAs(collector)).toEqual([expect.objectContaining({ amount: -1000, comment: null })]);
    expect(await movesAs(admin)).toEqual([expect.objectContaining({ amount: -1000, comment: note })]);
    // The collection's own note is not hidden.
    const collect = (await asUser(collector, () => db.query<{ m: Array<{ kind: string; amount: number }> }>(
      'select public.get_collected_money_moves($1, $2, $3) as m', [club, month, '2024-08-31'],
    ))).rows[0].m.filter((move) => move.kind === 'collect');
    expect(collect).toEqual([expect.objectContaining({ amount: 3000 })]);
  });

  it('refuses more than collected money holds, and more than the month profit of the method', async () => {
    await expect(fromCollected('cash', 2500)).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    // Terminal earned 1 000 but nothing of it was collected.
    await expect(fromCollected('terminal', 500)).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    expect(await collectedOn('cash')).toBe(2000);
  });

  it('checks the line, the whole amount, the date inside the month and the note', async () => {
    await expect(fromCollected('usd', 100)).rejects.toThrow(/Invalid withdrawal/);
    await expect(fromCollected('cash', 100.5)).rejects.toThrow(/Invalid withdrawal/);
    await expect(fromCollected('cash', 100, { date: '2024-09-01' })).rejects.toThrow(/Invalid withdrawal/);
    await expect(fromCollected('cash', 100, { comment: 'too short' })).rejects.toMatchObject({ hint: 'note_required' });
  });

  it('takes money from the reserve: the reserve drops, no month profit is touched', async () => {
    const withdrawnBefore = await gameClubMonthWithdrawn();
    await fromReserve(1200);
    expect(await reserveSums()).toBe(3800);
    expect(await gameClubMonthWithdrawn()).toBe(withdrawnBefore);
    const row = (await db.query<{ payment_method: string | null; paid_from_collected: boolean; taken_on: string; period_month: string }>(
      `select payment_method, paid_from_collected, taken_on::text, period_month::text from public.owner_withdrawals where club_id = $1 and source = 'reserve'`, [club],
    )).rows[0];
    const today = (await db.query<{ d: string }>('select public.club_business_date($1)::text as d', [club])).rows[0].d;
    expect(row).toEqual({ payment_method: null, paid_from_collected: false, taken_on: today, period_month: `${today.slice(0, 7)}-01` });
    expect(await scalar(`select public.owner_reserve_balance($1, 'game_club', 'cash') as v`, [club])).toBe(3800);
    expect(await scalar(`select public.owner_reserve_balance_on($1, 'game_club', null, $2) as v`, [club, '2024-08-31'])).toBe(5000);
    expect(await scalar(`select public.owner_reserve_balance_on($1, 'game_club', null, $2) as v`, [club, today])).toBe(3800);
  });

  it('refuses more than the reserve holds and anyone but the owner', async () => {
    await expect(fromReserve(3801)).rejects.toMatchObject({ hint: 'reserve_insufficient' });
    await expect(fromReserve(100, { user: admin })).rejects.toMatchObject({ code: '42501' });
    await expect(fromCollected('cash', 100, { user: admin })).rejects.toMatchObject({ code: '42501' });
    await expect(fromReserve(100.5)).rejects.toThrow(/Invalid reserve withdrawal/);
    expect(await reserveSums()).toBe(3800);
  });

  it('keeps reserve rows out of the snapshot withdrawals and lists them in the bundle', async () => {
    const bundle = (await asUser(owner, () => db.query<{ b: { snapshot: { withdrawalRows: Array<{ source: string; paid_from_collected: boolean; taken_on: string | null }> }; reserveWithdrawals: Array<{ amount: number }> } }>(
      'select public.get_owner_money_bundle($1, public.club_business_date($1)) as b', [club],
    ))).rows[0].b;
    expect(bundle.snapshot.withdrawalRows.map((row) => row.source)).toEqual(['game_club']);
    expect(bundle.snapshot.withdrawalRows[0]).toMatchObject({ paid_from_collected: true, taken_on: day });
    expect(bundle.reserveWithdrawals.map((row) => Number(row.amount))).toEqual([1200]);
  });

  it('refuses a hand-written row that breaks the pool rules, and never lets a row be changed', async () => {
    await expect(db.query(
      `insert into public.owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, taken_on)
       values ($1, $2, 'reserve', null, 10, $3, $4, null)`, [club, month, note, owner],
    )).rejects.toThrow(/owner_withdrawals_pool_check/);
    await expect(db.query(
      `insert into public.owner_withdrawals (club_id, period_month, source, amount, comment, created_by, taken_on)
       values ($1, $2, 'game_club', 10, $3, $4, $5)`, [club, month, note, owner, day],
    )).rejects.toThrow(/owner_withdrawals_pool_check/);
    await expect(db.query(
      `update public.owner_withdrawals set amount = 1 where club_id = $1 and source = 'reserve'`, [club],
    )).rejects.toThrow(/cannot be updated/);
  });

  it('gives the money back when a withdrawal is deleted', async () => {
    await db.query(`delete from public.owner_withdrawals where club_id = $1`, [club]);
    expect(await collectedOn('cash')).toBe(3000);
    expect(await reserveSums()).toBe(5000);
  });

  it('takes bar cash from collected bar money on its day', async () => {
    const cola = id(903);
    await db.exec(`
      insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cola}','${club}','Cola',1000,500,5);
      insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
        values ('${club}','2026-07-10','${cola}',10,0,5,5,1000,500,5000,2500,2500);
      insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by)
        values ('${club}','${id(902)}','2026-07-10','bar',400,'${owner}');
    `);
    await expect(fromCollected('bar', 500, { date: '2026-07-11', period: '2026-07-01' })).rejects.toMatchObject({ hint: 'COLLECTED_INSUFFICIENT' });
    await fromCollected('bar', 300, { date: '2026-07-11', period: '2026-07-01' });
    expect(await collectedOn('bar', '2026-07-11')).toBe(100);
    const row = (await db.query<{ source: string; payment_method: string | null }>(
      `select source, payment_method from public.owner_withdrawals where club_id = $1 and paid_from_collected`, [club],
    )).rows;
    expect(row).toEqual([{ source: 'bar', payment_method: null }]);
  });
});

describe('218 migration file', () => {
  const sql = readFileSync(resolve(process.cwd(), 'migrations/218_owner_withdrawals_from_collected_reserve.sql'), 'utf8');

  it('leaves get_reserve_moves alone, so a side money left never gets a reserve withdrawal back', () => {
    expect(sql).not.toMatch(/function public\.get_reserve_moves/i);
  });

  it('keeps the till branch of method_daily_balances reading no new withdrawal', () => {
    const till = sql.slice(sql.indexOf('), till(day, amount) as ('), sql.indexOf('), collected(day, amount) as ('));
    expect(till).not.toMatch(/paid_from_collected\s+and\s+case when w\.source/);
    expect(till).not.toMatch(/taken_on/);
  });
});
