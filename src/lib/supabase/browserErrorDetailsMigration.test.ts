import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildClientErrorRecord, type ClientErrorReason, type ClientErrorRecord, type ClientErrorSection } from '@/lib/clientErrors';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/** Migration 271 on the schema before it: the section, the reason and the outside code of a browser error. */

const user = '00000000-0000-0000-0000-000000000001';
const HASH = '0123456789abcdef';
const EXTENSION = 'bmnlcjabgnpnenekpadlanbbkooimhnj';
type Sent = { [Key in keyof ClientErrorRecord]: unknown };
const good: Sent = {
  source: 'page', page: '/closing-stock', name: 'RangeError', digest: null, chunk: null, frames: [`page-${HASH}.js:1:3345`], browser: 'Edge 143, Windows',
  section: 'cards', reason: 'stack_overflow', outside: [`extension ${EXTENSION} wrap()`, 'other_site cdn.example.com', 'inline run()', 'native map()', 'native'],
};
// Every value the app can send: a new one without its place in the migration does not compile or fails below.
const SECTIONS: Record<ClientErrorSection, true> = { figures: true, glance: true, cards: true, table: true, ingredients: true, bulk_update: true, product: true, write_off: true, write_off_details: true, confirm: true };
const REASONS: Record<ClientErrorReason, true> = { stack_overflow: true, invalid_date: true, invalid_time_zone: true, invalid_locale: true, invalid_array_length: true, invalid_string_length: true, invalid_digits: true, out_of_memory: true, dom_node_missing: true };

let db: PGlite;

async function as<T>(role: 'anon' | 'authenticated', sub: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${sub}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const send = (fields: Partial<Sent> = {}) => {
  const record = { ...good, ...fields };
  return db.query('select record_browser_error($1,$2,$3,$4,$5,$6::text[],$7,$8,$9,$10::text[])', [record.source, record.page, record.name, record.digest, record.chunk, record.frames, record.browser, record.section, record.reason, record.outside]);
};
const record = (fields: Partial<Sent> = {}) => as('authenticated', user, () => send(fields));
const recordOld = () => as('authenticated', user, () => db.query(`select record_client_error('page','/old','Error',null,null,'{}','Other, Other')`));
const code = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string }) => error.code);
const rows = async () => (await db.query<Record<string, unknown>>('select source, page, name, digest, chunk, frames, browser, section, reason, outside from client_errors order by created_at')).rows;
const fill = (count: number, age: string) => db.query(
  `insert into client_errors (created_at, source, page, name, browser) select now() - $2::interval, 'page', '/old', 'Error', 'Other, Other' from generate_series(1, $1)`, [count, age],
);

beforeAll(async () => {
  db = await fullSchemaDatabase((name) => name < '271');
  // Supabase grants every new function to the API roles; the migration has to take that back.
  await db.exec(`
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    insert into auth.users values ('${user}','o@x.test');
  `);
  // Twice: it can run again.
  for (let run = 0; run < 2; run += 1) await db.exec(readMigration('271_browser_error_details.sql'));
}, 120_000);
beforeEach(async () => { await db.exec('truncate client_errors'); });
afterAll(async () => { await db?.close(); });

describe('record_browser_error (271)', () => {
  it('stores what the app builds, and an error with no section, reason or stack', async () => {
    await record();
    const built = buildClientErrorRecord('page', Object.assign(new RangeError('Maximum call stack size exceeded'), {
      stack: `RangeError: Maximum call stack size exceeded\n    at $wrap_1 (chrome-extension://${EXTENSION}/a.js:1:2)\n    at run (https://cdn.example.com/a.js:1:2)\n    at https://x.test/closing-stock:1:2\n    at Array.map (<anonymous>)\n    at f (https://x.test/_next/static/chunks/page-${HASH}.js:1:2)`,
    }), { path: '/closing-stock', host: 'x.test', userAgent: 'Edg/143.0 Windows', section: 'cards' });
    expect(built).toMatchObject({ frames: [`page-${HASH}.js:1:2`], outside: [`extension ${EXTENSION} $wrap_1()`, 'other_site cdn.example.com run()', 'inline', 'native map()'] });
    await record(built);
    const bare = { ...good, section: null, reason: null, frames: [], outside: [] };
    await record(bare);
    expect(await rows()).toEqual([good, built, bare]);
  });

  it('takes every section and reason the app has', async () => {
    for (const section of Object.keys(SECTIONS)) await record({ section });
    for (const reason of Object.keys(REASONS)) await record({ reason });
    expect(await rows()).toHaveLength(Object.keys(SECTIONS).length + Object.keys(REASONS).length);
  });

  it('is open to signed-in users only, and the table stays closed', async () => {
    expect(await code(as('anon', '', send))).toBe('42501');
    expect(await code(as('authenticated', '', send))).toBe('42501');
    expect(await code(as('authenticated', user, () => db.query('select section from client_errors')))).toBe('42501');
    const { rows: [access] } = await db.query<{ execute: string[] }>(`select array_agg(role) as execute from unnest(array['anon','authenticated','service_role']) as role
      where has_function_privilege(role, 'public.record_browser_error(text,text,text,text,text,text[],text,text,text,text[])', 'execute')`);
    expect(access.execute).toEqual(['authenticated']);
    expect(await rows()).toEqual([]);
  });

  it.each<[string, Partial<Sent>]>([
    ['an unknown source', { source: 'bot' }], ['a query string', { page: '/reports?club=1' }], ['a sentence for a name', { name: 'Alisher owes 1500000' }],
    ['words for a digest', { digest: 'ali@example.com' }], ['a foreign file', { chunk: 'https://x.test/a.js' }], ['text among the lines', { frames: ['Alisher 1500000'] }],
    ['no list of lines', { frames: null }], ['another browser string', { browser: 'Mozilla/5.0 (Windows NT 10.0)' }],
    ['an unknown section', { section: 'Alisher' }], ['a message for a reason', { reason: 'Maximum call stack size exceeded' }],
    ['no list of places', { outside: null }], ['an empty place', { outside: [null] }], ['too many places', { outside: Array(11).fill('native') }],
    ['an unknown kind', { outside: ['alisher'] }], ['an address', { outside: ['other_site https://x.test/a.js'] }], ['a path', { outside: ['other_site x.test/alisher'] }],
    ['a query in a place', { outside: ['other_site x.test?token=1'] }], ['an extension that is not an id', { outside: ['extension alisher'] }],
    ['a host for the page\'s own script', { outside: ['inline x.test'] }], ['a name that is not an identifier', { outside: ['native Alisher 1500000()'] }],
    ['a long name', { outside: [`native ${'a'.repeat(41)}()`] }], ['a second line', { outside: ['native\nAlisher'] }],
  ])('refuses %s', async (_name, fields) => {
    expect(await code(record(fields))).toBe('22023');
    expect(await rows()).toEqual([]);
  });

  it('shares the 200 a day with record_client_error, which still works, and deletes rows older than 90 days', async () => {
    await fill(3, '91 days');
    await fill(198, '1 hour');
    await recordOld();
    await record();
    await record();
    await recordOld();
    const all = await rows();
    expect(all).toHaveLength(200);
    expect(all.slice(-2)).toEqual([expect.objectContaining({ page: '/old', section: null, reason: null, outside: null }), good]);
  });
});
