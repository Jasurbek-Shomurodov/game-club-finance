import type { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * 258: an outside agent's token may record a delivery of bar stock through
 * record_stock_purchases, all or nothing, and change nothing else; and a
 * delivery's notices are claimed whole.
 */

const MIGRATION = '258_agent_bar_purchases.sql';
const RPC = '/rpc/record_stock_purchases';
const SECRET = 'the-mcp-servers-secret';
const owner = '00000000-0000-0000-0000-000000000001';
/** An admin with Stock Purchase, without collection access. */
const buyer = '00000000-0000-0000-0000-000000000002';
/** An admin whose Team access leaves Stock Purchase out. */
const counter = '00000000-0000-0000-0000-000000000003';
const viewer = '00000000-0000-0000-0000-000000000004';
const stranger = '00000000-0000-0000-0000-000000000005';
const club = '10000000-0000-0000-0000-000000000258';
const otherClub = '10000000-0000-0000-0000-000000000259';
const product = (n: number) => `40000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const cola = product(1);
const fanta = product(2);
const archived = product(3);
const foreign = product(4);
const TILL = 1_000_000;

let db: PGlite;
let day = '';
let nextId = 1;
const newId = () => `25800000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;

interface Item { product_id: string; quantity: number; cost_price: number }
const item = (product_id: string, quantity: number, cost_price: number): Item => ({ product_id, quantity, cost_price });

interface Caller { user?: string; agent?: boolean; secret?: string | null; method?: string | null; path?: string | null }

/** One request as PostgREST runs it: role, claims, headers, method and path, the pre-request function, then the statement. */
function request<T>(statement: string, params: unknown[] = [], { user = owner, agent = true, secret = SECRET, method = 'POST', path = RPC }: Caller = {}): Promise<T[]> {
  return db.transaction(async (tx) => {
    const settings: Record<string, string | null> = {
      'request.jwt.claims': JSON.stringify({ role: 'authenticated', sub: user, ...(agent ? { client_id: 'claude' } : {}) }),
      'request.jwt.claim.sub': user,
      'request.headers': JSON.stringify(secret === null ? {} : { 'x-agent-gateway': secret }),
      'request.method': method,
      'request.path': path,
    };
    for (const [name, value] of Object.entries(settings)) if (value !== null) await tx.query('select set_config($1, $2, true)', [name, value]);
    await tx.exec('set local role authenticated');
    await tx.query('select public.restrict_agent_tokens()');
    return (await tx.query<T>(statement, params)).rows;
  });
}

interface Delivery { id?: string; club?: string; date?: string; items: unknown; method?: string; collected?: boolean }
const record = async ({ id = newId(), club: at = club, date = day, items, method = 'cash', collected = false }: Delivery, caller: Caller = {}): Promise<string[]> => (
  await request<{ ids: string[] }>('select public.record_stock_purchases($1, $2, $3, $4::jsonb, $5, $6, $7) as ids', [id, at, date, JSON.stringify(items), method, 'Поставка', collected], caller)
)[0].ids;

const count = async () => (await db.query<{ n: number }>('select count(*)::int as n from public.stock_purchases')).rows[0].n;
const stock = async (id: string) => Number((await db.query<{ s: string }>('select current_stock as s from public.products where id = $1', [id])).rows[0].s);
/** Runs `work`, expects it to fail with `error`, and expects nothing to be saved. */
async function refuses(work: () => Promise<unknown>, error: Record<string, unknown>) {
  const before = [await count(), await stock(cola), await stock(fanta)];
  await expect(work()).rejects.toMatchObject(error);
  expect([await count(), await stock(cola), await stock(fanta)]).toEqual(before);
}
/** Undoes what a test bought, so each starts with a full till. */
const clear = () => db.exec(`delete from public.stock_purchases; update public.products set current_stock = 0, cost_price = 1000; update public.entry_audit_logs set notice_pending = false;`);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    alter role service_role bypassrls;
    insert into auth.users (id) values ('${owner}'), ('${buyer}'), ('${counter}'), ('${viewer}'), ('${stranger}');
    insert into public.clubs (id, name) values ('${club}', 'Agents'), ('${otherClub}', 'Other');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null), ('${otherClub}','${owner}','owner',null),
      ('${club}','${buyer}','admin',array['stock_purchase']),
      ('${club}','${counter}','admin',array['closing_stock']),
      ('${club}','${viewer}','viewer',array['stock_purchase']);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock, is_active) values
      ('${cola}','${club}','Cola',10000,1000,0,true), ('${fanta}','${club}','Fanta',10000,1000,0,true),
      ('${archived}','${club}','Old',10000,1000,0,false), ('${foreign}','${otherClub}','Water',10000,1000,0,true);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock)
      select ('40000000-0000-0000-0000-' || lpad((100 + n)::text, 12, '0'))::uuid, '${club}', 'P' || n, 100, 10, 0 from generate_series(1, 41) n;
    grant select, insert, update, delete on public.stock_purchases, public.products, public.new_debts to authenticated;
  `);
  // Every person here has turned recording on for the agent (259): what is tested is what it may do then.
  await db.query('insert into public.agent_purchase_access (user_id, client_id) select id, $1 from auth.users', ['claude']);
  const secretHash = createHash('sha256').update(SECRET).digest('hex');
  await db.query('select public.register_agent_gateway($1)', [secretHash]);
  day = (await db.query<{ d: string }>('select public.club_business_date($1)::text as d', [club])).rows[0].d;
  // A counted sale of the day before on a product nobody buys here: what the bar till holds.
  await db.exec(`
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
    values ('${club}', '${day}'::date - 1, '${product(141)}', ${TILL}, 0, 0, ${TILL}, 1, 0, ${TILL}, 0, ${TILL});`);
}, 120_000);
afterAll(() => db?.close());

describe("what an agent's token may write (258)", () => {
  it('records a delivery through the four spellings of the one path', async () => {
    await clear();
    for (const path of ['rpc/record_stock_purchases', '/rpc/record_stock_purchases', 'rest/v1/rpc/record_stock_purchases', '/rest/v1/rpc/record_stock_purchases']) {
      const ids = await record({ items: [item(cola, 2, 1000), item(fanta, 1, 2000)] }, { path });
      expect(ids, path).toHaveLength(2);
    }
    expect([await count(), await stock(cola), await stock(fanta)]).toEqual([8, 8, 4]);
  });

  it('stays read-only with any other path or method, or with neither known', async () => {
    const items = [item(cola, 1, 1000)];
    const readOnly = { message: expect.stringMatching(/read-only transaction/) };
    for (const path of [
      null, '', '/', 'record_stock_purchases', '/record_stock_purchases', '//rpc/record_stock_purchases', '/rpc/record_stock_purchases/', '/rpc/record_stock_purchases2',
      '/rpc/record_stock_purchase', '/rpc/RECORD_STOCK_PURCHASES', '/rpc/record_stock_purchases?x=1', ' /rpc/record_stock_purchases', '/x/rpc/record_stock_purchases',
      '/rest/v1//rpc/record_stock_purchases', '/rest/v2/rpc/record_stock_purchases', '/rpc/record_stock%5Fpurchases', '/rpc/recordXstockXpurchases', '/stock_purchases',
    ]) await refuses(() => record({ items }, { path }), readOnly);
    for (const method of [null, '', 'GET', 'HEAD', 'post', 'PATCH', 'PUT', 'DELETE']) await refuses(() => record({ items }, { method }), readOnly);
  });

  it('writes nothing through any other request', async () => {
    await clear();
    const [saved] = await record({ items: [item(cola, 1, 1000)] });
    const writes: [string, string, unknown[]][] = [
      ['/stock_purchases', `insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ($1, $2, $3, 1, 1)`, [club, day, cola]],
      ['/rpc/record_stock_purchase', `select public.record_stock_purchase(gen_random_uuid(), $1, $2, $3, 1, 1, null, 'cash', null, false)`, [club, day, cola]],
      ['/rpc/delete_stock_purchase', 'select public.delete_stock_purchase($1, $2)', [club, saved]],
      ['/rpc/prepare_stock_purchases', 'select public.prepare_stock_purchases($1, array[$2::uuid], array[]::uuid[])', [club, cola]],
      ['/rpc/collect_money', `select public.collect_money($1, gen_random_uuid(), $2, '{"bar":100}'::jsonb, null)`, [club, day]],
      ['/products', "update public.products set sale_price = 1 where club_id = $1", [club]],
      ['/rpc/create_club_with_owner', "select public.create_club_with_owner('Mine', null)", []],
    ];
    for (const [path, statement, params] of writes) await refuses(() => request(statement, params, { path }), { message: expect.stringMatching(/read-only transaction/) });
  });

  it('still needs the secret of the MCP server on that path', async () => {
    for (const secret of [null, '', 'guess']) {
      await refuses(() => record({ items: [item(cola, 1, 1000)] }, { secret }), { code: '42501', message: 'Agents may only connect through the MCP server' });
    }
  });

  it('leaves app sessions as they were, on any path', async () => {
    await clear();
    for (const path of [RPC, '/rpc/anything', null]) expect(await record({ items: [item(cola, 1, 1000)] }, { agent: false, secret: null, path })).toHaveLength(1);
  });

  it('keeps the grants every request of the app depends on', async () => {
    const { rows } = await db.query(`select r.role, has_function_privilege(r.role, 'public.restrict_agent_tokens()', 'execute') as guard,
      has_function_privilege(r.role, 'public.record_stock_purchases(uuid,uuid,date,jsonb,text,text,boolean)', 'execute') as record,
      has_function_privilege(r.role, 'public.prepare_stock_purchases(uuid,uuid[],uuid[])', 'execute') as prepare,
      has_function_privilege(r.role, 'public.claim_activity_notices(uuid,integer)', 'execute') as claim
      from (values ('anon'), ('authenticated'), ('service_role')) as r(role)`);
    expect(rows).toEqual([
      { role: 'anon', guard: true, record: false, prepare: false, claim: false },
      { role: 'authenticated', guard: true, record: true, prepare: true, claim: false },
      { role: 'service_role', guard: true, record: false, prepare: false, claim: true },
    ]);
  });

  it('runs again without a change', async () => {
    await db.exec(readMigration(MIGRATION));
    expect(await request('select public.agent_token_is_read_only() as ok', [], { path: '/rpc/agent_token_is_read_only' })).toEqual([{ ok: true }]);
  });
});

describe('record_stock_purchases (258)', () => {
  const two = () => [item(fanta, 3, 2000), item(cola, 2, 1500)];

  it("takes the club's stock lock, then the products by id, then the balance lock", async () => {
    await clear();
    // The order of the locks a transaction holds cannot be read back, so the functions' own text is what is checked.
    const { rows } = await db.query<{ name: string; src: string }>("select proname as name, prosrc as src from pg_proc where proname in ('prepare_stock_purchases', 'save_closing_stock_counts', 'record_stock_write_off', 'charge_stock_shortage')");
    expect(rows).toHaveLength(4);
    for (const { name, src } of rows) {
      const stockLock = src.indexOf('pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0))');
      expect(stockLock, name).toBeGreaterThan(-1);
      expect(src.search(/for update/i), name).toBeGreaterThan(stockLock);
    }
    const held = await db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [owner]);
      await tx.query('select public.prepare_stock_purchases($1, array[$2::uuid], array[]::uuid[])', [club, cola]);
      return (await tx.query("select 1 from pg_locks where locktype = 'advisory' and ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0)", [club])).rows.length;
    });
    expect(held).toBe(1);
  });

  it('saves every line as the member, in the order given', async () => {
    await clear();
    const ids = await record({ items: two() }, { user: buyer });
    const { rows } = await db.query('select id, product_id, quantity::int as quantity, cost_price::int as cost, sale_price, payment_method, comment, created_by, paid_from_collected from public.stock_purchases where club_id = $1', [club]);
    const saved = { sale_price: null, payment_method: 'cash', comment: 'Поставка', created_by: buyer, paid_from_collected: false };
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({ id: ids[0], product_id: fanta, quantity: 3, cost: 2000, ...saved });
    expect(rows).toContainEqual({ id: ids[1], product_id: cola, quantity: 2, cost: 1500, ...saved });
    // The catalog's sale price is not touched; the average cost moves as a purchase on the page moves it.
    expect((await db.query('select sale_price::int as sale, cost_price::int as cost from public.products where id = $1', [cola])).rows).toEqual([{ sale: 10_000, cost: 1500 }]);
  });

  it('refuses a viewer, an admin without the feature and a stranger, and collected money without access to it', async () => {
    for (const user of [viewer, counter, stranger]) await refuses(() => record({ items: two() }, { user }), { code: '42501' });
    await refuses(() => record({ items: two(), collected: true }, { user: buyer }), { code: '42501', message: expect.stringMatching(/Collection access/) });
  });

  it("refuses another club's or an archived product, naming the line, and saves none of the others", async () => {
    for (const bad of [foreign, archived, product(999)]) {
      const error = await record({ items: [...two(), item(bad, 1, 1000)] }).catch((reason: unknown) => reason as { code: string; detail: string });
      expect(error).toMatchObject({ code: '23503' });
      expect(JSON.parse((error as { detail: string }).detail)).toEqual({ line: 3, detail: null });
      await refuses(() => record({ items: [...two(), item(bad, 1, 1000)] }), { code: '23503' });
    }
    await refuses(() => record({ club: otherClub, items: [item(cola, 1, 1)] }), { code: '23503' });
  });

  it('keeps the checks of a single purchase: whole quantities, dates, closed days, methods', async () => {
    await refuses(() => record({ items: [item(cola, 1.5, 1000)] }), { code: '23514' });
    await refuses(() => record({ items: [item(cola, 0, 1000)] }), { code: '23514' });
    await refuses(() => record({ items: [item(cola, 1, -1)] }), { code: '23514' });
    await refuses(() => record({ items: two(), date: '2099-01-01' }), { code: '22008' });
    await refuses(() => record({ items: two(), method: 'crypto' }), { code: '23514' });
    await refuses(() => record({ items: [item(product(141), 1, 10)], date: '2026-12-01' }), { code: '55000' });
  });

  it('refuses malformed lists', async () => {
    const bad: unknown[] = [null, {}, [], 'x', [1], [{}], [{ ...item(cola, 1, 1), quantity: 'NaN' }], [{ ...item(cola, 1, 1), cost_price: '1' }], [{ ...item(cola, 1, 1), product_id: null }],
      Array.from({ length: 41 }, (_, n) => item(product(101 + n), 1, 1))];
    for (const items of bad) await refuses(() => record({ items }), { code: '22023' });
    await refuses(() => record({ items: [item('not-a-uuid', 1, 1)] }), { code: '22P02' });
  });

  it('refuses what the till cannot pay, also when only the sum is too much, and saves nothing', async () => {
    await clear();
    await refuses(() => record({ items: [item(cola, 1, TILL + 1)] }), { code: 'P0001', hint: 'INSUFFICIENT_BALANCE' });
    await refuses(() => record({ items: [item(cola, 1, TILL * 0.6), item(fanta, 1, TILL * 0.6)] }), { hint: 'INSUFFICIENT_BALANCE', message: expect.stringMatching(/Insufficient payment method balance/) });
    await refuses(() => record({ items: two(), collected: true }), { hint: 'COLLECTED_INSUFFICIENT' });
    expect(await record({ items: [item(cola, 1, TILL * 0.6), item(fanta, 1, TILL * 0.4)] })).toHaveLength(2);
  });

  it('answers a repeated request with the same ids and moves stock once', async () => {
    await clear();
    const id = newId();
    const first = await record({ id, items: two() });
    expect(await record({ id, items: two() })).toEqual(first);
    expect([await count(), await stock(cola), await stock(fanta)]).toEqual([2, 2, 3]);
  });

  it('refuses the same request with other, more or fewer lines, or another club, day or source', async () => {
    await clear();
    const id = newId();
    await record({ id, items: two() });
    const used = { code: '23505', message: expect.stringMatching(/already used/) };
    for (const items of [[item(fanta, 4, 2000), two()[1]], [...two(), item(cola, 1, 1000)], [two()[0]], [two()[1], two()[0]]]) await refuses(() => record({ id, items }), used);
    await refuses(() => record({ id, items: two(), collected: true }), used);
    await refuses(() => record({ id, items: two(), date: '2026-12-02' }), used);
    await refuses(() => record({ id, club: otherClub, items: [item(foreign, 3, 2000), item(foreign, 2, 1500)] }), used);
  });

  it('refuses a request one of whose purchases was deleted since', async () => {
    await clear();
    const id = newId();
    const [first] = await record({ id, items: two() });
    await request('select public.delete_stock_purchase($1, $2)', [club, first], { agent: false });
    await refuses(() => record({ id, items: two() }), { code: '23505' });
  });

  it('takes the same product twice, as two purchases', async () => {
    await clear();
    expect(new Set(await record({ items: [item(cola, 1, 1000), item(cola, 1, 1000), item(cola, 3, 2000)] })).size).toBe(3);
    expect(await stock(cola)).toBe(5);
  });
});

describe('claim_activity_notices keeps a delivery together (258)', () => {
  const claim = async (limit: number) => (await db.query<{ id: number; table_name: string; new_row: { quantity: number } }>('select * from public.claim_activity_notices($1, $2)', [club, limit])).rows;
  const forty = () => Array.from({ length: 40 }, (_, n) => item(product(101 + n), n + 1, 10));

  it('hands out all 40 at once with a limit of 10, once, and leaves the next change for later', async () => {
    await clear();
    await record({ items: [item(cola, 7, 1000)] });
    await record({ items: forty() });
    await record({ items: [item(fanta, 9, 1000)] });
    const first = await claim(10);
    expect(first).toHaveLength(41);
    expect(first[0].new_row.quantity).toBe(7);
    expect(first.map((row) => row.id)).toEqual(first.map((row) => row.id).sort((a, b) => a - b));
    expect((await claim(10)).map((row) => row.new_row.quantity)).toEqual([9]);
    expect(await claim(10)).toEqual([]);
  });

  it("takes the counts of an open day that is already counted along, so the next real notice is next", async () => {
    await clear();
    await db.query(`insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      select $1, $2, id, 0, 0, 0, 0, 100, 10, 0, 0, 0 from public.products where id between $3 and $4`, [club, day, product(101), product(140)]);
    try {
      await clear();
      await record({ items: forty() });
      await db.exec(`update public.products set name = 'Cola Zero' where id = '${cola}'`);
      const tables = (await claim(10)).map((row) => row.table_name);
      expect(tables.filter((name) => name === 'stock_purchases')).toHaveLength(40);
      expect(tables.filter((name) => name === 'daily_stock_counts')).toHaveLength(40);
      expect(tables).toHaveLength(80);
      expect((await claim(10)).map((row) => row.table_name)).toEqual(['products']);
    } finally {
      await db.query('delete from public.daily_stock_counts where club_id = $1 and date = $2', [club, day]);
      await clear();
    }
  });

  it('hands a delivery out whole again after it was given back', async () => {
    await clear();
    await record({ items: forty() });
    const ids = (await claim(1)).map((row) => row.id);
    expect(ids).toHaveLength(40);
    await db.query('select public.release_activity_notices($1, $2)', [club, ids]);
    expect((await claim(1)).map((row) => row.id)).toEqual(ids);
  });

  it('counts other changes one by one, as before', async () => {
    await clear();
    await db.exec(`update public.products set name = name || '!' where club_id = '${club}' and name like 'P%'`);
    expect(await claim(10)).toHaveLength(10);
    await clear();
  });
});
