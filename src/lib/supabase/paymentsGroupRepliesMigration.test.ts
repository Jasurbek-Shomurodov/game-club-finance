import type { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 242: how often the payments bot may answer in a group. */

const GROUP = -100_500;
let db: PGlite;

async function as<T>(role: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}`);
  try { return await work(); } finally { await db.exec('reset role'); }
}
const claim = (question = 'aaaa', group: number | null = GROUP) => as('service_role', () => db.query<{ answer: boolean }>(
  'select payments_bot_claim_group_reply($1, $2) as answer', [group, question],
)).then(({ rows }) => rows[0].answer);
/** As if this much time went by. */
const pass = (time: string) => db.query('update payments_bot_group_replies set replied_at = array(select at - $1::interval from unnest(replied_at) with ordinality as r(at, place) order by place)', [time]);
const rows = async () => (await db.query<{ telegram_chat_id: number; questions: string[] }>('select telegram_chat_id, questions from payments_bot_group_replies order by 1')).rows;

beforeAll(async () => { db = await fullSchemaDatabase(); }, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec('truncate public.payments_bot_group_replies'); });

describe('payments_bot_claim_group_reply', () => {
  it('answers the same question once in 30 seconds, other questions and other groups at once', async () => {
    expect([await claim(), await claim(), await claim('bbbb'), await claim('aaaa', -7)]).toEqual([true, false, true, true]);
    await pass('29 seconds');
    expect(await claim()).toBe(false);
    await pass('2 seconds');
    expect([await claim(), await claim()]).toEqual([true, false]);
  });

  it('answers 6 times a minute at most, and keeps no more than those', async () => {
    const marks = ['0001', '0002', '0003', '0004', '0005', '0006'];
    for (const mark of marks) expect(await claim(mark)).toBe(true);
    expect([await claim('0007'), await claim('aaaa', -7)]).toEqual([false, true]);
    expect(await rows()).toEqual([{ telegram_chat_id: GROUP, questions: marks }, { telegram_chat_id: -7, questions: ['aaaa'] }]);
    await pass('59 seconds');
    expect(await claim('0007')).toBe(false);
    await pass('2 seconds');
    expect(await claim('0007')).toBe(true);
    // A refusal is not counted, and what is older than a minute is gone.
    expect(await rows()).toEqual([{ telegram_chat_id: GROUP, questions: ['0007'] }, { telegram_chat_id: -7, questions: ['aaaa'] }]);
  });

  it('takes a group and a mark only, never words', async () => {
    for (const [question, group] of [['Klientov', GROUP], ['', GROUP], ['aaaa', 42], ['aaaa', null]] as const) await expect(claim(question, group)).rejects.toThrow('are required');
    expect(await rows()).toEqual([]);
  });

  it('is for the service role alone, the table for nobody but the function', async () => {
    for (const role of ['anon', 'authenticated']) {
      await expect(as(role, () => db.query("select payments_bot_claim_group_reply(-5, 'aaaa')"))).rejects.toThrow(/permission denied/);
    }
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await expect(as(role, () => db.query('select * from payments_bot_group_replies'))).rejects.toThrow(/permission denied/);
    }
    const { rows: [table] } = await db.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where oid = 'public.payments_bot_group_replies'::regclass");
    expect(table.relrowsecurity).toBe(true);
  });

  it('can run again and keeps its rows', async () => {
    await claim();
    await db.exec(readFileSync('migrations/242_payments_bot_group_replies.sql', 'utf8'));
    expect([await rows(), await claim()]).toEqual([[{ telegram_chat_id: GROUP, questions: ['aaaa'] }], false]);
  });
});
