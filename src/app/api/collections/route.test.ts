import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  sendTelegramMessage: vi.fn(),
  loadCollectedDayMoney: vi.fn(),
  afterTasks: [] as Promise<unknown>[],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', () => ({ sendTelegramMessage: mocks.sendTelegramMessage }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ service: true }) }));
vi.mock('@/lib/usecases/dayCollected', () => ({ loadCollectedDayMoney: mocks.loadCollectedDayMoney }));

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
  balances = null as unknown,
  balancesError = null as RpcError | null,
  collectError = null as RpcError | null,
  // Per-call answers, used in order before `balances` / `collectError` (a till read again after a refusal).
  balancesSequence = [] as unknown[],
  collectErrors = [] as Array<RpcError | null>,
} = {}) {
  const balanceAnswers = [...balancesSequence];
  const collectAnswers = [...collectErrors];
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    if (name === 'get_collection_balances') {
      if (balanceAnswers.length > 0) return Promise.resolve({ data: balanceAnswers.shift(), error: null });
      return Promise.resolve({ data: balancesError ? null : balances, error: balancesError });
    }
    if (name === 'collect_money') {
      const answer = collectAnswers.length > 0 ? collectAnswers.shift() ?? null : collectError;
      return Promise.resolve({ data: answer ? null : true, error: answer });
    }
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
    mocks.loadCollectedDayMoney.mockResolvedValue(null);
  });

  it('lists the day\'s money by method, the bar and the debts paid in the day-closed notice', async () => {
    mockSupabase();
    mocks.loadCollectedDayMoney.mockResolvedValue({
      received: 2_150_000,
      gameClubExpenses: 0,
      debtsWritten: 0,
      total: 2_150_000,
      methods: [{ method: 'cash', amount: 1_200_000 }, { method: 'terminal', amount: 800_000 }, { method: 'card', amount: 0 }],
      barSales: 450_000,
      barPurchases: 0,
      barExpenses: 0,
      barLeft: 450_000,
      debtPaymentsTotal: 150_000,
      debtPayments: [{ method: 'cash', amount: 150_000 }],
    });
    await call(POST, { clubId: CLUB, date: DATE });
    expect(mocks.loadCollectedDayMoney).toHaveBeenCalledWith({ service: true }, CLUB, DATE);
    const text = mocks.sendTelegramMessage.mock.calls[0][0].text as string;
    expect(text.split('\n')[0]).toBe('✅ День собран: 12 октября · Izzatilla');
    expect(text).toMatch(/📥 Поступило: 2.150.000 UZS/);
    expect(text).toMatch(/💵 Наличные: 1.200.000 UZS/);
    expect(text).toMatch(/🍺 Продажи бара: 450.000 UZS/);
    expect(text).toMatch(/🤝 Погашено долгов: 150.000 UZS/);
  });

  it('still sends the day-closed line when the day\'s money cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase();
    mocks.loadCollectedDayMoney.mockRejectedValue(new Error('down'));
    await call(POST, { clubId: CLUB, date: DATE });
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toBe('✅ День собран: 12 октября · Izzatilla');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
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

  const TILL = {
    cash: { till: 1_128_000.6, collected: 0 },
    terminal: { till: 180_000, collected: 0 },
    card: { till: 0, collected: 50_000 },
    playstation: { till: 45_000, collected: 0 },
    bar: { till: 300_000, collected: 0, month_sales: 900_000 },
  };

  it('collects the closed day\'s floored till of the four Game Club methods, never the bar, in one call', async () => {
    const { rpc } = mockSupabase({ balances: TILL });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      collected: true, taken: { cash: 1_128_000, terminal: 180_000, playstation: 45_000 }, collectFailed: false,
    });
    // The day closes first; then the till is read for that club and day, and collected once.
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['mark_daily_cash_collected', 'get_collection_balances', 'collect_money']);
    expect(rpc).toHaveBeenCalledWith('get_collection_balances', { p_club_id: CLUB, p_date: DATE });
    expect(rpc).toHaveBeenCalledWith('collect_money', {
      p_club_id: CLUB,
      p_request_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
      p_date: DATE,
      p_amounts: { cash: 1_128_000, terminal: 180_000, playstation: 45_000 },
      p_comment: null,
    });
    // One message: the day-closed notice ends with what was collected (the bar left out).
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    const text = (mocks.sendTelegramMessage.mock.calls[0][0].text as string).replace(/\s/g, ' ');
    expect(text).toBe([
      '✅ День собран: 12 октября · Izzatilla',
      '💼 Собрано: 1 353 000 UZS (Наличные 1 128 000 · Терминал 180 000 · PlayStation 45 000)',
    ].join(' '));
  });

  it('uses a fresh request id for each close', async () => {
    const { rpc } = mockSupabase({ balances: TILL, rpcResult: { data: false, error: null } });
    await call(POST, { clubId: CLUB, date: DATE });
    await call(POST, { clubId: CLUB, date: DATE });
    const ids = rpc.mock.calls.filter(([name]) => name === 'collect_money').map(([, args]) => args.p_request_id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('collects on a day already closed with only the money-collected notice', async () => {
    mockSupabase({ balances: TILL, rpcResult: { data: false, error: null } });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect((await response.json()).taken).toEqual({ cash: 1_128_000, terminal: 180_000, playstation: 45_000 });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toMatch(/^💼 Деньги собраны: /);
  });

  it('collects nothing when the till is empty or only the bar holds money', async () => {
    const { rpc } = mockSupabase({
      balances: { cash: { till: 0.4 }, terminal: { till: 0 }, card: { till: 0 }, playstation: { till: 0 }, bar: { till: 300_000 } },
    });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: false });
    expect(rpc).not.toHaveBeenCalledWith('collect_money', expect.anything());
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
  });

  it('collects nothing before migration 169 (no balances function)', async () => {
    const { rpc } = mockSupabase({
      balancesError: { code: 'PGRST202', message: 'Could not find the function public.get_collection_balances' },
    });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: false });
    expect(rpc).not.toHaveBeenCalledWith('collect_money', expect.anything());
  });

  const INSUFFICIENT = { code: 'P0001', message: 'Insufficient balance', hint: 'INSUFFICIENT_BALANCE' };

  it('keeps the day closed and reports a refused collect without logging it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const [collectError, collectCalls] of [
      // A balance refusal reads the till again and tries once more; refused twice, it gives up.
      [INSUFFICIENT, 2],
      [{ code: '42501', message: 'Collection access is required to collect money.' }, 1],
    ] as const) {
      mocks.sendTelegramMessage.mockClear();
      const { rpc } = mockSupabase({ balances: TILL, collectError });
      const response = await call(POST, { clubId: CLUB, date: DATE });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: true });
      expect(rpc.mock.calls.filter(([name]) => name === 'collect_money')).toHaveLength(collectCalls);
      expect(rpc).not.toHaveBeenCalledWith('unmark_daily_cash_collected', expect.anything());
      // Only the day-closed notice: nothing was collected.
      expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
      expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toMatch(/^✅ День собран/);
    }
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('reports nothing failed when a refused collect finds the till already emptied', async () => {
    const { rpc } = mockSupabase({
      balancesSequence: [TILL, { cash: { till: 0 }, terminal: { till: 0 }, card: { till: 0 }, playstation: { till: 0 } }],
      collectErrors: [INSUFFICIENT],
    });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: false });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'mark_daily_cash_collected', 'get_collection_balances', 'collect_money', 'get_collection_balances',
    ]);
    // Only the day-closed notice.
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
  });

  it('retries a refused collect once with the fresh till and a new request id', async () => {
    const { rpc } = mockSupabase({
      balancesSequence: [TILL, { cash: { till: 900_000.5 }, terminal: { till: 0 }, card: { till: 0 }, playstation: { till: 45_000 } }],
      collectErrors: [INSUFFICIENT, null],
    });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: { cash: 900_000, playstation: 45_000 }, collectFailed: false });
    const collects = rpc.mock.calls.filter(([name]) => name === 'collect_money').map(([, args]) => args);
    expect(collects).toHaveLength(2);
    expect(collects[1]).toEqual(expect.objectContaining({ p_club_id: CLUB, p_date: DATE, p_amounts: { cash: 900_000, playstation: 45_000 } }));
    expect(collects[1].p_request_id).not.toBe(collects[0].p_request_id);
    // The notice names what was taken by the retry.
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toMatch(/💼 Собрано: .*900.000/);
  });

  it('logs and reports a collect that failed for another reason, or a till that could not be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase({ balances: TILL, collectError: { code: 'XX000', message: 'boom' } });
    let response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: true });
    expect(error).toHaveBeenCalledWith('[collections] collecting the closed day failed', expect.objectContaining({ code: 'XX000' }));

    const { rpc } = mockSupabase({ balancesError: { code: 'XX000', message: 'boom' } });
    response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: true });
    expect(rpc).not.toHaveBeenCalledWith('collect_money', expect.anything());
    expect(error).toHaveBeenCalledWith('[collections] till lookup failed', expect.objectContaining({ clubId: CLUB, date: DATE }));
    error.mockRestore();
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
    expect(rpc).not.toHaveBeenCalledWith('collect_money', expect.anything());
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
