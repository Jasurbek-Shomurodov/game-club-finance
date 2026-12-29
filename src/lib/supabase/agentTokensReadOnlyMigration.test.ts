import type { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, migrationNames, readMigration, snapshotDatabase, supabaseStandIns } from './__tests__/snapshotDatabase';

/**
 * 253: an outside agent's token (a `client_id` claim) only reads, and only
 * through the MCP server; everyone else's requests are as before. The
 * pre-request function runs before every request of the live app, so its
 * grants and what it does for anon, app sessions and the service role are the
 * first thing checked here.
 */

const MIGRATION = '253_agent_tokens_read_only.sql';
const club = '10000000-0000-0000-0000-000000000253';
const owner = '00000000-0000-0000-0000-000000000253';
const SECRET = 'the-mcp-servers-secret';
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

type Role = 'anon' | 'authenticated' | 'service_role';
const APP = { role: 'authenticated', sub: owner };
const AGENT = { ...APP, client_id: 'claude' };
const THROUGH_MCP = { 'x-agent-gateway': SECRET };

/** One request as PostgREST runs it: its own transaction, the role, claims and headers, the pre-request function, then the statement. */
function request<T>(db: PGlite, statement: string, { role = 'authenticated', claims = APP, headers = {}, params = [] }: {
  role?: Role; claims?: Record<string, unknown> | null; headers?: Record<string, string> | null; params?: unknown[];
} = {}): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.headers', $3, true)", [
      claims ? JSON.stringify(claims) : '', String(claims?.sub ?? ''), headers ? JSON.stringify(headers) : '',
    ]);
    await tx.exec(`set local role ${role}`);
    await tx.query('select public.restrict_agent_tokens()');
    return (await tx.query<T>(statement, params)).rows;
  });
}

const preRequestSetting = async (db: PGlite) => (await db.query<{ setting: string }>(
  "select unnest(setconfig) as setting from pg_db_role_setting where setrole = 'authenticator'::regrole",
)).rows.map((row) => row.setting);

let db: PGlite;

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    alter role service_role bypassrls;
    insert into auth.users (id) values ('${owner}');
    insert into public.clubs (id, name) values ('${club}', 'Agents');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}', '${owner}', 'owner');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, created_by) values ('${club}', '2026-12-20', 1000, 0, 0, '${owner}');
    grant select, insert, update, delete on public.new_debts, public.clubs, public.daily_cash_entries to authenticated, service_role;
  `);
  await request(db, 'select public.register_agent_gateway($1)', { role: 'service_role', claims: { role: 'service_role' }, params: [hash(SECRET)] });
}, 120_000);
afterAll(() => db.close());

describe('the pre-request function for the app itself (253)', () => {
  it('is what PostgREST runs, and every role a request can have may execute it', async () => {
    expect(await preRequestSetting(db)).toEqual(['pgrst.db_pre_request=public.restrict_agent_tokens']);
    const { rows } = await db.query(`select r.role, has_function_privilege(r.role, 'public.restrict_agent_tokens()', 'execute') as guard,
      has_function_privilege(r.role, 'public.agent_gateway_accepts(text)', 'execute') as accepts, has_schema_privilege(r.role, 'public', 'usage') as usage
      from (values ('anon'), ('authenticated'), ('service_role')) as r(role)`);
    expect(rows).toEqual(['anon', 'authenticated', 'service_role'].map((role) => ({ role, guard: true, accepts: true, usage: true })));
  });

  it('lets anon, app sessions and the service role through, with or without claims, headers and an empty client_id', async () => {
    const writable = "select current_setting('transaction_read_only') as read_only";
    const callers: Parameters<typeof request>[2][] = [
      { role: 'anon', claims: { role: 'anon' } },
      { role: 'anon', claims: null, headers: null },
      { role: 'authenticated', claims: APP },
      { role: 'authenticated', claims: APP, headers: null },
      { role: 'authenticated', claims: { ...APP, client_id: '' } },
      { role: 'authenticated', claims: { ...APP, client_id: null } },
      { role: 'service_role', claims: { role: 'service_role' } },
      { role: 'service_role', claims: null, headers: null },
    ];
    for (const caller of callers) expect(await request(db, writable, caller), JSON.stringify(caller)).toEqual([{ read_only: 'off' }]);
  });

  it('leaves an app session reading and writing, through tables and security definer RPCs', async () => {
    expect(await request(db, 'select cash_income::int as cash from public.daily_cash_entries where club_id = $1', { params: [club] })).toEqual([{ cash: 1000 }]);
    await request(db, `insert into public.new_debts (club_id, person_name, amount, remaining_amount, date, category, status, comment, created_by)
      values ($1, 'Guest', 10, 10, '2026-12-20', 'other', 'unpaid', 'Took two drinks today', $2)`, { params: [club, owner] });
    expect(await request(db, `select public.collect_money($1, gen_random_uuid(), '2026-12-20', '{"cash":100}'::jsonb, null) as saved`, { params: [club] })).toEqual([{ saved: true }]);
    await request(db, `update public.clubs set address = 'Street 1' where id = $1`, { role: 'service_role', claims: { role: 'service_role' }, params: [club] });
    expect((await db.query('select address from public.clubs where id = $1', [club])).rows).toEqual([{ address: 'Street 1' }]);
  });
});

describe("an agent's token (253)", () => {
  const throughMcp = { claims: AGENT, headers: THROUGH_MCP };

  it('reads what the member may read, and is told it is read-only; an app session is not', async () => {
    expect(await request(db, 'select cash_income::int as cash from public.daily_cash_entries where club_id = $1', { ...throughMcp, params: [club] })).toEqual([{ cash: 1000 }]);
    expect(await request(db, 'select public.agent_token_is_read_only() as ok', throughMcp)).toEqual([{ ok: true }]);
    expect(await request(db, 'select public.agent_token_is_read_only() as ok')).toEqual([{ ok: false }]);
  });

  it('cannot insert, update, delete, run a writing security definer RPC or turn writing back on', async () => {
    const count = async () => (await db.query('select (select count(*) from public.new_debts)::int as debts, (select count(*) from public.money_collections)::int as collections')).rows;
    const before = await count();
    const writes: [string, unknown[]][] = [
      [`insert into public.new_debts (club_id, person_name, amount, remaining_amount, date, category, status, comment) values ($1, 'x', 1, 1, '2026-12-20', 'other', 'unpaid', 'Took two drinks today')`, [club]],
      ["update public.clubs set address = 'taken' where id = $1", [club]],
      ['delete from public.daily_cash_entries where club_id = $1', [club]],
      [`select public.collect_money($1, gen_random_uuid(), '2026-12-20', '{"cash":100}'::jsonb, null)`, [club]],
      ["select public.create_club_with_owner('Mine', null)", []],
    ];
    for (const [statement, params] of writes) await expect(request(db, statement, { ...throughMcp, params }), statement).rejects.toThrow(/read-only transaction/);
    await expect(request(db, "select set_config('transaction_read_only', 'off', true)", throughMcp)).rejects.toThrow(/read-write mode/);
    expect(await count()).toEqual(before);
  });

  it('is refused with 42501 unless the MCP server sends it', async () => {
    for (const headers of [null, {}, { 'x-agent-gateway': '' }, { 'x-agent-gateway': 'guess' }, { 'x-agent-gateway': hash(SECRET) }] as (Record<string, string> | null)[]) {
      await expect(request(db, 'select 1', { claims: AGENT, headers }), JSON.stringify(headers))
        .rejects.toMatchObject({ code: '42501', message: 'Agents may only connect through the MCP server' });
    }
  });

  it('cannot register a secret or read the stored hash, and neither can an app session', async () => {
    for (const caller of [throughMcp, {}, { role: 'anon' as const, claims: { role: 'anon' } }]) {
      await expect(request(db, 'select public.register_agent_gateway($1)', { ...caller, params: [hash('mine')] })).rejects.toMatchObject({ code: '42501' });
      await expect(request(db, 'select * from public.agent_gateway', caller)).rejects.toMatchObject({ code: '42501' });
    }
    await expect(request(db, 'select * from public.agent_gateway', { role: 'service_role', claims: { role: 'service_role' } })).rejects.toMatchObject({ code: '42501' });
  });

  it('is refused by everything before a secret is registered', async () => {
    const fresh = await fullSchemaDatabase();
    try {
      await expect(request(fresh, 'select 1', { claims: AGENT, headers: { 'x-agent-gateway': '' } })).rejects.toMatchObject({ code: '42501' });
      expect(await request(fresh, 'select 1 as one')).toEqual([{ one: 1 }]);
    } finally {
      await fresh.close();
    }
  });

  it('keeps one secret: registering again replaces it, the same one changes nothing', async () => {
    const register = (secret: string) => request(db, 'select public.register_agent_gateway($1)', { role: 'service_role', claims: { role: 'service_role' }, params: [hash(secret)] });
    const stored = async () => (await db.query<{ secret_hash: string; updated_at: Date }>('select secret_hash, updated_at from public.agent_gateway')).rows;
    const [first] = await stored();
    await register(SECRET);
    expect(await stored()).toEqual([first]);
    await register('next');
    expect((await stored()).map((row) => row.secret_hash)).toEqual([hash('next')]);
    await expect(request(db, 'select 1', throughMcp)).rejects.toMatchObject({ code: '42501' });
    await register(SECRET);
    await request(db, 'select 1', throughMcp);
  });
});

describe('the migration itself (253)', () => {
  /** Storage as Supabase has it, with policies that let any signed-in user do everything. */
  const storage = `
    create schema storage; grant usage on schema storage to anon, authenticated, service_role;
    create table storage.objects (id int, name text);
    alter table storage.objects enable row level security;
    grant select, insert, update, delete on storage.objects to authenticated;
    create policy everyone on storage.objects for all to authenticated using (true) with check (true);`;

  it('refuses every storage write with an agent token, whatever its headers, and no app upload', async () => {
    const store = await snapshotDatabase([supabaseStandIns, storage, readMigration(MIGRATION)]);
    // Storage sets the role and the claims like PostgREST, but never runs its pre-request function.
    const upload = (claims: Record<string, unknown>, statement: string) => store.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims', $1, true), set_config('request.headers', $2, true)", [JSON.stringify(claims), JSON.stringify(THROUGH_MCP)]);
      await tx.exec('set local role authenticated');
      return (await tx.query(statement)).rows.length;
    });
    try {
      await upload(APP, "insert into storage.objects values (1, 'logo')");
      expect(await upload(APP, "update storage.objects set name = 'new logo' returning id")).toBe(1);
      await expect(upload(AGENT, "insert into storage.objects values (2, 'agent')")).rejects.toThrow(/row-level security/);
      expect(await upload(AGENT, "update storage.objects set name = 'agent' returning id")).toBe(0);
      expect(await upload(AGENT, 'delete from storage.objects returning id')).toBe(0);
      expect((await store.query('select id, name from storage.objects')).rows).toEqual([{ id: 1, name: 'new logo' }]);
      expect(await upload(APP, 'delete from storage.objects returning id')).toBe(1);
    } finally {
      await store.close();
    }
  });

  it('runs again without a change, and never replaces another pre-request function', async () => {
    const again = await snapshotDatabase([supabaseStandIns, storage, readMigration(MIGRATION)]);
    try {
      await again.exec(readMigration(MIGRATION));
      expect(await preRequestSetting(again)).toEqual(['pgrst.db_pre_request=public.restrict_agent_tokens']);
      await again.exec("alter role authenticator set pgrst.db_pre_request = 'public.other'");
      await expect(again.exec(readMigration(MIGRATION))).rejects.toThrow(/combine it with 253/);
      expect(await preRequestSetting(again)).toEqual(['pgrst.db_pre_request=public.other']);
      // The rollback in the file's header.
      await again.exec("alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';");
      expect(await preRequestSetting(again)).toEqual([]);
    } finally {
      await again.close();
    }
  });

  it('is the only migration that sets a pre-request function', () => {
    expect(migrationNames().filter((name) => /set\s+pgrst\.db_pre_request/i.test(readMigration(name)))).toEqual([MIGRATION]);
  });
});
