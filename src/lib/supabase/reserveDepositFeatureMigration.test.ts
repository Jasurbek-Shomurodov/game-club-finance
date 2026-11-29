import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 194 on the full replayed schema: Move to reserve (reserve_deposit) is a feature an owner grants on Team. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const granted = '00000000-0000-0000-0000-000000000003';
const viewer = '00000000-0000-0000-0000-000000000004';
const stranger = '00000000-0000-0000-0000-000000000005';
const grantedViewer = '00000000-0000-0000-0000-000000000006';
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
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${granted}','g@x.test'), ('${viewer}','v@x.test'), ('${stranger}','s@x.test'), ('${grantedViewer}','gv@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    update public.clubs set enabled_payment_methods = array['cash','terminal'] where id = '${club}';
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner', null),
      ('${club}','${admin}','admin', null),
      ('${club}','${granted}','admin', array['reports','reserve_deposit']),
      ('${club}','${viewer}','viewer', array['reports']),
      ('${club}','${grantedViewer}','viewer', array['reports','reserve_deposit']);
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-02',1000,200,0,0,'${owner}');
    grant select, insert on public.expenses to authenticated;
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const aug = '2024-08-01';
const deposit = (
  n: number, amount: number, userId: string, method: string | null = 'cash', source = 'game_club', date: string | null = '2024-08-02',
) => asUser(userId, () => db.query<{ created: boolean }>(
  'select move_owner_profit_to_reserve($1,$2,$3,$4,$5,$6,$7,$8) as created', [club, id(n), aug, source, method, amount, null, date],
));
const giveBack = (n: number, amount: number, userId: string) => asUser(userId, () => db.query(
  'select return_owner_reserve($1,$2,$3,$4,$5,$6,$7,$8)', [club, id(n), aug, 'game_club', 'cash', amount, null, '2024-08-02'],
));
const createdBy = async (n: number) => (await db.query<{ created_by: string }>(
  'select created_by from public.owner_reserve_entries where id = $1', [id(n)],
)).rows[0]?.created_by;

describe('Move to reserve feature (194)', () => {
  it('lets the owner and an admin granted the feature move money into the reserve', async () => {
    expect((await deposit(1, 100, owner)).rows[0]).toEqual({ created: true });
    expect((await deposit(2, 150, granted)).rows[0]).toEqual({ created: true });
    expect(await createdBy(2)).toBe(granted);
    // A retried request with the same id is the same deposit.
    expect((await deposit(2, 150, granted)).rows[0]).toEqual({ created: false });
  });

  it('refuses members without the feature, whatever their role defaults, a granted viewer, and strangers', async () => {
    for (const [n, userId] of [[3, admin], [4, viewer], [5, stranger], [9, grantedViewer]] as const) {
      await expect(deposit(n, 10, userId)).rejects.toMatchObject({ code: '42501' });
      expect(await createdBy(n)).toBeUndefined();
    }
  });

  it('lets a granted admin move only Game Club money, on a named day', async () => {
    await expect(deposit(10, 10, granted, null, 'bar')).rejects.toMatchObject({ code: '42501' });
    await expect(deposit(11, 10, granted, 'cash', 'game_club', null)).rejects.toMatchObject({ code: '42501' });
    for (const n of [10, 11]) expect(await createdBy(n)).toBeUndefined();
    // The owner is not limited: a deposit without a day is still dated as before.
    expect((await deposit(12, 10, owner, 'cash', 'game_club', null)).rows[0]).toEqual({ created: true });
  });

  it('keeps the till and profit checks for a granted member', async () => {
    // The till held 1 000 cash on the 2nd; 250 already went in.
    await expect(deposit(6, 900, granted)).rejects.toThrow(/Insufficient payment method balance|exceeds the available/);
    await expect(deposit(7, 10, granted, 'card')).rejects.toThrow();
  });

  it('names a request id reused for another amount or day, so the sheet can say the money is already in', async () => {
    // Id 2 went in as 150 cash on the 2nd (first test); the same id for another amount is refused with the hint.
    await expect(deposit(2, 160, granted)).rejects.toMatchObject({ hint: 'reserve_request_reused' });
    await expect(deposit(2, 150, owner, 'cash', 'game_club', '2024-08-03')).rejects.toMatchObject({ hint: 'reserve_request_reused' });
  });

  it('keeps returns owner-only', async () => {
    await expect(giveBack(8, 10, granted)).rejects.toMatchObject({ code: '42501' });
  });

  it('accepts the new key in feature_access and still refuses unknown ones', async () => {
    await expect(db.query(
      'update public.club_memberships set feature_access = $1 where club_id = $2 and user_id = $3', [['reserve_deposit'], club, viewer],
    )).resolves.toBeDefined();
    await expect(db.query(
      'update public.club_memberships set feature_access = $1 where club_id = $2 and user_id = $3', [['reserve_everything'], club, viewer],
    )).rejects.toThrow(/club_memberships_feature_access_valid/);
  });

  it('changes only the guard of 162\'s deposit function', () => {
    const fn = (file: string) => {
      const sql = readFileSync(join(process.cwd(), 'migrations', file), 'utf8');
      const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.move_owner_profit_to_reserve');
      return sql.slice(start, sql.indexOf('$function$;', start));
    };
    const before = fn('162_reserve_entry_date.sql');
    const after = fn('194_reserve_deposit_feature.sql');
    expect(after).toContain("public.current_user_can_access_club_feature(p_club_id, 'reserve_deposit')");
    expect(after).toContain("public.current_user_club_role(p_club_id) = 'admin'");
    expect(after).toContain("p_source = 'game_club'");
    expect(after).toContain('p_date is not null');
    const guard = /\n {2}(?:-- [^\n]*\n {2})*if auth\.uid\(\) is null[\s\S]*?end if;/;
    // The only other change: the reused-request refusal carries a hint (reserve_request_reused).
    const reused = "raise exception 'This request has already been used for a different reserve entry.'";
    expect(after).toContain(`${reused}\n        using hint = 'reserve_request_reused';`);
    expect(after.replace(guard, '').replace("\n        using hint = 'reserve_request_reused';", ';')).toBe(before.replace(guard, ''));
  });
});
