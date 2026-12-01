import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 197 on the full replayed schema: a salary advance is a payment marked at insert. */

const owner = '00000000-0000-0000-0000-000000000001';
const viewer = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000001';
const otherClub = '10000000-0000-0000-0000-000000000002';
const employee = '20000000-0000-0000-0000-000000000070';
const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
let db: PGlite;

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec('reset role'); }
}

const advance = (n: number, amount = 300, userId = owner, clubId = club) => asUser(userId, () => db.query<{ entry_id: string; created: boolean }>(
  `select * from record_salary_advance_with_status($1,$2,$3,'2024-08-03',$4,'before payday','cash','game_club')`,
  [clubId, employee, id(n), amount],
));
const payment = (n: number, amount = 100) => asUser(owner, () => db.query<{ entry_id: string; created: boolean }>(
  `select * from record_salary_entry_with_status($1,$2,$3,'2024-08-03','payment',$4,'before payday','cash','game_club')`,
  [club, employee, id(n), amount],
));
const entry = async (n: number) => (await db.query<{ kind: string; amount: string; is_advance: boolean }>(
  'select kind, amount, is_advance from public.salary_entries where id = $1', [id(n)],
)).rows[0];
const expenses = async (n: number) => (await db.query<{ amount: string; category: string; payment_method: string; payment_source: string }>(
  'select amount, category, payment_method, payment_source from public.expenses where salary_entry_id = $1', [id(n)],
)).rows;

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${viewer}','v@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club'), ('${otherClub}', 'Other');
    update public.clubs set enabled_payment_methods = array['cash','terminal'];
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${viewer}','viewer');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-02',100000,1000,500,700,'${owner}');
    insert into public.salary_employees (id, club_id, name, joined_on, created_by)
      values ('${employee}','${club}','Izzat','2024-01-01','${owner}');
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('salary advances (197)', () => {
  it('records an advance as a marked payment with the same linked salary expense', async () => {
    const auditBefore = (await db.query<{ n: number }>("select count(*)::int as n from public.entry_audit_logs where table_name = 'salary_entries'")).rows[0].n;
    expect((await advance(1)).rows).toEqual([{ entry_id: id(1), created: true }]);
    expect(await entry(1)).toEqual({ kind: 'payment', amount: '300.00', is_advance: true });
    expect(await expenses(1)).toEqual([{ amount: '300', category: 'salary', payment_method: 'cash', payment_source: 'game_club' }]);
    // Inserted already marked: no follow-up update reaches the activity audit.
    const auditAfter = (await db.query<{ n: number }>("select count(*)::int as n from public.entry_audit_logs where table_name = 'salary_entries'")).rows[0].n;
    expect(auditAfter).toBe(auditBefore);
  });

  it('answers a retried request id without writing again', async () => {
    expect((await advance(1)).rows).toEqual([{ entry_id: id(1), created: false }]);
    expect(await expenses(1)).toHaveLength(1);
    await expect(advance(1, 400)).rejects.toThrow(/already been used for a different entry/);
  });

  it('refuses a request id that recorded a plain payment, and leaves plain payments unmarked', async () => {
    expect((await payment(2)).rows).toEqual([{ entry_id: id(2), created: true }]);
    expect((await entry(2)).is_advance).toBe(false);
    await expect(advance(2, 100)).rejects.toThrow(/already been used for a different entry/);
    expect((await entry(2)).is_advance).toBe(false);
  });

  it('never marks a row the advance RPC did not insert, and never changes the mark later', async () => {
    // A setting left from another write does not mark an insert with a different id.
    await db.exec(`begin; select set_config('app.salary_advance', '${id(3)}', true);`);
    await payment(4);
    await db.exec('commit');
    expect((await entry(4)).is_advance).toBe(false);
    await db.query('update public.salary_entries set is_advance = true where id = $1', [id(4)]);
    await db.query('update public.salary_entries set is_advance = false where id = $1', [id(1)]);
    expect((await entry(4)).is_advance).toBe(false);
    expect((await entry(1)).is_advance).toBe(true);
    await expect(db.query(
      `insert into public.salary_entries (id, club_id, employee_id, date, kind, amount, comment, created_by, is_advance)
       values ($1,$2,$3,'2024-08-03','bonus',10,'',$4,true)`,
      [id(5), club, employee, owner],
    )).resolves.toBeDefined();
    expect((await entry(5)).is_advance).toBe(false);
  });

  it('keeps the payment checks: access, club, amount and method', async () => {
    await expect(advance(6, 100, viewer)).rejects.toMatchObject({ code: '42501' });
    await expect(advance(7, 100, owner, otherClub)).rejects.toMatchObject({ code: '42501' });
    await expect(advance(8, 0)).rejects.toThrow(/Invalid salary entry/);
    await expect(asUser(owner, () => db.query(
      `select * from record_salary_advance_with_status($1,$2,$3,'2024-08-03',100,'','card','game_club')`,
      [club, employee, id(9)],
    ))).rejects.toThrow(/not enabled/);
    expect(await entry(6)).toBeUndefined();
    expect(await entry(9)).toBeUndefined();
  });

  it('deletes like a payment, removing the linked expense', async () => {
    await asUser(owner, () => db.query('select delete_salary_record($1,$2,$3,$4)', [club, id(1), 'entry', 'Paid by mistake']));
    expect(await expenses(1)).toEqual([]);
    expect((await entry(1)).is_advance).toBe(true);
  });

  it('allows only a payment to be an advance', async () => {
    const { rows } = await db.query<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'salary_entries_advance_is_payment'",
    );
    expect(rows[0].def).toMatch(/is_advance = false\) OR \(kind = 'payment'/);
  });
});
