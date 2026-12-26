import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AFTERWARDS, DATES, FIRST_DATE, paymentDaySteps, random, START_HOUR } from '../calculations/__tests__/paymentDaySteps';
import { addPaymentTotals, totalsOfRange, type InstantRange } from '../calculations/onlinePayments';
import { paymentCalendar } from '../calculations/paymentDays';
import { fetchOnlinePaymentTotals, type PaymentsRange } from '../repositories/onlinePayments';
import type { HistoryPayment } from '../telegram/paymentsBot/historyExport';
import { importHistory, parseClosings } from '../telegram/paymentsBot/historyImport';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 241 on the full replayed schema: totals of any period, and the import of old messages. */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000001';
const secondClub = '10000000-0000-0000-0000-000000000002';
const CLICK = 700;
const PAYME = 701;
const GROUP = -5;
let db: PGlite;

async function asService<T>(work: () => Promise<T>): Promise<T> {
  await db.exec('set role service_role');
  try { return await work(); } finally { await db.exec('reset role'); }
}
/** supabase-js's rpc() as the service role, over the real functions. */
const client = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const names = Object.keys(args);
    try {
      const { rows } = await asService(() => db.query<Record<string, unknown>>(
        `select * from ${name}(${names.map((arg, index) => `${arg} => $${index + 1}`).join(', ')})`,
        names.map((arg) => args[arg]),
      ));
      return { data: name === 'get_online_payment_totals' ? rows[0].get_online_payment_totals : rows, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },
} as unknown as SupabaseClient;

const old = (id: string, over: Partial<HistoryPayment> = {}): HistoryPayment => ({
  payment_id: id, amount: 1_000, paid_at: '2026-12-02T10:00:00.000Z', service_number: 105, message_id: 10, ...over,
});
let nextMessage = 1_000;
const saveLive = (id: string, { service = CLICK, chat = GROUP, amount = 1_000, at = '2026-12-02T10:00:00Z' } = {}) => asService(() => db.query<{ status: string }>(
  'select payments_bot_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as status',
  [service, service === CLICK ? 'Click' : 'Payme', service === CLICK ? 'click' : 'payme', chat, (nextMessage += 1), 0, null, id, amount, at, 105, 'x'],
)).then(({ rows }) => rows[0].status);
const link = (word = 'click', { chat = GROUP, target = club } = {}) => asService(() => db.query<{ status: string }>(
  'select status from payments_bot_link_group($1,$2,$3,$4,$5)', [chat, 111, target, word, word[0].toUpperCase() + word.slice(1)],
)).then(({ rows }) => rows[0].status);
const all = async (table: string) => (await db.query(`select * from ${table} order by 1, 2`)).rows;
/** Everything an import must leave as it was. */
const others = async () => JSON.stringify(await Promise.all(['payment_groups', 'payment_services', 'payment_message_flags', 'payment_day_messages', 'payment_day_counts'].map(all)));
const range = (start: string, end: string): InstantRange => ({ start: new Date(start), end: new Date(end) });
const DECEMBER = range('2026-12-01T01:00:00Z', '2027-01-01T01:00:00Z');
const totals = async (ranges: PaymentsRange[] = [DECEMBER], clubId = club) => {
  const rows = await fetchOnlinePaymentTotals(client, clubId, ranges);
  return ranges.map((_, place) => totalsOfRange(rows, place));
};

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    alter role service_role bypassrls;
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${club}','Square'), ('${secondClub}','Algoritm');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${secondClub}','${owner}','owner');
    insert into public.owner_telegram_links (user_id, telegram_user_id) values ('${owner}',111);
  `);
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`truncate public.monitored_payments, public.payment_message_flags, public.payment_groups, public.payment_services, public.payment_day_messages;
    delete from public.daily_cash_entries; truncate public.payment_day_counts`);
});

it('can run again and changes no row', async () => {
  await saveLive('first1');
  const before = await all('monitored_payments');
  await db.exec(readFileSync('migrations/241_payments_history.sql', 'utf8'));
  expect(await all('monitored_payments')).toEqual(before);
});

it('gives the script the closings by the runbook\'s query', async () => {
  await db.exec(`insert into public.daily_cash_entries (club_id, date, created_by, created_at) values ('${club}', '2026-12-02', '${owner}', '2026-12-02T19:00:00Z'), ('${secondClub}', '2026-12-02', '${owner}', '2026-12-02T20:00:00Z')`);
  const query = /```sql\n([\s\S]*?)```/.exec(readFileSync('docs/runbooks/payments-bot.md', 'utf8'))![1].replace('<club id>', club);
  const { rows } = await db.query<{ json_build_object: unknown }>(query);
  const closings = parseClosings(JSON.stringify(rows[0].json_build_object));
  expect([closings.counts, closings.saves.map(({ date, created_at: at }) => [date, Date.parse(at!)])]).toEqual([[], [['2026-12-02', Date.parse('2026-12-02T19:00:00Z')]]]);
});

describe('the totals of any period', () => {
  it('has every one of more than 1000 payments', async () => {
    await saveLive('first1');
    await link();
    await db.exec(`insert into monitored_payments (service_id, payment_id, amount, paid_at, service_number, club_id, source, telegram_chat_id, telegram_message_id)
      select ${CLICK}, 'many00' || value, 1000.01, '2026-11-01T01:00:00Z'::timestamptz + value * interval '20 minutes', 100000 + value % 1500, '${club}', 'Click', ${GROUP}, value
      from generate_series(1, 4000) as value`);
    const period = range('2026-11-01T01:00:00Z', '2027-01-01T01:00:00Z');
    expect(await fetchOnlinePaymentTotals(client, club, [period])).toHaveLength(1_501);
    expect(await totals([period])).toEqual([{ count: 4_001, total: 4_001_040 }]);
  });

  it('keeps clubs, held payments and ranges apart, from the first moment up to, not including, the last', async () => {
    await saveLive('click1');
    await saveLive('payme1', { service: PAYME, amount: 7 });
    await saveLive('other1', { chat: -6, amount: 50 });
    await link();
    await link('click', { chat: -6, target: secondClub });
    expect([await totals(), await totals([DECEMBER], secondClub)]).toEqual([[{ count: 1, total: 1_000 }], [{ count: 1, total: 50 }]]);
    expect(await totals([range('2026-12-02T10:00:00Z', '2026-12-02T10:00:01Z'), range('2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z')])).toEqual([{ count: 1, total: 1_000 }, { count: 0, total: 0 }]);
    expect(await fetchOnlinePaymentTotals(client, club, [range('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z')])).toEqual([]);
  });

  it('is the sum of its days, whenever they were closed', async () => {
    const next = random(241);
    await saveLive('first1');
    await link();
    await saveLive('payme1', { service: PAYME, chat: -6 });
    await link('payme', { chat: -6 });
    for (let seed = 1; seed <= 25; seed += 1) {
      await db.exec('delete from monitored_payments');
      const saves = new Map(paymentDaySteps(seed).map(({ date, at }) => [date, { date, created_at: at.toISOString() }]));
      const calendar = paymentCalendar(START_HOUR, { counts: [], saves: [...saves.values()] }, AFTERWARDS);
      // Around every close too, to the second.
      const instants = [
        ...Array.from({ length: 150 }, () => Date.parse(`${FIRST_DATE}T00:00:00Z`) + next(10 * 86_400) * 1_000),
        ...DATES.flatMap((date) => [-1_000, 0, 1_000].map((off) => calendar.close(date).at.getTime() + off)),
      ];
      await db.query(`insert into monitored_payments (service_id, payment_id, amount, paid_at, club_id, source, telegram_chat_id, telegram_message_id)
        select service, 'pay000' || place, amount, at, '${club}', case service when ${CLICK} then 'Click' else 'Payme' end, ${GROUP}, place
        from unnest($1::bigint[], $2::numeric[], $3::timestamptz[]) with ordinality as item(service, amount, at, place)`,
      [instants.map(() => [CLICK, PAYME][next(2)]), instants.map(() => (1 + next(99_999_999)) / 100), instants.map((at) => new Date(at).toISOString())]);
      const days = DATES.slice(2, 2 + 1 + next(8));
      const ranges = [calendar.range({ from: days[0], to: days.at(-1)! }), ...days.map((date) => calendar.range({ from: date, to: date }))];
      const [whole, ...each] = await totals(ranges);
      expect(addPaymentTotals(each), `seed ${seed}`).toEqual(whole);
      expect(whole.count).toBe(instants.filter((at) => at >= ranges[0].start.getTime() && at < ranges[0].end.getTime()).length);
    }
  });

  it('leaves out what was imported after a moment, when asked', async () => {
    await saveLive('live01');
    await link();
    await importHistory(client, GROUP, CLICK, [old('old001', { amount: 5 })]);
    const hourAgo = new Date(Date.now() - 3_600_000);
    const inAnHour = new Date(Date.now() + 3_600_000);
    expect(await totals([{ ...DECEMBER, importedBefore: hourAgo }, { ...DECEMBER, importedBefore: inAnHour }, DECEMBER])).toEqual([{ count: 1, total: 1_000 }, { count: 2, total: 1_005 }, { count: 2, total: 1_005 }]);
  });
});

describe('importing old messages', () => {
  it('saves them under the group\'s club and source, once however often it runs', async () => {
    await saveLive('live01', { at: '2026-12-20T10:00:00Z' });
    await link();
    const before = await others();
    const payments = Array.from({ length: 1_203 }, (_, index) => old(`old${1_000 + index}`, { paid_at: new Date(Date.parse('2026-12-01T10:00:00Z') + index * 60_000).toISOString(), message_id: index }));
    expect(await importHistory(client, GROUP, CLICK, payments)).toEqual({ saved: 1_203, alreadySaved: 0, conflicting: 0 });
    const saved = await all('monitored_payments');
    expect(await importHistory(client, GROUP, CLICK, payments)).toEqual({ saved: 0, alreadySaved: 1_203, conflicting: 0 });
    expect(await all('monitored_payments')).toEqual(saved);
    expect(await totals()).toEqual([{ count: 1_204, total: 1_204_000 }]);
    expect((await db.query('select distinct club_id, source, telegram_chat_id::int as chat, imported_at is null as live from monitored_payments order by live')).rows).toEqual([
      { club_id: club, source: 'Click', chat: GROUP, live: false }, { club_id: club, source: 'Click', chat: GROUP, live: true },
    ]);
    // No service, link, flag, count or message for the group or the admin.
    expect(await others()).toBe(before);
    expect((await asService(() => db.query('select * from claim_payment_day_message($1)', [club]))).rows).toEqual([]);
  });

  it('never touches a payment that is there, whoever saved it', async () => {
    await saveLive('live01');
    await saveLive('live02', { amount: 2_000 });
    await link();
    await link('click', { chat: -6, target: secondClub });
    await saveLive('second', { chat: -6 });
    // Held: Payme in Square's Click group.
    await saveLive('held01', { service: PAYME });
    const before = await all('monitored_payments');
    expect(await importHistory(client, GROUP, CLICK, [
      old('live01'), old('live02'), old('live03'), old('second'), old('held01', { amount: 9 }),
    ])).toEqual({ saved: 2, alreadySaved: 1, conflicting: 2 });
    const after = await all('monitored_payments');
    for (const row of before) expect(after).toContainEqual(row);
    // The held Payme one is another service's payment, whatever its id.
    expect(await totals()).toEqual([{ count: 4, total: 4_009 }]);
  });

  it('leaves the payments the bot receives later as they are: one saved by the import is a duplicate', async () => {
    await saveLive('live01');
    await link();
    await importHistory(client, GROUP, CLICK, [old('old001')]);
    expect(await saveLive('old001')).toBe('duplicate');
    expect(await saveLive('new001')).toBe('saved');
    expect(await totals()).toEqual([{ count: 3, total: 3_000 }]);
  });

  it('saves nothing for a group that is not linked to that bot, and everything once it is', async () => {
    await saveLive('live01');
    const refuse = async (service = CLICK) => expect(importHistory(client, GROUP, service, [old('old001')])).rejects.toThrow('not linked');
    await refuse();
    // Linked to a source whose bot has not been seen.
    await db.exec('truncate monitored_payments, payment_message_flags, payment_groups, payment_services');
    await link('beepul');
    await refuse();
    await db.exec('truncate monitored_payments, payment_message_flags, payment_groups, payment_services');
    await saveLive('live01');
    await link();
    await refuse(PAYME);
    expect(await all('monitored_payments')).toHaveLength(1);
    expect(await importHistory(client, GROUP, CLICK, [old('old001')])).toMatchObject({ saved: 1 });
  });

  it('saves the rest of a group whose first payments were counted when it was linked', async () => {
    // Saved before the group had a club, then counted by the link: once.
    await saveLive('early1');
    await link();
    expect(await importHistory(client, GROUP, CLICK, [old('early1'), old('early2')])).toEqual({ saved: 1, alreadySaved: 1, conflicting: 0 });
    expect(await totals()).toEqual([{ count: 2, total: 2_000 }]);
  });

  it('saves a batch whole or not at all', async () => {
    await saveLive('live01');
    await link();
    await expect(importHistory(client, GROUP, CLICK, [old('old001'), old('0000******01')])).rejects.toThrow('payments_bot_import failed');
    expect(await all('monitored_payments')).toHaveLength(1);
  });

  it('is for the service role only', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        await expect(db.query(`select * from payments_bot_import(${GROUP}, ${CLICK}, '[]')`)).rejects.toMatchObject({ code: '42501' });
        await expect(db.query(`select get_online_payment_totals('${club}', '{}', '{}')`)).rejects.toMatchObject({ code: '42501' });
      } finally { await db.exec('reset role'); }
    }
  });
});
