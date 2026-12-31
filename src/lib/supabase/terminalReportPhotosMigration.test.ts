import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** The migration of `terminal_report_photos` and `terminal_report_readings` on the full replayed schema: who reads and writes them, and which rows they refuse. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const otherOwner = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000001';
const otherClub = '10000000-0000-0000-0000-000000000002';
let db: PGlite;

async function asRole<T>(role: 'service_role' | 'authenticated' | 'anon', userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const asService = <T>(work: () => Promise<T>) => asRole('service_role', '', work);

/** As `claimPhoto` takes one. */
const claim = (messageId = 1) => asService(() => db.query<{ id: string }>(
  `insert into terminal_report_photos (club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, unsure_reason)
   values ($1, -100500000000, $2, 5000000000, '2026-12-31', 'unsure', 'not_finished') returning id`, [club, messageId],
)).then(({ rows }) => rows[0].id);
const update = (id: string, set: string) => asService(() => db.query(`update terminal_report_photos set ${set} where id = '${id}'`));
const READ = `status = 'read', unsure_reason = null, card_amount = 3000000000`;
const DECIDED = `decided_by_telegram_user_id = 5, decided_by_name = 'Али', decided_at = now()`;
const reading = (id: string, over: Record<string, unknown> = {}) => {
  const row = { photo_id: id, club_id: club, terminal_number: '1000000001', report_number: 12, kind: 'z', gross_card: 3_000_000_000, card_amount: 40_000, counted: true, ...over };
  return asService(() => db.query(
    `insert into terminal_report_readings (${Object.keys(row).join(',')}) values (${Object.keys(row).map((_, index) => `$${index + 1}`).join(',')})`, Object.values(row),
  ));
};

const approve = (id: string, chatId = -100500000000) => asService(() => db.query<{ result: string }>(
  `select terminal_report_approve_photo($1, $2, 5, 'Али') as result`, [id, chatId],
)).then(({ rows }) => rows[0].result);
const statuses = () => db.query<{ status: string }>('select status from terminal_report_photos order by message_id').then(({ rows }) => rows.map(({ status }) => status));

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    -- As on Supabase, the service role is not held back by row-level security.
    alter role service_role bypassrls;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${otherOwner}','s@x.test');
    insert into public.clubs (id, name) values ('${club}','Square'), ('${otherClub}','Foreign');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${admin}','admin'), ('${otherClub}','${otherOwner}','owner');
  `);
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec('truncate public.terminal_report_photos cascade'); });

describe('terminal report photos', () => {
  it('takes a message once, and goes from taken to read to decided', async () => {
    const id = await claim();
    await expect(claim()).rejects.toMatchObject({ code: '23505' });
    await update(id, READ);
    await reading(id);
    await update(id, `status = 'approved', ${DECIDED}`);
    expect((await db.query('select status, card_amount::text from terminal_report_photos')).rows).toEqual([{ status: 'approved', card_amount: '3000000000' }]);
  });

  it('refuses a row that contradicts itself', async () => {
    const id = await claim();
    for (const set of [
      `status = 'read', unsure_reason = null`, `status = 'read', card_amount = 1`, 'card_amount = 1', `status = 'read', unsure_reason = null, card_amount = -1`,
      `status = 'seen'`, `status = 'approved', unsure_reason = null, card_amount = 1`, `${READ}, ${DECIDED}`,
      `status = 'denied', unsure_reason = null, card_amount = 1, decided_at = now()`,
    ]) await expect(update(id, set), set).rejects.toMatchObject({ code: '23514' });
    for (const over of [{ report_number: 0 }, { kind: 'y' }, { gross_card: -1 }, { card_amount: null }]) await expect(reading(id, over)).rejects.toMatchObject({ code: '23514' });
    await reading(id, { card_amount: null, counted: false, kind: null, terminal_number: null, gross_card: null });
  });

  it('is approved once, in its own chat, and only when it waits for it', async () => {
    const id = await claim();
    expect(await approve(id)).toBe('unknown');
    await update(id, READ);
    await reading(id);
    expect(await approve(id, -1)).toBe('unknown');
    expect(await approve('20000000-0000-0000-0000-000000000009')).toBe('unknown');
    expect(await approve(id)).toBe('approved');
    expect((await db.query(`select status, decided_by_telegram_user_id::int as who, decided_by_name, decided_at is not null as at from terminal_report_photos`)).rows)
      .toEqual([{ status: 'approved', who: 5, decided_by_name: 'Али', at: true }]);
    expect(await approve(id)).toBe('already_decided');
    const denied = await claim(2);
    await update(denied, READ);
    await update(denied, `status = 'denied', ${DECIDED}`);
    expect(await approve(denied)).toBe('already_decided');
  });

  it('counts a report on one approved photo only, an unknown terminal being the same as another unknown one', async () => {
    for (const terminal_number of ['1000000001', null]) {
      await db.exec('truncate public.terminal_report_photos cascade');
      const [first, second, others] = [await claim(1), await claim(2), await claim(3)];
      for (const id of [first, second, others]) await update(id, READ);
      await reading(first, { terminal_number });
      await reading(second, { terminal_number });
      await reading(second, { terminal_number, report_number: 13 });
      // Not the same report: another terminal's, another number, and one this photo's amount is without.
      await reading(others, { terminal_number: '2' });
      await reading(others, { terminal_number, report_number: 14 });
      await reading(others, { terminal_number, counted: false });
      // One that only waits holds nobody back.
      expect(await approve(first)).toBe('approved');
      expect(await approve(second)).toBe('already_counted');
      expect(await approve(others)).toBe('approved');
      expect(await statuses()).toEqual(['approved', 'read', 'approved']);
    }
  });

  it('is approved under the club\'s lock, taken before the photo and the counted reports are looked at', async () => {
    const id = await claim();
    await update(id, READ);
    await reading(id);
    const held = await db.transaction(async (tx) => {
      await tx.query(`select terminal_report_approve_photo($1, -100500000000, 5, 'Али')`, [id]);
      return (await tx.query(
        `select 1 from pg_locks where locktype = 'advisory' and ((classid::bigint << 32) | objid::bigint) = hashtextextended('terminal_report_photos:' || $1, 0)`, [club],
      )).rows.length;
    });
    expect(held).toBe(1);
    // The lock is taken inside terminal_report_lock_day, once for an approval and a withdrawal.
    const source = async (name: string) => (await db.query<{ src: string }>('select prosrc as src from pg_proc where proname = $1', [name])).rows[0].src;
    expect(await source('terminal_report_lock_day')).toContain('pg_advisory_xact_lock');
    const src = await source('terminal_report_approve_photo');
    const lock = src.indexOf('terminal_report_lock_day');
    expect(lock).toBeGreaterThan(0);
    expect(src.indexOf('for update')).toBeGreaterThan(lock);
    expect(src.indexOf('other.counted')).toBeGreaterThan(lock);
  });

  it('is approved by the service role only', async () => {
    const id = await claim();
    for (const role of ['authenticated', 'anon'] as const) {
      await expect(asRole(role, owner, () => db.query(`select terminal_report_approve_photo($1, 1, 1, 'x')`, [id]))).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('is read by the club\'s owners only, and written by nobody but the service role, which deletes nothing', async () => {
    await reading(await claim());
    for (const table of ['terminal_report_photos', 'terminal_report_readings']) {
      const count = (role: 'authenticated' | 'anon', user: string) => asRole(role, user, () => db.query(`select id from ${table}`)).then(({ rows }) => rows.length);
      expect([await count('authenticated', owner), await count('authenticated', admin), await count('authenticated', otherOwner)]).toEqual([1, 0, 0]);
      await expect(count('anon', '')).rejects.toMatchObject({ code: '42501' });
      for (const sql of [`delete from ${table}`, `update ${table} set card_amount = 1`, `insert into ${table} (club_id) values ('${club}')`]) {
        await expect(asRole('authenticated', owner, () => db.query(sql)), sql).rejects.toMatchObject({ code: '42501' });
      }
      await expect(asService(() => db.query(`delete from ${table}`))).rejects.toMatchObject({ code: '42501' });
    }
    await expect(asService(() => db.query('update terminal_report_readings set card_amount = 1'))).rejects.toMatchObject({ code: '42501' });
  });
});
