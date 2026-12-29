import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * 254: a person's connected AI apps end when they sign out
 * (`disconnect_my_agents`) and when they lose their last club with the
 * assistant (a trigger on `club_memberships`), never anyone else's and never
 * the app's own sessions.
 */

const MIGRATION = '254_end_agent_access_with_membership.sql';
const A = '10000000-0000-0000-0000-0000000000a1';
const B = '10000000-0000-0000-0000-0000000000b1';
const OWNER = '00000000-0000-0000-0000-000000000001';
const MEMBER = '00000000-0000-0000-0000-000000000002';
const OTHER = '00000000-0000-0000-0000-000000000003';
const CLAUDE = 'c0000000-0000-0000-0000-000000000001';
const CHATGPT = 'c0000000-0000-0000-0000-000000000002';

/** The parts of Supabase Auth's tables 254 touches, with their constraints; as there, no API role may read them. */
const AUTH_TABLES = `
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, oauth_client_id uuid);
  create table auth.refresh_tokens (id bigserial primary key, session_id uuid references auth.sessions(id) on delete cascade);
  create table auth.oauth_consents (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, client_id uuid not null,
    granted_at timestamptz not null default now(), revoked_at timestamptz, check (revoked_at is null or revoked_at >= granted_at), unique (user_id, client_id));
  create table auth.oauth_authorizations (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, client_id uuid not null);
  alter table auth.sessions enable row level security;
  alter table auth.oauth_consents enable row level security;
  alter table auth.oauth_authorizations enable row level security;`;

/** Each person: one session of the app, two connected apps (one consented a moment ahead of the clock) and a request not finished yet. */
const connect = (user: string) => `
  insert into auth.sessions (user_id, oauth_client_id) values ('${user}', null), ('${user}', '${CLAUDE}'), ('${user}', '${CHATGPT}');
  insert into auth.refresh_tokens (session_id) select id from auth.sessions where user_id = '${user}';
  insert into auth.oauth_consents (user_id, client_id, granted_at) values ('${user}', '${CLAUDE}', now() - interval '1 day'), ('${user}', '${CHATGPT}', now() + interval '1 minute');
  insert into auth.oauth_authorizations (user_id, client_id) values ('${user}', '${CLAUDE}');`;

const CONNECTED = { app: 1, agents: 2, tokens: 3, consents: 2, requests: 1 };
const DISCONNECTED = { app: 1, agents: 0, tokens: 1, consents: 0, requests: 0 };

let db: PGlite;

async function connections(user: string) {
  const { rows } = await db.query(`select
    (select count(*) from auth.sessions where user_id = $1 and oauth_client_id is null)::int as app,
    (select count(*) from auth.sessions where user_id = $1 and oauth_client_id is not null)::int as agents,
    (select count(*) from auth.refresh_tokens t join auth.sessions s on s.id = t.session_id where s.user_id = $1)::int as tokens,
    (select count(*) from auth.oauth_consents where user_id = $1 and revoked_at is null)::int as consents,
    (select count(*) from auth.oauth_authorizations where user_id = $1)::int as requests`, [user]);
  return rows[0];
}

/** One request as PostgREST runs it, the pre-request function of 253 included. */
function request<T>(statement: string, { role = 'authenticated', sub = OWNER, client, params = [] }: {
  role?: string; sub?: string; client?: string; params?: unknown[];
} = {}): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.headers', $3, true)", [
      JSON.stringify({ role, sub, ...(client ? { client_id: client } : {}) }), sub, JSON.stringify({ 'x-agent-gateway': 'secret' }),
    ]);
    await tx.exec(`set local role ${role}`);
    await tx.query('select public.restrict_agent_tokens()');
    return (await tx.query<T>(statement, params)).rows;
  });
}

/** `[club, role, feature_access]` for MEMBER. */
async function memberOf(...memberships: [club: string, role: string, access: string[] | null][]) {
  for (const [club, role, access] of memberships) {
    await db.query('insert into public.club_memberships (club_id, user_id, role, feature_access) values ($1, $2, $3::user_role, $4::text[])', [club, MEMBER, role, access]);
  }
}
/** As Team removes a member: the owner's own request, through RLS. */
const remove = (club: string) => request<{ user_id: string }>('delete from public.club_memberships where club_id = $1 and user_id = $2 returning user_id', { params: [club, MEMBER] });
const update = (club: string, set: string) => request(`update public.club_memberships set ${set} where club_id = $1 and user_id = $2 returning user_id`, { params: [club, MEMBER] });

const PEOPLE = `
  insert into auth.users (id) values ('${OWNER}'), ('${MEMBER}'), ('${OTHER}');
  insert into public.clubs (id, name) values ('${A}', 'A'), ('${B}', 'B');
  insert into public.club_memberships (club_id, user_id, role) values ('${A}', '${OWNER}', 'owner'), ('${B}', '${OWNER}', 'owner');
  grant select, insert, update, delete on public.club_memberships to authenticated;`;

beforeEach(async () => {
  db = await fullSchemaDatabase();
  await db.exec(AUTH_TABLES + PEOPLE + [OWNER, MEMBER, OTHER].map(connect).join('')
    + `select public.register_agent_gateway(encode(sha256('secret'), 'hex'));`);
}, 120_000);
afterEach(() => db.close());

describe('losing access (254)', () => {
  it('ends the apps of a person removed from their only club, and nobody else\'s', async () => {
    await memberOf([A, 'viewer', ['reports', 'assistant']]);
    expect(await connections(MEMBER)).toEqual(CONNECTED);
    expect(await remove(A)).toHaveLength(1);
    expect(await connections(MEMBER)).toEqual(DISCONNECTED);
    expect(await connections(OTHER)).toEqual(CONNECTED);
    expect(await connections(OWNER)).toEqual(CONNECTED);
  });

  it('keeps them while another club still gives the assistant, and ends them with the last one', async () => {
    await memberOf([A, 'admin', ['assistant']], [B, 'owner', null]);
    await remove(A);
    expect(await connections(MEMBER)).toEqual(CONNECTED);
    await remove(B);
    expect(await connections(MEMBER)).toEqual(DISCONNECTED);
  });

  it('ends them when the club that is left has no assistant', async () => {
    await memberOf([A, 'admin', ['assistant']], [B, 'admin', null]);
    await remove(A);
    expect(await connections(MEMBER)).toEqual(DISCONNECTED);
  });

  it('ends them when the assistant is taken away, not when another page is', async () => {
    await memberOf([A, 'viewer', ['reports', 'debts', 'assistant']]);
    await update(A, "feature_access = array['reports', 'assistant']");
    expect(await connections(MEMBER)).toEqual(CONNECTED);
    await update(A, "feature_access = array['reports']");
    expect(await connections(MEMBER)).toEqual(DISCONNECTED);
  });

  it('ends them when an owner becomes an admin without the assistant, not when it was given to them', async () => {
    await memberOf([A, 'owner', null], [B, 'owner', ['assistant']]);
    await update(A, "role = 'admin'");
    await update(B, "role = 'admin'");
    expect(await connections(MEMBER)).toEqual(CONNECTED);
    await update(B, 'feature_access = null');
    expect(await connections(MEMBER)).toEqual(DISCONNECTED);
  });

  it('leaves them alone for a membership that never had it, an unrelated update and a deactivated club', async () => {
    await memberOf([A, 'viewer', ['assistant']], [B, 'viewer', ['reports']]);
    await update(B, "role = 'admin'");
    await remove(B);
    await update(A, 'updated_at = now()');
    await update(A, "role = 'admin'");
    await db.query('update public.clubs set is_active = false where id = $1', [A]);
    expect(await connections(MEMBER)).toEqual(CONNECTED);
  });

  it('never keeps a member in when Auth fails, and then changes nothing there', async () => {
    await memberOf([A, 'viewer', ['assistant']]);
    await db.exec(`create function auth.broken() returns trigger language plpgsql as $$ begin raise exception 'auth is broken'; end $$;
      create trigger broken before delete on auth.sessions for each row execute function auth.broken();`);
    expect(await remove(A)).toHaveLength(1);
    expect((await db.query('select 1 from public.club_memberships where user_id = $1', [MEMBER])).rows).toEqual([]);
    expect(await connections(MEMBER)).toEqual(CONNECTED);
  });

  it('lets the account itself be deleted', async () => {
    await memberOf([A, 'viewer', ['assistant']]);
    await db.query('delete from auth.users where id = $1', [MEMBER]);
    expect((await db.query('select 1 from auth.sessions where user_id = $1', [MEMBER])).rows).toEqual([]);
  });
});

describe('disconnect_my_agents (254)', () => {
  it('ends the caller\'s own apps and keeps their app session', async () => {
    await request('select public.disconnect_my_agents()', { sub: MEMBER });
    expect(await connections(MEMBER)).toEqual(DISCONNECTED);
    expect(await connections(OTHER)).toEqual(CONNECTED);
    const { rows } = await db.query('select client_id from auth.oauth_consents where user_id = $1 and revoked_at >= granted_at', [MEMBER]);
    expect(rows).toHaveLength(2);
    // Again, with nothing left to end, and by someone without a user id.
    await request('select public.disconnect_my_agents()', { sub: MEMBER });
    await request('select public.disconnect_my_agents()', { sub: '' });
    expect(await connections(OTHER)).toEqual(CONNECTED);
  });

  it('leaves an earlier disconnect as it was', async () => {
    const revokedAt = async () => (await db.query('select revoked_at from auth.oauth_consents where user_id = $1 and client_id = $2', [MEMBER, CLAUDE])).rows;
    await db.query("update auth.oauth_consents set revoked_at = now() - interval '1 hour' where user_id = $1 and client_id = $2", [MEMBER, CLAUDE]);
    const before = await revokedAt();
    await request('select public.disconnect_my_agents()', { sub: MEMBER });
    expect(await revokedAt()).toEqual(before);
  });

  it('cannot be run with an agent\'s token', async () => {
    await expect(request('select public.disconnect_my_agents()', { sub: MEMBER, client: CLAUDE })).rejects.toThrow(/read-only transaction/);
    expect(await connections(MEMBER)).toEqual(CONNECTED);
  });

  it('is the only one of the three an API role may run, and only signed in', async () => {
    const { rows } = await db.query(`select f.name, array(select r.role from (values ('anon'), ('authenticated'), ('service_role')) as r(role) where has_function_privilege(r.role, f.name, 'execute')) as roles
      from (values ('public.end_agent_access(uuid)'), ('public.disconnect_my_agents()'), ('public.end_agent_access_with_membership()')) as f(name)`);
    expect(rows).toEqual([
      { name: 'public.end_agent_access(uuid)', roles: [] },
      { name: 'public.disconnect_my_agents()', roles: ['authenticated'] },
      { name: 'public.end_agent_access_with_membership()', roles: [] },
    ]);
    await expect(request('select public.end_agent_access($1)', { params: [OTHER] })).rejects.toMatchObject({ code: '42501' });
  });
});

describe('the migration itself (254)', () => {
  it('changes no row when applied, and can run again', async () => {
    await memberOf([A, 'viewer', ['reports']]);
    await db.exec(readMigration(MIGRATION));
    for (const user of [OWNER, MEMBER, OTHER]) expect(await connections(user)).toEqual(CONNECTED);
  });

  it('does nothing in a database without Supabase Auth\'s tables', async () => {
    await db.exec('drop table auth.refresh_tokens, auth.sessions, auth.oauth_consents, auth.oauth_authorizations');
    await memberOf([A, 'viewer', ['assistant']]);
    await request('select public.disconnect_my_agents()', { sub: MEMBER });
    expect(await remove(A)).toHaveLength(1);
  });
});
