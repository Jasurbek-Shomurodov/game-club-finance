import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/** Migration 272 on the full replayed schema: an approval knows a report that is counted already by the moment it was closed, also when one of its numbers was misread. */

const MIGRATION = '272_terminal_report_same_closing.sql';
const APPROVE = "'public.terminal_report_approve_photo(uuid,bigint,bigint,text)'::regprocedure";
const owner = '00000000-0000-0000-0000-000000000001';
const [club, otherClub] = ['10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002'];
const CHAT = -100500000000;
const START = '2026-12-20';
const CLOSED = '2026-12-21T09:00:18';

let db: PGlite;
/** What the function was before the migration, and is after it. */
let before: Record<string, unknown>;
const definition = async () => (await db.query<Record<string, unknown>>(
  `select prosrc as body, pg_get_userbyid(proowner) as owner, prosecdef as definer, proconfig as settings, proacl::text as grants, provolatile as volatility,
     pg_get_function_result(oid) as result, pg_get_function_arguments(oid) as arguments from pg_proc where oid = ${APPROVE}`,
)).rows[0];

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < MIGRATION);
  before = await definition();
  await db.exec(readMigration(MIGRATION));
  // It can run again.
  await db.exec(readMigration(MIGRATION));
  await db.exec(`
    alter role service_role bypassrls;
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name, terminal_reports_from) values ('${club}','On','${START}'), ('${otherClub}','Other','${START}');
  `);
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec('truncate public.terminal_report_photos cascade'); });

interface Reading { number?: number; terminal?: string | null; closedAt?: string | null; counted?: boolean }
let message = 0;
async function photo(readings: readonly Reading[], clubId = club): Promise<string> {
  message += 1;
  const { rows: [{ id }] } = await db.query<{ id: string }>(
    `insert into terminal_report_photos (club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, card_amount)
     values ($1,$2,$3,7,$4,'read',900) returning id`, [clubId, CHAT, message, START],
  );
  for (const { number = 12, terminal = '1', closedAt = CLOSED, counted = true } of readings) {
    await db.query(
      `insert into terminal_report_readings (photo_id, club_id, terminal_number, report_number, kind, closed_at, card_amount, counted) values ($1,$2,$3,$4,'z',$5,900,$6)`,
      [id, clubId, terminal, number, closedAt, counted],
    );
  }
  return id;
}
const answer = (name: string) => async (id: string) => {
  await db.exec('set role service_role');
  try {
    return (await db.query<{ result: string }>(`select ${name}($1,$2,5,'Presser') as result`, [id, CHAT])).rows[0].result;
  } finally { await db.exec('reset role'); }
};
const approve = answer('terminal_report_approve_photo');
const withdraw = answer('terminal_report_withdraw_photo');

it('changes nothing of the function but how it compares two reports', async () => {
  const { body, ...rest } = await definition();
  const { body: oldBody, ...oldRest } = before;
  expect(rest).toEqual(oldRest);
  expect(rest).toMatchObject({ definer: true, settings: ['search_path=public, pg_temp', 'lock_timeout=3s'] });
  const linesOf = (text: unknown) => String(text).split('\n').map((line) => line.trim()).filter(Boolean);
  const [old, now] = [linesOf(oldBody), linesOf(body)];
  const gone = old.filter((line) => !now.includes(line));
  expect(gone).toEqual(['and other.report_number = own.report_number', 'and other.terminal_number is not distinct from own.terminal_number']);
  // The rest stands in its old order: the locks, the answers and the update.
  const kept = old.filter((line) => now.includes(line));
  expect(now.filter((line) => old.includes(line))).toEqual(kept);
});

describe('an approval of a report that another approved photo counts', () => {
  it.each([
    ['its own numbers', {}, 'already_counted'],
    ['its own numbers, closing not read', { closedAt: null }, 'already_counted'],
    ['another terminal number and the same closing', { terminal: '2' }, 'already_counted'],
    ['no terminal number and the same closing', { terminal: null }, 'already_counted'],
    ['another report number and the same closing', { number: 17 }, 'already_counted'],
    ['both numbers other and the same closing', { terminal: '2', number: 17 }, 'already_counted'],
    ['another terminal number, the same report number and minute', { terminal: '2', closedAt: '2026-12-21T09:00:16' }, 'already_counted'],
    ['another terminal number and the next minute', { terminal: '2', closedAt: '2026-12-21T09:01:18' }, 'approved_waiting'],
    ['another report number in the same minute', { number: 13, closedAt: '2026-12-21T09:00:16' }, 'approved_waiting'],
    ['another terminal number, closing without a date', { terminal: '2', closedAt: '09:00:18' }, 'approved_waiting'],
    ['another terminal number, closing not read', { terminal: '2', closedAt: null }, 'approved_waiting'],
  ] as const)('read with %s', async (_case, reading, expected) => {
    expect(await approve(await photo([{}]))).toBe('approved_waiting');
    expect(await approve(await photo([reading]))).toBe(expected);
  });

  it('does not compare clock times without a date', async () => {
    expect(await approve(await photo([{ closedAt: '09:00:18' }]))).toBe('approved_waiting');
    for (const reading of [{ terminal: '2', closedAt: '09:00:18' }, { terminal: '3' }]) expect(await approve(await photo([reading]))).toBe('approved_waiting');
  });

  it('only while that photo counts it: not one that waits, was taken back, left it out, or is another club\'s', async () => {
    await photo([{}]);
    await approve(await photo([{}], otherClub));
    await approve(await photo([{ number: 11, closedAt: null }, { counted: false }, { counted: true, number: 12, closedAt: null, terminal: '9' }]));
    const first = await photo([{ terminal: '2' }]);
    expect(await approve(first)).toBe('approved_waiting');
    const second = await photo([{ terminal: '3' }]);
    expect(await approve(second)).toBe('already_counted');
    expect(await withdraw(first)).toMatch(/^withdrawn/);
    expect(await approve(second)).toBe('approved_waiting');
  });

  it('beside a new one is approved when it is kept with the numbers it is counted with, and is taken back with it', async () => {
    const first = await photo([{}]);
    await approve(first);
    // As the bot keeps it. Under the misread number no photo would count it, for ever.
    expect(await approve(await photo([{ number: 13, terminal: '2', closedAt: '2026-12-22T09:00:00' }, { terminal: '2', counted: false }]))).toBe('needs_reread');
    expect(await approve(await photo([{ number: 13, terminal: '2', closedAt: '2026-12-22T09:00:00' }, { counted: false }]))).toBe('approved_waiting');
    expect(await withdraw(first)).toBe('withdrawn_others');
  });
});
