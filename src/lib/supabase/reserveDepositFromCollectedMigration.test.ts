import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 198: an owner's deposit takes what the till no longer holds from collected money. */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000001';
let db: PGlite;
let nextId = 1;
const newId = () => `20000000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-01',3000000,0,0,0,'${owner}'), ('${club}','2024-08-02',1000000,0,0,0,'${owner}');
  `);
  // A collector took 3 000 000 of the month's 4 000 000 cash out of the till.
  await signedIn(() => db.query('select collect_money($1, $2, $3, $4::jsonb, null)', [club, newId(), '2024-08-01', '{"cash":3000000}']));
}, 120_000);

afterAll(async () => { await db?.close(); });

const deposit = (id: string, amount: number, date: string | null = '2024-08-31') => signedIn(() => db.query<{ saved: boolean }>(
  `select deposit_owner_profit_to_reserve($1, $2, '2024-08-01', 'cash', $3, 'for new computers', $4::date) as saved`,
  [club, id, amount, date],
)).then((result) => result.rows[0].saved);
const entries = () => db.query<{ amount: string; from_collected: boolean; entry_date: string }>(
  `select amount::bigint::text as amount, from_collected, entry_date::text from owner_reserve_entries where club_id = $1 order by from_collected`, [club],
).then((result) => result.rows);

describe('deposit_owner_profit_to_reserve (198)', () => {
  it('refuses more than the month left, storing nothing', async () => {
    await expect(deposit(newId(), 4_000_001)).rejects.toMatchObject({ hint: 'reserve_exceeds_available' });
    expect(await entries()).toEqual([]);
  });

  it('puts the whole month in: the till part from the till, the rest from collected money', async () => {
    const id = newId();
    expect(await deposit(id, 4_000_000)).toBe(true);
    expect(await entries()).toEqual([
      { amount: '1000000', from_collected: false, entry_date: '2024-08-31' },
      { amount: '3000000', from_collected: true, entry_date: '2024-08-31' },
    ]);
    // A retry stores nothing twice; the same id for another amount is refused.
    expect(await deposit(id, 4_000_000)).toBe(false);
    await expect(deposit(id, 3_000_000)).rejects.toMatchObject({ hint: 'reserve_request_reused' });
    expect(await entries()).toHaveLength(2);
    // Nothing is left to put in.
    await expect(deposit(newId(), 1)).rejects.toBeTruthy();
  });

  it('stores a deposit wholly from collected money under its own id', async () => {
    await db.exec(`insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-09-01',500000,0,0,0,'${owner}')`);
    await signedIn(() => db.query('select collect_money($1, $2, $3, $4::jsonb, null)', [club, newId(), '2024-09-01', '{"cash":500000}']));
    const id = newId();
    const one = await signedIn(() => db.query<{ saved: boolean }>(
      `select deposit_owner_profit_to_reserve($1, $2, '2024-09-01', 'cash', 500000, null, '2024-09-01') as saved`, [club, id],
    ));
    expect(one.rows[0].saved).toBe(true);
    const rows = await db.query<{ from_collected: boolean }>('select from_collected from owner_reserve_entries where id = $1', [id]);
    expect(rows.rows).toEqual([{ from_collected: true }]);
  });
});
