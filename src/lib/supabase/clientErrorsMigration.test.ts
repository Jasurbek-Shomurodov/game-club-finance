import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildClientErrorRecord } from '@/lib/clientErrors';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/** Migration 270 on the schema before it: errors of the admin app's browsers, written only by record_client_error. */

const user = '00000000-0000-0000-0000-000000000001';
const HASH = '0123456789abcdef';
const good = {
  source: 'chart' as string | null, page: '/closing-stock' as string | null, name: 'ChunkLoadError' as string | null, digest: null as string | null,
  chunk: `2925.${HASH}.js` as string | null, frames: [`webpack-${HASH}.js:1:3345`] as (string | null)[] | null, browser: 'Chrome 143, Windows' as string | null,
};

let db: PGlite;

async function as<T>(role: 'anon' | 'authenticated', sub: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${sub}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const send = (fields: Partial<typeof good> = {}) => {
  const record = { ...good, ...fields };
  return db.query('select record_client_error($1,$2,$3,$4,$5,$6::text[],$7)', [record.source, record.page, record.name, record.digest, record.chunk, record.frames, record.browser]);
};
const record = (fields: Partial<typeof good> = {}) => as('authenticated', user, () => send(fields));
const code = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string }) => error.code);
const rows = async () => (await db.query<Record<string, unknown>>('select source, page, name, digest, chunk, frames, browser from client_errors order by created_at')).rows;
const fill = (count: number, age: string) => db.query(
  `insert into client_errors (created_at, source, page, name, browser) select now() - $2::interval, 'page', '/old', 'Error', 'Other, Other' from generate_series(1, $1)`, [count, age],
);

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < '270');
  // Supabase grants every new table and function to the API roles; the migration has to take that back.
  await db.exec(`
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    insert into auth.users values ('${user}','o@x.test');
  `);
  // Twice: it can run again.
  for (let run = 0; run < 2; run += 1) await db.exec(readMigration('270_client_errors.sql'));
}, 120_000);
beforeEach(async () => { await db.exec('truncate client_errors'); });
afterAll(async () => { await db?.close(); });

describe('record_client_error (270)', () => {
  it('stores what the app builds', async () => {
    await record();
    const { source, page, name, digest, chunk, frames, browser } = buildClientErrorRecord('page', Object.assign(new TypeError('Alisher 1500000'), {
      digest: '2338472991', stack: `f@https://x.test/_next/static/chunks/page-${HASH}.js:1:2\ng@https://x.test/_next/static/chunks/4bd1b696-${HASH}.js:3:4`,
    }), { path: '/salaries/employees/5f0c7a52-1c1e-4d5e-9b0a-0a1b2c3d4e5f', host: 'x.test', userAgent: 'SamsungBrowser/29.0 Android' });
    const built = { source, page, name, digest, chunk, frames, browser };
    await record(built);
    await record({ source: 'page', page: '/', chunk: null, frames: [], browser: 'Other, Other' });
    expect(await rows()).toEqual([good, built, { ...good, source: 'page', page: '/', chunk: null, frames: [], browser: 'Other, Other' }]);
    expect(built).toMatchObject({ page: '/salaries/employees/:id', digest: '2338472991', browser: 'Samsung Internet 29, Android' });
    expect(built.frames).toHaveLength(2);
  });

  it('is refused to visitors and to a request without a user', async () => {
    expect(await code(as('anon', '', send))).toBe('42501');
    expect(await code(as('authenticated', '', send))).toBe('42501');
    expect(await rows()).toEqual([]);
  });

  it('is the only way in: no role of the API reads or writes the table', async () => {
    await record();
    for (const role of ['anon', 'authenticated'] as const) {
      for (const sql of ['select * from client_errors', `insert into client_errors (source, page, name, browser) values ('page','/','Error','Other, Other')`, `update client_errors set name = 'x'`, 'delete from client_errors']) {
        expect(await code(as(role, user, () => db.query(sql))), `${role}: ${sql}`).toBe('42501');
      }
    }
    const { rows: [table] } = await db.query<{ rls: boolean; policies: number; execute: string[] }>(`select
      (select relrowsecurity from pg_class where oid = 'public.client_errors'::regclass) as rls,
      (select count(*)::int from pg_policies where tablename = 'client_errors') as policies,
      (select array_agg(role) from unnest(array['anon','authenticated','service_role']) as role
        where has_function_privilege(role, 'public.record_client_error(text,text,text,text,text,text[],text)', 'execute')) as execute`);
    expect(table).toEqual({ rls: true, policies: 0, execute: ['authenticated'] });
    expect(await rows()).toHaveLength(1);
  });

  it.each<[string, Partial<typeof good>]>([
    ['an unknown source', { source: 'bot' }], ['no source', { source: null }],
    ['a query string', { page: '/reports?club=1' }], ['an id in the path', { page: '/salaries/employees/5f0c7a52-1c1e-4d5e-9b0a-0a1b2c3d4e5f' }],
    ['a second line in the path', { page: '/reports\n/debts' }], ['a path too deep', { page: '/a'.repeat(9) }], ['no path', { page: null }],
    ['a sentence for a name', { name: 'Alisher owes 1500000' }], ['a long name', { name: 'E'.repeat(61) }], ['no name', { name: null }],
    ['words for a digest', { digest: 'ali@example.com' }], ['a foreign file', { chunk: 'https://x.test/a.js' }], ['a file without a hash', { chunk: 'alisher.js' }],
    ['a line that is not a place', { frames: [`page-${HASH}.js`] }], ['text among the lines', { frames: [good.frames![0], 'Alisher 1500000'] }],
    ['an empty line', { frames: [null] }], ['too many lines', { frames: Array(11).fill(good.frames![0]) }], ['no list of lines', { frames: null }],
    ['another browser string', { browser: 'Mozilla/5.0 (Windows NT 10.0)' }], ['no browser', { browser: null }],
  ])('refuses %s', async (_name, fields) => {
    expect(await code(record(fields))).toBe('22023');
    expect(await rows()).toEqual([]);
  });

  it('keeps at most 200 in any 24 hours, and drops the rest without an error', async () => {
    await fill(50, '25 hours');
    await fill(199, '23 hours');
    await record();
    await record({ name: 'TypeError' });
    const all = await rows();
    expect(all).toHaveLength(250);
    expect(all.at(-1)).toEqual(good);
  });

  it('deletes rows older than 90 days, also when the day is full', async () => {
    await fill(3, '91 days');
    await fill(2, '89 days');
    await fill(200, '1 hour');
    await record();
    expect(await rows()).toHaveLength(202);
  });
});
