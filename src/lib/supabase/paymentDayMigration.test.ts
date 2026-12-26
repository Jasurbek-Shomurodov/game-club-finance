import type { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AFTERWARDS, countProblems, DATES, edgesAfter, paymentDayProblems, paymentDaySteps, possibleCounts, START_HOUR } from '../calculations/__tests__/paymentDaySteps';
import { paymentCalendar, shiftPaymentDate, type PaymentDayCloses } from '../calculations/paymentDays';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migrations 239 and 240 on the full replayed schema: a day's counts, the save that names one, and the group's outbox. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const outsider = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000001';
const secondClub = '10000000-0000-0000-0000-000000000002';
const foreignClub = '10000000-0000-0000-0000-000000000003';
// Both clubs' business day starts at 06:00 in Tashkent (01:00 UTC).
const DAY = '2026-12-20';
const NEXT = '2026-12-21';
const UNTIL = '2026-12-20T18:40:00Z';
const SERVICES = [{ name: 'Click', count: 3, total: 470000 }];
let db: PGlite;

async function asRole<T>(role: 'service_role' | 'authenticated' | 'anon', userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const asService = <T>(work: () => Promise<T>) => asRole('service_role', '', work);
const asOwner = <T>(work: () => Promise<T>) => asRole('authenticated', owner, work);

const cutoff = (date: string) => `${date}T01:00:00Z`;
const record = (over: { club?: string; date?: string; from?: string; until?: string; total?: number } = {}) => asService(() => db.query<{ id: string }>(
  'select record_payment_day_count($1,$2,$3,$4,$5,$6,$7) as id',
  [over.club ?? club, over.date ?? DAY, over.from ?? cutoff(over.date ?? DAY), over.until ?? UNTIL, JSON.stringify(SERVICES), over.total ?? 470000, owner],
)).then(({ rows }) => rows[0].id);
/** The browser's insert; without a count the column is not named, as in the app. */
const save = (countId: string | null = null, { date = DAY, target = club, terminal = 470000 } = {}) => asOwner(() => (countId === null
  ? db.query('insert into daily_cash_entries (club_id, date, terminal_income, created_by) values ($1,$2,$3,$4)', [target, date, terminal, owner])
  : db.query('insert into daily_cash_entries (club_id, date, terminal_income, created_by, payment_count_id) values ($1,$2,$3,$4,$5)', [target, date, terminal, owner, countId])));
/** The same, first saved at a moment that is not now: the app never names created_at. */
const saveAt = (date: string, at: string, countId: string | null = null) => asOwner(() => db.query(
  'insert into daily_cash_entries (club_id, date, created_by, created_at, payment_count_id) values ($1,$2,$3,$4,$5)', [club, date, owner, at, countId],
));
const edit = (set: string, date = DAY) => asOwner(() => db.exec(`update daily_cash_entries set ${set} where club_id = '${club}' and date = '${date}'`));
const dayEnd = async (date = DAY) => (await db.query<{ until: Date }>('select payment_day_end($1,$2) as until', [club, date])).rows[0].until.toISOString();
/** Where the database lets a count of the next date begin. */
const nextStart = async (date = DAY) => (await db.query<{ until: Date }>('select payment_day_end($1,$2,false) as until', [club, date])).rows[0].until.toISOString();
/** Whether the database accepts these counts, of the days as they are. */
const fits = async (counts: Array<{ date: string; range: { start: Date; end: Date } }>) => (await db.query<{ fits: boolean }>(
  `select payment_day_count_fits($1, item.date, item.first, item.last) as fits from unnest($2::date[], $3::timestamptz[], $4::timestamptz[]) with ordinality as item(date, first, last, place) order by place`,
  [club, counts.map(({ date }) => date), counts.map(({ range }) => range.start.toISOString()), counts.map(({ range }) => range.end.toISOString())],
)).rows.map((row) => row.fits);
const savedCounts = async () => (await db.query<{ id: string; date: string }>(
  'select id, date::text from payment_day_counts where saved_at is not null order by date',
)).rows;
const messages = async () => (await db.query(
  'select club_id, date::text, kind, terminal::int, services, counted_from is not null and counted_until is not null as counted from payment_day_messages order by id',
)).rows;
const claim = (target = club) => asService(() => db.query<{ id: number; kind: string }>('select id::int, kind from claim_payment_day_message($1)', [target])).then(({ rows }) => rows[0] ?? null);
const settle = (id: number, outcome = 'sent', baseline = true) => asService(() => db.query(
  'select settle_payment_day_message($1,$2,$3,$4,$5,$6)', [id, outcome, JSON.stringify(SERVICES), baseline, cutoff(DAY), UNTIL],
));

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    -- As on Supabase, the service role is not held back by row-level security, and the browser role has the table's grants.
    alter role service_role bypassrls;
    grant select, insert, update, delete on public.daily_cash_entries to authenticated;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${outsider}','s@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}','Square',6), ('${secondClub}','Algoritm',6), ('${foreignClub}','Foreign',6);
    insert into public.club_memberships (club_id, user_id, role) values
      ('${club}','${owner}','owner'), ('${club}','${admin}','admin'),
      ('${secondClub}','${owner}','owner'), ('${foreignClub}','${outsider}','owner');
  `);
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`
    delete from public.daily_cash_collections;
    delete from public.daily_cash_entries;
    truncate public.payment_day_counts, public.payment_day_messages, public.payment_groups;
    insert into public.payment_groups (telegram_chat_id, club_id, source, awaited_word) values (-5,'${club}','Click','click'), (-6,'${secondClub}','Click','click');
  `);
});

describe('a day\'s count (239)', () => {
  it('is kept unsaved, up to twelve hours after the cutoff, and never in the future', async () => {
    await record();
    expect(await savedCounts()).toEqual([]);
    await record({ until: '2026-12-21T01:00:00Z' });
    await record({ until: '2026-12-21T13:00:00Z' });
    const outside = { code: '22023' };
    await expect(record({ until: '2026-12-21T13:00:00.001Z' })).rejects.toMatchObject(outside);
    await expect(record({ until: '2026-12-20T01:00:00Z' })).rejects.toMatchObject(outside);
    const { rows: [{ today, later }] } = await db.query<{ today: string; later: string }>(
      `select club_business_date('${club}', now())::text as today, (now() + interval '2 minutes')::text as later`,
    );
    await expect(record({ date: today, until: later })).rejects.toMatchObject(outside);
    await expect(record({ total: 0 })).rejects.toMatchObject({ code: '23514' });
  });

  it('becomes the day\'s one saved count with the entry that names it', async () => {
    const abandoned = await record();
    const used = await record();
    await save(used);
    expect(await savedCounts()).toEqual([{ id: used, date: DAY }]);
    // Naming it again, as an edit that keeps the count does, changes nothing.
    await edit(`terminal_income = 500000, payment_count_id = '${used}'`);
    expect(await savedCounts()).toEqual([{ id: used, date: DAY }]);
    // A new count in an edit takes over.
    const again = await record({ until: '2026-12-20T19:00:00Z' });
    await edit(`payment_count_id = '${again}'`);
    expect(await savedCounts()).toEqual([{ id: again, date: DAY }]);
    expect((await db.query('select id from payment_day_counts order by counted_at')).rows).toEqual([{ id: abandoned }, { id: again }]);
  });

  it('is never attached to a save that does not name it', async () => {
    await record();
    await save();
    await edit("comment = 'x'");
    expect(await savedCounts()).toEqual([]);
  });

  it('is no longer named after Terminal was changed without one, and still ends the day', async () => {
    const named = async () => (await db.query<{ id: string | null }>('select payment_count_id as id from daily_cash_entries')).rows[0].id;
    const first = await record();
    await save(first);
    await edit("comment = 'x', cash_income = 5, terminal_income = 470000");
    expect(await named()).toBe(first);
    await edit('terminal_income = 734000');
    expect(await named()).toBeNull();
    expect(await savedCounts()).toEqual([{ id: first, date: DAY }]);
    expect(await dayEnd()).toBe('2026-12-20T18:40:00.000Z');
    // The next count takes over, with another amount in the same save.
    const second = await record({ until: '2026-12-20T19:40:00Z' });
    await edit(`terminal_income = 800000, payment_count_id = '${second}'`);
    expect(await named()).toBe(second);
    expect(await savedCounts()).toEqual([{ id: second, date: DAY }]);
  });

  it('refuses the save with a count of another club or date, one already used, or none that exists, and keeps nothing of it', async () => {
    const refused = { code: '22023', hint: 'payment_count_invalid' };
    await expect(save(await record({ club: secondClub }))).rejects.toMatchObject(refused);
    await expect(save(await record({ date: NEXT, until: '2026-12-21T10:00:00Z' }))).rejects.toMatchObject(refused);
    await expect(save('30000000-0000-0000-0000-000000000009')).rejects.toMatchObject(refused);
    expect((await db.query('select 1 from daily_cash_entries')).rows).toEqual([]);
    const used = await record();
    await save(used);
    const count = await record({ date: NEXT, from: UNTIL, until: '2026-12-21T10:00:00Z' });
    await save(count, { date: NEXT });
    await expect(edit(`payment_count_id = '${used}'`, NEXT)).rejects.toMatchObject(refused);
    expect(await savedCounts()).toEqual([{ id: used, date: DAY }, { id: count, date: NEXT }]);
  });

  it('goes with an entry that is deleted or moved, so no date without one keeps an early end', async () => {
    const used = await record();
    await save(used);
    await edit(`date = '${NEXT}', terminal_income = 480000`);
    expect(await savedCounts()).toEqual([]);
    expect(await dayEnd()).toBe('2026-12-21T01:00:00.000Z');
    // The old date saved by hand, and the moved entry deleted: still no count anywhere.
    await save();
    await asOwner(() => db.exec(`delete from daily_cash_entries where club_id = '${club}'`));
    expect(await savedCounts()).toEqual([]);

    const again = await record();
    await save(again);
    expect(await savedCounts()).toEqual([{ id: again, date: DAY }]);
    await asOwner(() => db.exec(`delete from daily_cash_entries where club_id = '${club}'`));
    expect(await savedCounts()).toEqual([]);

    // Moved together with a new count of the date it goes to.
    await save(await record());
    const moved = await record({ date: NEXT, from: UNTIL, until: '2026-12-21T10:00:00Z' });
    await expect(edit(`date = '${NEXT}', payment_count_id = '${moved}'`)).rejects.toMatchObject({ hint: 'payment_count_invalid' });
    expect(await savedCounts()).toMatchObject([{ date: DAY }]);
  });

  it('ends where the next day\'s saved count began, whatever is counted, deleted or saved again', async () => {
    await save(await record());
    const next = await record({ date: NEXT, from: UNTIL, until: '2026-12-21T19:00:00Z' });
    await save(next, { date: NEXT });
    const outside = { code: '22023' };
    for (const step of ['both saved', 'deleted']) {
      if (step === 'deleted') await asOwner(() => db.exec(`delete from daily_cash_entries where date = '${DAY}'`));
      expect(await dayEnd()).toBe('2026-12-20T18:40:00.000Z');
      // Up to the cutoff, the next day's payments would be in both.
      await expect(record({ until: cutoff(NEXT) })).rejects.toMatchObject(outside);
      await expect(record({ until: '2026-12-20T18:39:00Z' })).rejects.toMatchObject(outside);
    }
    const again = await record();
    await save(again);
    expect(await savedCounts()).toEqual([{ id: again, date: DAY }, { id: next, date: NEXT }]);
    // The next day is gone: the day may end at its cutoff again.
    await asOwner(() => db.exec(`delete from daily_cash_entries where date = '${NEXT}'`));
    await edit(`payment_count_id = '${await record({ until: cutoff(NEXT) })}'`);
    expect(await dayEnd()).toBe('2026-12-21T01:00:00.000Z');
  });

  it('is refused at the save when a neighbouring day was saved or deleted after it was counted', async () => {
    const refused = { hint: 'payment_count_invalid' };
    // Counted to the cutoff; meanwhile the day is saved with an early end and the next one from there.
    const early = await record();
    const full = await record({ until: cutoff(NEXT) });
    await save(early);
    const next = await record({ date: NEXT, from: UNTIL, until: '2026-12-21T19:00:00Z' });
    await save(next, { date: NEXT });
    await expect(edit(`payment_count_id = '${full}'`)).rejects.toMatchObject(refused);
    // The next day counted from an end that is not there any more.
    const stale = await record({ date: NEXT, from: UNTIL, until: '2026-12-21T19:30:00Z' });
    await asOwner(() => db.exec('delete from daily_cash_entries'));
    await expect(save(stale, { date: NEXT })).rejects.toMatchObject(refused);
    await expect(record({ date: NEXT, from: UNTIL, until: '2026-12-21T19:30:00Z' })).rejects.toMatchObject({ code: '22023' });
    expect((await db.query('select 1 from daily_cash_entries')).rows).toEqual([]);
  });

  it('begins where the day before was first saved, and is refused when that changed before the save', async () => {
    await saveAt(DAY, '2026-12-21T04:00:00.123456Z');
    expect(await dayEnd()).toBe('2026-12-21T04:00:00.123Z');
    const outside = { code: '22023' };
    await expect(record({ date: NEXT, until: '2026-12-21T18:00:00Z' })).rejects.toMatchObject(outside);
    const from = '2026-12-21T04:00:00.123Z';
    const stale = await record({ date: NEXT, from, until: '2026-12-21T18:00:00Z' });
    await asOwner(() => db.exec('delete from daily_cash_entries'));
    await expect(save(stale, { date: NEXT })).rejects.toMatchObject({ hint: 'payment_count_invalid' });
    // Closed again at another moment, and counted from there; the save that names the count is minutes after that close.
    await saveAt(DAY, '2026-12-21T06:00:00Z');
    const half = await record({ date: NEXT, from: '2026-12-21T06:00:00Z', until: '2026-12-21T06:30:00Z' });
    await saveAt(NEXT, '2026-12-21T06:31:00Z', half);
    expect([await dayEnd(), await dayEnd(NEXT)]).toEqual(['2026-12-21T06:00:00.000Z', '2026-12-21T06:30:00.000Z']);
    // From now on the day before ends there, whatever is done to it.
    await asOwner(() => db.exec(`delete from daily_cash_entries where date = '${DAY}'`));
    await saveAt(DAY, '2026-12-21T09:00:00Z');
    expect(await dayEnd()).toBe('2026-12-21T06:00:00.000Z');
  });

  it('a first save stays when it was through edits and a changed date, and is a new one after a delete', async () => {
    const first = async () => (await db.query<{ at: Date }>('select created_at as at from daily_cash_entries')).rows[0].at.toISOString();
    await saveAt(DAY, '2026-12-20T18:00:00Z');
    await edit("comment = 'x', terminal_income = 5, created_at = now()");
    expect(await first()).toBe('2026-12-20T18:00:00.000Z');
    await edit("date = '2026-12-19'");
    expect(await first()).toBe('2026-12-20T18:00:00.000Z');
    // Too late to be the 19th's close.
    expect(await dayEnd('2026-12-19')).toBe('2026-12-20T01:00:00.000Z');
    await asOwner(() => db.exec('delete from daily_cash_entries'));
    await save();
    expect(Date.parse(await first())).toBeGreaterThan(Date.now() - 60_000);
  });

  it('takes every count the app makes, which begins and ends where the app shows its day, through any week', async () => {
    const closes = async (): Promise<PaymentDayCloses> => {
      const [counts, saves] = [
        await db.query<{ date: string; counted_from: Date; counted_until: Date }>('select date::text, counted_from, counted_until from payment_day_counts where saved_at is not null'),
        await db.query<{ date: string; created_at: Date }>('select date::text, created_at from daily_cash_entries'),
      ];
      return {
        counts: counts.rows.map(({ date, counted_from: from, counted_until: until }) => ({ date, counted_from: from.toISOString(), counted_until: until.toISOString() })),
        saves: saves.rows.map(({ date, created_at: at }) => ({ date, created_at: at.toISOString() })),
      };
    };
    const seen = { saved: 0, refused: 0, morning: 0, waiting: 0, unclear: 0 };
    for (let seed = 1; seed <= 100; seed += 1) {
      await db.exec('delete from daily_cash_entries; truncate payment_day_counts');
      const taps = new Map<string, string>();
      const trail: string[] = [];
      for (const { kind, date, at } of paymentDaySteps(seed)) {
        trail.push(`${kind} ${date} ${at.toISOString()}`);
        const context = trail.join('\n');
        const has = async (day: string) => (await db.query('select 1 from daily_cash_entries where date = $1', [day])).rows.length > 0;
        const tap = async () => {
          const range = paymentCalendar(START_HOUR, await closes(), at).newCount(date)!;
          if ('why' in range) return null;
          // The database takes every count the app makes of the days as they are.
          return record({ date, from: range.start.toISOString(), until: range.end.toISOString() }).catch((error) => { throw new Error(`${error.message}\n${context}`); });
        };
        const use = async (id: string) => (await has(date) ? edit(`payment_count_id = '${id}'`, date) : saveAt(date, at.toISOString(), id));
        if (kind === 'save') { if (!await has(date)) await saveAt(date, at.toISOString()); }
        else if (kind === 'delete') await asOwner(() => db.query('delete from daily_cash_entries where date = $1', [date]));
        else if (kind === 'move') { if (!await has(shiftPaymentDate(date, -1))) await edit(`date = date - 1`, date); }
        else if (kind === 'tap') { const id = await tap(); if (id) taps.set(date, id); }
        else if (kind === 'count') { const id = await tap(); if (id) await use(id).catch((error) => { throw new Error(`${error.message}\n${context}`); }); }
        else if (taps.has(date)) {
          // Tapped earlier; meanwhile the days around it may have changed.
          const outcome = await use(taps.get(date)!).then(() => 'saved' as const, (error) => { expect(error).toMatchObject({ hint: 'payment_count_invalid' }); return 'refused' as const; });
          seen[outcome] += 1;
          taps.delete(date);
        }
        const state = await closes();
        const today = shiftPaymentDate(at.toISOString().slice(0, 10), Number(at.toISOString() < cutoff(at.toISOString().slice(0, 10))) * -1);
        // Now, and at 06:00, at the end of the twelve hours and around them, as long as nothing more is saved.
        for (const now of [at, ...edgesAfter(shiftPaymentDate(today, -1)).filter((edge) => edge > at)]) {
          expect([...paymentDayProblems(state, now), ...countProblems(state, now)], context).toEqual([]);
          const possible = possibleCounts(state, now);
          expect(await fits(possible), `${context}\n${now.toISOString()}`).toEqual(possible.map(() => true));
          if (paymentCalendar(START_HOUR, state, now).waiting) seen.waiting += 1;
        }
        const calendar = paymentCalendar(START_HOUR, state, AFTERWARDS);
        const { rows } = await db.query<{ date: string; until: Date }>('select date::text, payment_day_end($1, date, false) as until from unnest($2::date[]) as date', [club, DATES]);
        for (const { date: day, until } of rows) {
          const next = calendar.newCount(shiftPaymentDate(day, 1));
          if (next && 'why' in next) { seen.unclear += 1; expect(calendar.close(day), context).toMatchObject({ kind: 'later' }); }
          else expect(calendar.close(day).at, `${context}\n${day}`).toEqual(until);
        }
        if (calendar.close(date).at > new Date(cutoff(shiftPaymentDate(date, 1)))) seen.morning += 1;
      }
    }
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(3);
  }, 120_000);

  it('begins the day after a closed one at the moment the app shows, and takes its count from there', async () => {
    // Closed at 23:30, 01:30, 08:00 and 18:00 by the clubs' clock, by hand and with a count.
    for (const closed of ['2026-12-20T18:30:00.000Z', '2026-12-20T20:30:00.000Z', '2026-12-21T03:00:00.000Z', '2026-12-21T13:00:00.000Z']) {
      for (const counted of [false, true]) {
        await db.exec('delete from daily_cash_entries; truncate payment_day_counts');
        await saveAt(DAY, closed, counted ? await record({ until: closed }) : null);
        const now = new Date(Date.parse(closed) + 60_000);
        const { date, since } = paymentCalendar(START_HOUR, { counts: counted ? [{ date: DAY, counted_from: cutoff(DAY), counted_until: closed }] : [], saves: [{ date: DAY, created_at: closed }] }, now).current();
        expect([date, since], closed).toEqual([NEXT, { at: new Date(closed), kind: 'closed' }]);
        expect(await dayEnd()).toBe(closed);
        // Counted on its own date, some time later.
        await saveAt(NEXT, '2026-12-21T19:00:00Z', await record({ date: NEXT, from: closed, until: '2026-12-21T18:59:00Z' }));
        expect(await dayEnd()).toBe(closed);
      }
    }
  });

  it('would begin a count of the next date at the start hour while the day waits to be closed, so the app makes none', async () => {
    const now = new Date('2026-12-21T05:00:00Z');
    const until = now.toISOString();
    const app = (at = now) => paymentCalendar(START_HOUR, { counts: [], saves: [] }, at);
    await record({ date: NEXT, until });
    expect(app().range({ from: NEXT, to: NEXT }).start).toEqual(now);
    expect(app().newCount(NEXT)).toEqual({ dayBefore: DAY, why: 'open' });
    // The day itself is counted up to now, and closed there once it is saved.
    expect(app().newCount(DAY)).toEqual({ start: new Date(cutoff(DAY)), end: now });
    await saveAt(DAY, until, await record({ until }));
    expect(await nextStart()).toBe(until);
    // The last moment it can be closed at, and the one after it.
    expect(app(new Date('2026-12-21T13:00:00Z')).newCount(NEXT)).toMatchObject({ why: 'open' });
    expect(app(new Date('2026-12-21T13:00:00.001Z')).newCount(NEXT)).toMatchObject({ start: new Date(cutoff(NEXT)) });
  });

  it('closed by hand at 09:00, with the next date entered at 09:30: both begin that date at 09:00', async () => {
    const [nine, half, now] = ['2026-12-21T04:00:00.000Z', '2026-12-21T04:30:00.000Z', '2026-12-21T05:00:00.000Z'];
    await saveAt(DAY, nine);
    await saveAt(NEXT, half);
    const state = { counts: [], saves: [{ date: DAY, created_at: nine }, { date: NEXT, created_at: half }] };
    const calendar = paymentCalendar(START_HOUR, state, new Date(now));
    expect(calendar.range({ from: NEXT, to: NEXT }).start.toISOString()).toBe(nine);
    expect(calendar.newCount(NEXT)).toEqual({ start: new Date(nine), end: new Date(now) });
    await edit(`payment_count_id = '${await record({ date: NEXT, from: nine, until: now })}'`, NEXT);
    expect(await nextStart()).toBe(nine);
  });

  it('has the same ends as the app for counts and saves that no week would give', async () => {
    const instants = ['2026-12-19T00:30:00Z', '2026-12-20T01:00:00Z', '2026-12-20T03:00:00Z', '2026-12-20T18:40:00Z', '2026-12-21T01:00:00Z', '2026-12-21T12:59:59.999Z', '2026-12-21T13:00:00.001Z', '2026-12-22T09:00:00Z'];
    const dates = ['2026-12-18', '2026-12-19', DAY, NEXT, '2026-12-22', '2026-12-23'];
    let pick = 0;
    for (let round = 0; round < 60; round += 1) {
      await db.exec('delete from daily_cash_entries; truncate payment_day_counts');
      const state: PaymentDayCloses & { counts: Array<PaymentDayCloses['counts'][number]>; saves: Array<PaymentDayCloses['saves'][number]> } = { counts: [], saves: [] };
      for (const date of dates.slice(1, 5)) {
        pick = (pick * 31 + round + 7) % 1_009;
        const [first, second] = [pick % instants.length, (pick >> 3) % instants.length].sort();
        if (pick % 3 > 0) {
          await saveAt(date, instants[first]);
          state.saves.push({ date, created_at: instants[first] });
        }
        if (pick % 2 > 0 && first < second) {
          await db.query("insert into payment_day_counts (club_id, date, counted_from, counted_until, services, total, saved_at) values ($1,$2,$3,$4,'[]',1,now())", [club, date, instants[first], instants[second]]);
          state.counts.push({ date, counted_from: instants[first], counted_until: instants[second] });
        }
      }
      const calendar = paymentCalendar(START_HOUR, state, AFTERWARDS);
      for (const date of dates) {
        const next = calendar.newCount(shiftPaymentDate(date, 1));
        if (!next || !('why' in next)) expect(await nextStart(date), `${round} ${date}`).toBe(calendar.close(date).at.toISOString());
      }
    }
  });

  it('is read by its club\'s owners, and written by no browser', async () => {
    const id = await record();
    const read = (user: string) => asRole('authenticated', user, () => db.query('select id from payment_day_counts')).then(({ rows }) => rows);
    expect(await read(owner)).toEqual([{ id }]);
    expect([await read(admin), await read(outsider)]).toEqual([[], []]);
    const denied = { code: '42501' };
    for (const sql of [
      `insert into payment_day_counts (club_id, date, counted_until, services, total) values ('${club}','${DAY}',now(),'[]',1)`,
      'update payment_day_counts set saved_at = now()', 'delete from payment_day_counts',
      `select record_payment_day_count('${club}','${DAY}','${cutoff(DAY)}','${UNTIL}','[]',1,'${owner}')`,
      'select * from payment_day_messages', `select * from claim_payment_day_message('${club}')`, `select queue_late_payment_day('${club}','${DAY}')`,
      `select settle_payment_day_message(1,'sent','[]',true,null,null)`, 'select release_payment_day_message(1)', 'select expire_payment_day_messages()',
    ]) {
      await expect(asOwner(() => db.exec(sql))).rejects.toMatchObject(denied);
      await expect(asRole('anon', '', () => db.exec(sql))).rejects.toMatchObject(denied);
    }
    await expect(asService(() => db.exec('update payment_day_counts set saved_at = now()'))).rejects.toMatchObject(denied);
  });
});

describe('the outbox (240)', () => {
  it('gets a row with every count, save and edit of the terminal amount or date', async () => {
    const count = await record();
    await save(count);
    await edit("comment = 'x'");
    await edit('cash_income = 5');
    await edit('terminal_income = 500000');
    await edit(`date = '${NEXT}'`);
    const row = { club_id: club, date: DAY, terminal: null, services: null, counted: false };
    expect(await messages()).toEqual([
      { ...row, kind: 'count', services: SERVICES, counted: true },
      { ...row, kind: 'save', terminal: 470000, services: SERVICES, counted: true },
      { ...row, kind: 'edit', terminal: 500000 },
      { ...row, kind: 'edit', date: NEXT, terminal: 500000 },
    ]);
  });

  it('gets nothing for the saves of a club without a payment group', async () => {
    await db.exec(`delete from payment_groups where club_id = '${club}'`);
    await save();
    await edit('terminal_income = 1');
    expect(await messages()).toEqual([]);
  });

  it('never fails a save or a count, whatever is wrong with it', async () => {
    await db.exec('alter table payment_day_messages rename to payment_day_messages_away');
    try {
      const count = await record();
      await save(count);
      await edit('terminal_income = 1');
      expect(await savedCounts()).toEqual([{ id: count, date: DAY }]);
    } finally {
      await db.exec('alter table payment_day_messages_away rename to payment_day_messages');
    }
    expect((await db.query('select terminal_income::int as terminal from daily_cash_entries')).rows).toEqual([{ terminal: 1 }]);
    expect(await messages()).toEqual([]);
  });

  it('hands out a club\'s rows one at a time, in order, each once', async () => {
    await save(await record());
    await record({ club: secondClub });
    const first = await claim();
    expect(first?.kind).toBe('count');
    // While it is being sent nobody gets the next one; the other club is not held back.
    expect(await claim()).toBeNull();
    expect((await claim(secondClub))?.kind).toBe('count');
    await settle(first!.id);
    const second = await claim();
    expect(second?.kind).toBe('save');
    // Certainly not sent: the same row again.
    await asService(() => db.query('select release_payment_day_message($1)', [second!.id]));
    expect(await claim()).toEqual(second);
    await settle(second!.id, 'silent', false);
    expect(await claim()).toBeNull();
    // A settled row is neither released nor settled again.
    await asService(() => db.query('select release_payment_day_message($1)', [second!.id]));
    await settle(second!.id, 'sent');
    expect(await claim()).toBeNull();
    expect((await db.query(`select outcome, baseline from payment_day_messages where club_id = '${club}' order by id`)).rows)
      .toEqual([{ outcome: 'sent', baseline: true }, { outcome: 'silent', baseline: false }]);
  });

  it('never hands out again a row whose sender disappeared, and lets the next one go after five minutes', async () => {
    await save(await record());
    const lost = await claim();
    await db.exec(`update payment_day_messages set claimed_at = now() - interval '6 minutes' where id = ${lost!.id}`);
    expect((await claim())?.kind).toBe('save');
  });

  it('drops what waited for three days', async () => {
    await record();
    await db.exec("update payment_day_messages set created_at = now() - interval '73 hours'");
    expect(await claim()).toBeNull();
    await asService(() => db.exec('select expire_payment_day_messages()'));
    expect((await db.query('select outcome from payment_day_messages')).rows).toEqual([{ outcome: 'expired' }]);
  });

  it('asks for a late update once while one is waiting', async () => {
    const late = () => asService(() => db.query('select queue_late_payment_day($1,$2)', [club, DAY]));
    await late();
    await late();
    expect(await messages()).toHaveLength(1);
    await settle((await claim())!.id);
    await late();
    expect(await messages()).toHaveLength(2);
  });
});

it('can both be run again', async () => {
  await save(await record());
  for (const file of ['239_payment_day_counts.sql', '240_payment_day_messages.sql']) {
    await db.exec(readFileSync(new URL(`../../../migrations/${file}`, import.meta.url), 'utf8'));
  }
  expect(await savedCounts()).toHaveLength(1);
  expect(await messages()).toHaveLength(2);
});
