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
const DATE = '2026-12-12';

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
  // The answer to each collect_money call of the bar's cash alone, in order (then success).
  barCollectErrors = [] as Array<RpcError | null>,
  // Bar collects, in order, whose request id is already stored: the RPC answers false.
  barReplays = 0,
  // The bar money already collected that day (get_bar_day_money), one answer per read, the last one kept.
  barCollectedOnDay = [0] as number[],
  barDayError = null as RpcError | null,
} = {}) {
  const balanceAnswers = [...balancesSequence];
  const collectAnswers = [...collectErrors];
  const barAnswers = [...barCollectErrors];
  const barDayAnswers = [...barCollectedOnDay];
  let replaysLeft = barReplays;
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    if (name === 'get_collection_balances') {
      if (balanceAnswers.length > 0) return Promise.resolve({ data: balanceAnswers.shift(), error: null });
      return Promise.resolve({ data: balancesError ? null : balances, error: balancesError });
    }
    if (name === 'get_bar_day_money') {
      const collected = barDayAnswers.length > 1 ? barDayAnswers.shift() : barDayAnswers[0];
      return Promise.resolve(barDayError ? { data: null, error: barDayError } : { data: { collected }, error: null });
    }
    if (name === 'collect_money') {
      if (Object.keys(args.p_amounts as object).join() === 'bar') {
        const refusal = barAnswers.shift() ?? null;
        if (!refusal && replaysLeft > 0) {
          replaysLeft -= 1;
          return Promise.resolve({ data: false, error: null });
        }
        return Promise.resolve({ data: refusal ? null : true, error: refusal });
      }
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
    expect(text.split('\n')[0]).toBe('✅ День собран: 12 декабря · Izzatilla');
    expect(text).toMatch(/💵 Наличные: 1.200.000 UZS/);
    expect(text).toMatch(/🍺 Бар: 450.000 UZS/);
  });

  it('still sends the day-closed line when the day\'s money cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase();
    mocks.loadCollectedDayMoney.mockRejectedValue(new Error('down'));
    await call(POST, { clubId: CLUB, date: DATE });
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toBe('✅ День собран: 12 декабря · Izzatilla');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('ticks the date as the user and tells the club group', async () => {
    const { rpc } = mockSupabase();
    expect((await call(POST, { clubId: CLUB, date: DATE })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('mark_daily_cash_collected', { p_club_id: CLUB, p_date: DATE });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-1001',
      text: expect.stringMatching(/✅ День собран: 12 декабря · Izzatilla/),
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
    bar: { till: 0, shown_till: 0, collected: 0, month_sales: 900_000 },
  };
  /** The same day with cash in the bar till: 500 000 may be collected, 200 000 of it already paid for stock not counted yet. */
  const BAR = { till: 500_000, shown_till: 300_000.4, collected: 0, month_sales: 900_000 };
  const TILL_WITH_BAR = { ...TILL, bar: BAR };
  const NO_GAME_CLUB = { cash: { till: 0.4 }, terminal: { till: 0 }, card: { till: 0 }, playstation: { till: 0 } };
  const collectCalls = (rpc: ReturnType<typeof mockSupabase>['rpc']) => (
    rpc.mock.calls.filter(([name]) => name === 'collect_money').map(([, args]) => args));

  it('collects the closed day\'s floored till of the four Game Club methods in one call', async () => {
    const { rpc } = mockSupabase({ balances: TILL });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      collected: true, taken: { cash: 1_128_000, terminal: 180_000, playstation: 45_000 }, collectFailed: false, barCollectFailed: false,
    });
    // The day closes first; then the till is read for that club and day, and collected once; the bar's till holds nothing.
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'mark_daily_cash_collected', 'get_collection_balances', 'collect_money', 'get_bar_day_money', 'get_collection_balances',
    ]);
    expect(rpc).toHaveBeenCalledWith('get_collection_balances', { p_club_id: CLUB, p_date: DATE });
    expect(rpc).toHaveBeenCalledWith('collect_money', {
      p_club_id: CLUB,
      p_request_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
      p_date: DATE,
      p_amounts: { cash: 1_128_000, terminal: 180_000, playstation: 45_000 },
      p_comment: null,
    });
    // One message: the day-closed notice ends with what was collected (no bar line at zero).
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    const text = (mocks.sendTelegramMessage.mock.calls[0][0].text as string).replace(/\s/g, ' ');
    expect(text).toBe([
      '✅ День собран: 12 декабря · Izzatilla',
      '💼 Собрано: 1 353 000 UZS (Наличные 1 128 000 · Терминал 180 000 · PlayStation 45 000)',
    ].join(' '));
  });

  it('collects the bar\'s cash as a collection of its own, the lower of its two tills, on a line of its own', async () => {
    const { rpc } = mockSupabase({ balances: TILL_WITH_BAR });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({
      collected: true,
      taken: { cash: 1_128_000, terminal: 180_000, playstation: 45_000, bar: 300_000 },
      collectFailed: false,
      barCollectFailed: false,
    });
    const collects = collectCalls(rpc);
    expect(collects.map((args) => args.p_amounts)).toEqual([{ cash: 1_128_000, terminal: 180_000, playstation: 45_000 }, { bar: 300_000 }]);
    expect(collects[1]).toEqual(expect.objectContaining({ p_club_id: CLUB, p_date: DATE, p_comment: null }));
    expect(collects[1].p_request_id).not.toBe(collects[0].p_request_id);
    // One message; the Game Club total is unchanged by the bar.
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect((mocks.sendTelegramMessage.mock.calls[0][0].text as string).replace(/\s/g, ' ')).toBe([
      '✅ День собран: 12 декабря · Izzatilla',
      '💼 Собрано: 1 353 000 UZS (Наличные 1 128 000 · Терминал 180 000 · PlayStation 45 000)',
      '💼 Собрано из бара: 300 000 UZS',
    ].join(' '));
  });

  it('takes no bar cash from a database without the shown till (before 225)', async () => {
    const { rpc } = mockSupabase({ balances: { ...TILL, bar: { till: 500_000, collected: 0, month_sales: 900_000 } } });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toMatchObject({ taken: { cash: 1_128_000 }, barCollectFailed: false });
    expect(collectCalls(rpc)).toHaveLength(1);
  });

  it('collects both sides left on a day already closed, with the bar on its own line of the notice', async () => {
    mockSupabase({ balances: TILL_WITH_BAR, rpcResult: { data: false, error: null } });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect((await response.json()).taken).toEqual({ cash: 1_128_000, terminal: 180_000, playstation: 45_000, bar: 300_000 });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    const text = (mocks.sendTelegramMessage.mock.calls[0][0].text as string).replace(/\s/g, ' ');
    expect(text).toContain('💼 Деньги собраны: 1 353 000 UZS 🍺 Бар: 300 000 UZS');
  });

  it('uses a fresh request id for each close\'s Game Club collect', async () => {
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

  it('collects the bar\'s cash alone when the Game Club till is empty', async () => {
    const { rpc } = mockSupabase({ balances: { ...NO_GAME_CLUB, bar: BAR } });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: { bar: 300_000 }, collectFailed: false, barCollectFailed: false });
    expect(collectCalls(rpc).map((args) => args.p_amounts)).toEqual([{ bar: 300_000 }]);
  });

  it('collects nothing when both tills are empty', async () => {
    const { rpc } = mockSupabase({ balances: { ...NO_GAME_CLUB, bar: { till: 500_000, shown_till: 0 } } });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: false, barCollectFailed: false });
    expect(rpc).not.toHaveBeenCalledWith('collect_money', expect.anything());
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
  });

  it('collects nothing before migration 169 (no balances function)', async () => {
    const { rpc } = mockSupabase({
      balancesError: { code: 'PGRST202', message: 'Could not find the function public.get_collection_balances' },
    });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: false, barCollectFailed: false });
    expect(rpc).not.toHaveBeenCalledWith('collect_money', expect.anything());
  });

  const INSUFFICIENT = { code: 'P0001', message: 'Insufficient balance', hint: 'INSUFFICIENT_BALANCE' };

  it('keeps the Game Club collection when the bar\'s is refused or fails, and names the bar', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const [barCollectErrors, barCalls] of [
      [[INSUFFICIENT, INSUFFICIENT], 2],
      [[{ code: 'XX000', message: 'boom' }], 1],
    ] as Array<[RpcError[], number]>) {
      const { rpc } = mockSupabase({ balances: TILL_WITH_BAR, barCollectErrors });
      const response = await call(POST, { clubId: CLUB, date: DATE });
      expect(await response.json()).toEqual({
        collected: true, taken: { cash: 1_128_000, terminal: 180_000, playstation: 45_000 }, collectFailed: false, barCollectFailed: true,
      });
      expect(collectCalls(rpc).filter((args) => 'bar' in (args.p_amounts as object))).toHaveLength(barCalls);
      expect(rpc).not.toHaveBeenCalledWith('delete_money_collection', expect.anything());
    }
    error.mockRestore();
  });

  it('still collects the bar when the Game Club collect fails, or throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase({ balances: TILL_WITH_BAR, collectError: { code: 'XX000', message: 'boom' } });
    let response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: { bar: 300_000 }, collectFailed: true, barCollectFailed: false });

    const { rpc } = mockSupabase({ balances: TILL_WITH_BAR });
    const answer = rpc.getMockImplementation()!;
    rpc.mockImplementation((name, args) => {
      if (name === 'collect_money' && 'cash' in (args.p_amounts as object)) throw new Error('network down');
      return answer(name, args);
    });
    response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({ collected: true, taken: { bar: 300_000 }, collectFailed: true, barCollectFailed: false });
    error.mockRestore();
  });

  it('retries a refused bar collect once with the fresh till and a new request id', async () => {
    const { rpc } = mockSupabase({
      balancesSequence: [TILL_WITH_BAR, TILL_WITH_BAR, { ...TILL, bar: { ...BAR, shown_till: 120_000 } }],
      barCollectErrors: [INSUFFICIENT],
    });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toMatchObject({ taken: { cash: 1_128_000, bar: 120_000 }, collectFailed: false, barCollectFailed: false });
    const collects = collectCalls(rpc);
    expect(collects.map((args) => args.p_amounts)).toEqual([
      { cash: 1_128_000, terminal: 180_000, playstation: 45_000 }, { bar: 300_000 }, { bar: 120_000 },
    ]);
    expect(new Set(collects.map((args) => args.p_request_id)).size).toBe(3);
  });

  const barIds = (rpc: ReturnType<typeof mockSupabase>['rpc']) => (
    collectCalls(rpc).filter((args) => 'bar' in (args.p_amounts as object)).map((args) => args.p_request_id));
  const BAR_ONLY = { ...NO_GAME_CLUB, bar: BAR };
  const BAR_TAKEN = { ...NO_GAME_CLUB, bar: { ...BAR, shown_till: 0 } };

  it('sends the same bar request id from the same state, and another once the day has collected more', async () => {
    const ids: unknown[] = [];
    for (const collected of [0, 0, 300_000]) {
      const { rpc } = mockSupabase({ balances: BAR_ONLY, barCollectedOnDay: [collected] });
      await call(POST, { clubId: CLUB, date: DATE });
      // The day's collected bar money is read before the till.
      const names = rpc.mock.calls.map(([name]) => name);
      expect(names.slice(-3)).toEqual(['get_bar_day_money', 'get_collection_balances', 'collect_money']);
      expect(rpc).toHaveBeenCalledWith('get_bar_day_money', { p_club_id: CLUB, p_date: DATE });
      ids.push(...barIds(rpc));
    }
    expect(ids).toHaveLength(3);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('takes a bar collect stored by another close at the same moment as collected: nothing failed, nothing announced again', async () => {
    const DUPLICATE = { code: '23505', message: 'duplicate key value violates unique constraint "money_collections_request_method"' };
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const stored of [{ barReplays: 1 }, { barCollectErrors: [DUPLICATE] }]) {
      mocks.sendTelegramMessage.mockClear();
      const { rpc } = mockSupabase({
        ...stored, rpcResult: { data: false, error: null }, barCollectedOnDay: [0, 300_000], balancesSequence: [BAR_ONLY, BAR_ONLY, BAR_TAKEN],
      });
      const response = await call(POST, { clubId: CLUB, date: DATE });
      expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: false, barCollectFailed: false });
      expect(barIds(rpc)).toHaveLength(1);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    }
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('finds the till taken by the other close after a refusal and then a stored id, without a failure', async () => {
    mockSupabase({
      barCollectErrors: [INSUFFICIENT], barReplays: 1, barCollectedOnDay: [0, 0, 300_000],
      balancesSequence: [BAR_ONLY, BAR_ONLY, BAR_ONLY, BAR_TAKEN],
    });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toMatchObject({ taken: {}, barCollectFailed: false });
  });

  it('names the bar as failed when its money is still in the till under an id already stored', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rpc } = mockSupabase({ balances: BAR_ONLY, barReplays: 5 });
    const response = await call(POST, { clubId: CLUB, date: DATE });
    expect(await response.json()).toMatchObject({ taken: {}, barCollectFailed: true });
    expect(barIds(rpc)).toHaveLength(1);
    error.mockRestore();
  });

  it('takes no bar cash when the day\'s bar money cannot be read, and never under a random id', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const barDayError of [
      { code: 'XX000', message: 'boom' },
      { code: 'PGRST202', message: 'Could not find the function public.get_bar_day_money' },
    ]) {
      const { rpc } = mockSupabase({ balances: TILL_WITH_BAR, barDayError });
      const response = await call(POST, { clubId: CLUB, date: DATE });
      expect(await response.json()).toEqual({
        collected: true, taken: { cash: 1_128_000, terminal: 180_000, playstation: 45_000 }, collectFailed: false, barCollectFailed: true,
      });
      expect(barIds(rpc)).toEqual([]);
    }
    // With nothing in the bar till there is nothing to fail.
    mockSupabase({ balances: TILL, barDayError: { code: 'XX000', message: 'boom' } });
    expect(await (await call(POST, { clubId: CLUB, date: DATE })).json()).toMatchObject({ barCollectFailed: false });
    error.mockRestore();
  });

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
      expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: true, barCollectFailed: false });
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
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: false, barCollectFailed: false });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'mark_daily_cash_collected', 'get_collection_balances', 'collect_money', 'get_collection_balances',
      // The bar's own reads.
      'get_bar_day_money', 'get_collection_balances',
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
    expect(await response.json()).toEqual({ collected: true, taken: { cash: 900_000, playstation: 45_000 }, collectFailed: false, barCollectFailed: false });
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
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: true, barCollectFailed: false });
    expect(error).toHaveBeenCalledWith('[collections] collecting the closed day failed', expect.objectContaining({ code: 'XX000' }));

    const { rpc } = mockSupabase({ balancesError: { code: 'XX000', message: 'boom' } });
    response = await call(POST, { clubId: CLUB, date: DATE });
    // An unreadable till leaves both sides uncollected.
    expect(await response.json()).toEqual({ collected: true, taken: {}, collectFailed: true, barCollectFailed: true });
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
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toBe('↩️ День снова открыт: 12 декабря · Izzatilla');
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
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toBe('↩️ День снова открыт: 12 декабря · Izzatilla');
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

  it('gives the bar\'s cash back too, and a collection holding both sides as a whole', async () => {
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
      collected: false, returned: { cash: 100_000, terminal: 40_000, bar: 350_000 }, kept: {}, failed: {}, lookupFailed: false,
    });
    const deletes = rpc.mock.calls.filter(([name]) => name === 'delete_money_collection').map(([, args]) => args.p_request_id);
    expect(deletes).toEqual(['bar-only', 'mixed', 'club']);
  });

  it('keeps bar cash that was already spent and still gives the Game Club money back', async () => {
    mockSupabase({
      rpcResult: { data: null, error: null },
      collections: [
        { request_id: 'bar', payment_method: 'bar', amount: 300_000 },
        { request_id: 'club', payment_method: 'cash', amount: 100_000 },
      ],
      refused: { bar: { code: 'P0001', message: 'Insufficient collected money: bar would be negative by 1', hint: 'COLLECTED_INSUFFICIENT' } },
    });
    const response = await call(DELETE, { clubId: CLUB, date: DATE });
    expect(await response.json()).toEqual({
      collected: false, returned: { cash: 100_000 }, kept: { bar: 300_000 }, failed: {}, lookupFailed: false,
    });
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
