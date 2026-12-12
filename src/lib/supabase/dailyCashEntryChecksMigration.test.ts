import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 221 on the full replayed schema: daily cash entries refuse a
 * negative income and a comment over 300 characters, and the migration itself
 * never fails on old rows that break the rule, nor changes them.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000221';
const migration = readMigration('221_daily_cash_entry_checks.sql');
let db: PGlite;

const insert = (date: string, { cash = 1000, terminal = 0, card = 0, playstation = 0, comment = null as string | null } = {}) => db.query(
  `insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, comment, created_by)
   values ($1, $2, $3, $4, $5, $6, $7, $8)`,
  [club, date, cash, terminal, card, playstation, comment, owner],
);
const constraint = () => db.query<{ validated: boolean }>(
  `select convalidated as validated from pg_constraint
   where conrelid = 'public.daily_cash_entries'::regclass and conname = 'daily_cash_entries_amounts_check'`,
).then((result) => result.rows);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values ('${club}','${owner}','owner',null);
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('daily cash entry checks (221)', () => {
  it('is validated on a database with no breaking rows', async () => {
    expect(await constraint()).toEqual([{ validated: true }]);
  });

  it('refuses a negative income in any method and a comment over 300 characters', async () => {
    await expect(insert('2026-10-01', { cash: -1 })).rejects.toThrow(/daily_cash_entries_amounts_check/);
    await expect(insert('2026-10-01', { terminal: -5 })).rejects.toThrow(/daily_cash_entries_amounts_check/);
    await expect(insert('2026-10-01', { card: -5 })).rejects.toThrow(/daily_cash_entries_amounts_check/);
    await expect(insert('2026-10-01', { playstation: -5 })).rejects.toThrow(/daily_cash_entries_amounts_check/);
    await expect(insert('2026-10-01', { comment: 'x'.repeat(301) })).rejects.toThrow(/daily_cash_entries_amounts_check/);
    await insert('2026-10-01', { comment: 'я'.repeat(300) });
    await expect(db.query(
      `update public.daily_cash_entries set cash_income = -1 where club_id = $1 and date = '2026-10-01'`, [club],
    )).rejects.toThrow(/daily_cash_entries_amounts_check/);
  });

  it('saves an all-zero entry: it closes a day with no Game Club income (TG-R56)', async () => {
    await insert('2026-10-02', { cash: 0 });
  });

  it('runs on old rows that break it without failing or changing them, and validates once they are gone', async () => {
    // A database where an old entry broke the rule before 221.
    await db.exec('alter table public.daily_cash_entries drop constraint daily_cash_entries_amounts_check');
    await insert('2026-10-03', { cash: -500, comment: 'y'.repeat(400) });

    await db.exec(migration);
    expect(await constraint()).toEqual([{ validated: false }]);
    const old = (await db.query<{ cash_income: string; comment: string }>(
      `select cash_income, comment from public.daily_cash_entries where club_id = $1 and date = '2026-10-03'`, [club],
    )).rows[0];
    expect(Number(old.cash_income)).toBe(-500);
    expect(old.comment).toHaveLength(400);
    // NOT VALID still guards every new row.
    await expect(insert('2026-10-04', { cash: -1 })).rejects.toThrow(/daily_cash_entries_amounts_check/);

    // Running it again changes nothing; once the old row is gone it validates.
    await db.exec(migration);
    expect(await constraint()).toEqual([{ validated: false }]);
    await db.query(`delete from public.daily_cash_entries where club_id = $1 and date = '2026-10-03'`, [club]);
    await db.exec(migration);
    expect(await constraint()).toEqual([{ validated: true }]);
  });
});
