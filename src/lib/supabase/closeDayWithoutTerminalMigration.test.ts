import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { planDayClose } from '@/lib/calculations/dayCloseMoney';
import { collectClosedDay } from '@/lib/closedDayCollect';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';
import { fetchDayCloseLedger } from './moneyCollections';

/** Migration 275 on the full replayed schema: a day without an approved terminal report is closed with Terminal 0, a photo approved later fills it, and nothing else changes a closed day. */

const MIGRATION = '275_close_day_without_terminal.sql';
const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000001';
const CHAT = -100500000000;
const [BEFORE, DAY, NEXT, NEW_MONTH] = ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
const SETTING = 'app.terminal_report_closed_day';
const closedRefused = { code: '55000', hint: 'day_collected' };

let db: PGlite;
/** The functions this migration replaces, as they were before it. */
let before: unknown;
const REPLACED = ['refuse_closing_without_terminal', 'set_terminal_income', 'terminal_report_approve_photo'];
const signatures = async () => (await db.query(
  `select proname, pg_get_userbyid(proowner) as owner, prosecdef, proconfig, proacl::text, provolatile, pg_get_function_result(oid) as result, pg_get_function_arguments(oid) as arguments
   from pg_proc where pronamespace = 'public'::regnamespace and proname = any($1) order by proname`, [REPLACED],
)).rows;

async function asUser<T>(userId: string, work: () => Promise<T>, role = 'authenticated'): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const save = (user: string, date: string, columns: Record<string, unknown> = {}) => {
  const row = { club_id: club, date, created_by: user, terminal_kind: 'report', ...columns };
  return asUser(user, () => db.query(
    `insert into daily_cash_entries (${Object.keys(row).join()}) values (${Object.keys(row).map((_, index) => `$${index + 1}`).join()})`, Object.values(row),
  ));
};
const entry = async (date = DAY) => (await db.query<Record<string, unknown>>('select to_jsonb(entries) as row from daily_cash_entries entries where date = $1', [date])).rows[0]?.row as Record<string, unknown>;
const terminal = async (date = DAY) => { const { terminal_kind: kind, terminal_income: amount } = await entry(date); return { kind, amount }; };
let message = 0;
async function photo(cardAmount: number, date = DAY): Promise<string> {
  message += 1;
  return (await db.query<{ id: string }>(
    `insert into terminal_report_photos (club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, card_amount) values ($1,$2,$3,7,$4,'read',$5) returning id`,
    [club, CHAT, message, date, cardAmount],
  )).rows[0].id;
}
const answer = (name: string) => (id: string) => asUser('', () => db.query<{ result: string }>(`select ${name}($1,$2,5,'Presser') as result`, [id, CHAT]), 'service_role').then(({ rows }) => rows[0].result);
const approve = answer('terminal_report_approve_photo');
const withdraw = answer('terminal_report_withdraw_photo');
const statusOf = async (id: string) => (await db.query<{ status: string }>('select status from terminal_report_photos where id = $1', [id])).rows[0].status;

/** The signed-in owner's `rpc` over the in-memory database, errors as PostgREST returns them. */
const supabase = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const keys = Object.keys(args);
    const list = keys.map((key, index) => `${key} => $${index + 1}${key === 'p_amounts' ? '::jsonb' : ''}`).join(', ');
    try {
      const { rows } = await asUser(owner, () => db.query<{ value: unknown }>(`select public.${name}(${list}) as value`, keys.map((key) => (key === 'p_amounts' ? JSON.stringify(args[key]) : args[key]))));
      return { data: rows[0].value, error: null };
    } catch (error) {
      const { code, message: text, hint } = error as { code?: string; message: string; hint?: string };
      return { data: null, error: { code, message: text, hint } };
    }
  },
} as unknown as SupabaseClient;
const tick = (date = DAY, user = owner) => asUser(user, () => db.query<{ closed: boolean }>('select mark_daily_cash_collected($1,$2) as closed', [club, date])).then(({ rows }) => rows[0].closed);
const reopen = (date = DAY) => asUser(owner, () => db.query('select unmark_daily_cash_collected($1,$2)', [club, date]));
/** What `POST /api/collections` does: the tick, then the day's own money that is left. */
const close = async (date = DAY) => ({ ticked: await tick(date), ...await collectClosedDay(supabase, club, date) });
const taken = (amounts: Record<string, number>, ticked = true) => ({ ticked, taken: amounts, collectFailed: false, barCollectFailed: false });
const planOf = async (date: string) => planDayClose(await fetchDayCloseLedger(supabase, club, date), date);
const collections = async () => (await db.query<{ row: Record<string, unknown> }>('select to_jsonb(c) as row from money_collections c order by created_at, payment_method')).rows.map(({ row }) => row);

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < MIGRATION);
  await db.exec(`
    alter role service_role bypassrls;
    grant select, insert, update, delete on public.daily_cash_entries to authenticated, service_role;
    grant select, insert, update on public.clubs to authenticated, service_role;
    grant select on public.profiles, public.club_memberships, public.entry_audit_logs to authenticated;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name, terminal_reports_from) values ('${club}','On','2026-12-01');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values ('${club}','${owner}','owner',null), ('${club}','${admin}','admin','{daily_cash,collection}');
  `);
  before = await signatures();
  await save(admin, DAY, { cash_income: 50 });
  await expect(tick()).rejects.toMatchObject({ code: '55000', hint: 'terminal_missing' });
}, 120_000);
afterAll(async () => { await db?.close(); });

it('changes no row, keeps what the replaced functions are, and is the same after it ran again', async () => {
  const rows = async () => (await db.query(`
    select (select jsonb_agg(to_jsonb(entries)) from daily_cash_entries entries) as entries, (select jsonb_agg(to_jsonb(clubs)) from clubs) as clubs, (select count(*) from entry_audit_logs) as history`)).rows;
  const objects = async () => (await db.query(`
    select (select jsonb_agg(pg_get_triggerdef(oid) order by tgrelid, tgname) from pg_trigger where not tgisinternal) as triggers,
      (select jsonb_agg(proname || coalesce(proacl::text, '') || md5(prosrc) order by proname, oid) from pg_proc where pronamespace = 'public'::regnamespace) as functions`)).rows;
  const triggerNames = async () => (await db.query(`select tgname from pg_trigger where not tgisinternal order by tgrelid, tgname`)).rows;
  const [rowsBefore, namesBefore] = [await rows(), await triggerNames()];
  await db.exec(`begin; ${readMigration(MIGRATION)}; commit;`);
  const first = await objects();
  await db.exec(`begin; ${readMigration(MIGRATION)}; commit;`);
  expect(await objects()).toEqual(first);
  expect(await rows()).toEqual(rowsBefore);
  expect(await triggerNames()).toEqual(namesBefore);
  expect(await signatures()).toEqual(before);
  // The day the database refused to close until now.
  expect(await tick()).toBe(true);
});

describe('a day without an approved report', () => {
  beforeEach(async () => {
    await db.exec(`
      delete from public.money_collections; delete from public.daily_cash_collections; delete from public.expenses; delete from public.daily_cash_entries;
      truncate public.terminal_report_photos cascade; delete from public.entry_audit_logs;
    `);
  });

  it.each([['the owner', owner], ['an admin', admin]])('is closed by %s, and its row stays as it was saved', async (_who, user) => {
    await save(admin, DAY, { cash_income: 50 });
    const saved = await entry();
    expect(await tick(DAY, user)).toBe(true);
    expect(await entry()).toEqual(saved);
    expect(saved).toMatchObject({ terminal_kind: 'missing', terminal_income: 0 });
    expect(await tick()).toBe(false);
    await expect(asUser(owner, () => db.exec('update daily_cash_entries set cash_income = 1'))).rejects.toMatchObject(closedRefused);
  });

  it('keeps the locks of a closing: the entry when there is one, else the photos\'', async () => {
    const held = async () => {
      await db.exec('begin');
      try {
        await tick();
        return (await db.query<{ photos: number }>(
          `select count(*)::int as photos from pg_locks where locktype = 'advisory' and (classid::bigint << 32 | objid::bigint) = hashtextextended('terminal_report_photos:${club}', 0)`)).rows[0].photos;
      } finally { await db.exec('rollback'); }
    };
    expect(await held()).toBe(1);
    await save(admin, DAY);
    expect(await held()).toBe(0);
    // One connection cannot wait for itself: that the entry is held is read from the source.
    const { rows: [{ src }] } = await db.query<{ src: string }>(`select prosrc as src from pg_proc where proname = 'refuse_closing_without_terminal'`);
    expect(src).toMatch(/daily_cash_entries[\s\S]*for share[\s\S]*pg_advisory_xact_lock/);
  });

  it('is filled by a photo approved after the closing, and only its Terminal changes', async () => {
    await save(admin, DAY, { cash_income: 50, comment: 'x' });
    await tick();
    const saved = await entry();
    const id = await photo(900);
    expect(await approve(id)).toBe('approved_filled_closed');
    const { updated_at: updatedAt, ...filled } = await entry();
    const { updated_at: savedAt, ...rest } = saved;
    expect(filled).toEqual({ ...rest, terminal_kind: 'report', terminal_income: 900 });
    expect(Date.parse(String(updatedAt))).toBeGreaterThan(Date.parse(String(savedAt)));
    expect(await statusOf(id)).toBe('approved');
    // Later than the tick, by which the 08:00 report knows a late amount (lateTerminalDays).
    expect((await db.query('select entries.updated_at > days.collected_at as later from daily_cash_entries entries join daily_cash_collections days using (club_id, date)')).rows).toEqual([{ later: true }]);
    // In the history without a person, at the approval's own moment, which is how the bot finds it.
    expect((await db.query(`select logs.changed_by, logs.old_row->>'terminal_kind' as before, logs.new_row->>'terminal_income' as after, logs.changed_at = photos.decided_at as same
      from entry_audit_logs logs, terminal_report_photos photos where logs.table_name = 'daily_cash_entries'`)).rows).toEqual([{ changed_by: null, before: 'missing', after: '900', same: true }]);
    // The lock is shut again in the same session, and the day is closed as ever.
    expect((await db.query(`select coalesce(current_setting('${SETTING}', true), '') as setting`)).rows).toEqual([{ setting: '' }]);
    expect((await db.query('select 1 from daily_cash_collections')).rows).toHaveLength(1);
  });

  it('of a report without card money becomes a report of 0', async () => {
    await save(admin, DAY);
    await tick();
    expect(await approve(await photo(0))).toBe('approved_filled_closed');
    expect(await terminal()).toEqual({ kind: 'report', amount: 0 });
  });

  it('once filled is a closed day like any other: a second photo and a cancel wait for the owner', async () => {
    await save(admin, DAY);
    await tick();
    const [first, second] = [await photo(900), await photo(100)];
    await approve(first);
    expect(await approve(first)).toBe('already_decided');
    expect([await approve(second), await withdraw(first)]).toEqual(['day_collected', 'day_collected']);
    expect([await statusOf(second), await terminal()]).toEqual(['read', { kind: 'report', amount: 900 }]);
    await reopen();
    expect(await approve(second)).toBe('approved_filled');
    expect(await terminal()).toEqual({ kind: 'report', amount: 1000 });
  });

  it('closed while its QR was not counted gets its Terminal, and the QR stays not counted', async () => {
    await db.exec('set session_replication_role = replica');
    await db.query(`insert into daily_cash_entries (club_id, date, terminal_kind, qr_kind, created_by) values ($1,$2,'missing','auto',$3)`, [club, DAY, admin]);
    await db.exec('set session_replication_role = origin');
    await tick();
    expect(await approve(await photo(900))).toBe('approved_filled_closed');
    expect(await entry()).toMatchObject({ terminal_kind: 'report', terminal_income: 900, qr_kind: 'auto', qr_income: null });
  });

  describe('closed, lets nothing else through', () => {
    const ALL_BUT_THE_FILL = [
      "terminal_kind = 'report', terminal_income = 900", 'terminal_income = 900', "terminal_kind = 'maintenance'", "terminal_kind = 'maintenance', terminal_income = 900", 'terminal_kind = null',
      "terminal_kind = 'report', cash_income = 51", "terminal_kind = 'report', card_income = 1", "terminal_kind = 'report', comment = 'x'", "terminal_kind = 'report', playstation_income = 1",
      `terminal_kind = 'report', date = '${NEXT}'`, `date = '${NEXT}'`, "terminal_kind = 'report', qr_kind = 'manual', qr_income = 5", 'cash_income = 49',
    ];
    /** A write with the setting on, as only the approval has it. */
    const withSetting = async (value: string, work: () => Promise<unknown>) => {
      await db.exec(`select set_config('${SETTING}', '${value}', false)`);
      try { return await work(); } finally { await db.exec(`select set_config('${SETTING}', '', false)`); }
    };
    let id: string;
    let saved: Record<string, unknown>;
    beforeEach(async () => {
      await save(admin, DAY, { cash_income: 50 });
      saved = await entry();
      id = String(saved.id);
      await tick();
      // Approved behind the day's back, so that there is an amount to take.
      await db.query(`update terminal_report_photos set status = 'approved', decided_at = now(), decided_by_telegram_user_id = 1, decided_by_name = 'x' where id = $1`, [await photo(900)]);
    });
    const change = (set: string) => () => db.exec(`update daily_cash_entries set ${set} where date = '${DAY}'`);

    it.each([['the owner', owner, 'authenticated'], ['an admin', admin, 'authenticated'], ['the service role', '', 'service_role'], ['maintenance', '', 'postgres']])('from %s without the approval', async (_who, user, role) => {
      for (const set of ["terminal_kind = 'report'", ...ALL_BUT_THE_FILL]) {
        // An admin's minutes are not over, so only the closed day stands in the way.
        await expect(asUser(user, change(set), role), set).rejects.toMatchObject(closedRefused);
      }
      await expect(asUser(user, () => db.exec(`delete from daily_cash_entries where date = '${DAY}'`), role === 'authenticated' ? 'postgres' : role)).rejects.toMatchObject(closedRefused);
      expect(await entry()).toEqual(saved);
    });

    it('while the approval is at work: no other column, amount, kind or date, no other entry, no member, no other ledger', async () => {
      await withSetting(id, async () => {
        for (const set of ALL_BUT_THE_FILL) await expect(change(set)(), set).rejects.toMatchObject(closedRefused);
        for (const user of [owner, admin]) await expect(asUser(user, change("terminal_kind = 'report'"))).rejects.toMatchObject(closedRefused);
        await expect(db.exec(`delete from daily_cash_entries where date = '${DAY}'`)).rejects.toMatchObject(closedRefused);
        await expect(db.query(`insert into expenses (club_id, date, amount, category, payment_method, payment_source, comment, created_by) values ($1,$2,5,'supplies','cash','game_club','for the club',$3)`, [club, DAY, owner])).rejects.toMatchObject(closedRefused);
        await tick(NEXT);
        await expect(save(owner, NEXT)).rejects.toMatchObject(closedRefused);
      });
      for (const value of ['on', club, '00000000-0000-0000-0000-000000000009']) await expect(withSetting(value, change("terminal_kind = 'report'"))).rejects.toMatchObject(closedRefused);
      expect(await entry()).toEqual(saved);
      // The one change it is for.
      await withSetting(id, change("terminal_kind = 'report'"));
      expect(await terminal()).toEqual({ kind: 'report', amount: 900 });
      // From then on the day has a report: neither more nor less gets in.
      for (const amount of [5, 1000]) {
        await db.query('update terminal_report_photos set card_amount = $1', [amount]);
        await expect(withSetting(id, change("terminal_kind = 'report'"))).rejects.toMatchObject(closedRefused);
      }
      expect(await terminal()).toEqual({ kind: 'report', amount: 900 });
    });

    it('and is shut again after an approval that failed, which approves nothing', async () => {
      const late = await photo(100);
      await db.exec(`create function fail_entry() returns trigger language plpgsql as $$ begin raise exception 'broken' using errcode = 'XX001'; end $$;
        create trigger zz_fail after update on daily_cash_entries for each row execute function fail_entry();`);
      try {
        await db.exec('begin; savepoint one');
        await expect(db.query(`select terminal_report_approve_photo($1,$2,5,'Presser')`, [late, CHAT])).rejects.toMatchObject({ code: 'XX001' });
        await db.exec('rollback to one');
        expect((await db.query(`select coalesce(current_setting('${SETTING}', true), '') as setting`)).rows).toEqual([{ setting: '' }]);
        await db.exec('commit');
      } finally { await db.exec('drop trigger zz_fail on daily_cash_entries; drop function fail_entry()'); }
      expect([await statusOf(late), await entry()]).toEqual(['read', saved]);
    });

    it('and the database\'s own functions for it are called by nobody', async () => {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        const allowed = (await db.query(`select proname from pg_proc where proname in ('terminal_report_fills_closed_day', 'prevent_collected_entry_changes', 'refuse_closing_without_terminal', 'set_terminal_income')
          and has_function_privilege('${role}', oid, 'execute')`)).rows;
        expect(allowed, role).toEqual([]);
      }
    });
  });

  describe('the late money', () => {
    beforeEach(async () => {
      await save(admin, BEFORE, { cash_income: 10 });
      await save(admin, DAY, { cash_income: 50 });
      await db.query(`insert into terminal_report_photos (club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, card_amount, decided_at, decided_by_telegram_user_id, decided_by_name)
        values ($1,$2,-1,7,$3,'approved',700,now(),1,'x')`, [club, CHAT, NEXT]);
      await save(admin, NEXT, { cash_income: 30 });
    });

    it('is the closed day\'s own, not collected, and left alone by another day\'s close; closing the day again collects it once', async () => {
      expect(await close()).toEqual(taken({ cash: 50 }));
      const collectedBefore = await collections();
      await approve(await photo(900));
      // Nothing collected changed, and nothing went to the reserve.
      expect(await collections()).toEqual(collectedBefore);
      expect((await db.query('select 1 from owner_reserve_entries')).rows).toEqual([]);
      const { lines } = await fetchDayCloseLedger(supabase, club, DAY);
      expect(lines.terminal.find(({ day }) => day === DAY)).toEqual({ day: DAY, net: 900, collected: 0, collectedOwn: 0, balance: 900 });
      expect((await planOf(DAY)).gameClub).toEqual({ terminal: 900 });

      // The next day takes its own 700 and 30; the late 900 is neither its nor an open day's.
      expect(await planOf(NEXT)).toMatchObject({ gameClub: { terminal: 700, cash: 30 }, openDays: [{ date: BEFORE, gameClub: 10 }], rest: { gameClub: 900 } });
      expect(await close(NEXT)).toEqual(taken({ terminal: 700, cash: 30 }));
      expect(await close(BEFORE)).toEqual(taken({ cash: 10 }));

      expect(await close()).toEqual(taken({ terminal: 900 }, false));
      expect((await collections()).at(-1)).toMatchObject({ date: DAY, payment_method: 'terminal', amount: 900, own_day: true });
      expect(await close()).toEqual(taken({}, false));
      expect((await supabase.rpc('get_collection_balances', { p_club_id: club, p_date: NEXT })).data).toMatchObject({ terminal: { till: 0 } });
    });

    it('comes with the day when it is reopened and closed again', async () => {
      await close();
      await approve(await photo(900));
      await reopen();
      expect(await close()).toEqual(taken({ terminal: 900 }));
    });

    it('of a month that is over stays in that month', async () => {
      await save(admin, NEW_MONTH, { cash_income: 7 });
      await close();
      const january = async () => (await fetchDayCloseLedger(supabase, club, NEW_MONTH)).lines;
      const linesBefore = await january();
      await approve(await photo(900));
      expect(await january()).toEqual(linesBefore);
      expect(await close(NEW_MONTH)).toEqual(taken({ cash: 7 }));
      expect(await close()).toEqual(taken({ terminal: 900 }, false));
    });
  });
});
