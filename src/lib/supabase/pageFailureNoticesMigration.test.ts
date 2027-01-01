import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, migrationNames, readMigration } from './__tests__/snapshotDatabase';

/** The switch of the messages about failed pages, who gets them, and one message per club, page and business date. */

const MIGRATION = migrationNames().find((name) => name.endsWith('_page_failure_notices.sql'))!;
const owner = '00000000-0000-0000-0000-000000000001';
const partner = '00000000-0000-0000-0000-000000000002';
const admin = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000001';
const otherClub = '10000000-0000-0000-0000-000000000002';
const closedClub = '10000000-0000-0000-0000-000000000003';
const DAY = '2027-01-01';
let db: PGlite;

async function as<T>(role: 'anon' | 'authenticated' | 'service_role', sub: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${sub}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const code = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string }) => error.code);
const service = <T,>(sql: string, values: unknown[]) => as('service_role', '', () => db.query<T>(sql, values)).then(({ rows }) => rows);
const ids = (clubId: string) => service<{ id: string }>('select telegram_user_id::text as id from page_failure_telegram_ids($1)', [clubId]).then((rows) => rows.map(({ id }) => Number(id)));
const claim = (clubId = club, page = '/closing-stock', date = DAY, part = false) => service<{ claimed: boolean }>('select claim_page_failure_notice($1,$2,$3,$4) as claimed', [clubId, page, part, date]).then(([row]) => row.claimed);
const turn = (sub: string, on: boolean, whose = sub) => as('authenticated', sub, () => db.query<{ user_id: string }>('update owner_telegram_links set notify_page_failures = $1 where user_id = $2 returning user_id', [on, whose])).then(({ rows }) => rows.length);

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < MIGRATION);
  // Supabase grants every new table and function to the API roles; the migration has to take that back.
  await db.exec(`
    alter role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    insert into auth.users values ('${owner}','o@x.test'), ('${partner}','p@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name) values ('${club}','Square'), ('${otherClub}','Algoritm'), ('${closedClub}','Closed');
    update public.clubs set is_active = false where id = '${closedClub}';
    insert into public.club_memberships (club_id, user_id, role) values
      ('${club}','${owner}','owner'), ('${club}','${partner}','owner'), ('${club}','${admin}','admin'), ('${otherClub}','${partner}','owner'), ('${closedClub}','${owner}','owner');
    insert into public.owner_telegram_links (user_id, telegram_user_id) values ('${owner}', 11), ('${partner}', 22), ('${admin}', 33);
  `);
  // Twice: it can run again.
  for (let run = 0; run < 2; run += 1) await db.exec(readMigration(MIGRATION));
}, 120_000);
beforeEach(async () => { await db.exec('truncate page_failure_notices; update owner_telegram_links set notify_page_failures = false;'); });
afterAll(async () => { await db?.close(); });

describe('the switch', () => {
  it('is off for everybody until they turn it on, for links made before and after', async () => {
    await db.exec(`delete from owner_telegram_links where user_id = '${owner}'; insert into owner_telegram_links (user_id, telegram_user_id) values ('${owner}', 11);`);
    expect((await db.query<{ on: boolean }>('select notify_page_failures as on from owner_telegram_links')).rows).toEqual([{ on: false }, { on: false }, { on: false }]);
    expect(await ids(club)).toEqual([]);
  });

  it('is read and changed by the person themselves, and nobody else’s is', async () => {
    expect(await turn(owner, true)).toBe(1);
    expect(await turn(owner, true, partner)).toBe(0);
    const read = await as('authenticated', owner, () => db.query('select user_id, notify_page_failures from owner_telegram_links'));
    expect(read.rows).toEqual([{ user_id: owner, notify_page_failures: true }]);
    expect(await ids(club)).toEqual([11]);
    expect(await turn(owner, false)).toBe(1);
    expect(await ids(club)).toEqual([]);
    expect(await code(as('anon', '', () => db.query('update owner_telegram_links set notify_page_failures = true')))).toBe('42501');
  });

  it('is all of the link a browser can change', async () => {
    for (const change of ['telegram_user_id = 5', `user_id = '${admin}'`, `telegram_username = 'x'`, 'linked_at = now()', 'notify_page_failures = true, telegram_user_id = 5']) {
      expect(await code(as('authenticated', owner, () => db.query(`update owner_telegram_links set ${change}`))), change).toBe('42501');
    }
  });
});

describe('who is told', () => {
  it('is an owner of that active club who turned it on', async () => {
    for (const person of [owner, partner, admin]) await turn(person, true);
    expect(await ids(club)).toEqual([11, 22]);
    expect(await ids(otherClub)).toEqual([22]);
    expect(await ids(closedClub)).toEqual([]);
  });
});

describe('the day’s one message', () => {
  it('goes to the first claim of a club’s page on a business date', async () => {
    expect([await claim(), await claim()]).toEqual([true, false]);
    expect([await claim(otherClub), await claim(club, '/debts'), await claim(club, '/closing-stock', '2027-01-02')]).toEqual([true, true, true]);
  });

  it('about a part of the page leaves the one about all of it', async () => {
    expect([await claim(club, '/debts', DAY, true), await claim(club, '/debts', DAY, true), await claim(club, '/debts'), await claim(club, '/debts')]).toEqual([true, false, true, false]);
    await service('select release_page_failure_notice($1,$2,$3,$4)', [club, '/debts', true, DAY]);
    expect([await claim(club, '/debts'), await claim(club, '/debts', DAY, true)]).toEqual([false, true]);
  });

  it('can be claimed again once it is given back', async () => {
    await claim();
    await claim(club, '/debts');
    await service('select release_page_failure_notice($1,$2,$3,$4)', [club, '/closing-stock', false, DAY]);
    expect([await claim(), await claim(club, '/debts')]).toEqual([true, false]);
  });

  it('is kept for 30 days, with no person in it, and only for a masked path', async () => {
    await claim(club, '/debts', '2026-11-01');
    await claim(club, '/reports', '2026-12-10');
    await db.exec(`update page_failure_notices set created_at = now() - case page when '/debts' then interval '31 days' else interval '29 days' end`);
    await claim();
    const { rows } = await db.query<{ page: string }>('select * from page_failure_notices order by page');
    expect(rows.map(({ page }) => page)).toEqual(['/closing-stock', '/reports']);
    expect(Object.keys(rows[0]).sort()).toEqual(['business_date', 'club_id', 'created_at', 'page', 'part']);
    expect(await code(claim(club, '/salaries/employees/Alisher'))).toBe('23514');
  });

  it('is out of a browser’s reach', async () => {
    await claim();
    for (const role of ['anon', 'authenticated'] as const) {
      for (const sql of [
        'select * from page_failure_notices', 'delete from page_failure_notices', 'update page_failure_notices set page = page',
        `insert into page_failure_notices (club_id, page, part, business_date) values ('${club}', '/debts', false, '${DAY}')`,
        `select page_failure_telegram_ids('${club}')`, `select claim_page_failure_notice('${club}', '/debts', false, '${DAY}')`, `select release_page_failure_notice('${club}', '/debts', false, '${DAY}')`,
      ]) expect(await code(as(role, owner, () => db.query(sql))), `${role}: ${sql}`).toBe('42501');
    }
    const { rows: [{ rls }] } = await db.query<{ rls: boolean }>(`select relrowsecurity as rls from pg_class where oid = 'public.page_failure_notices'::regclass`);
    expect(rls).toBe(true);
    expect((await db.query('select page from page_failure_notices')).rows).toEqual([{ page: '/closing-stock' }]);
  });
});
