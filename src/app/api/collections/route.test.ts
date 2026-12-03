import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  sendTelegramMessage: vi.fn(),
  afterTasks: [] as Promise<unknown>[],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', () => ({ sendTelegramMessage: mocks.sendTelegramMessage }));

import { DELETE, POST } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const DATE = '2026-10-12';

type RpcError = { code: string; message: string; hint?: string };
type CollectionRow = { request_id: string; payment_method: string; amount: number };

function mockSupabase({
  rpcResult = { data: true as unknown, error: null as RpcError | null },
  collected = true,
  user = { id: 'u1', email: 'o@example.test', user_metadata: {} } as object | null,
  collections = [] as CollectionRow[],
  collectionsError = null as RpcError | null,
  refused = {} as Record<string, RpcError>,
  gone = [] as string[],
} = {}) {
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    if (name === 'delete_money_collection') {
      const error = refused[String(args.p_request_id)] ?? null;
      // delete_money_collection returns whether it removed anything.
      return Promise.resolve({ data: error ? null : !gone.includes(String(args.p_request_id)), error });
    }
    return Promise.resolve(rpcResult);
  });
  const filters: Array<{ table: string; column: string; value: unknown }> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (column: string, value: unknown) => {
      filters.push({ table, column, value });
      return builder;
    };
    builder.order = () => Promise.resolve(collectionsError
      ? { data: null, error: collectionsError }
      // The day's rows of this club only, as the database would filter them.
      : { data: collections, error: null });
    builder.maybeSingle = () => Promise.resolve({
      data: table === 'profiles' ? { full_name: 'Izzatilla' } : collected ? { date: DATE } : null,
      error: null,
    });
    return builder;
  });
  mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user } }) }, from, rpc });
  return { rpc, from, filters };
}

async function call(handler: (request: Request) => Promise<Response>, body: unknown): Promise<Response> {
  const response = await handler(new Request('https://example.test/api/collections', {
    method: handler === POST ? 'POST' : 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  await Promise.all(mocks.afterTasks.splice(0));
  return response;
}

describe('/api/collections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
    mocks.sendTelegramMessage.mockResolvedValue({});
  });

  it('ticks the date as the user and tells the club group', async () => {
    const { rpc } = mockSupabase();
    expect((await call(POST, { clubId: CLUB, date: DATE })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('mark_daily_cash_collected', { p_club_id: CLUB, p_date: DATE });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-1001',
      text: expect.stringMatching(/✅ День собран: 12 октября · Izzatilla/),
    }));
  });

  it('sends nothing when the date was already ticked', async () => {
    mockSupabase({ rpcResult: { data: false, error: null } });
    expect((await call(POST, { clubId: CLUB, date: DATE })).status).toBe(200);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('unticks the date and tells the club group', async () => {
    const { rpc } = mockSupabase({ rpcResult: { data: null, error: null } });
    expect((await call(DELETE, { clubId: CLUB, date: DATE })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('unmark_daily_cash_collected', { p_club_id: CLUB, p_date: DATE });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringMatching(/↩️ День снова открыт: .* · Izzatilla/),
    }));
  });

  it('sends nothing when an untick finds no tick and no collections', async () => {
    const { rpc } = mockSupabase({ rpcResult: { data: null, error: null }, collected: false });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ collected: false, returned: {}, kept: {}, failed: {}, lookupFailed: false });
    expect(rpc).not.toHaveBeenCalledWith('delete_money_collection', expect.anything());
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('gives the day\'s collections back to the till, one call per request, and says so in the notice', async () => {
    const { rpc, filters } = mockSupabase({
      rpcResult: { data: null, error: null },
      collections: [
        { request_id: 'req-cash', payment_method: 'cash', amount: 1_128_000 },
        { request_id: 'req-terminal', payment_method: 'terminal', amount: 180_000 },
        { request_id: 'req-cash', payment_method: 'playstation', amount: 45_000 },
      ],
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      collected: false,
      returned: { cash: 1_128_000, terminal: 180_000, playstation: 45_000 },
      kept: {},
      failed: {},
      lookupFailed: false,
    });
    // The tick goes first; only then is any money given back.
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['unmark_daily_cash_collected', 'delete_money_collection', 'delete_money_collection']);
    expect(rpc).toHaveBeenCalledWith('delete_money_collection', { p_club_id: CLUB, p_request_id: 'req-cash' });
    expect(rpc).toHaveBeenCalledWith('delete_money_collection', { p_club_id: CLUB, p_request_id: 'req-terminal' });
    // The read is scoped to the club and the day.
    expect(filters.filter((filter) => filter.table === 'money_collections')).toEqual([
      { table: 'money_collections', column: 'club_id', value: CLUB },
      { table: 'money_collections', column: 'date', value: DATE },
    ]);
    // One "day reopened" notice; each collection given back has its own activity notice (183).
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toBe('↩️ День снова открыт: 12 октября · Izzatilla');
  });

  it('keeps a collection whose money was already spent and still gives back the rest', async () => {
    const { rpc } = mockSupabase({
      rpcResult: { data: null, error: null },
      collections: [
        { request_id: 'spent', payment_method: 'cash', amount: 500_000 },
        { request_id: 'free', payment_method: 'terminal', amount: 180_000 },
      ],
      refused: { spent: { code: 'P0001', message: 'Insufficient collected money: cash would be negative by 1', hint: 'COLLECTED_INSUFFICIENT' } },
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ collected: false, returned: { terminal: 180_000 }, kept: { cash: 500_000 }, failed: {}, lookupFailed: false });
    expect(rpc).toHaveBeenCalledWith('delete_money_collection', { p_club_id: CLUB, p_request_id: 'free' });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toBe('↩️ День снова открыт: 12 октября · Izzatilla');
  });

  it('gives collections back on a day that was never ticked, with no reopen notice', async () => {
    mockSupabase({
      rpcResult: { data: null, error: null },
      collected: false,
      collections: [{ request_id: 'req', payment_method: 'cash', amount: 10_000 }],
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: false, returned: { cash: 10_000 }, kept: {}, failed: {}, lookupFailed: false });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('sends nothing on an unticked day whose collections were all refused', async () => {
    mockSupabase({
      rpcResult: { data: null, error: null },
      collected: false,
      collections: [{ request_id: 'spent', payment_method: 'cash', amount: 10_000 }],
      refused: { spent: { code: 'P0001', message: 'Insufficient collected money', hint: 'COLLECTED_INSUFFICIENT' } },
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: false, returned: {}, kept: { cash: 10_000 }, failed: {}, lookupFailed: false });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('reopens the day and says so when the collections cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rpc } = mockSupabase({ rpcResult: { data: null, error: null }, collectionsError: { code: 'XX000', message: 'boom' } });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ collected: false, returned: {}, kept: {}, failed: {}, lookupFailed: true });
    expect(rpc).not.toHaveBeenCalledWith('delete_money_collection', expect.anything());
    expect(error).toHaveBeenCalledWith('[collections] day collections lookup failed', expect.objectContaining({ code: 'XX000' }));
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('reads a missing money_collections table (before 169) as nothing collected', async () => {
    mockSupabase({
      rpcResult: { data: null, error: null },
      collectionsError: { code: '42P01', message: 'relation "public.money_collections" does not exist' },
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: false, returned: {}, kept: {}, failed: {}, lookupFailed: false });
  });

  it('names a collection whose undo failed for another reason as failed, not kept', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase({
      rpcResult: { data: null, error: null },
      collections: [
        { request_id: 'broken', payment_method: 'card', amount: 70_000 },
        { request_id: 'free', payment_method: 'cash', amount: 20_000 },
      ],
      refused: { broken: { code: 'XX000', message: 'boom' } },
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({
      collected: false, returned: { cash: 20_000 }, kept: {}, failed: { card: 70_000 }, lookupFailed: false,
    });
    expect(error).toHaveBeenCalledWith('[collections] giving a collection back failed', expect.objectContaining({ requestId: 'broken' }));
    error.mockRestore();
  });

  it('counts nothing for a collection that was already undone', async () => {
    mockSupabase({
      rpcResult: { data: null, error: null },
      collections: [{ request_id: 'gone', payment_method: 'cash', amount: 20_000 }],
      gone: ['gone'],
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: false, returned: {}, kept: {}, failed: {}, lookupFailed: false });
  });

  it('leaves the bar\'s cash collected, and a collection that also holds it', async () => {
    const { rpc } = mockSupabase({
      rpcResult: { data: null, error: null },
      collections: [
        { request_id: 'bar-only', payment_method: 'bar', amount: 300_000 },
        { request_id: 'mixed', payment_method: 'cash', amount: 100_000 },
        { request_id: 'mixed', payment_method: 'bar', amount: 50_000 },
        { request_id: 'club', payment_method: 'terminal', amount: 40_000 },
      ],
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({
      collected: false, returned: { terminal: 40_000 }, kept: {}, failed: { cash: 100_000 }, lookupFailed: false,
    });
    expect(rpc).toHaveBeenCalledWith('delete_money_collection', { p_club_id: CLUB, p_request_id: 'club' });
    expect(rpc).not.toHaveBeenCalledWith('delete_money_collection', { p_club_id: CLUB, p_request_id: 'bar-only' });
    expect(rpc).not.toHaveBeenCalledWith('delete_money_collection', { p_club_id: CLUB, p_request_id: 'mixed' });
  });

  it('maps a refused RPC to 403, gives nothing back and sends nothing', async () => {
    const { rpc } = mockSupabase({
      rpcResult: { data: null, error: { code: '42501', message: 'Only a club owner can undo a collection.' } },
      collections: [{ request_id: 'req', payment_method: 'cash', amount: 10_000 }],
    });
    expect((await call(DELETE, { clubId: CLUB, date: DATE })).status).toBe(403);
    expect(rpc).not.toHaveBeenCalledWith('delete_money_collection', expect.anything());
    expect((await call(POST, { clubId: CLUB, date: DATE })).status).toBe(403);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('maps an undo whose reserve money was already used to 409 and sends nothing', async () => {
    mockSupabase({ rpcResult: { data: null, error: { code: '23514', message: 'already spent', hint: 'reserve_already_used' } } });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ code: 'RESERVE_ALREADY_USED' });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('rejects a signed-out user and a malformed request', async () => {
    mockSupabase({ user: null });
    expect((await call(POST, { clubId: CLUB, date: DATE })).status).toBe(401);
    const { rpc } = mockSupabase();
    expect((await call(POST, { clubId: CLUB, date: '12.10.2026' })).status).toBe(400);
    expect((await call(DELETE, { clubId: 'x', date: DATE })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
