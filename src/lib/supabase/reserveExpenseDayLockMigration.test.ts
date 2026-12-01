import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 199 on the full replayed schema: a reserve expense is not locked by a collected day (097). */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000001';
const closed = '2024-08-02';
let db: PGlite;

async function asOwner<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false);`);
  try { return await work(); } finally { await db.exec('reset role'); }
}

const run = (sql: string) => asOwner(() => db.exec(sql));
const expense = (fromReserve: boolean, amount = 100, date = closed) => `
  insert into public.expenses (club_id, date, amount, category, payment_method, payment_source, comment, created_by, paid_from_reserve)
  values ('${club}','${date}',${amount},'investments','cash','game_club','Bought a new gaming chair','${owner}',${fromReserve})`;
const count = async (where: string) => (await db.query<{ n: number }>(`select count(*)::int as n from public.expenses where ${where}`)).rows[0].n;

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','${closed}',5000,0,0,0,'${owner}');
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, entry_date, created_by)
      values ('20000000-0000-0000-0000-000000000001','${club}','deposit','2024-08-01','game_club','cash',1000,'2024-08-01','${owner}');
    grant select, insert, update, delete on public.expenses to authenticated;
  `);
  await asOwner(() => db.query('select public.mark_daily_cash_collected($1, $2)', [club, closed]));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('reserve expenses on a collected day (199)', () => {
  it('records an expense paid from the reserve on a closed day', async () => {
    await run(expense(true));
    expect(await count(`date = '${closed}' and paid_from_reserve`)).toBe(1);
  });

  it('still refuses an expense paid from the till on a closed day', async () => {
    await expect(run(expense(false))).rejects.toMatchObject({ code: '55000', hint: 'day_collected' });
  });

  it('lets a reserve expense on a closed day be edited and deleted', async () => {
    await run(`update public.expenses set comment = 'Bought two new gaming chairs' where paid_from_reserve and date = '${closed}'`);
    await run(`delete from public.expenses where paid_from_reserve and date = '${closed}'`);
    expect(await count(`date = '${closed}'`)).toBe(0);
  });

  it('refuses moving a till expense into a closed day', async () => {
    await run(expense(false, 50, '2024-08-03'));
    await expect(run(`update public.expenses set date = '${closed}' where date = '2024-08-03'`)).rejects.toThrow(/day is closed/);
  });

  it('still checks what the reserve holds', async () => {
    await expect(run(expense(true, 5000))).rejects.toMatchObject({ hint: 'reserve_insufficient' });
  });
});
