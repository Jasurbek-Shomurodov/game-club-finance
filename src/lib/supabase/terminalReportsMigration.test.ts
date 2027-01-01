import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/** Terminal from approved report photos on the full replayed schema: who may write it, and what an approval or a withdrawal does to a saved day. */

const MIGRATION = '265_terminal_from_reports.sql';

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const cashier = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000001';
const offClub = '10000000-0000-0000-0000-000000000002';
const CHAT = -100500000000;
/** The club's first day of Terminal from reports, and the days around it. */
const [BEFORE, START, NEXT] = ['2026-12-19', '2026-12-20', '2026-12-21'];
let db: PGlite;

async function asUser<T>(userId: string, work: () => Promise<T>, role = 'authenticated'): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const asService = <T>(work: () => Promise<T>) => asUser('', work, 'service_role');

/** A day's first save. A page that shows the field names the kind and no amount. */
const save = (user: string, date: string, columns: Record<string, unknown> = { terminal_kind: 'report' }, clubId = club) => {
  const row = { club_id: clubId, date, created_by: user || owner, ...columns };
  return asUser(user, () => db.query(
    `insert into daily_cash_entries (${Object.keys(row).join()}) values (${Object.keys(row).map((_, index) => `$${index + 1}`).join()})`, Object.values(row),
  ), user ? 'authenticated' : 'service_role');
};
const edit = (user: string, set: string, date = START, clubId = club) => asUser(
  user, () => db.exec(`update daily_cash_entries set ${set} where club_id = '${clubId}' and date = '${date}'`), user ? 'authenticated' : 'service_role',
);
const day = async (date = START, clubId = club) => (await db.query<{ kind: string | null; amount: number }>(
  'select terminal_kind as kind, terminal_income::float8 as amount from daily_cash_entries where club_id = $1 and date = $2', [clubId, date],
)).rows[0] ?? null;

let message = 0;
/** A photo that waits for its approval, of the given reports; `left` were left out of its amount, as another approved photo had them. */
async function photo(cardAmount: number, { date = START, reports = [] as number[], left = [] as number[], clubId = club } = {}): Promise<string> {
  message += 1;
  const { rows: [{ id }] } = await db.query<{ id: string }>(
    `insert into terminal_report_photos (club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, card_amount)
     values ($1,$2,$3,7,$4,'read',$5) returning id`, [clubId, CHAT, message, date, cardAmount],
  );
  for (const [counted, numbers] of [[true, reports], [false, left]] as const) {
    for (const report of numbers) {
      await db.query(`insert into terminal_report_readings (photo_id, club_id, terminal_number, report_number, kind, card_amount, counted) values ($1,$2,'1',$3,'z',1,$4)`, [id, clubId, report, counted]);
    }
  }
  return id;
}
const answer = (name: string) => (id: string, chat = CHAT) => asService(() => db.query<{ result: string }>(
  `select ${name}($1,$2,5,'Presser') as result`, [id, chat],
)).then(({ rows }) => rows[0].result);
const approve = answer('terminal_report_approve_photo');
const withdraw = answer('terminal_report_withdraw_photo');
/** A photo that was approved; what the approval answered is checked where it matters. */
const approved = async (...args: Parameters<typeof photo>) => { const id = await photo(...args); await approve(id); return id; };
const photoState = async (id: string) => (await db.query(
  'select status, withdrawn_at is not null as withdrawn, withdrawn_by_telegram_user_id::int as by, withdrawn_by_name as name from terminal_report_photos where id = $1', [id],
)).rows[0];
const KEPT = { status: 'approved', withdrawn: false, by: null, name: null };

const close = (date = START, user = owner, clubId = club) => asUser(user, () => db.query<{ closed: boolean }>(
  'select mark_daily_cash_collected($1,$2) as closed', [clubId, date],
)).then(({ rows }) => rows[0].closed);
const spend = (amount: number, date = START) => db.query(
  `insert into expenses (club_id, date, amount, category, payment_method, payment_source, comment, created_by) values ($1,$2,$3,'supplies','terminal','game_club','for the club',$4)`, [club, date, amount, owner],
);

const typedRefused = { code: '42501', hint: 'terminal_from_reports' };
const MEMBERS: Array<[string, string]> = [['owner', owner], ['admin', admin]];

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    alter role service_role bypassrls;
    grant select, insert, update, delete on public.daily_cash_entries to authenticated, service_role;
    grant select, insert, update on public.clubs to authenticated, service_role;
    grant select on public.profiles, public.club_memberships, public.entry_audit_logs to authenticated;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${cashier}','c@x.test');
    insert into public.clubs (id, name) values ('${club}','On'), ('${offClub}','Off');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null), ('${club}','${admin}','admin',null), ('${club}','${cashier}','admin','{closing_stock}'),
      ('${offClub}','${owner}','owner',null), ('${offClub}','${admin}','admin',null);
  `);
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`
    delete from public.daily_cash_collections;
    delete from public.expenses;
    delete from public.daily_cash_entries;
    truncate public.terminal_report_photos cascade;
    update public.clubs set terminal_reports_from = case when id = '${club}' then date '${START}' end;
    delete from public.entry_audit_logs;
  `);
});

describe('a club without a start date, and a day before it', () => {
  it.each(MEMBERS)('are saved and edited as before: %s', async (_who, user) => {
    for (const [date, clubId] of [[START, offClub], [BEFORE, club]] as const) {
      await save(user, date, { terminal_income: 1500, cash_income: 20 }, clubId);
      expect(await day(date, clubId)).toEqual({ kind: null, amount: 1500 });
      await edit(user, 'terminal_income = 700, cash_income = 5', date, clubId);
      await edit(user, 'cash_income = 6', date, clubId);
      expect(await day(date, clubId)).toEqual({ kind: null, amount: 700 });
      await expect(save(user, date, { terminal_kind: 'report' }, clubId)).rejects.toMatchObject({ code: '42501', hint: 'terminal_reports_off' });
      await expect(edit(user, "terminal_kind = 'maintenance'", date, clubId)).rejects.toMatchObject({ code: '42501', hint: 'terminal_reports_off' });
    }
  });

  it('keep an approval for checking only, and closing works as before', async () => {
    await save(owner, START, { terminal_income: 1500 }, offClub);
    const id = await photo(900, { clubId: offClub });
    expect(await approve(id)).toBe('approved');
    expect(await approve(id)).toBe('already_decided');
    expect(await day(START, offClub)).toEqual({ kind: null, amount: 1500 });
    expect(await withdraw(id)).toBe('withdrawn');
    expect(await day(START, offClub)).toEqual({ kind: null, amount: 1500 });
    expect(await close(START, owner, offClub)).toBe(true);
    // A closed day says nothing to an approval that does not change it.
    expect(await approve(await photo(1, { clubId: offClub }))).toBe('approved');
  });

  it('a day saved as typed stays typed when the club starts later, and an approval leaves it', async () => {
    await save(owner, START, { terminal_income: 1500 }, offClub);
    await db.exec(`update clubs set terminal_reports_from = '${START}' where id = '${offClub}'`);
    expect(await approve(await photo(900, { clubId: offClub }))).toBe('approved_kept');
    await edit(owner, 'terminal_income = 1600', START, offClub);
    expect(await day(START, offClub)).toEqual({ kind: null, amount: 1600 });
  });
});

describe('a day of the reports is typed by nobody', () => {
  it.each(MEMBERS)('%s: not at the first save, not in an edit', async (_who, user) => {
    await expect(save(user, START, { terminal_kind: 'report', terminal_income: 5 })).rejects.toMatchObject(typedRefused);
    for (const kind of ['missing', 'maintenance', 'typed']) {
      await expect(save(user, START, { terminal_kind: kind }), kind).rejects.toMatchObject({ code: '42501', hint: 'terminal_kind_set_by_app' });
    }
    expect(await day()).toBeNull();

    await approved(900);
    await save(user, START);
    for (const set of ['terminal_income = 901', 'terminal_income = 0', 'terminal_income = 901, cash_income = 5']) {
      await expect(edit(user, set), set).rejects.toMatchObject(typedRefused);
    }
    for (const set of ["terminal_kind = 'maintenance', terminal_income = 5", 'terminal_kind = null', "terminal_kind = 'missing'"]) {
      await expect(edit(user, set), set).rejects.toMatchObject({ code: '42501', hint: 'terminal_kind_set_by_app' });
    }
    // An edit of the rest goes through, also one that sends the amount as it is.
    await edit(user, 'cash_income = 5, terminal_income = 900');
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
  });

  it.each(MEMBERS)('%s: a save from a page that did not show the field is refused with the code older pages know', async (_who, user) => {
    for (const columns of [{}, { terminal_income: 0 }, { terminal_income: 1500 }]) {
      await expect(save(user, START, columns)).rejects.toMatchObject({ code: '23505', hint: 'terminal_page_outdated' });
    }
    expect(await day()).toBeNull();
  });

  it('a move brings no typed amount in and takes no reported one out, and is counted for its new date', async () => {
    await save(owner, BEFORE, { terminal_income: 1500 });
    await expect(edit(owner, `date = '${START}'`, BEFORE)).rejects.toMatchObject(typedRefused);
    await edit(owner, 'terminal_income = 0', BEFORE);
    await edit(owner, `date = '${START}'`, BEFORE);
    expect(await day()).toEqual({ kind: 'missing', amount: 0 });
    await expect(edit(owner, `date = '${BEFORE}'`)).rejects.toMatchObject(typedRefused);
    await approved(900);
    await approved(40, { date: NEXT });
    await edit(owner, `date = '${NEXT}'`);
    expect(await day(NEXT)).toEqual({ kind: 'report', amount: 40 });
    await expect(edit(owner, `club_id = '${offClub}'`, NEXT)).rejects.toMatchObject(typedRefused);
  });
});

describe('maintenance', () => {
  it('writes an amount, which every later approval, withdrawal and edit keeps', async () => {
    await save('', START, { terminal_income: 1234 });
    expect(await day()).toEqual({ kind: 'maintenance', amount: 1234 });
    const id = await photo(900);
    expect(await approve(id)).toBe('approved_kept');
    await edit(owner, 'cash_income = 5');
    expect(await withdraw(id)).toBe('withdrawn');
    await edit('', "comment = 'x'");
    expect(await day()).toEqual({ kind: 'maintenance', amount: 1234 });
    await expect(edit(owner, 'terminal_income = 5')).rejects.toMatchObject(typedRefused);
    await expect(edit(owner, "terminal_kind = 'report'")).rejects.toMatchObject({ hint: 'terminal_kind_set_by_app' });
  });

  it('may correct a day of the reports, write a 0 that is not missing, and give the day back', async () => {
    await approved(900);
    await save(owner, START);
    await edit('', 'terminal_income = 800');
    expect(await day()).toEqual({ kind: 'maintenance', amount: 800 });
    await edit('', "terminal_kind = 'report'");
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
    await save('', NEXT, { terminal_kind: 'maintenance' });
    expect(await day(NEXT)).toEqual({ kind: 'maintenance', amount: 0 });
    await expect(edit('', "terminal_kind = 'missing'")).rejects.toMatchObject({ hint: 'terminal_kind_set_by_app' });
    await edit('', `date = '${BEFORE}'`);
    expect(await day(BEFORE)).toEqual({ kind: null, amount: 900 });
  });
});

describe('an approval', () => {
  it('before the first save waits for it', async () => {
    expect(await approve(await photo(900))).toBe('approved_waiting');
    await photo(50);
    await save(admin, START);
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
  });

  it('and a withdrawal leave what they changed in the history at their own moment, which is how the bot finds it', async () => {
    await save(admin, START);
    const id = await approved(900);
    const change = async (moment: 'decided_at' | 'withdrawn_at') => (await asService(() => db.query(
      `select old_row->>'terminal_kind' as before, (new_row->>'terminal_income')::float8 as after from entry_audit_logs
       where club_id = $1 and changed_at = (select ${moment} from terminal_report_photos where id = $2)`, [club, id],
    ))).rows;
    expect(await change('decided_at')).toEqual([{ before: 'missing', after: 900 }]);
    await withdraw(id);
    expect(await change('withdrawn_at')).toEqual([{ before: 'report', after: 0 }]);
  });

  it('after it fills the day, which was missing until then, and is in the history without a person', async () => {
    await save(admin, START, { terminal_kind: 'report', cash_income: 70 });
    expect(await day()).toEqual({ kind: 'missing', amount: 0 });
    expect(await approve(await photo(900))).toBe('approved_filled');
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
    expect((await db.query(
      `select old_row->>'terminal_kind' as before, new_row->>'terminal_kind' as after, (new_row->>'terminal_income')::float8 as amount, (new_row->>'cash_income')::float8 as cash, changed_by from entry_audit_logs`,
    )).rows).toEqual([{ before: 'missing', after: 'report', amount: 900, cash: 70, changed_by: null }]);
  });

  it('of a second photo adds to the first, and of another date does not', async () => {
    await approved(900);
    await save(admin, START);
    expect(await approve(await photo(100))).toBe('approved_filled');
    expect(await approve(await photo(7, { date: NEXT }))).toBe('approved_waiting');
    expect(await day()).toEqual({ kind: 'report', amount: 1000 });
  });

  it('of a photo with no card money is a report of 0, not a missing one', async () => {
    await save(admin, START);
    expect(await approve(await photo(0))).toBe('approved_filled');
    expect(await day()).toEqual({ kind: 'report', amount: 0 });
  });

  it('for a closed day approves nothing until the owner reopens it', async () => {
    await approved(900);
    await save(admin, START);
    await close();
    const second = await photo(100);
    expect(await approve(second)).toBe('day_collected');
    expect(await photoState(second)).toMatchObject({ status: 'read' });
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
    await asUser(owner, () => db.query('select unmark_daily_cash_collected($1,$2)', [club, START]));
    expect(await approve(second)).toBe('approved_filled');
    expect(await day()).toEqual({ kind: 'report', amount: 1000 });
  });

  it('is refused to a photo that left a report to one taken back since, until that report is counted again', async () => {
    const first = await approved(900, { reports: [12] });
    const second = await photo(100, { reports: [13], left: [12] });
    await save(admin, START);
    await withdraw(first);
    expect(await approve(second)).toBe('needs_reread');
    expect([await photoState(second), await day()]).toEqual([{ ...KEPT, status: 'read' }, { kind: 'missing', amount: 0 }]);
    await approved(850, { reports: [12] });
    expect(await approve(second)).toBe('approved_filled');
    expect(await day()).toEqual({ kind: 'report', amount: 950 });
  });

  it('still fills the days of a club that was switched off again', async () => {
    await save(admin, START);
    await db.exec(`update clubs set terminal_reports_from = null where id = '${club}'`);
    expect(await approve(await photo(900))).toBe('approved_filled');
    expect(await approve(await photo(900, { date: NEXT }))).toBe('approved');
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
  });
});

describe('a withdrawal', () => {
  it('leaves the day the rest, then missing, and says who took each photo back', async () => {
    const [first, second] = [await approved(900), await approved(100)];
    await save(admin, START);
    expect(await withdraw(first)).toBe('withdrawn_changed');
    expect(await day()).toEqual({ kind: 'report', amount: 100 });
    expect(await photoState(first)).toEqual({ status: 'approved', withdrawn: true, by: 5, name: 'Presser' });
    expect(await photoState(second)).toEqual(KEPT);
    expect(await withdraw(second)).toBe('withdrawn_changed');
    expect(await day()).toEqual({ kind: 'missing', amount: 0 });
  });

  it('of a day that is not saved changes the photo only', async () => {
    const id = await approved(900);
    expect(await withdraw(id)).toBe('withdrawn');
    await save(admin, START);
    expect(await day()).toEqual({ kind: 'missing', amount: 0 });
  });

  it('is for an approved photo of its own chat, once', async () => {
    const [waiting, id] = [await photo(1), await approved(900)];
    expect(await withdraw(waiting)).toBe('not_approved');
    expect(await withdraw(id, -1)).toBe('unknown');
    expect(await withdraw(id)).toBe('withdrawn');
    expect(await withdraw(id)).toBe('not_approved');
    expect(await approve(id)).toBe('already_decided');
  });

  it('is refused on a closed day', async () => {
    const id = await approved(900);
    await save(admin, START);
    await close();
    expect(await withdraw(id)).toBe('day_collected');
    expect(await photoState(id)).toEqual(KEPT);
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
  });

  it('is refused when the money was spent, that day or later in the month, and changes nothing', async () => {
    const [first, second] = [await approved(900), await approved(100)];
    await save(admin, START);
    await spend(150, NEXT);
    await db.exec('delete from entry_audit_logs');
    expect(await withdraw(first)).toBe('money_spent');
    expect(await photoState(first)).toEqual(KEPT);
    expect(await day()).toEqual({ kind: 'report', amount: 1000 });
    expect((await db.query('select 1 from entry_audit_logs')).rows).toEqual([]);
    expect(await withdraw(second)).toBe('withdrawn_changed');
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
  });

  it('is refused when the money was collected from the till', async () => {
    const id = await approved(900);
    await save(admin, START);
    await db.query(`insert into money_collections (club_id, date, payment_method, amount, request_id, collected_by) values ($1,$2,'terminal',900,gen_random_uuid(),$3)`, [club, START, owner]);
    try { expect(await withdraw(id)).toBe('money_spent'); } finally { await db.exec('delete from money_collections'); }
  });

  it('lets another photo count its reports again, and only then', async () => {
    const first = await approved(900, { reports: [12] });
    await save(admin, START);
    const second = await photo(850, { reports: [12] });
    expect(await approve(second)).toBe('already_counted');
    expect(await withdraw(first)).toBe('withdrawn_changed');
    expect(await approve(second)).toBe('approved_filled');
    expect(await day()).toEqual({ kind: 'report', amount: 850 });
  });

  it('takes the photos of that date back that had left a report to it, so the day never stays without one', async () => {
    const first = await approved(900, { reports: [12] });
    const second = await approved(100, { reports: [13], left: [12] });
    const third = await approved(10, { reports: [14], left: [13] });
    const apart = await approved(1, { reports: [20] });
    await save(admin, START);
    expect(await day()).toEqual({ kind: 'report', amount: 1011 });
    expect(await withdraw(first)).toBe('withdrawn_others_changed');
    expect(await day()).toEqual({ kind: 'report', amount: 1 });
    for (const id of [first, second, third]) expect(await photoState(id)).toEqual({ status: 'approved', withdrawn: true, by: 5, name: 'Presser' });
    expect(await photoState(apart)).toEqual(KEPT);
    // Read again, one photo counts them all.
    expect(await approve(await photo(1010, { reports: [12, 13, 14] }))).toBe('approved_filled');
    expect(await day()).toEqual({ kind: 'report', amount: 1011 });
  });

  it('of the photo that left one out takes nothing else back, and money that was spent keeps them all', async () => {
    const first = await approved(900, { reports: [12] });
    const second = await approved(100, { reports: [13], left: [12] });
    await save(admin, START);
    await spend(50);
    expect(await withdraw(first)).toBe('money_spent');
    expect([await photoState(first), await photoState(second), await day()]).toEqual([KEPT, KEPT, { kind: 'report', amount: 1000 }]);
    expect(await withdraw(second)).toBe('withdrawn_changed');
    expect([await photoState(first), await day()]).toEqual([KEPT, { kind: 'report', amount: 900 }]);
  });

  it('says so too when no day is saved, and leaves a photo of another date, whose own reports are all in it', async () => {
    const first = await approved(900, { reports: [12] });
    const same = await approved(100, { reports: [13], left: [12] });
    const other = await approved(40, { date: NEXT, reports: [14], left: [12, 13] });
    await save(admin, NEXT);
    expect(await withdraw(first)).toBe('withdrawn_others');
    expect(await photoState(same)).toMatchObject({ withdrawn: true });
    expect([await photoState(other), await day(NEXT)]).toEqual([KEPT, { kind: 'report', amount: 40 }]);
  });

  it('is written whole or not at all, and only on an approved photo', async () => {
    const [waiting, id] = [await photo(1), await approved(900)];
    const set = (target: string, columns: string) => db.exec(`update terminal_report_photos set ${columns} where id = '${target}'`);
    await expect(set(id, 'withdrawn_at = now()')).rejects.toMatchObject({ code: '23514' });
    await expect(set(id, "withdrawn_by_name = 'x'")).rejects.toMatchObject({ code: '23514' });
    await expect(set(waiting, "withdrawn_at = now(), withdrawn_by_telegram_user_id = 5, withdrawn_by_name = 'x'")).rejects.toMatchObject({ code: '23514' });
  });
});

describe('beside an automatic QR amount', () => {
  beforeEach(async () => {
    await db.exec(`update clubs set qr_income_from = '${START}' where id = '${club}';
      insert into payment_services (service_id, name, search_name) values (1,'Service','service');
      insert into payment_groups (telegram_chat_id, club_id, source, service_id, linked_at) values (-5,'${club}','Service',1,'2026-11-01')`);
    return () => db.exec(`truncate payment_groups, payment_services, payment_day_messages cascade; update clubs set qr_income_from = null where id = '${club}'`);
  });

  it('the first save names both fields, and neither can be typed through the other', async () => {
    await expect(save(admin, START)).rejects.toMatchObject({ hint: 'qr_page_outdated' });
    await expect(save(admin, START, { qr_kind: 'auto' })).rejects.toMatchObject({ hint: 'terminal_page_outdated' });
    await save(admin, START, { qr_kind: 'auto', terminal_kind: 'report' });
    expect(await day()).toEqual({ kind: 'missing', amount: 0 });
  });

  it('an approval fills Terminal of a day whose QR could not be counted, and that save counts it', async () => {
    const qr = async () => (await db.query('select qr_kind, qr_income::float8 as qr_income from daily_cash_entries')).rows;
    await db.exec('alter table monitored_payments rename to monitored_payments_gone');
    try { await save(admin, START, { qr_kind: 'auto', terminal_kind: 'report' }); } finally { await db.exec('alter table monitored_payments_gone rename to monitored_payments'); }
    expect(await qr()).toEqual([{ qr_kind: 'auto', qr_income: null }]);
    expect(await approve(await photo(900))).toBe('approved_filled');
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
    expect(await qr()).toEqual([{ qr_kind: 'auto', qr_income: 0 }]);
  });
});

describe('closing a day', () => {
  it('whose Terminal is missing is refused to a member until a report is approved', async () => {
    await save(admin, START);
    await expect(close()).rejects.toMatchObject({ code: '55000', hint: 'terminal_missing' });
    expect((await db.query('select 1 from daily_cash_collections')).rows).toEqual([]);
    await approved(900);
    expect(await close()).toBe(true);
    expect(await close()).toBe(false);
  });

  it('is as before for a day of the reports, a typed one, one without an entry, and maintenance', async () => {
    await save(owner, BEFORE, { terminal_income: 0 });
    expect(await close(BEFORE)).toBe(true);
    expect(await close(NEXT)).toBe(true);
    await save(admin, START);
    await db.query('insert into daily_cash_collections (club_id, date, collected_by) values ($1,$2,$3)', [club, START, owner]);
    // Closed already: said so, not refused.
    expect(await close()).toBe(false);
  });

  // One connection cannot save and close at once: each side's second look is called for here on its own.
  it('and its first save at the same moment never both pass: the save looks again once it has the lock', async () => {
    await close();
    await db.exec('alter table daily_cash_entries disable trigger lock_collected_day');
    try {
      await expect(save(admin, START)).rejects.toMatchObject({ code: '55000', hint: 'day_collected' });
      await save(owner, BEFORE, { terminal_income: 0 });
      await close(BEFORE);
      await expect(edit(owner, `date = '${START}'`, BEFORE)).rejects.toMatchObject({ code: '55000', hint: 'day_collected' });
    } finally { await db.exec('alter table daily_cash_entries enable trigger lock_collected_day'); }
    expect(await day()).toBeNull();
  });

  it('waits for the photos\' lock only from the club\'s start date on, and only without an entry', async () => {
    const locks = async (date: string, clubId = club) => {
      await db.exec('begin');
      try {
        await close(date, owner, clubId);
        return (await db.query<{ held: number }>(
          `select count(*)::int as held from pg_locks where locktype = 'advisory' and (classid::bigint << 32 | objid::bigint) = hashtextextended('terminal_report_photos:' || $1, 0)`, [clubId],
        )).rows[0].held;
      } finally { await db.exec('rollback'); }
    };
    expect([await locks(START), await locks(BEFORE), await locks(START, offClub)]).toEqual([1, 0, 0]);
    await approved(900);
    await save(admin, START);
    expect(await locks(START)).toBe(0);
  });

  it('leaves the Telegram message of a closed day to be saved', async () => {
    await approved(900);
    await save(admin, START);
    await close();
    await edit('', 'updated_at = now()');
    await expect(edit(owner, 'cash_income = 1')).rejects.toMatchObject({ hint: 'day_collected' });
    // Photos that changed behind the day's back do not change it either.
    await db.exec('update terminal_report_photos set card_amount = 5');
    await expect(edit('', 'updated_at = now()')).rejects.toMatchObject({ code: '55000', hint: 'day_collected' });
    expect(await day()).toEqual({ kind: 'report', amount: 900 });
  });
});

describe('what the form reads', () => {
  const read = (user: string, date = START, clubId = club, role = 'authenticated') => asUser(user, () => db.query<{ day: unknown }>(
    'select get_terminal_report_day($1,$2) as day', [clubId, date],
  ), role).then(({ rows }) => rows[0].day);

  it('is whether the day has the field, the sum and the number of approved photos', async () => {
    expect(await read(admin)).toEqual({ on: true, amount: null, photos: 0 });
    await approved(900);
    await withdraw(await approved(5));
    await approved(100);
    await photo(3);
    expect(await read(admin)).toEqual({ on: true, amount: 1000, photos: 2 });
    expect(await read(owner, BEFORE)).toEqual({ on: false, amount: null, photos: 0 });
    expect(await read(owner, START, offClub)).toEqual({ on: false, amount: null, photos: 0 });
    // A saved day is what its entry says.
    await db.exec(`update clubs set terminal_reports_from = null where id = '${club}'`);
    expect(await read(admin)).toMatchObject({ on: false });
    await db.exec(`update clubs set terminal_reports_from = '${START}' where id = '${club}'`);
    await save(admin, START);
    await db.exec(`update clubs set terminal_reports_from = null where id = '${club}'`);
    expect(await read(admin)).toMatchObject({ on: true });
  });

  it('is for members with Daily Cash only', async () => {
    await expect(read(cashier)).rejects.toMatchObject({ code: '42501' });
    await expect(read('00000000-0000-0000-0000-000000000009')).rejects.toMatchObject({ code: '42501' });
    await expect(read(owner, START, club, 'anon')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('the start date', () => {
  const change = (user: string, set: string) => asUser(user, () => db.exec(`update clubs set ${set} where id = '${club}'`), user ? 'authenticated' : 'service_role');
  const refused = { code: '42501', hint: 'terminal_reports_from_maintenance' };

  it('is moved by no signed-in user, while the club\'s other settings are saved', async () => {
    for (const value of ['null', `'${NEXT}'`]) await expect(change(owner, `name = 'New', terminal_reports_from = ${value}`)).rejects.toMatchObject(refused);
    await change(owner, `name = 'On', terminal_reports_from = '${START}'`);
    await expect(asUser(owner, () => db.exec(`insert into clubs (name, terminal_reports_from) values ('Third','${START}')`), 'postgres')).rejects.toMatchObject(refused);
  });

  it('is moved by maintenance, with a row in the club\'s history', async () => {
    await change('', `terminal_reports_from = '${NEXT}'`);
    expect((await db.query(
      `select table_name, old_row->>'terminal_reports_from' as before, new_row->>'terminal_reports_from' as after, changed_by from entry_audit_logs`,
    )).rows).toEqual([{ table_name: 'clubs', before: START, after: NEXT, changed_by: null }]);
  });

  it('comes to every page with its club', async () => {
    const { rows: [{ answer: bootstrap }] } = await asUser(owner, () => db.query<{ answer: { memberships: Array<{ clubs: Record<string, unknown> }> } }>('select get_dashboard_bootstrap() as answer'));
    expect(bootstrap.memberships.map(({ clubs }) => [clubs.name, clubs.terminal_reports_from]).sort()).toEqual([['Off', null], ['On', START]]);
  });
});

describe('the database objects', () => {
  it('are called by those they are for only', async () => {
    const id = await approved(900);
    for (const call of [
      `terminal_report_withdraw_photo('${id}',${CHAT},5,'x')`, `terminal_report_approve_photo('${id}',${CHAT},5,'x')`,
      `terminal_report_sum('${club}','${START}')`, `terminal_report_leaves_one_out('${id}')`, `terminal_report_lock_day('${club}','${START}')`,
    ]) {
      for (const role of ['authenticated', 'anon']) await expect(asUser(owner, () => db.query(`select ${call}`), role), call).rejects.toMatchObject({ code: '42501' });
    }
    expect(await photoState(id)).toEqual(KEPT);
  });

  // One connection cannot collide with itself, so the order is read from the source.
  it('lock the entry, the QR counts, the photos, one photo and the balances, in this order', async () => {
    const source = async (name: string) => (await db.query<{ src: string }>('select prosrc as src from pg_proc where proname = $1', [name])).rows[0].src;
    const inOrder = (src: string, parts: string[]) => {
      const places = parts.map((part) => src.indexOf(part));
      expect(places, parts.join(' < ')).not.toContain(-1);
      expect(places).toEqual([...places].sort((a, b) => a - b));
    };
    inOrder(await source('terminal_report_lock_day'), ['for update', 'lock_payment_day_counts(', "'terminal_report_photos:'", 'into entry_id', 'daily_cash_collections']);
    inOrder(await source('terminal_report_approve_photo'), ['terminal_report_lock_day(', 'for update', 'other.counted', 'terminal_report_leaves_one_out(', 'update public.terminal_report_photos', 'update public.daily_cash_entries']);
    inOrder(await source('terminal_report_withdraw_photo'), ['terminal_report_lock_day(', 'for update', 'update public.daily_cash_entries', "'expense_method_balance:'", 'method_daily_lowest_balance(']);
    inOrder(await source('set_terminal_income'), ["'terminal_report_photos:'", 'terminal_report_sum(', 'assert_day_not_collected(']);
    inOrder(await source('refuse_closing_without_terminal'), ['for share', 'terminal_reports_from', "'terminal_report_photos:'", 'Not held:', 'terminal_missing']);
    const { rows } = await db.query<{ tgname: string }>(`select tgname from pg_trigger where tgrelid = 'daily_cash_entries'::regclass and not tgisinternal and tgtype & 2 = 2 order by tgname`);
    expect(rows.at(-1)?.tgname).toBe('set_terminal_income');
  });

  it('are the same after the migration ran again, with every row as it was', async () => {
    await approved(900);
    await save(admin, START);
    await save(admin, NEXT);
    const state = async () => (await db.query(`
      select (select jsonb_agg(to_jsonb(entries) order by date) from daily_cash_entries entries) as entries,
        (select jsonb_agg(to_jsonb(photos)) from terminal_report_photos photos) as photos,
        (select jsonb_agg(to_jsonb(clubs) order by id) from clubs) as clubs,
        (select jsonb_agg(pg_get_triggerdef(oid) order by tgrelid, tgname) from pg_trigger where not tgisinternal) as triggers,
        (select jsonb_agg(conname || pg_get_constraintdef(oid) order by conrelid, conname) from pg_constraint) as constraints,
        (select jsonb_agg(proname || coalesce(proacl::text, '') || md5(prosrc) order by proname, oid) from pg_proc where pronamespace = 'public'::regnamespace) as functions,
        (select count(*) from entry_audit_logs) as history`)).rows[0];
    const before = await state();
    // With 272, which has replaced one of its functions since.
    await db.exec(`begin; ${readMigration(MIGRATION)}; ${readMigration('272_terminal_report_same_closing.sql')}; commit;`);
    expect(await state()).toEqual(before);
    await edit(owner, 'cash_income = 5');
    expect([await day(), await day(NEXT)]).toEqual([{ kind: 'report', amount: 900 }, { kind: 'missing', amount: 0 }]);
  });
});
