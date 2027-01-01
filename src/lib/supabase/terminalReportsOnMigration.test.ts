import type { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/** Migration 267 on the full replayed schema: each club's Terminal comes from report photos from its own first business date that is not saved yet, and nothing else changes. */

const MIGRATION = '267_terminal_reports_on.sql';
const square = '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305';
const algoritm = '8390a015-5f28-4f78-a5a2-302dd61852a7';
const other = '00000000-0000-0000-0000-0000000000c3';
const owner = '00000000-0000-0000-0000-000000000001';

// Each test replays the whole schema, which can take longer than the default 5 s on a busy CI machine.
vi.setConfig({ testTimeout: 60_000 });

let db: PGlite;
afterEach(async () => { await db.close(); });

/** Three clubs before the migration, with the days saved as typed: 0 is the club's business date today, 1 the next one. */
async function seeded(saved: { square?: readonly number[]; algoritm?: readonly number[] }): Promise<void> {
  db = await fullSchemaDatabase((name) => name < MIGRATION);
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${square}','Square',6), ('${algoritm}','Algoritm',6), ('${other}','Other',6) on conflict (id) do nothing;
  `);
  // A member cannot save a day that has not begun; maintenance of long ago might have.
  await db.exec('set session_replication_role = replica');
  for (const [club, days] of [[square, saved.square ?? []], [algoritm, saved.algoritm ?? []], [other, [-1]]] as const) {
    for (const day of days) {
      await db.query('insert into public.daily_cash_entries (club_id, date, terminal_income, created_by) values ($1, public.club_business_date($1) + $2::int, 500, $3)', [club, day, owner]);
    }
  }
  await db.exec('set session_replication_role = origin; delete from public.entry_audit_logs');
}
const run = () => db.exec(`begin; ${readMigration(MIGRATION)}; commit;`);
/** How many days after today's business date each club starts: Square, Algoritm, the other one; null is off. */
const starts = async () => (await db.query<{ start: number | null }>(
  'select terminal_reports_from - public.club_business_date(id) as start from public.clubs where id in ($1,$2,$3) order by array_position(array[$1,$2,$3]::uuid[], id)', [square, algoritm, other],
)).rows.map(({ start }) => start);
/** Every row of the two tables, the clubs without the column that is set. */
const rows = async () => (await db.query(`
  select (select jsonb_agg(to_jsonb(clubs) - 'terminal_reports_from' - 'updated_at' order by id) from public.clubs) as clubs,
    (select jsonb_agg(to_jsonb(entries) order by club_id, date) from public.daily_cash_entries entries) as entries`)).rows[0];

describe('Terminal of both clubs from report photos (267)', () => {
  it.each([
    ['both today, when it is not saved', { square: [-2, -1], algoritm: [-1] }, [0, 0]],
    ['both today, when they have no saved day', {}, [0, 0]],
    ['each on its own first date that is not saved', { square: [-1, 0], algoritm: [-1] }, [1, 0]],
    ['each on its own, the other way round and with later days saved', { square: [-1], algoritm: [0, 1, 3] }, [0, 2]],
  ])('starts %s', async (_case, saved, [inSquare, inAlgoritm]) => {
    await seeded(saved);
    const before = await rows();
    await run();
    expect(await starts()).toEqual([inSquare, inAlgoritm, null]);
    // The days that were saved keep what was typed.
    expect(await rows()).toEqual(before);
    expect((await db.query(`select club_id, table_name, action, changed_by, old_row->>'terminal_reports_from' as before, new_row->>'terminal_reports_from' is not null as is_set from public.entry_audit_logs order by club_id`)).rows)
      .toEqual([square, algoritm].map((club_id) => ({ club_id, table_name: 'clubs', action: 'update', changed_by: null, before: null, is_set: true })));
  });

  it.each([
    ['an approved photo of today', [[0, 'approved']], [], 1],
    ['a waiting photo of today', [[0, 'read']], [], 1],
    ['one of a later date than any saved day', [[0, 'approved'], [1, 'read'], [2, 'approved']], [0], 3],
    ['only the dates in between', [[1, 'read'], [4, 'approved']], [0, 2], 3],
    ['not one that was taken back, denied or not read, or of a day before', [[0, 'withdrawn'], [0, 'denied'], [0, 'unsure'], [-1, 'approved']], [], 0],
  ] as const)('passes over %s', async (_case, photos, savedDays, start) => {
    await seeded({ square: savedDays });
    for (const [index, [day, state]] of photos.entries()) {
      const status = state === 'withdrawn' ? 'approved' : state;
      const isDecided = status === 'approved' || status === 'denied';
      await db.query(`insert into public.terminal_report_photos (club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, unsure_reason, card_amount,
          decided_at, decided_by_telegram_user_id, decided_by_name, withdrawn_at, withdrawn_by_telegram_user_id, withdrawn_by_name)
        values ($1, -1, $2, 50, public.club_business_date($1) + $3::int, $4, case when $4 = 'unsure' then 'no_report' end, case when $4 <> 'unsure' then 900 end,
          case when $5 then now() end, case when $5 then 50 end, case when $5 then 'A' end, case when $6 then now() end, case when $6 then 50 end, case when $6 then 'A' end)`,
      [square, index, day, status, isDecided, state === 'withdrawn']);
    }
    const photosBefore = (await db.query('select * from public.terminal_report_photos order by message_id')).rows;
    await run();
    // The other club does not wait for this one's photos.
    expect(await starts()).toEqual([start, 0, null]);
    expect((await db.query('select * from public.terminal_report_photos order by message_id')).rows).toEqual(photosBefore);
  });

  it.each([['Square', square], ['Algoritm', algoritm]])('makes the next save of %s take the reports, and leaves the saved day typed', async (_name, club) => {
    await seeded({ square: [-1], algoritm: [-1] });
    await run();
    await db.query('insert into public.daily_cash_entries (club_id, date, created_by) values ($1, public.club_business_date($1), $2)', [club, owner]);
    await db.query('update public.daily_cash_entries set cash_income = 5 where club_id = $1', [club]);
    expect((await db.query('select terminal_income::float8 as amount, terminal_kind as kind from public.daily_cash_entries where club_id = $1 order by date', [club])).rows)
      .toEqual([{ amount: 500, kind: null }, { amount: 0, kind: 'missing' }]);
  });

  it('keeps a start date that is set already, and does nothing when it runs again', async () => {
    await seeded({ square: [0] });
    await db.exec(`update public.clubs set terminal_reports_from = public.club_business_date(id) + 9 where id = '${square}'`);
    await run();
    expect(await starts()).toEqual([9, 0, null]);
    await db.query('insert into public.daily_cash_entries (club_id, date, created_by) values ($1, public.club_business_date($1), $2)', [algoritm, owner]);
    await run();
    expect(await starts()).toEqual([9, 0, null]);
  });

  it('set back to null, types the days that are not saved yet and keeps the saved ones with the reports', async () => {
    await seeded({ square: [-2] });
    await run();
    const day = (offset: number) => `public.club_business_date('${square}') + (${offset})`;
    const save = (offset: number, amount: number) => db.exec(`insert into public.daily_cash_entries (club_id, date, terminal_income, created_by) values ('${square}', ${day(offset)}, ${amount}, '${owner}')`);
    await save(0, 0);
    await db.exec(`update public.clubs set terminal_reports_from = null where id = '${square}'`);
    await save(-1, 300);
    const asOwner = (sql: string) => db.exec(`select set_config('request.jwt.claim.sub','${owner}',false); ${sql}`).finally(() => db.exec(`select set_config('request.jwt.claim.sub','',false)`));
    await expect(asOwner(`update public.daily_cash_entries set terminal_income = 700 where club_id = '${square}' and date = ${day(0)}`)).rejects.toMatchObject({ hint: 'terminal_from_reports' });
    const days = async () => (await db.query('select terminal_income::float8 as amount, terminal_kind as kind from public.daily_cash_entries where club_id = $1 order by date', [square])).rows;
    expect(await days()).toEqual([{ amount: 500, kind: null }, { amount: 300, kind: null }, { amount: 0, kind: 'missing' }]);
    // An approval still fills it.
    await db.exec(`insert into public.terminal_report_photos (id, club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, card_amount)
      values ('${other}', '${square}', -1, 1, 50, ${day(0)}, 'read', 900)`);
    expect((await db.query(`select public.terminal_report_approve_photo('${other}', -1, 50, 'A') as result`)).rows).toEqual([{ result: 'approved_filled' }]);
    expect((await days())[2]).toEqual({ amount: 900, kind: 'report' });
    // Deleted and saved again, it is a typed day.
    await asOwner(`delete from public.daily_cash_entries where club_id = '${square}' and date = ${day(0)};
      insert into public.daily_cash_entries (club_id, date, terminal_income, created_by) values ('${square}', ${day(0)}, 700, '${owner}')`);
    expect((await days())[2]).toEqual({ amount: 700, kind: null });
  });

  it('is refused to a signed-in user, the owner too', async () => {
    await seeded({});
    await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
    await expect(run()).rejects.toMatchObject({ code: '42501', hint: 'terminal_reports_from_maintenance' });
    await db.exec(`rollback; select set_config('request.jwt.claim.sub','',false)`);
    expect(await starts()).toEqual([null, null, null]);
  });

  it('does nothing in a database without the clubs', async () => {
    db = await fullSchemaDatabase((name) => name < MIGRATION);
    await db.exec(`delete from public.clubs where id in ('${square}', '${algoritm}')`);
    await run();
    expect((await db.query('select 1 from public.clubs where terminal_reports_from is not null')).rows).toEqual([]);
  });
});
