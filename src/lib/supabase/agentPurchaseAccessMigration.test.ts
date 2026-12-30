import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authTables } from './__tests__/authTables';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * 259: an outside agent records bar purchases only while its person has it
 * turned on for that app, and only as long as the connection it was turned on
 * for lasts.
 */

const MIGRATION = '259_agent_purchase_access.sql';
const CLUB = '10000000-0000-0000-0000-0000000000a1';
const COLA = '40000000-0000-0000-0000-000000000001';
const OWNER = '00000000-0000-0000-0000-000000000001';
const MEMBER = '00000000-0000-0000-0000-000000000002';
const CLAUDE = 'c0000000-0000-0000-0000-000000000001';
const CHATGPT = 'c0000000-0000-0000-0000-000000000002';
/** Registered, but nobody allowed it. */
const STRANGE = 'c0000000-0000-0000-0000-000000000003';
const OFF = { code: '42501', hint: 'AGENT_PURCHASES_OFF' };

let db: PGlite;

interface Caller { user?: string; client?: string; path?: string; role?: string; guard?: boolean }

/** One request as PostgREST runs it, the pre-request function included unless `guard` is false. */
function request<T>(statement: string, params: unknown[] = [], { user = OWNER, client, path = '/rpc/anything', role = 'authenticated', guard = true }: Caller = {}): Promise<T[]> {
  return db.transaction(async (tx) => {
    const settings = {
      'request.jwt.claims': JSON.stringify({ role, sub: user, ...(client ? { client_id: client } : {}) }), 'request.jwt.claim.sub': user,
      'request.headers': JSON.stringify({ 'x-agent-gateway': 'secret' }), 'request.method': 'POST', 'request.path': path,
    };
    for (const [name, value] of Object.entries(settings)) await tx.query('select set_config($1, $2, true)', [name, value]);
    await tx.exec(`set local role ${role}`);
    if (guard) await tx.query('select public.restrict_agent_tokens()');
    return (await tx.query<T>(statement, params)).rows;
  });
}

const turn = (client: string, allowed: boolean | null, caller: Caller = {}) => request('select public.set_agent_purchase_access($1, $2)', [client, allowed], caller);
const may = async (client?: string, user = OWNER) => (await request<{ ok: boolean }>('select public.agent_may_record_purchases() as ok', [], { user, client }))[0].ok;
const record = (client?: string, user = OWNER) => request<{ ids: string[] }>(
  `select public.record_stock_purchases(gen_random_uuid(), $1, public.club_business_date($1), $2::jsonb, 'cash', null, false) as ids`,
  [CLUB, JSON.stringify([{ product_id: COLA, quantity: 1, cost_price: 1000 }])], { user, client, path: '/rpc/record_stock_purchases' },
);
const purchases = async () => (await db.query<{ n: number }>('select count(*)::int as n from public.stock_purchases')).rows[0].n;
const rows = async () => (await db.query<{ user_id: string; client_id: string }>('select user_id, client_id from public.agent_purchase_access order by 1, 2')).rows;

beforeEach(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`${authTables}
    insert into auth.users (id) values ('${OWNER}'), ('${MEMBER}');
    insert into public.clubs (id, name) values ('${CLUB}', 'A');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values ('${CLUB}', '${OWNER}', 'owner', null), ('${CLUB}', '${MEMBER}', 'admin', array['assistant', 'stock_purchase']);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${COLA}', '${CLUB}', 'Cola', 10000, 1000, 0);
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ('${CLUB}', public.club_business_date('${CLUB}') - 1, '${COLA}', 100000, 0, 0, 100000, 1, 0, 100000, 0, 100000);
    insert into auth.oauth_consents (user_id, client_id, granted_at)
      select u::uuid, c::uuid, now() - interval '1 day' from unnest(array['${OWNER}', '${MEMBER}']) u, unnest(array['${CLAUDE}', '${CHATGPT}']) c;
    grant select, insert, update, delete on public.club_memberships, public.stock_purchases, public.products, public.new_debts to authenticated;
    select public.register_agent_gateway(encode(sha256('secret'), 'hex'));`);
}, 120_000);
afterEach(() => db.close());

describe('recording is off until the person turns it on (259)', () => {
  it('refuses every connected app at first, with its own hint, and saves nothing', async () => {
    for (const user of [OWNER, MEMBER]) {
      expect(await may(CLAUDE, user)).toBe(false);
      await expect(record(CLAUDE, user)).rejects.toMatchObject(OFF);
    }
    expect(await purchases()).toBe(0);
  });

  it('is on for the one app and the one person who turned it on, and off again at once', async () => {
    await turn(CLAUDE, true);
    expect((await record(CLAUDE))[0].ids).toHaveLength(1);
    expect(await purchases()).toBe(1);
    await expect(record(CHATGPT)).rejects.toMatchObject(OFF);
    await expect(record(CLAUDE, MEMBER)).rejects.toMatchObject(OFF);
    await turn(CHATGPT, false);
    expect(await may(CLAUDE)).toBe(true);
    await turn(CLAUDE, false);
    await expect(record(CLAUDE)).rejects.toMatchObject(OFF);
    expect(await rows()).toEqual([]);
  });

  it('gives nothing the person does not have', async () => {
    await turn(CLAUDE, true, { user: MEMBER });
    expect((await record(CLAUDE, MEMBER))[0].ids).toHaveLength(1);
    await db.query("update public.club_memberships set feature_access = array['assistant'] where user_id = $1", [MEMBER]);
    const refused = await record(CLAUDE, MEMBER).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: '42501', message: expect.stringMatching(/Not authorized to record purchases/) });
  });

  it('does not concern the app itself', async () => {
    expect(await may()).toBe(true);
    expect((await record())[0].ids).toHaveLength(1);
    expect((await record(undefined, MEMBER))[0].ids).toHaveLength(1);
  });
});

describe('who can turn it on (259)', () => {
  it('never an agent, with or without the read-only guard', async () => {
    for (const allowed of [true, false]) {
      await expect(turn(CLAUDE, allowed, { client: CLAUDE })).rejects.toMatchObject({ code: '42501' });
      await expect(turn(CLAUDE, allowed, { client: CLAUDE, guard: false })).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/Only the signed-in person/) });
    }
    // Nor on the one path an agent may write through.
    await expect(turn(CLAUDE, true, { client: CLAUDE, path: '/rpc/record_stock_purchases' })).rejects.toMatchObject({ code: '42501' });
    expect(await rows()).toEqual([]);
  });

  it('nobody without a user id or a role signed in, and not without an app or a choice', async () => {
    await expect(turn(CLAUDE, true, { user: '' })).rejects.toMatchObject({ code: '42501' });
    for (const role of ['anon', 'service_role']) await expect(turn(CLAUDE, true, { role })).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/permission denied/) });
    await expect(turn('', true)).rejects.toMatchObject({ code: '22023' });
    await expect(turn(CLAUDE, null)).rejects.toMatchObject({ code: '22023' });
  });

  it('only for an app the person has connected now', async () => {
    await expect(turn(STRANGE, true)).rejects.toMatchObject({ code: '22023', message: 'This app is not connected.' });
    await db.query('update auth.oauth_consents set revoked_at = now() where user_id = $1 and client_id = $2', [OWNER, CLAUDE]);
    await expect(turn(CLAUDE, true)).rejects.toMatchObject({ code: '22023' });
    await turn(CLAUDE, true, { user: MEMBER });
    expect(await rows()).toEqual([{ user_id: MEMBER, client_id: CLAUDE }]);
  });

  it('through the function only: the table is read by its own person and written by nobody', async () => {
    await turn(CLAUDE, true);
    await turn(CLAUDE, true, { user: MEMBER });
    expect(await request('select user_id, client_id from public.agent_purchase_access')).toEqual([{ user_id: OWNER, client_id: CLAUDE }]);
    for (const role of ['authenticated', 'anon', 'service_role']) {
      for (const statement of [
        `insert into public.agent_purchase_access (user_id, client_id) values ('${OWNER}', '${CHATGPT}')`,
        "update public.agent_purchase_access set allowed_at = now() + interval '1 year'",
        'delete from public.agent_purchase_access',
      ]) await expect(request(statement, [], { role })).rejects.toMatchObject({ code: '42501' });
    }
    await expect(request('select 1 from public.agent_purchase_access', [], { role: 'anon' })).rejects.toMatchObject({ code: '42501' });
    expect(await rows()).toHaveLength(2);
    const { rows: grants } = await db.query(`select f.name, array(select r.role from (values ('anon'), ('authenticated'), ('service_role')) as r(role) where has_function_privilege(r.role, f.name, 'execute')) as roles
      from (values ('public.set_agent_purchase_access(text,boolean)'), ('public.agent_may_record_purchases()'), ('public.end_agent_access(uuid)'), ('public.end_agent_access_with_membership()'), ('public.disconnect_my_agents()'),
        ('public.record_stock_purchases(uuid,uuid,date,jsonb,text,text,boolean)')) as f(name)`);
    expect(grants).toEqual([
      { name: 'public.set_agent_purchase_access(text,boolean)', roles: ['authenticated'] },
      { name: 'public.agent_may_record_purchases()', roles: ['authenticated'] },
      { name: 'public.end_agent_access(uuid)', roles: [] },
      { name: 'public.end_agent_access_with_membership()', roles: [] },
      { name: 'public.disconnect_my_agents()', roles: ['authenticated'] },
      { name: 'public.record_stock_purchases(uuid,uuid,date,jsonb,text,text,boolean)', roles: ['authenticated'] },
    ]);
  });
});

describe('it ends with the connection (259)', () => {
  beforeEach(async () => {
    for (const user of [OWNER, MEMBER]) for (const client of [CLAUDE, CHATGPT]) await turn(client, true, { user });
    expect(await rows()).toHaveLength(4);
  });
  const others = [{ user_id: OWNER, client_id: CLAUDE }, { user_id: OWNER, client_id: CHATGPT }];

  it('is off after a withdrawn consent, and stays off when the app is connected again, until it is turned on again', async () => {
    await db.query('update auth.oauth_consents set revoked_at = now() where user_id = $1 and client_id = $2', [OWNER, CLAUDE]);
    expect(await may(CLAUDE)).toBe(false);
    await expect(record(CLAUDE)).rejects.toMatchObject(OFF);
    await db.query("update auth.oauth_consents set revoked_at = null, granted_at = clock_timestamp() where user_id = $1 and client_id = $2", [OWNER, CLAUDE]);
    expect(await may(CLAUDE)).toBe(false);
    await expect(record(CLAUDE)).rejects.toMatchObject(OFF);
    expect(await may(CHATGPT)).toBe(true);
    await turn(CLAUDE, true);
    expect(await may(CLAUDE)).toBe(true);
  });

  it("is on when Auth's clock is a moment ahead", async () => {
    await db.query("update auth.oauth_consents set granted_at = now() + interval '1 minute' where user_id = $1 and client_id = $2", [OWNER, CLAUDE]);
    expect(await may(CLAUDE)).toBe(false);
    await turn(CLAUDE, true);
    expect(await may(CLAUDE)).toBe(true);
  });

  it('ends for all the apps of a person who signs out, and for nobody else', async () => {
    await request('select public.disconnect_my_agents()', [], { user: MEMBER });
    expect(await rows()).toEqual(others);
    expect(await may(CLAUDE, MEMBER)).toBe(false);
  });

  it('ends for who signs out also when Supabase Auth fails, whose own rows then stay as they were', async () => {
    await db.exec(`create function auth.broken() returns trigger language plpgsql as $$ begin raise exception 'auth is broken'; end $$;
      create trigger broken before update on auth.oauth_consents for each row execute function auth.broken();`);
    await request('select public.disconnect_my_agents()', [], { user: MEMBER });
    expect(await rows()).toEqual(others);
    expect(await may(CLAUDE, MEMBER)).toBe(false);
    expect((await db.query('select 1 from auth.oauth_consents where user_id = $1 and revoked_at is null', [MEMBER])).rows).toHaveLength(2);
  });

  it('cannot be ended by an agent for its person, whatever fails', async () => {
    await expect(request('select public.disconnect_my_agents()', [], { user: MEMBER, client: CLAUDE })).rejects.toThrow(/read-only transaction/);
    expect(await rows()).toHaveLength(4);
  });

  it('ends with the last club that gave the assistant', async () => {
    await request('delete from public.club_memberships where user_id = $1', [MEMBER]);
    expect(await rows()).toEqual(others);
  });

  it('ends then also when Supabase Auth fails, and the member is removed all the same', async () => {
    await db.exec(`create function auth.broken() returns trigger language plpgsql as $$ begin raise exception 'auth is broken'; end $$;
      create trigger broken before update on auth.oauth_consents for each row execute function auth.broken();`);
    await request('delete from public.club_memberships where user_id = $1', [MEMBER]);
    expect((await db.query('select 1 from public.club_memberships where user_id = $1', [MEMBER])).rows).toEqual([]);
    expect(await rows()).toEqual(others);
    expect((await db.query('select 1 from auth.oauth_consents where user_id = $1 and revoked_at is null', [MEMBER])).rows).toHaveLength(2);
  });

  it('never keeps a member in, whatever fails', async () => {
    await db.exec(`create function public.broken() returns trigger language plpgsql as $$ begin raise exception 'broken'; end $$;
      create trigger broken before delete on public.agent_purchase_access for each row execute function public.broken();`);
    await request('delete from public.club_memberships where user_id = $1', [MEMBER]);
    expect((await db.query('select 1 from public.club_memberships where user_id = $1', [MEMBER])).rows).toEqual([]);
  });

  it('lets the account itself be deleted', async () => {
    await db.query('delete from auth.users where id = $1', [MEMBER]);
    expect(await rows()).toEqual(others);
  });

  it('says no when it cannot tell', async () => {
    await db.exec('alter table auth.oauth_consents rename column granted_at to given_at');
    expect(await may(CLAUDE)).toBe(false);
    await expect(record(CLAUDE)).rejects.toMatchObject(OFF);
    expect(await may()).toBe(true);
  });

  it("goes by the switch alone in a database without Supabase Auth's tables", async () => {
    await db.exec('drop table auth.refresh_tokens, auth.sessions, auth.oauth_consents, auth.oauth_authorizations');
    expect(await may(CLAUDE)).toBe(true);
    await turn(CLAUDE, false);
    expect(await may(CLAUDE)).toBe(false);
    await turn(CLAUDE, true);
    expect(await may(CLAUDE)).toBe(true);
    await request('select public.disconnect_my_agents()');
    expect(await may(CLAUDE)).toBe(false);
  });

  it('runs again without turning anything on or off', async () => {
    await turn(CHATGPT, false);
    await db.exec(readMigration(MIGRATION));
    expect(await rows()).toHaveLength(3);
    expect([await may(CLAUDE), await may(CHATGPT)]).toEqual([true, false]);
  });

  it('is off for everyone at once with the runbook\'s SQL, and as it was after the migration runs again', async () => {
    await db.exec(`create or replace function public.agent_may_record_purchases() returns boolean
      language sql stable security definer set search_path = '' as $$ select not public.is_agent_token() $$;`);
    await expect(record(CLAUDE)).rejects.toMatchObject(OFF);
    expect((await record())[0].ids).toHaveLength(1);
    await db.exec(readMigration(MIGRATION));
    expect(await may(CLAUDE)).toBe(true);
  });
});
