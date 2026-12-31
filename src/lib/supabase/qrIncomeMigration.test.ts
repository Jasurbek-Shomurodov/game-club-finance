import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AFTERWARDS, DATES, paymentDayProblems, paymentDaySteps, random, START_HOUR } from '../calculations/__tests__/paymentDaySteps';
import { arePaymentsKnown, paymentCalendar, shiftPaymentDate, type PaymentDayCloses } from '../calculations/paymentDays';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migrations 243, 245 and 248 on the full replayed schema: the database decides who fills a day's QR amount at its first save, and counts an automatic one itself. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000001';
const otherClub = '10000000-0000-0000-0000-000000000002';
/** The club's first day with the field; its days start at 06:00 in Tashkent (01:00 UTC). */
const START = '2026-12-20';
const [D19, D20, D21, D22] = [-1, 0, 1, 2].map((days) => shiftPaymentDate(START, days));
let db: PGlite;

/** A moment by the club's clock. */
const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:00`).toISOString();

async function asUser<T>(userId: string, work: () => Promise<T>, role = 'authenticated'): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}

let nextPayment = 1;
async function pay(moment: string, amount: number, source = 'Click', clubId = club) {
  nextPayment += 1;
  await db.query(
    `insert into monitored_payments (service_id, payment_id, amount, paid_at, club_id, source, telegram_chat_id, telegram_message_id)
     values ($1,$2,$3,$4,$5,$6,-5,1)`,
    [source === 'Click' ? 1 : 2, `payment${nextPayment}`, amount, moment, clubId, source],
  );
}

interface QrRow { date: string; qr_income: string | null; qr_kind: 'auto' | 'manual' | null; qr_counted_from: Date | null; qr_counted_until: Date | null; qr_services: Array<{ name: string; count: number; total: number }> | null }
const rows = async () => (await db.query<QrRow>(
  `select date::text, qr_income, qr_kind, qr_counted_from, qr_counted_until, qr_services from daily_cash_entries where club_id = '${club}' order by date`,
)).rows;
const qrOf = async (date: string) => {
  const row = (await rows()).find((item) => item.date === date)!;
  return { amount: row.qr_income === null ? null : Number(row.qr_income), kind: row.qr_kind, from: row.qr_counted_from?.toISOString() ?? null, until: row.qr_counted_until?.toISOString() ?? null };
};
/** Saved by maintenance, which may say when: every rule here depends on the moment. */
const saveAt = (date: string, moment: string) => db.query(
  'insert into daily_cash_entries (club_id, date, terminal_income, created_by, created_at) values ($1,$2,100,$3,$4)', [club, date, owner, moment],
);
const closesNow = async (): Promise<PaymentDayCloses> => {
  const counts = (await db.query<{ date: string; counted_from: Date; counted_until: Date }>('select date::text, counted_from, counted_until from payment_day_counts where saved_at is not null')).rows;
  const saves = (await db.query<{ date: string; created_at: Date; qr_counted_from: Date | null; qr_counted_until: Date | null }>(
    `select date::text, created_at, qr_counted_from, qr_counted_until from daily_cash_entries where club_id = '${club}'`,
  )).rows;
  return {
    counts: counts.map((row) => ({ date: row.date, counted_from: row.counted_from.toISOString(), counted_until: row.counted_until.toISOString() })),
    saves: saves.map((row) => ({
      date: row.date, created_at: row.created_at.toISOString(),
      qr_counted_from: row.qr_counted_from?.toISOString() ?? null, qr_counted_until: row.qr_counted_until?.toISOString() ?? null,
    })),
  };
};
/** The payments cannot be read while `work` runs. */
async function unreadable<T>(work: () => Promise<T>): Promise<T> {
  await db.exec('alter table monitored_payments rename to monitored_payments_gone');
  try { return await work(); } finally { await db.exec('alter table monitored_payments_gone rename to monitored_payments'); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    alter role service_role bypassrls;
    grant select, insert, update, delete on public.daily_cash_entries to authenticated, service_role;
    grant select on public.profiles, public.clubs, public.club_memberships to authenticated;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${club}','Square',${START_HOUR}), ('${otherClub}','Algoritm',${START_HOUR});
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${admin}','admin'), ('${otherClub}','${owner}','owner');
    insert into public.payment_services (service_id, name, search_name) values (1,'Click bot','click'), (2,'Payme bot','payme');
  `);
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`
    delete from public.daily_cash_collections;
    delete from public.daily_cash_entries;
    truncate public.payment_day_counts, public.payment_day_messages, public.payment_groups, public.monitored_payments;
    insert into public.payment_groups (telegram_chat_id, club_id, source, service_id, linked_at) values
      (-5,'${club}','Click',1,'2026-11-01'), (-6,'${club}','Payme',2,'2026-11-02');
    update public.clubs set qr_income_from = case when id = '${club}' then date '${START}' end;
  `);
});

it('every page gets the club\'s start date with the club, beside everything it got before (243)', async () => {
  const bootstrap = async () => (await db.query<{ answer: { memberships: Array<{ clubs: Record<string, unknown> }> } }>('select get_dashboard_bootstrap() as answer')).rows[0].answer;
  const { memberships } = await asUser(owner, bootstrap);
  expect(memberships.map(({ clubs }) => [clubs.name, clubs.qr_income_from]).sort()).toEqual([['Algoritm', null], ['Square', START]]);
  expect(Object.keys(memberships[0].clubs).sort()).toEqual([
    'address', 'business_day_start_hour', 'created_at', 'enabled_payment_methods', 'id', 'is_active', 'logo_url', 'name', 'qr_income_from', 'terminal_reports_from', 'updated_at',
  ]);
  expect((await asUser(admin, bootstrap)).memberships.map(({ clubs }) => clubs.name)).toEqual(['Square']);
  await expect(asUser(owner, bootstrap, 'anon')).rejects.toThrow(/permission denied/);
});

describe('what a day\'s QR amount has (243)', () => {
  it('is nothing before the start and for a club without one', async () => {
    await pay(at(D19, '12:00'), 5000);
    await saveAt(D19, at(D19, '23:00'));
    await db.query('insert into daily_cash_entries (club_id, date, created_by) values ($1,$2,$3)', [otherClub, D20, owner]);
    expect(await qrOf(D19)).toEqual({ amount: null, kind: null, from: null, until: null });
    expect((await db.query(`select qr_income, qr_kind from daily_cash_entries where club_id = '${otherClub}'`)).rows).toEqual([{ qr_income: null, qr_kind: null }]);
  });

  it('is every payment from the close of the day before up to the save, with each source, and an explicit 0 without any', async () => {
    await saveAt(D19, at(D19, '23:30'));
    await pay(at(D19, '23:29'), 1);
    await pay(at(D19, '23:30'), 20_000);
    await pay(at(D20, '12:00'), 30_000, 'Payme');
    await pay(at(D20, '22:59'), 5_000);
    await pay(at(D20, '23:00'), 700);
    await saveAt(D20, at(D20, '23:00'));
    expect(await qrOf(D20)).toEqual({ amount: 55_000, kind: 'auto', from: at(D19, '23:30'), until: at(D20, '23:00') });
    expect((await rows()).at(-1)!.qr_services).toEqual([{ name: 'Click', count: 2, total: 25_000 }, { name: 'Payme', count: 1, total: 30_000 }]);
    await saveAt(D21, at(D21, '21:00'));
    expect(await qrOf(D21)).toEqual({ amount: 700, kind: 'auto', from: at(D20, '23:00'), until: at(D21, '21:00') });
    await saveAt(D22, at(D22, '21:00'));
    expect(await qrOf(D22)).toMatchObject({ amount: 0, kind: 'auto' });
    expect((await rows()).at(-1)!.qr_services).toEqual([{ name: 'Click', count: 0, total: 0 }, { name: 'Payme', count: 0, total: 0 }]);
  });

  it('takes the night when it is saved the next morning, and stops at the start hour when it is saved later than noon and six', async () => {
    await saveAt(D19, at(D19, '23:00'));
    await pay(at(D21, '02:00'), 10);
    await pay(at(D21, '08:00'), 100);
    await pay(at(D21, '10:00'), 1000);
    await saveAt(D20, at(D21, '09:00'));
    expect(await qrOf(D20)).toMatchObject({ amount: 110, until: at(D21, '09:00') });
    await saveAt(D21, at(D22, '18:01'));
    expect(await qrOf(D21)).toEqual({ amount: 1000, kind: 'auto', from: at(D21, '09:00'), until: at(D22, '06:00') });
  });

  it('starts at the start hour when the day before is still open, and that day gets exactly the rest when it is saved after', async () => {
    await pay(at(D20, '20:00'), 1);
    await pay(at(D21, '05:59'), 10);
    await pay(at(D21, '06:00'), 100);
    await pay(at(D21, '08:00'), 1000);
    // The 20th was never closed; the 21st is saved by hand at 09:00.
    await saveAt(D21, at(D21, '09:00'));
    expect(await qrOf(D21)).toEqual({ amount: 1100, kind: 'auto', from: at(D21, '06:00'), until: at(D21, '09:00') });
    await saveAt(D20, at(D21, '09:10'));
    expect(await qrOf(D20)).toEqual({ amount: 11, kind: 'auto', from: at(D20, '06:00'), until: at(D21, '06:00') });
  });

  it('closes at the save also minutes after the day before, so no payment falls between two days', async () => {
    await saveAt(D20, at(D21, '10:00'));
    await pay(at(D21, '10:05'), 5);
    await saveAt(D21, at(D21, '10:10'));
    await pay(at(D21, '10:15'), 50);
    await saveAt(D22, at(D22, '22:00'));
    expect((await qrOf(D21)).amount).toBe(5);
    expect(await qrOf(D22)).toMatchObject({ amount: 50, from: at(D21, '10:10') });
  });

  it('is whole sums, and never another club\'s or a held payment', async () => {
    await pay(at(D20, '12:00'), 100.5);
    await pay(at(D20, '12:01'), 9999, 'Click', otherClub);
    await db.query(`insert into monitored_payments (service_id, payment_id, amount, paid_at, telegram_chat_id, telegram_message_id) values (1,'held0001',7,$1,-9,1)`, [at(D20, '12:02')]);
    await saveAt(D20, at(D20, '23:00'));
    expect((await qrOf(D20)).amount).toBe(101);
  });
});

describe('after it was fixed', () => {
  beforeEach(async () => {
    await saveAt(D19, at(D19, '23:00'));
    await pay(at(D20, '12:00'), 1000);
    await saveAt(D20, at(D20, '23:00'));
  });

  it('an edit never moves it, and a payment that arrives late is not added', async () => {
    const fixed = await qrOf(D20);
    await pay(at(D20, '13:00'), 50);
    await asUser(owner, () => db.exec(`update daily_cash_entries set terminal_income = 5, cash_income = 7, comment = 'x' where date = '${D20}'`));
    expect(await qrOf(D20)).toEqual(fixed);
  });

  it('goes with a deleted entry, and a new save counts again up to where the next day began', async () => {
    await pay(at(D20, '13:00'), 50);
    await pay(at(D20, '23:30'), 7);
    await asUser(owner, () => db.exec(`delete from daily_cash_entries where date = '${D20}'`));
    await saveAt(D20, at(D21, '00:10'));
    expect(await qrOf(D20)).toEqual({ amount: 1057, kind: 'auto', from: at(D19, '23:00'), until: at(D21, '00:10') });
    await saveAt(D21, at(D21, '23:00'));
    await asUser(owner, () => db.exec(`delete from daily_cash_entries where date = '${D20}'`));
    await pay(at(D21, '00:20'), 900);
    await saveAt(D20, at(D22, '12:00'));
    expect(await qrOf(D20)).toEqual({ amount: 1057, kind: 'auto', from: at(D19, '23:00'), until: at(D21, '00:10') });
  });

  it('an entry moved to another date gets that date\'s payments, and none before the start', async () => {
    await pay(at(D21, '12:00'), 300);
    const move = (from: string, to: string, moment: string) => db.query('update daily_cash_entries set date = $2, updated_at = $3 where date = $1', [from, to, moment]);
    await move(D20, D21, at(D21, '13:00'));
    expect(await qrOf(D21)).toEqual({ amount: 300, kind: 'auto', from: at(D21, '06:00'), until: at(D21, '13:00') });
    await move(D21, D20, at(D21, '13:05'));
    expect(await qrOf(D20)).toEqual({ amount: 1300, kind: 'auto', from: at(D19, '23:00'), until: at(D21, '13:05') });
    await db.exec(`delete from daily_cash_entries where date = '${D19}'`);
    await move(D20, D19, at(D21, '13:10'));
    expect(await qrOf(D19)).toMatchObject({ amount: null, kind: null });
  });

  it('a move by maintenance counts up to the moment it names, and up to now when it names none (245)', async () => {
    // Its updated_at is of an earlier save, on the date it is moved to.
    await db.query('update daily_cash_entries set updated_at = $2 where date = $1', [D20, at(D21, '08:00')]);
    await pay(at(D21, '07:00'), 300);
    await pay(at(D21, '12:00'), 40);
    const move = (from: string, to: string, more = '') => db.exec(`update daily_cash_entries set date = '${to}'${more} where date = '${from}'`);
    await move(D20, D21);
    // Now is long after the day, so it has all of it.
    expect((await qrOf(D21)).amount).toBe(340);
    await move(D21, D20, `, updated_at = '${at(D20, '23:00')}'`);
    await move(D20, D21, `, updated_at = '${at(D21, '09:00')}'`);
    expect(await qrOf(D21)).toEqual({ amount: 300, kind: 'auto', from: at(D21, '06:00'), until: at(D21, '09:00') });
  });

  it('cannot be changed on a collected day', async () => {
    await unreadable(() => saveAt(D21, at(D21, '23:00')));
    await db.query('insert into daily_cash_collections (club_id, date, collected_by) values ($1,$2,$3), ($1,$4,$3)', [club, D20, owner, D21]);
    const collected = { hint: 'day_collected' };
    await expect(asUser(owner, () => db.exec(`delete from daily_cash_entries where date = '${D20}'`))).rejects.toMatchObject(collected);
    await expect(asUser(owner, () => db.exec(`update daily_cash_entries set updated_at = now() where date = '${D21}'`))).rejects.toMatchObject(collected);
    expect(await qrOf(D21)).toMatchObject({ amount: null, kind: 'auto' });
  });

  it('is in the history of an edit, a delete and a retry', async () => {
    await db.exec('delete from entry_audit_logs');
    await asUser(owner, () => db.exec(`update daily_cash_entries set cash_income = 7 where date = '${D20}'; delete from daily_cash_entries where date = '${D20}'`));
    expect((await db.query(`select action, (old_row->>'qr_income')::numeric::int as qr from entry_audit_logs order by id`)).rows).toEqual([{ action: 'update', qr: 1000 }, { action: 'delete', qr: 1000 }]);
  });
});

describe('who may name an automatic one', () => {
  it.each([['owner', owner, 'authenticated'], ['admin', admin, 'authenticated'], ['service role', '', 'service_role']])('nobody: %s', async (_who, user, role) => {
    const refused = { code: '42501', hint: 'qr_income_set_by_app' };
    const insert = (column: string, value: string, date = D20) => asUser(user, () => db.query(
      `insert into daily_cash_entries (club_id, date, created_by, ${column}) values ($1,$2,$3,$4)`, [club, date, owner, value],
    ), role);
    for (const [column, value] of [['qr_income', '5'], ['qr_income', '0'], ['qr_kind', 'manual'], ['qr_counted_from', at(D20, '08:00')], ['qr_counted_until', at(D20, '08:00')], ['qr_services', '[]']]) {
      const hint = column === 'qr_income' ? 'qr_income_automatic' : refused.hint;
      await expect(insert(column, value), column).rejects.toMatchObject({ ...refused, hint });
      await expect(insert(column, value, D19), column).rejects.toMatchObject({ ...refused, hint: column === 'qr_income' ? 'qr_income_off' : refused.hint });
    }
    await pay(at(D20, '12:00'), 1000);
    // Just now, so that an admin may still edit it.
    await saveAt(D20, new Date().toISOString());
    for (const change of ['qr_income = 5', 'qr_income = null', "qr_kind = 'manual', qr_income = 5", 'qr_kind = null', 'qr_counted_until = now()', "qr_services = '[]'"]) {
      await expect(asUser(user, () => db.exec(`update daily_cash_entries set ${change} where date = '${D20}'`), role), change).rejects.toMatchObject({ code: '42501' });
    }
    expect((await qrOf(D20)).amount).toBe(1000);
  });

  const saveFrom = (user: string, columns: Record<string, unknown> = {}, date = D20, role = 'authenticated') => {
    const row = { club_id: club, date, created_by: user || owner, terminal_income: 1500, ...columns };
    return asUser(user, () => db.query(
      `insert into daily_cash_entries (${Object.keys(row).join()}) values (${Object.keys(row).map((_, index) => `$${index + 1}`).join()})`, Object.values(row),
    ), role);
  };

  it.each([['owner', owner], ['admin', admin]])('a first save from a page that did not show the field is refused, and one that did is counted (248): %s', async (_who, user) => {
    await pay(at(D20, '12:00'), 1000);
    // The code every older page answers with "Refresh the page".
    await expect(saveFrom(user)).rejects.toMatchObject({ code: '23505', hint: 'qr_page_outdated' });
    expect(await rows()).toEqual([]);
    await saveFrom(user, { qr_kind: 'auto' });
    expect(await qrOf(D20)).toMatchObject({ kind: 'auto', amount: 1000 });
    // An edit says nothing of the field, whichever page it comes from.
    await db.exec('update daily_cash_entries set created_at = now()');
    await asUser(user, () => db.exec(`update daily_cash_entries set terminal_income = 500 where date = '${D20}'`));
    expect(await qrOf(D20)).toMatchObject({ kind: 'auto', amount: 1000 });
  });

  it('saying that the field was shown decides nothing: not who fills it, not the amount, not that the day has one (248)', async () => {
    await expect(saveFrom(owner, { qr_kind: 'auto', qr_income: 5 })).rejects.toMatchObject({ hint: 'qr_income_automatic' });
    await saveFrom(owner, { qr_kind: 'auto' }, D19);
    expect(await qrOf(D19)).toMatchObject({ kind: null, amount: null });
    await db.exec("update payment_groups set linked_at = '2027-01-01'");
    await expect(saveFrom(owner, { qr_kind: 'auto' })).rejects.toMatchObject({ code: '23502', hint: 'qr_income_required' });
    await saveFrom(owner, { qr_kind: 'auto', qr_income: 7 });
    expect(await qrOf(D20)).toMatchObject({ kind: 'manual', amount: 7 });
  });

  it('is not asked where the page\'s field changes nothing: a day before the start, a typed one, and maintenance (248)', async () => {
    await saveFrom(owner, {}, D19);
    await saveFrom('', {}, D21, 'service_role');
    expect((await qrOf(D21)).kind).toBe('auto');
    await db.exec("update payment_groups set linked_at = '2027-01-01'");
    await saveFrom(admin, { qr_income: 0 });
    expect(await qrOf(D20)).toMatchObject({ kind: 'manual', amount: 0 });
  });

  it('a signed-in member\'s save counts up to now, whatever moment it names', async () => {
    const { rows: [{ today }] } = await db.query<{ today: string }>(`select club_business_date('${club}')::text as today`);
    await db.query('update clubs set qr_income_from = $1 where id = $2', [today, club]);
    const before = Date.now();
    await asUser(admin, () => db.query('insert into daily_cash_entries (club_id, date, created_by, created_at, qr_kind) values ($1,$2,$3,$4,$5)', [club, today, admin, at(today, '06:01'), 'auto']));
    expect(Date.parse((await qrOf(today)).until!)).toBeGreaterThanOrEqual(before - 1);
  });
});

describe('payments that cannot be read', () => {
  it('never stop the save and never are 0: the day says so, and the next save counts what the first one would have', async () => {
    await saveAt(D19, at(D19, '23:00'));
    await pay(at(D20, '12:00'), 1000);
    await pay(at(D20, '23:10'), 70);
    await unreadable(() => saveAt(D20, at(D20, '23:00')));
    expect(await qrOf(D20)).toEqual({ amount: null, kind: 'auto', from: null, until: null });
    await unreadable(() => asUser(owner, () => db.exec(`update daily_cash_entries set cash_income = 5 where date = '${D20}'`)));
    expect(await qrOf(D20)).toMatchObject({ amount: null, kind: 'auto' });
    // The next day is saved meanwhile, from where this one was closed.
    await saveAt(D21, at(D21, '23:00'));
    expect(await qrOf(D21)).toMatchObject({ amount: 70, from: at(D20, '23:00') });
    await asUser(owner, () => db.exec(`update daily_cash_entries set updated_at = now() where date = '${D20}'`));
    expect(await qrOf(D20)).toEqual({ amount: 1000, kind: 'auto', from: at(D19, '23:00'), until: at(D20, '23:00') });
  });

  it('counts a day before that was entered afterwards out of an uncounted one', async () => {
    await unreadable(() => saveAt(D21, at(D21, '10:00')));
    await saveAt(D20, at(D21, '11:00'));
    await pay(at(D21, '10:30'), 4);
    await pay(at(D21, '09:00'), 8);
    await db.exec(`update daily_cash_entries set updated_at = now() where date = '${D21}'`);
    expect(await qrOf(D20)).toMatchObject({ until: at(D21, '06:00') });
    expect(await qrOf(D21)).toEqual({ amount: 8, kind: 'auto', from: at(D21, '06:00'), until: at(D21, '10:00') });
  });
});

describe('a club without a payment group types it', () => {
  const typed = (date: string, amount: number | null, user = admin) => asUser(user, () => db.query(
    'insert into daily_cash_entries (club_id, date, terminal_income, qr_income, created_by) values ($1,$2,100,$3,$4)', [club, date, amount, user],
  ));
  const edit = (set: string, date = D20, user = owner) => asUser(user, () => db.exec(`update daily_cash_entries set ${set} where date = '${date}'`));
  const link = (moment: string, awaited = false) => db.query(
    'insert into payment_groups (telegram_chat_id, club_id, source, service_id, awaited_word, linked_at) values (-5,$1,$2,$3,$4,$5)',
    [club, 'Click', awaited ? null : 1, awaited ? 'click' : null, moment],
  );
  const byHand = (amount: number) => ({ amount, kind: 'manual', from: null, until: null });
  const automatic = { code: '42501', hint: 'qr_income_automatic' };
  beforeEach(async () => { await db.exec('truncate payment_groups'); });

  it('like Terminal: any amount, 0 too, but never nothing and never below 0', async () => {
    const required = { code: '23502', hint: 'qr_income_required' };
    await expect(typed(D20, null)).rejects.toMatchObject(required);
    await expect(typed(D20, -1)).rejects.toMatchObject({ code: '23514' });
    // Above every number for the database, and no sum of money.
    await expect(typed(D20, Number.NaN)).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('daily_cash_entries_qr_check') });
    await typed(D20, 0);
    await typed(D21, 250_000);
    expect([await qrOf(D20), await qrOf(D21)]).toEqual([byHand(0), byHand(250_000)]);
    await edit('qr_income = 70000');
    await edit('cash_income = 5');
    expect(await qrOf(D20)).toEqual(byHand(70_000));
    await expect(edit("qr_income = 'NaN'")).rejects.toMatchObject({ code: '23514' });
    await expect(edit('qr_income = null')).rejects.toMatchObject(required);
    await expect(edit("qr_kind = 'auto'")).rejects.toMatchObject({ hint: 'qr_income_set_by_app' });
    expect(await qrOf(D20)).toEqual(byHand(70_000));
  });

  it('not before the start, nor without a start date', async () => {
    await expect(typed(D19, 5)).rejects.toMatchObject({ code: '42501', hint: 'qr_income_off' });
    await typed(D19, null);
    await expect(edit('qr_income = 5', D19)).rejects.toMatchObject({ hint: 'qr_income_off' });
    expect(await qrOf(D19)).toMatchObject({ amount: null, kind: null });
  });

  it('with the same locks, edit rights and history', async () => {
    await typed(D20, 300);
    await db.query('update daily_cash_entries set created_at = $1', [at(D20, '20:00')]);
    // An admin's edit window is over: the update finds no row.
    await db.exec('alter table daily_cash_entries disable trigger keep_daily_cash_entry_origin');
    await db.query('update daily_cash_entries set created_at = $1', [at(D20, '20:00')]);
    await db.exec('alter table daily_cash_entries enable trigger keep_daily_cash_entry_origin; delete from entry_audit_logs');
    await edit('qr_income = 1', D20, admin);
    expect((await qrOf(D20)).amount).toBe(300);
    await edit('qr_income = 400');
    expect((await db.query(`select (old_row->>'qr_income')::numeric::int as before, (new_row->>'qr_income')::numeric::int as after from entry_audit_logs`)).rows).toEqual([{ before: 300, after: 400 }]);
    await db.query('insert into daily_cash_collections (club_id, date, collected_by) values ($1,$2,$3)', [club, D20, owner]);
    await expect(edit('qr_income = 1')).rejects.toMatchObject({ hint: 'day_collected' });
  });

  it('lowering it is refused when the money was spent', async () => {
    await typed(D20, 300);
    await asUser(owner, () => db.query(
      `insert into expenses (club_id, date, amount, category, payment_method, payment_source, comment, created_by) values ($1,$2,350,'supplies','terminal','game_club','for the club',$3)`, [club, D20, owner],
    ), 'postgres');
    await expect(edit('qr_income = 249')).rejects.toMatchObject({ hint: 'INSUFFICIENT_BALANCE' });
    await edit('qr_income = 250');
    await db.exec('delete from expenses');
  });

  it('a group linked later makes the day after the link automatic; saved ones keep amount and kind and stay editable', async () => {
    await typed(D20, 300);
    await link(at(D20, '15:00'));
    await pay(at(D21, '12:00'), 40);
    // The form was opened before: refused with its own reason, and nothing is saved.
    await expect(typed(D21, 500)).rejects.toMatchObject(automatic);
    expect((await rows()).map((row) => row.date)).toEqual([D20]);
    // The form follows the refusal and shows the field, so the next save says so.
    await asUser(owner, () => db.query("insert into daily_cash_entries (club_id, date, created_by, qr_kind) values ($1,$2,$3,'auto')", [club, D21, owner]));
    expect(await qrOf(D21)).toMatchObject({ amount: 40, kind: 'auto' });
    await edit('qr_income = 350, terminal_income = 10');
    expect(await qrOf(D20)).toEqual(byHand(350));
    await expect(edit('qr_income = 41', D21)).rejects.toMatchObject(automatic);
  });

  it('a group unlinked later leaves saved days automatic, and an uncounted one is never typed', async () => {
    await link(at(D19, '12:00'));
    await unreadable(() => saveAt(D20, at(D20, '23:00')));
    await db.exec('truncate payment_groups');
    await expect(edit('qr_income = 41')).rejects.toMatchObject(automatic);
    await edit('cash_income = 5');
    // Nothing is left to count from: still not counted, not 0.
    expect(await qrOf(D20)).toMatchObject({ amount: null, kind: 'auto' });
    await expect(saveAt(D21, at(D21, '23:00'))).rejects.toMatchObject({ hint: 'qr_income_required' });
    // Linked again only during the day: what came before that is not known.
    await link(at(D20, '12:00'));
    await edit('cash_income = 6');
    expect(await qrOf(D20)).toMatchObject({ amount: null, kind: 'auto' });
    await db.query('update payment_groups set linked_at = $1', [at(D20, '06:00')]);
    await edit('cash_income = 7');
    expect(await qrOf(D20)).toMatchObject({ amount: 0, kind: 'auto' });
  });

  it('a group that still waits for its bot has nothing to count from, so the day is typed', async () => {
    await link(at(D19, '12:00'), true);
    await typed(D20, 300);
    expect(await qrOf(D20)).toEqual(byHand(300));
  });

  it('a typed amount moves only to a day that is typed too, never to one the app counts or before the start (245)', async () => {
    await typed(D20, 300);
    await edit(`date = '${D21}'`);
    expect(await qrOf(D21)).toEqual(byHand(300));
    await expect(edit(`date = '${D19}'`, D21)).rejects.toMatchObject({ hint: 'qr_income_off' });
    await link(at(D21, '12:00'));
    await edit(`date = '${D20}', qr_income = 310`, D21);
    expect(await qrOf(D20)).toEqual(byHand(310));
    await expect(edit(`date = '${D22}'`)).rejects.toMatchObject(automatic);
    await expect(edit(`date = '${D22}', qr_income = 5`)).rejects.toMatchObject(automatic);
  });

  it('no direct write types an amount for a day the app counts by way of a free typed date (245)', async () => {
    await link(at(D21, '15:00'));
    await pay(at(D22, '12:00'), 1000);
    await typed(D21, 0);
    for (const change of [`date = '${D22}'`, `date = '${D22}', qr_income = 1`, `date = '${D22}', updated_at = now()`]) {
      await expect(edit(change, D21, admin), change).rejects.toMatchObject(automatic);
    }
    // Maintenance neither, and what was typed is still there.
    await expect(db.query('update daily_cash_entries set date = $1', [D22])).rejects.toMatchObject(automatic);
    expect(await qrOf(D21)).toEqual(byHand(0));
    // Without an amount the day is the app's to count.
    await edit(`date = '${D22}', qr_income = null`, D21, admin);
    expect(await qrOf(D22)).toMatchObject({ amount: 1000, kind: 'auto' });
  });

  it('a typed amount that is moved is not kept while the links cannot be read', async () => {
    await typed(D20, 300);
    await db.exec('alter table payment_groups rename column linked_at to linked_at_gone');
    try { await expect(edit(`date = '${D21}'`)).rejects.toMatchObject(automatic); } finally { await db.exec('alter table payment_groups rename column linked_at_gone to linked_at'); }
    expect(await qrOf(D20)).toEqual(byHand(300));
  });

  it('sends no message about online payments', async () => {
    await typed(D20, 300);
    await link(at(D19, '12:00'));
    await edit('terminal_income = 5, qr_income = 6');
    expect((await db.query('select 1 from payment_day_messages')).rows).toEqual([]);
  });
});

describe('a day around a link (243)', () => {
  const required = { code: '23502', hint: 'qr_income_required' };
  const automatic = { hint: 'qr_income_automatic' };
  const [CLICK, PAYME] = [-5, -6];
  const linkAt = (moment: string, group = CLICK) => db.query('update payment_groups set linked_at = $1 where telegram_chat_id = $2', [moment, group]);
  const typeAt = (date: string, moment: string, amount: number) => db.query(
    'insert into daily_cash_entries (club_id, date, qr_income, created_by, created_at) values ($1,$2,$3,$4,$5)', [club, date, amount, owner, moment],
  );
  const drop = (date: string) => db.query('delete from daily_cash_entries where date = $1', [date]);
  const byHand = (amount: number) => ({ amount, kind: 'manual', from: null, until: null });

  it('is typed on the day of the link, and automatic from the day after it', async () => {
    await linkAt(at(D21, '15:00'));
    await pay(at(D21, '16:00'), 5);
    await pay(at(D22, '16:00'), 7);
    await expect(saveAt(D20, at(D20, '23:00'))).rejects.toMatchObject(required);
    await typeAt(D20, at(D20, '23:00'), 70_000);
    await expect(saveAt(D21, at(D21, '23:00'))).rejects.toMatchObject(required);
    await typeAt(D21, at(D21, '23:00'), 80_000);
    expect([await qrOf(D20), await qrOf(D21)]).toEqual([byHand(70_000), byHand(80_000)]);
    await expect(typeAt(D22, at(D22, '23:00'), 1)).rejects.toMatchObject(automatic);
    await saveAt(D22, at(D22, '23:00'));
    expect(await qrOf(D22)).toMatchObject({ amount: 7, kind: 'auto' });
  });

  it('is typed when the group was linked after the close and the day is saved again', async () => {
    await db.exec('truncate payment_groups');
    await typeAt(D20, at(D20, '23:00'), 300);
    await db.query(`insert into payment_groups (telegram_chat_id, club_id, source, service_id, linked_at) values (-5,$1,'Click',1,$2)`, [club, at(D20, '23:30')]);
    await drop(D20);
    await expect(saveAt(D20, at(D20, '23:40'))).rejects.toMatchObject(required);
    await typeAt(D20, at(D20, '23:40'), 300);
    expect(await qrOf(D20)).toEqual(byHand(300));
    await saveAt(D21, at(D21, '23:00'));
    expect(await qrOf(D21)).toMatchObject({ amount: 0, kind: 'auto' });
  });

  it('goes by the start hour of its date, to the minute, not by the close of the day before', async () => {
    await linkAt(at(D21, '06:00'));
    await saveAt(D21, at(D21, '23:00'));
    expect((await qrOf(D21)).kind).toBe('auto');
    await drop(D21);
    await linkAt(at(D21, '06:01'));
    // The 20th is closed late, after the link: the 21st begins there, and still is not the bot's.
    await typeAt(D20, at(D21, '09:00'), 1);
    await expect(saveAt(D21, at(D21, '23:00'))).rejects.toMatchObject(required);
  });

  it('waits for every source: one linked later makes the days before it typed again, whoever was first', async () => {
    await linkAt(at(D20, '15:00'), PAYME);
    await pay(at(D20, '12:00'), 1000);
    await expect(saveAt(D20, at(D22, '12:00'))).rejects.toMatchObject(required);
    await typeAt(D20, at(D22, '12:00'), 1500);
    await saveAt(D21, at(D22, '12:10'));
    expect([(await qrOf(D20)).kind, (await qrOf(D21)).kind]).toEqual(['manual', 'auto']);
  });

  it('does not wait for a group whose bot is not known, nor for one of another club', async () => {
    await db.query(`insert into payment_groups (telegram_chat_id, club_id, source, service_id, awaited_word, linked_at) values
      (-7,$1,'Beepul',null,'beepul',$3), (-8,$2,'Click',1,null,$3)`, [club, otherClub, at(D22, '10:00')]);
    await saveAt(D20, at(D20, '23:00'));
    expect((await qrOf(D20)).kind).toBe('auto');
  });

  it('is typed with the group\'s history imported too: that plays no part', async () => {
    await linkAt(at(D22, '15:00'));
    for (const date of [D19, D20, D21, D22]) await pay(at(date, '12:00'), 1000);
    await expect(saveAt(D20, at(D22, '16:00'))).rejects.toMatchObject(required);
  });

  it('does not make an automatic entry that is moved there a 0: the amount is asked for', async () => {
    await linkAt(at(D21, '15:00'));
    await saveAt(D22, at(D22, '23:00'));
    const move = (more = '') => asUser(owner, () => db.exec(`update daily_cash_entries set date = '${D21}'${more}`));
    await expect(move()).rejects.toMatchObject(required);
    await move(', qr_income = 50');
    expect(await qrOf(D21)).toEqual(byHand(50));
  });

  it('is saved as not counted, never 0 or typed, when the links cannot be read, and counted by a later save', async () => {
    await pay(at(D20, '12:00'), 1000);
    await db.exec('alter table payment_groups rename column linked_at to linked_at_gone');
    try { await saveAt(D20, at(D20, '23:00')); } finally { await db.exec('alter table payment_groups rename column linked_at_gone to linked_at'); }
    expect(await qrOf(D20)).toEqual({ amount: null, kind: 'auto', from: null, until: null });
    await asUser(owner, () => db.exec(`update daily_cash_entries set updated_at = now() where date = '${D20}'`));
    expect(await qrOf(D20)).toMatchObject({ amount: 1000, kind: 'auto' });
  });

  it('is decided alike by the form and the database, for any groups, links and days', async () => {
    const seen = { auto: 0, manual: 0, dayOfLink: 0, noGroup: 0 };
    const next = random(77);
    const begin = Date.parse(at(D19, '00:00'));
    for (let round = 0; round < 400; round += 1) {
      await db.exec('truncate payment_groups');
      // To the millisecond around the start hour now and then, else any minute of the four days; PostgreSQL also keeps microseconds.
      const moment = () => new Date(next(4) === 0 ? Date.parse(at([D20, D21][next(2)], '06:00')) + next(3) - 1 : begin + next(4 * 24 * 60) * 60_000);
      const groups = Array.from({ length: next(4) }, () => ({ at: moment(), known: next(4) > 0, own: next(5) > 0 }));
      for (const [place, group] of groups.entries()) {
        await db.query(`insert into payment_groups (telegram_chat_id, club_id, source, service_id, awaited_word, linked_at)
          values ($1,$2,$3,$4,$5,$6::timestamptz + interval '400 microseconds')`,
        [-20 - place, group.own ? club : otherClub, `Source ${place}`, group.known ? 1 : null, group.known ? null : 'word', group.at.toISOString()]);
      }
      const date = [D19, D20, D21, D22][next(4)];
      const dayStart = new Date(at(date, '06:00'));
      const linkedAt = groups.filter(({ known, own }) => known && own).map((group) => group.at);
      const byForm = arePaymentsKnown(linkedAt, dayStart);
      const { rows: [{ known }] } = await db.query<{ known: boolean }>('select qr_payments_known($1,$2) as known', [club, date]);
      expect(known, JSON.stringify({ groups, date })).toBe(byForm);
      seen[linkedAt.length === 0 ? 'noGroup' : byForm ? 'auto' : linkedAt.some((link) => link > dayStart && link.getTime() < dayStart.getTime() + 86_400_000) ? 'dayOfLink' : 'manual'] += 1;
    }
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(20);
  });
});

describe('the link command (238, replaced by 243)', () => {
  const TELEGRAM = 4242;
  const PAY_GROUP = -5;
  const command = async (clubId: string, word: string | null, label: string | null) => (await asUser(owner, () => db.query<{ status: string }>(
    'select status from payments_bot_link_group($1,$2,$3,$4,$5)', [PAY_GROUP, TELEGRAM, clubId, word, label],
  ), 'service_role')).rows[0].status;
  const linkedNow = async () => (await db.query<{ club_id: string; source: string; now: boolean }>(
    `select club_id, source, linked_at > now() - interval '1 minute' as now from payment_groups where telegram_chat_id = ${PAY_GROUP}`,
  )).rows[0];
  beforeEach(async () => { await db.query('insert into owner_telegram_links (user_id, telegram_user_id) values ($1,$2) on conflict do nothing', [owner, TELEGRAM]); });
  afterEach(async () => { await db.exec('delete from owner_telegram_links'); });

  it('leaves the moment of the link when the same one is repeated', async () => {
    expect(await command(club, 'click', 'Click')).toBe('unchanged');
    expect(await command(club, null, null)).toBe('unchanged');
    expect(await linkedNow()).toEqual({ club_id: club, source: 'Click', now: false });
    // Only its bot is found: the group is linked as long as before.
    await db.exec(`update payment_groups set service_id = null, awaited_word = 'click' where telegram_chat_id = ${PAY_GROUP}`);
    await db.exec(`insert into payment_message_flags (telegram_chat_id, telegram_message_id, service_id, reason) values (${PAY_GROUP}, 1, 1, 'unparsed')`);
    expect(await command(club, 'click', 'Click')).toBe('changed');
    expect(await linkedNow()).toMatchObject({ now: false });
    expect((await db.query(`select service_id::int from payment_groups where telegram_chat_id = ${PAY_GROUP}`)).rows).toEqual([{ service_id: 1 }]);
    await db.exec('truncate payment_message_flags');
  });

  it('links the group anew when it gets another club, whose earlier days stay typed', async () => {
    await db.query('update clubs set qr_income_from = $1 where id = $2', [START, otherClub]);
    expect(await command(otherClub, 'click', 'Click')).toBe('changed');
    expect(await linkedNow()).toEqual({ club_id: otherClub, source: 'Click', now: true });
    await expect(db.query('insert into daily_cash_entries (club_id, date, terminal_income, created_by, created_at) values ($1,$2,100,$3,$4)', [otherClub, D20, owner, at(D20, '23:00')]))
      .rejects.toMatchObject({ hint: 'qr_income_required' });
  });

  it('links it anew when it gets another source', async () => {
    expect(await command(club, 'click', 'Beepul')).toBe('changed');
    expect(await linkedNow()).toEqual({ club_id: club, source: 'Beepul', now: true });
  });

  it('keeps its rights: the service role only', async () => {
    await expect(asUser(owner, () => db.query('select * from payments_bot_link_group(-5,1,$1,null,null)', [club]))).rejects.toThrow(/permission denied/);
    const { rows: [definition] } = await db.query<{ prosecdef: boolean; config: string[] }>(
      `select prosecdef, proconfig as config from pg_proc where proname = 'payments_bot_link_group'`,
    );
    expect(definition).toEqual({ prosecdef: true, config: ['search_path=public, pg_temp'] });
  });
});

describe('an entry moved to another club (243)', () => {
  // Square counts its QR payments; Algoritm has the field too, without a group, so there it is typed.
  const bothAdmins = `insert into club_memberships (club_id, user_id, role) values ('${otherClub}','${admin}','admin')`;
  beforeEach(async () => {
    await db.exec(`update clubs set qr_income_from = '${START}'; delete from club_memberships where club_id = '${otherClub}' and user_id = '${admin}'; ${bothAdmins}`);
    await pay(at(D20, '12:00'), 1000);
  });
  afterEach(async () => { await db.exec(`delete from club_memberships where club_id = '${otherClub}' and user_id = '${admin}'`); });
  const save = async (clubId: string, amount: number | null) => {
    await db.query('insert into daily_cash_entries (club_id, date, qr_income, created_by) values ($1,$2,$3,$4)', [clubId, D20, amount, owner]);
  };
  const move = (user: string, to: string, more = '') => asUser(user, () => db.exec(`update daily_cash_entries set club_id = '${to}'${more}`));
  const moved = async () => (await db.query('select club_id, qr_income::int as amount, qr_kind, qr_counted_from is not null as counted, jsonb_array_length(qr_services) as services from daily_cash_entries')).rows;

  it.each([['owner', owner], ['admin', admin]])('%s: a typed amount never gets into a club that counts, and a save without one is counted', async (_who, user) => {
    await save(otherClub, 700);
    const automatic = { code: '42501', hint: 'qr_income_automatic' };
    await expect(move(user, club)).rejects.toMatchObject(automatic);
    await expect(move(user, club, ', qr_income = 5')).rejects.toMatchObject(automatic);
    await expect(move(user, club, ", qr_income = 5, qr_kind = 'manual'")).rejects.toMatchObject(automatic);
    expect(await moved()).toEqual([{ club_id: otherClub, amount: 700, qr_kind: 'manual', counted: false, services: null }]);
    await move(user, club, ', qr_income = null');
    expect(await moved()).toEqual([{ club_id: club, amount: 1000, qr_kind: 'auto', counted: true, services: 2 }]);
  });

  it.each([['owner', owner], ['admin', admin]])('%s: a counted amount does not become a typed one: the club without a group is asked for its own', async (_who, user) => {
    await save(club, null);
    await expect(move(user, otherClub)).rejects.toMatchObject({ code: '23502', hint: 'qr_income_required' });
    await expect(move(user, otherClub, ', qr_income = null')).rejects.toMatchObject({ hint: 'qr_income_required' });
    await move(user, otherClub, ', qr_income = 40');
    expect(await moved()).toEqual([{ club_id: otherClub, amount: 40, qr_kind: 'manual', counted: false, services: null }]);
  });

  it('is counted anew where both clubs count, and goes with a club that has no field', async () => {
    await db.query(`insert into payment_groups (telegram_chat_id, club_id, source, service_id, linked_at) values (-8,$1,'Click',1,'2026-11-01')`, [otherClub]);
    await pay(at(D20, '13:00'), 60, 'Click', otherClub);
    await save(club, null);
    await move(owner, otherClub);
    expect(await moved()).toEqual([{ club_id: otherClub, amount: 60, qr_kind: 'auto', counted: true, services: 1 }]);
    await db.query('update clubs set qr_income_from = null where id = $1', [club]);
    await move(owner, club);
    expect(await moved()).toEqual([{ club_id: club, amount: null, qr_kind: null, counted: false, services: null }]);
  });
});

describe('the club\'s first day with the field (243)', () => {
  const change = (user: string, set: string, role = 'authenticated') => asUser(user, () => db.exec(`update clubs set ${set} where id = '${club}'`), role);
  const from = async () => (await db.query<{ starts: string | null }>(`select qr_income_from::text as starts from clubs where id = '${club}'`)).rows[0].starts;
  beforeAll(async () => { await db.exec('grant select, insert, update on public.clubs to authenticated, service_role; grant select on public.entry_audit_logs to authenticated'); });

  it('is moved by no browser session, while every other setting is saved as before', async () => {
    const refused = { code: '42501', hint: 'qr_income_from_maintenance' };
    for (const value of ['null', `'${D22}'`]) {
      await expect(change(owner, `qr_income_from = ${value}`)).rejects.toMatchObject(refused);
      await expect(change(owner, `name = 'New', qr_income_from = ${value}`)).rejects.toMatchObject(refused);
    }
    // As before the field: an admin's update finds no club.
    await change(admin, 'qr_income_from = null');
    expect(await from()).toBe(START);
    await change(owner, `name = 'Square 2', enabled_payment_methods = '{cash}', qr_income_from = '${START}'`);
    expect((await db.query(`select name from clubs where id = '${club}'`)).rows).toEqual([{ name: 'Square 2' }]);
    await change(owner, `name = 'Square', enabled_payment_methods = default`);
    // A new club is made without the date, and cannot be made with one.
    await expect(asUser(owner, () => db.exec(`insert into clubs (name, qr_income_from) values ('Third','${START}')`), 'postgres')).rejects.toMatchObject(refused);
    await asUser(owner, () => db.exec(`insert into clubs (name) values ('Third')`), 'postgres');
    await db.exec(`delete from clubs where name = 'Third'`);
  });

  it('is moved by maintenance, and every change of it is in the club\'s history', async () => {
    await db.exec('delete from entry_audit_logs');
    await change('', `qr_income_from = '${D21}'`, 'service_role');
    await db.exec(`update clubs set qr_income_from = null where id = '${club}'`);
    const { rows: log } = await asUser(owner, () => db.query(`select table_name, action, old_row->>'qr_income_from' as before, new_row->>'qr_income_from' as after, changed_by from entry_audit_logs order by id`));
    expect(log).toEqual([
      { table_name: 'clubs', action: 'update', before: START, after: D21, changed_by: null },
      { table_name: 'clubs', action: 'update', before: D21, after: null, changed_by: null },
    ]);
    // What 183 watched on a club is watched still, and nothing else is.
    await db.exec('delete from entry_audit_logs');
    for (const set of ["name = 'X'", "address = 'Y'", 'business_day_start_hour = 7', "enabled_payment_methods = '{cash}'", 'internet_payment_day = 3', "logo_url = 'https://x.test/a.png'"]) await db.exec(`update clubs set ${set} where id = '${club}'`);
    expect((await db.query('select 1 from entry_audit_logs')).rows).toHaveLength(5);
    await db.exec(`update clubs set name = 'Square', address = null, business_day_start_hour = ${START_HOUR}, enabled_payment_methods = default, internet_payment_day = null, logo_url = null where id = '${club}'`);
  });
});

describe('beside the count under Terminal (239)', () => {
  const record = (date: string, from: string, until: string) => db.query<{ id: string }>(
    `select record_payment_day_count($1,$2,$3,$4,'[]',5,$5) as id`, [club, date, from, until, owner],
  ).then(({ rows: [row] }) => row.id);

  it('takes none for a day with the field, and still takes one for the last day without it', async () => {
    await expect(record(D20, at(D20, '06:00'), at(D20, '22:00'))).rejects.toMatchObject({ code: '22023' });
    await saveAt(D20, at(D20, '22:00'));
    expect((await qrOf(D20)).from).toBe(at(D20, '06:00'));
    // The 19th was open when the 20th was saved: its count ends where that one began.
    await expect(record(D19, at(D19, '06:00'), at(D20, '07:00'))).rejects.toMatchObject({ code: '22023' });
    const id = await record(D19, at(D19, '06:00'), at(D20, '06:00'));
    await db.query('insert into daily_cash_entries (club_id, date, created_by, payment_count_id) values ($1,$2,$3,$4)', [club, D19, owner, id]);
    expect((await qrOf(D19)).kind).toBeNull();
  });

  it('refuses a save that names a count of a day that got the field since', async () => {
    await db.exec('update clubs set qr_income_from = null');
    const id = await record(D20, at(D20, '06:00'), at(D20, '22:00'));
    await db.exec(`update clubs set qr_income_from = '${START}'`);
    await expect(db.query('insert into daily_cash_entries (club_id, date, created_by, payment_count_id) values ($1,$2,$3,$4)', [club, D20, owner, id]))
      .rejects.toMatchObject({ hint: 'payment_count_invalid' });
  });

  it('starts the first day with the field where the last count ended', async () => {
    const id = await record(D19, at(D19, '06:00'), at(D19, '21:00'));
    await db.query('insert into daily_cash_entries (club_id, date, created_by, created_at, payment_count_id) values ($1,$2,$3,$4,$5)', [club, D19, owner, at(D19, '21:05'), id]);
    await pay(at(D19, '21:02'), 60);
    await saveAt(D20, at(D20, '22:00'));
    expect(await qrOf(D20)).toMatchObject({ amount: 60, from: at(D19, '21:00') });
  });
});

describe('the group\'s message (240)', () => {
  const messages = async () => (await db.query('select date::text, kind, terminal::int, qr_income::int, qr_kind, services, counted_until from payment_day_messages order by id')).rows;

  it('gets the fixed amount with the save, and nothing new for an edit or a day without the field', async () => {
    await saveAt(D19, at(D19, '23:00'));
    await pay(at(D20, '12:00'), 1000);
    await saveAt(D20, at(D20, '23:00'));
    await db.exec(`update daily_cash_entries set terminal_income = 200 where date = '${D20}'`);
    await db.exec(`update daily_cash_entries set cash_income = 200 where date = '${D20}'`);
    const services = [{ name: 'Click', count: 1, total: 1000 }, { name: 'Payme', count: 0, total: 0 }];
    expect(await messages()).toEqual([
      { date: D19, kind: 'save', terminal: 100, qr_income: null, qr_kind: null, services: null, counted_until: null },
      { date: D20, kind: 'save', terminal: 100, qr_income: 1000, qr_kind: 'auto', services, counted_until: new Date(at(D20, '23:00')) },
      { date: D20, kind: 'edit', terminal: 200, qr_income: 1000, qr_kind: 'auto', services: null, counted_until: null },
    ]);
  });

  it('says a day is not counted, and then when it is', async () => {
    await unreadable(() => saveAt(D20, at(D20, '23:00')));
    await db.exec(`update daily_cash_entries set cash_income = 200 where date = '${D20}'`);
    expect(await messages()).toMatchObject([{ kind: 'save', qr_income: null, qr_kind: 'auto', services: null }, { kind: 'edit', qr_income: 0, qr_kind: 'auto', counted_until: new Date(at(D20, '23:00')) }]);
  });
});

/**
 * Generated weeks (`paymentDaySteps`) with the start in their middle, payments
 * all through them, and saves that could not count: the form's rule
 * (`saveRange`) and the database's give the same range at every save, the days
 * always follow one another without a gap, and in the end every payment since
 * the first QR day is in exactly one day's amount.
 */
describe('through any week', () => {
  it('counts every payment once, and exactly what the app shows', async () => {
    const seen = { saved: 0, uncounted: 0, retried: 0, moved: 0, deleted: 0, morning: 0, late: 0, dayBeforeOpen: 0 };
    const start = DATES[4];
    for (let seed = 1; seed <= 120; seed += 1) {
      await db.exec(`delete from daily_cash_entries; truncate payment_day_counts, monitored_payments, payment_day_messages; update clubs set qr_income_from = '${start}' where id = '${club}'`);
      const next = random(seed + 9000);
      const begin = Date.parse(`${DATES[0]}T01:00:00Z`);
      const payments = Array.from({ length: 60 }, () => ({ at: begin + next(DATES.length * 24 * 60) * 60_000, amount: 1000 + next(100) }));
      await db.query(
        `insert into monitored_payments (service_id, payment_id, amount, paid_at, club_id, source, telegram_chat_id, telegram_message_id)
         select 1 + place % 2, 'seeded' || place, amount, paid_at, $1, case place % 2 when 0 then 'Click' else 'Payme' end, -5, 1
         from unnest($2::numeric[], $3::timestamptz[]) with ordinality as item(amount, paid_at, place)`,
        [club, payments.map(({ amount }) => amount), payments.map((payment) => new Date(payment.at).toISOString())],
      );
      const trail: string[] = [];
      const has = async (date: string) => (await rows()).find((row) => row.date === date);
      const check = async (date: string, expected: { start: Date; end: Date }) => {
        const row = (await has(date))!;
        const context = trail.join('\n');
        expect({ start: row.qr_counted_from, end: row.qr_counted_until }, context).toEqual(expected);
        const inside = payments.filter((payment) => payment.at >= expected.start.getTime() && payment.at < expected.end.getTime());
        expect(Number(row.qr_income), context).toBe(inside.reduce((sum, { amount }) => sum + amount, 0));
      };
      const save = async (date: string, moment: Date, broken: boolean) => {
        const calendar = paymentCalendar(START_HOUR, await closesNow(), moment);
        const expected = calendar.saveRange(date);
        const work = () => saveAt(date, moment.toISOString());
        await (broken ? unreadable(work) : work()).catch((error) => { throw new Error(`${error.message}\n${trail.join('\n')}`); });
        if (date < start) return expect((await has(date))!.qr_kind).toBeNull();
        if (broken) { seen.uncounted += 1; return expect(await has(date)).toMatchObject({ qr_kind: 'auto', qr_income: null }); }
        seen.saved += 1;
        const cutoff = Date.parse(`${shiftPaymentDate(date, 1)}T01:00:00Z`);
        if (expected.end.getTime() > cutoff) seen.morning += 1;
        if (moment.getTime() > cutoff + 12 * 3_600_000) seen.late += 1;
        if (calendar.waiting === shiftPaymentDate(date, -1)) seen.dayBeforeOpen += 1;
        await check(date, expected);
      };
      const steps = paymentDaySteps(seed);
      for (const { kind, date, at: moment } of steps) {
        trail.push(`${kind} ${date} ${moment.toISOString()}`);
        const entry = await has(date);
        if (kind === 'delete') { seen.deleted += entry ? 1 : 0; await db.query('delete from daily_cash_entries where date = $1', [date]); }
        else if (kind === 'move') {
          const to = shiftPaymentDate(date, next(2) === 0 ? -1 : 1);
          if (entry && !await has(to) && moment.getTime() > Date.parse(`${to}T01:00:00Z`)) {
            await db.query('update daily_cash_entries set date = $2, updated_at = $3 where date = $1', [date, to, moment.toISOString()]);
            if (to >= start) { seen.moved += 1; const row = (await has(to))!; await check(to, { start: row.qr_counted_from!, end: row.qr_counted_until! }); }
          }
        } else if (!entry) await save(date, moment, next(6) === 0);
        else if (entry.qr_kind === 'auto' && entry.qr_income === null) {
          // Any later edit counts it, as if it had been counted at the save.
          await db.query('update daily_cash_entries set cash_income = cash_income + 1 where date = $1', [date]);
          seen.retried += 1;
          const row = (await has(date))!;
          await check(date, { start: row.qr_counted_from!, end: row.qr_counted_until! });
        }
        expect(paymentDayProblems(await closesNow(), moment), trail.join('\n')).toEqual([]);
      }
      // Every day of the week is saved and counted in the end, whatever was left out.
      for (const date of DATES.filter((day) => day >= start)) {
        const entry = await has(date);
        if (!entry) await save(date, AFTERWARDS, false);
        else if (entry.qr_kind === 'auto' && entry.qr_income === null) await db.query('update daily_cash_entries set updated_at = now() where date = $1', [date]);
      }
      const context = trail.join('\n');
      const days = (await rows()).filter((row) => row.date >= start);
      expect(days.map((row) => row.date), context).toEqual(DATES.filter((day) => day >= start));
      days.slice(1).forEach((row, index) => expect(row.qr_counted_from, `${context}\n${row.date}`).toEqual(days[index].qr_counted_until));
      const [first, last] = [days[0].qr_counted_from!.getTime(), days.at(-1)!.qr_counted_until!.getTime()];
      const inside = payments.filter((payment) => payment.at >= first && payment.at < last);
      expect(days.reduce((sum, row) => sum + Number(row.qr_income), 0), context).toBe(inside.reduce((sum, { amount }) => sum + amount, 0));
      expect(paymentDayProblems(await closesNow()), context).toEqual([]);
    }
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(5);
  }, 180_000);

  it('would cover, for every date without an entry, what the days around it leave, by the form and the database alike', async () => {
    for (let seed = 200; seed < 230; seed += 1) {
      await db.exec(`delete from daily_cash_entries; truncate payment_day_counts; update clubs set qr_income_from = '${DATES[4]}' where id = '${club}'`);
      for (const { kind, date, at: moment } of paymentDaySteps(seed)) {
        if (kind !== 'delete' && !(await rows()).some((row) => row.date === date)) await saveAt(date, moment.toISOString());
      }
      const closes = await closesNow();
      const free = DATES.slice(4).filter((date) => !closes.saves.some((save) => save.date === date));
      for (const moment of [new Date(`${DATES[6]}T03:00:00Z`), new Date(`${DATES[9]}T17:00:00Z`), AFTERWARDS]) {
        const calendar = paymentCalendar(START_HOUR, closes, moment);
        for (const date of free.filter((day) => moment > new Date(`${day}T01:00:00Z`))) {
          const { rows: [range] } = await db.query<{ start: Date; end: Date }>('select counted_from as start, counted_until as "end" from qr_payment_range($1,$2,$3)', [club, date, moment.toISOString()]);
          expect(range, `${seed} ${date} ${moment.toISOString()}`).toEqual(calendar.saveRange(date));
        }
      }
    }
  }, 60_000);
});
