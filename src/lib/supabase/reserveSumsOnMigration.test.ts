import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 195 on the full replayed schema: what the reserve's sums held at the end of a day. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000001';
const id = (n: number) => `20000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
let db: PGlite;

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec('reset role'); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    update public.clubs set enabled_payment_methods = array['cash','terminal'] where id = '${club}';
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${admin}','admin');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-02',1000,200,0,0,'${owner}');
    -- Supabase's default table privileges; RLS and triggers still decide.
    grant select, insert on public.expenses to authenticated;
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const aug = '2024-08-01';
const call = <T = unknown>(sql: string, params: unknown[], userId = owner) => asUser(userId, () => db.query<T>(sql, params));
const deposit = (n: number, amount: number, date: string, method = 'cash') => call(
  'select move_owner_profit_to_reserve($1,$2,$3,$4,$5,$6,$7,$8) as created', [club, id(n), aug, 'game_club', method, amount, 'For new PCs', date],
);
const purchase = (n: number, amount: number, date: string) => call(
  `insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by, paid_from_reserve)
   values ($1,$2,$3,$4,'equipment','cash','game_club','Two new gaming PCs for hall',$5,true)`, [id(n), club, date, amount, owner],
);
const sumsOn = async (date: string, userId = owner) => Number(Object.values(
  (await call<Record<string, string>>('select get_owner_reserve_sums_on($1,$2) as sums', [club, date], userId)).rows[0],
)[0]);
const heldNow = async () => Number(Object.values(
  (await db.query<Record<string, string>>('select public.owner_reserve_sums_held($1) as held', [club])).rows[0],
)[0]);

describe('reserve sums held on a day (195)', () => {
  it('counts each deposit from the day its money moved, and each purchase from its own date', async () => {
    await deposit(1, 300, '2024-08-05');
    await deposit(2, 150, '2024-08-20', 'terminal');
    await purchase(10, 100, '2024-08-10');

    expect(await sumsOn('2024-08-04')).toBe(0);
    expect(await sumsOn('2024-08-05')).toBe(300);
    expect(await sumsOn('2024-08-10')).toBe(200);
    expect(await sumsOn('2024-08-19')).toBe(200);
    expect(await sumsOn('2024-08-20')).toBe(350);
    // On or after the last move it is what the reserve holds now.
    expect(await sumsOn('2024-12-31')).toBe(await heldNow());
  });

  it('is the owner’s alone, like the reserve balances', async () => {
    await expect(sumsOn('2024-08-20', admin)).rejects.toThrow(/Only a club owner/);
  });
});
